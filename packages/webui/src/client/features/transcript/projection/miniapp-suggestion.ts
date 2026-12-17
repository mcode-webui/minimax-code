// Mini App suggestion card projection from one assistant transcript block.
//
// The runtime stores the model's recommendation in two compatible shapes:
// a finished `wrap_up` tool call whose result details carry `miniapp_suggestion`,
// or a legacy inline `<genui-miniapp-suggestion .../>` tag in assistant text.
// This module only reads those shapes; admission, persistence and creation stay
// with the runtime operations invoked by the card.

import {
  miniAppSuggestionFromText,
  readMiniAppSuggestionResult,
  stripMiniAppSuggestionTags,
  type MiniAppSuggestionBrief,
} from "@mavis/shared/miniapp-suggestion";

export interface WebuiTranscriptMiniAppSuggestion {
  readonly requestId: string;
  readonly sourceMessageId: string;
  readonly brief: MiniAppSuggestionBrief;
  readonly legacyTag: boolean;
}

function toolName(tool: Record<string, unknown>): string | undefined {
  const value =
    tool.tool_call_name ??
    tool.toolCallName ??
    tool.tool_name ??
    tool.toolName ??
    tool.name;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function toolStatus(tool: Record<string, unknown>): unknown {
  return tool.tool_call_status ?? tool.toolCallStatus ?? tool.status;
}

function toolResult(tool: Record<string, unknown>): unknown {
  return (
    tool.tool_call_result_data ??
    tool.toolCallResultData ??
    tool.result ??
    tool.output
  );
}

function isFinishedToolStatus(value: unknown): boolean {
  // Agent protocol ToolCallStatus.Finished === 2; persisted/streamed payloads
  // may spell it as a lowercase name in older fixtures.
  return value === 2 || value === "finished" || value === "Finished";
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Stable request id for one message suggestion, so reloads keep the same admission. */
export function webuiMiniAppSuggestionRequestId(
  sessionId: string,
  messageId: string,
): string {
  return `miniapp-suggestion-${fnv1aHex(`${sessionId}\u0000${messageId}`)}`;
}

export function readWebuiTranscriptMiniAppSuggestion(input: {
  readonly sessionId?: string;
  readonly messageId: string;
  readonly tools?: readonly Record<string, unknown>[];
  readonly answers?: readonly string[];
}): WebuiTranscriptMiniAppSuggestion | undefined {
  if (!input.sessionId) return undefined;
  const requestId = webuiMiniAppSuggestionRequestId(
    input.sessionId,
    input.messageId,
  );
  for (const tool of [...(input.tools ?? [])].reverse()) {
    if (toolName(tool) !== "wrap_up" || !isFinishedToolStatus(toolStatus(tool))) {
      continue;
    }
    const brief = readMiniAppSuggestionResult(toolResult(tool));
    if (brief) {
      return {
        requestId,
        sourceMessageId: input.messageId,
        brief,
        legacyTag: false,
      };
    }
  }
  for (const text of [...(input.answers ?? [])].reverse()) {
    const brief = miniAppSuggestionFromText(text);
    if (brief) {
      return {
        requestId,
        sourceMessageId: input.messageId,
        brief,
        legacyTag: true,
      };
    }
  }
  return undefined;
}

export function webuiMiniAppSuggestionRequirements(
  brief: MiniAppSuggestionBrief,
): string {
  return [
    `标题：${brief.title}`,
    `推荐理由：${brief.reason}`,
    `已确认的要求：${brief.accepted}`,
    `固定规则：${brief.rules}`,
    `输入：${brief.inputs}`,
    `输出：${brief.outputs}`,
  ].join("\n");
}

/** The exact start-creation payload bound to the reviewed suggestion snapshot. */
export function webuiMiniAppSuggestionCreationRequest(
  suggestion: WebuiTranscriptMiniAppSuggestion,
  sessionId: string,
  requestId: string,
): {
  readonly requestId: string;
  readonly requirements: string;
  readonly sourceSessionId: string;
  readonly recommendationId: string;
} {
  return {
    requestId,
    requirements: webuiMiniAppSuggestionRequirements(suggestion.brief),
    sourceSessionId: sessionId,
    recommendationId: suggestion.requestId,
  };
}

/** Keeps the legacy tag out of rendered Markdown while the card shows the proposal. */
export function stripWebuiMiniAppSuggestionText(
  answers: readonly string[] | undefined,
): readonly string[] | undefined {
  if (!answers) return undefined;
  return answers.map((answer) => stripMiniAppSuggestionTags(answer));
}
