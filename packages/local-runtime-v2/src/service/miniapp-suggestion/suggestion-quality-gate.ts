import { createHash } from 'node:crypto';

import { ToolCallStatus } from '@mavis/agent-core/protocol/agent-message';
import {
  miniAppSuggestionFromText,
  readMiniAppSuggestionResult,
  type MiniAppSuggestionBrief,
} from '@mavis/shared/miniapp-suggestion';

import type {
  MiniAppReviewMaterial,
  MiniAppReviewMessage,
  MiniAppSuggestionReviewSource,
} from './contracts.js';

export const REVIEW_NEEDS_TURN = Symbol('miniapp review needs turn');
const REVIEW_TIMEOUT = Symbol('miniapp review timeout');

export type MiniAppReviewVerdict =
  | string
  | false
  | typeof REVIEW_NEEDS_TURN
  | undefined;

/**
 * Owns optional review work, outside the account persistence transaction.
 * Returns a provisional source revision. The caller revalidates it against
 * committed messages before marking the recommendation reviewed, including
 * when retrying.
 */
export class SuggestionQualityGate {
  private readonly attempts = new Map<
    string,
    {
      readonly binding: string;
      readonly controller: AbortController;
      readonly result: Promise<MiniAppReviewVerdict>;
      readonly createdAt: number;
    }
  >();
  private closed = false;

  constructor(
    private readonly timeoutMs = 30_000,
    private readonly nowMs: () => number = Date.now,
  ) {}

  review(input: {
    readonly accountId: string;
    readonly requestId: string;
    readonly sessionId: string;
    readonly messageId: string;
    readonly readSource: (
      signal: AbortSignal,
    ) => Promise<MiniAppSuggestionReviewSource | undefined>;
  }): Promise<MiniAppReviewVerdict> {
    if (this.closed) return Promise.resolve(undefined);
    for (const [key, attempt] of this.attempts) {
      if (this.nowMs() - attempt.createdAt > 600_000) {
        attempt.controller.abort();
        this.attempts.delete(key);
      }
    }
    const key = JSON.stringify([input.accountId, input.requestId]);
    const binding = JSON.stringify([input.sessionId, input.messageId]);
    const previous = this.attempts.get(key);
    if (previous) {
      if (previous.binding !== binding) return Promise.resolve(undefined);
      if (previous.controller.signal.reason !== REVIEW_TIMEOUT) {
        return previous.controller.signal.aborted
          ? Promise.resolve(undefined)
          : previous.result;
      }
      this.attempts.delete(key);
    }
    if (this.attempts.size >= 512) return Promise.resolve(undefined);
    const controller = new AbortController();
    // Defer evaluation until the entry is installed, including for synchronous cancellation.
    const result = (async (): Promise<MiniAppReviewVerdict> => {
      await Promise.resolve();
      const verdict = await this.evaluate(input.readSource, controller);
      if (
        (verdict === undefined || verdict === REVIEW_NEEDS_TURN) &&
        !controller.signal.aborted &&
        this.attempts.get(key)?.controller === controller
      ) {
        this.attempts.delete(key);
      }
      return verdict;
    })();
    this.attempts.set(key, {
      binding,
      controller,
      result,
      createdAt: this.nowMs(),
    });
    return result;
  }

  isActive(accountId: string, requestId: string): boolean {
    const attempt = this.attempts.get(JSON.stringify([accountId, requestId]));
    return !this.closed && Boolean(attempt) && !attempt?.controller.signal.aborted;
  }

  cancel(accountId: string, requestId: string): void {
    this.attempts.get(JSON.stringify([accountId, requestId]))?.controller.abort();
  }

  async close(): Promise<void> {
    this.closed = true;
    const attempts = [...this.attempts.values()];
    for (const attempt of attempts) attempt.controller.abort();
    await Promise.all(attempts.map((attempt) => attempt.result));
    this.attempts.clear();
  }

  private async evaluate(
    readSource: (signal: AbortSignal) => Promise<MiniAppSuggestionReviewSource | undefined>,
    controller: AbortController,
  ): Promise<MiniAppReviewVerdict> {
    if (controller.signal.aborted) return undefined;
    const timer = setTimeout(() => controller.abort(REVIEW_TIMEOUT), this.timeoutMs);
    let onAbort: () => void = () => undefined;
    const cancelled = new Promise<undefined>((resolve) => {
      onAbort = () => resolve(undefined);
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    const work = async (): Promise<MiniAppReviewVerdict> => {
      const source = await readSource(controller.signal);
      if (!source?.revision || controller.signal.aborted) return undefined;
      const verdict = await source.review(controller.signal);
      if (controller.signal.aborted || verdict === 'unavailable') return undefined;
      if (verdict === 'needs_turn') return REVIEW_NEEDS_TURN;
      return verdict ? source.revision : false;
    };
    const guardedWork = async (): Promise<MiniAppReviewVerdict> => {
      try {
        return await work();
      } catch {
        return undefined;
      }
    };
    try {
      // A misbehaving provider that ignores AbortSignal cannot hold admission/shutdown open.
      return await Promise.race([guardedWork(), cancelled]);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
    }
  }
}

function committedMiniAppSuggestion(
  message: MiniAppReviewMessage,
): MiniAppSuggestionBrief | undefined {
  if (message.role !== 'assistant' || !Array.isArray(message.toolCalls)) return undefined;
  const call = message.toolCalls.at(-1);
  return call?.toolName === 'wrap_up' &&
    call.toolCallStatus === ToolCallStatus.Finished
    ? readMiniAppSuggestionResult(call.toolCallResultData)
    : undefined;
}

/** Only complete text histories are supported; never silently truncate audit evidence. */
export function miniAppReviewMaterial(
  messages: readonly MiniAppReviewMessage[],
): MiniAppReviewMaterial | undefined {
  const latest = messages.at(-1);
  const proposal = latest && committedMiniAppSuggestion(latest);
  const suggestion =
    proposal ??
    (latest?.finishReason === 'stop' && typeof latest.msgContent === 'string'
      ? miniAppSuggestionFromText(latest.msgContent)
      : undefined);
  if (!suggestion) return undefined;
  const artifact = acceptedArtifact(messages);
  if (!artifact) return undefined;
  const requirements = messages.filter((message) => message.role === 'user');
  if (
    requirements.some(
      (message) => typeof message.msgContent !== 'string' || !message.msgContent.trim(),
    )
  ) {
    return undefined;
  }
  const tools = artifactTools(messages, artifact.turnId);
  if (!tools) return undefined;
  const original = {
    requirements: requirements.map((message, index) => ({
      id: `U${index + 1}`,
      text: message.msgContent,
    })),
    artifact: (artifact.msgContent ?? '')
      .split('\n')
      .map((text, index) => ({ id: `A${index + 1}`, text }))
      .filter((line) => line.text.trim()),
  };
  const material = JSON.stringify({
    ...original,
    tools,
    suggestion: Object.entries(suggestion).map(([field, text], index) => ({
      id: `B${index + 1}`,
      field,
      text,
    })),
  });
  if (material.length > 100_000) return undefined;
  return {
    material,
    legacyTag: !proposal,
    revision: createHash('sha256').update(material).digest('hex'),
    authoringReference: JSON.stringify(original),
  };
}

function artifactTools(
  messages: readonly MiniAppReviewMessage[],
  turnId: string | undefined,
): readonly { readonly id: string; readonly name: string }[] | undefined {
  const tools: { id: string; name: string }[] = [];
  if (typeof turnId !== 'string') return undefined;
  for (const message of messages.filter((row) => row.turnId === turnId)) {
    if (message.toolCalls === undefined) continue;
    if (!Array.isArray(message.toolCalls)) return undefined;
    for (const call of message.toolCalls) {
      if (!call || typeof call.toolName !== 'string') return undefined;
      tools.push({ id: `T${tools.length + 1}`, name: call.toolName });
    }
  }
  return tools;
}

function acceptedArtifact(
  messages: readonly MiniAppReviewMessage[],
): MiniAppReviewMessage | undefined {
  const reversedApprovalIndex = [...messages]
    .reverse()
    .findIndex((message) => message.role === 'user');
  const approvalIndex =
    reversedApprovalIndex < 0 ? -1 : messages.length - reversedApprovalIndex - 1;
  if (approvalIndex < 1) return undefined;
  // A completed recommendation ends the search even if its tool result and
  // acknowledgement occupy separate messages.
  const artifact = messages
    .slice(0, approvalIndex)
    .reverse()
    .find(
      (message) =>
        message.role === 'assistant' &&
        (committedMiniAppSuggestion(message) ||
          (message.finishReason === 'stop' && typeof message.msgContent === 'string')),
    );
  if (
    typeof artifact?.msgContent !== 'string' ||
    !artifact.msgContent.trim() ||
    committedMiniAppSuggestion(artifact) ||
    artifact.msgContent.includes('<genui-miniapp-suggestion')
  ) {
    return undefined;
  }
  if (!messages.slice(0, messages.indexOf(artifact)).some((row) => row.role === 'user')) {
    return undefined;
  }
  return { ...artifact, msgContent: artifact.msgContent };
}
