import type { MiniAppLaunchpadResponse } from '@mavis/shared/miniapp-launchpad';

import type {
  MiniAppSuggestionAccountPreferencePort,
  MiniAppSuggestionExposeInput,
  MiniAppSuggestionQualityPort,
  MiniAppSuggestionReferencePort,
  MiniAppSuggestionReviewSourceReader,
} from './contracts.js';
import type { MiniAppSuggestionStore } from './suggestion-store.service.js';
import {
  REVIEW_NEEDS_TURN,
  SuggestionQualityGate,
} from './suggestion-quality-gate.js';
import {
  admitSuggestion,
  cancelSuggestion,
  dismissSuggestion,
} from './suggestion-policy.js';

export type MiniAppSuggestionCommand =
  | ({ readonly action: 'suggestion-expose' } & MiniAppSuggestionExposeInput)
  | { readonly action: 'suggestion-dismiss'; readonly requestId: string }
  | { readonly action: 'suggestion-cancel'; readonly requestId: string };

export interface MiniAppSuggestionServiceOptions {
  readonly store: MiniAppSuggestionStore;
  readonly preference: MiniAppSuggestionAccountPreferencePort;
  /**
   * Effective account switch when one was composed (config boundary + account
   * preference). Absent keeps the preference-only rule used by unit tests.
   */
  readonly enabled?: () => boolean;
  readonly qualityGate?: SuggestionQualityGate;
  readonly qualityPort?: MiniAppSuggestionQualityPort;
  readonly sourceReader?: MiniAppSuggestionReviewSourceReader;
  readonly nowMs?: () => number;
}

/**
 * Admission, display and cancellation of model-proposed Mini App suggestions.
 *
 * Review runs outside the account persistence transaction, then the source
 * revision is re-read against committed messages before a decision is stored.
 * Missing review or source ports fail closed: no card is admitted.
 */
export class MiniAppSuggestionService implements MiniAppSuggestionReferencePort {
  private readonly nowMs: () => number;
  private readonly qualityGate: SuggestionQualityGate | undefined;
  private readonly qualityPort: MiniAppSuggestionQualityPort | undefined;
  private readonly sourceReader: MiniAppSuggestionReviewSourceReader | undefined;

  constructor(private readonly options: MiniAppSuggestionServiceOptions) {
    this.nowMs = options.nowMs ?? Date.now;
    this.qualityGate = options.qualityGate;
    this.qualityPort = options.qualityPort;
    this.sourceReader = options.sourceReader;
  }

  async request(
    accountId: string,
    command: MiniAppSuggestionCommand,
  ): Promise<MiniAppLaunchpadResponse> {
    try {
      if (command.action === 'suggestion-expose') {
        return await this.expose(accountId, command);
      }
      if (command.action === 'suggestion-dismiss') {
        this.qualityGate?.cancel(accountId, command.requestId);
        await this.options.store.transaction(accountId, (state) =>
          dismissSuggestion(state, command.requestId, this.nowMs()),
        );
        return { ok: true, suggestion: { requestId: command.requestId, admitted: false } };
      }
      if (command.action === 'suggestion-cancel') {
        this.qualityGate?.cancel(accountId, command.requestId);
        await this.options.store.transaction(accountId, (state) =>
          cancelSuggestion(state, command.requestId),
        );
        return { ok: true, suggestion: { requestId: command.requestId, admitted: false } };
      }
      return { ok: false, code: 'invalid_request' };
    } catch {
      return { ok: false, code: 'failed' };
    }
  }

  async referenceForCreation(
    accountId: string,
    sessionId: string,
    recommendationId: string,
  ): Promise<string | undefined> {
    if (!this.sourceReader) return undefined;
    try {
      const entry = await this.options.store.getEntry(accountId, recommendationId);
      if (!entry || entry.sessionId !== sessionId || entry.invalidated) return undefined;
      const material = await this.sourceReader.read(
        accountId,
        {
          requestId: entry.requestId,
          sessionId: entry.sessionId,
          sourceMessageId: entry.sourceMessageId,
        },
        AbortSignal.timeout(5_000),
      );
      return material?.authoringReference;
    } catch {
      return undefined;
    }
  }

  async close(): Promise<void> {
    await this.qualityGate?.close();
  }

  private async expose(
    accountId: string,
    input: MiniAppSuggestionExposeInput,
  ): Promise<MiniAppLaunchpadResponse> {
    if (!this.qualityGate || !this.qualityPort || !this.sourceReader) {
      return { ok: false, code: 'unavailable' };
    }
    const denied = (): MiniAppLaunchpadResponse => ({
      ok: true,
      suggestion: { requestId: input.requestId, admitted: false },
    });
    if (this.options.enabled) {
      if (!this.options.enabled()) return denied();
    } else {
      const preference = this.options.preference.read();
      if (preference && !preference.enabled) return denied();
    }
    const request = {
      requestId: input.requestId,
      sessionId: input.sessionId,
      sourceMessageId: input.sourceMessageId,
    };
    const existing = await this.options.store.getEntry(accountId, input.requestId);
    if (existing) {
      if (existing.dismissedAt || existing.invalidated) return denied();
      return {
        ok: true,
        suggestion: { requestId: input.requestId, admitted: true },
      };
    }
    const decision = await this.options.store.checkRequest(
      accountId,
      request,
      this.nowMs(),
    );
    if (!decision.admitted) return denied();

    const qualityGate = this.qualityGate;
    const qualityPort = this.qualityPort;
    const sourceReader = this.sourceReader;
    const verdict = await qualityGate.review({
      accountId,
      requestId: input.requestId,
      sessionId: input.sessionId,
      messageId: input.sourceMessageId,
      readSource: async (signal) => {
        const material = await sourceReader.read(accountId, request, signal);
        if (!material) return undefined;
        return {
          ...material,
          review: (reviewSignal) =>
            qualityPort.review(
              input.sessionId,
              input.sourceMessageId,
              material.material,
              reviewSignal,
            ),
        };
      },
    });
    if (verdict === REVIEW_NEEDS_TURN) {
      return { ok: false, code: 'review_needs_turn' };
    }
    if (typeof verdict !== 'string') return denied();
    // A background review must not admit a suggestion whose committed source moved.
    const current = await sourceReader.read(
      accountId,
      request,
      new AbortController().signal,
    ).catch(() => undefined);
    if (!current || current.revision !== verdict) return denied();
    if (input.prepareOnly) {
      return {
        ok: true,
        suggestion: { requestId: input.requestId, admitted: true },
      };
    }
    const admitted = await this.options.store.transaction(accountId, (state) =>
      admitSuggestion(state, request, this.nowMs()),
    );
    return {
      ok: true,
      suggestion: { requestId: input.requestId, admitted: admitted.admitted },
    };
  }
}
