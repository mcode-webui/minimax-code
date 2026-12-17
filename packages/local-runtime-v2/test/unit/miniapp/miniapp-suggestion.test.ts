/**
 * Mini App suggestion admission rules and quality review boundary.
 *
 * The store here is an in-memory policy state; persistence lives in the store
 * integration suite. What this file owns is the decision sequence: account
 * switch, admission policy, model verdict, source revision revalidation, and
 * dismissal/cancellation terminal states.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  admitSuggestion,
  cancelSuggestion,
  checkNewSuggestionPolicy,
  checkSuggestionPolicy,
  dismissSuggestion,
  type MiniAppReviewMessage,
  type MiniAppSuggestionAccountPreferencePort,
  type MiniAppSuggestionExposeInput,
  type MiniAppSuggestionQualityPort,
  type MiniAppSuggestionReviewSourceReader,
  type MiniAppSuggestionState,
  MiniAppSuggestionService,
  type MiniAppSuggestionStore,
  miniAppReviewMaterial,
  REVIEW_NEEDS_TURN,
  SuggestionQualityGate,
} from '../../../src/service/miniapp-suggestion/index.js';

const REQUEST = {
  requestId: 'suggestion-1',
  sessionId: 'session-1',
  sourceMessageId: 'message-4',
};

function material(overrides: Record<string, unknown> = {}) {
  return {
    material: '{"original":"material"}',
    legacyTag: false,
    revision: 'rev-1',
    authoringReference: '{"requirements":[],"artifact":[]}',
    ...overrides,
  };
}

function reviewMessages(): MiniAppReviewMessage[] {
  return [
    { msgId: 'message-1', role: 'user', msgContent: '记录每次练习的错题', turnId: 'turn-1' },
    {
      msgId: 'message-2',
      role: 'assistant',
      msgContent: '练习记录器可以按题型统计。',
      turnId: 'turn-1',
      finishReason: 'stop',
    },
    { msgId: 'message-3', role: 'user', msgContent: '可以，就按这个做', turnId: 'turn-2' },
    {
      msgId: 'message-4',
      role: 'assistant',
      msgContent: '',
      turnId: 'turn-3',
      toolCalls: [
        {
          toolName: 'wrap_up',
          toolCallStatus: 2,
          toolCallResultData: JSON.stringify({
            details: {
              kind: 'miniapp_suggestion',
              miniapp_suggestion: {
                title: '错题记录器',
                reason: '重复记录练习错题',
                accepted: '用户认可按题型统计',
                rules: '保留题型统计',
                inputs: '每日错题',
                outputs: '按题型汇总',
              },
            },
          }),
        },
      ],
    },
  ];
}

class MemoryStore {
  state: MiniAppSuggestionState = {};

  async getEntry(_accountId: string, requestId: string) {
    return this.state.suggestionPolicy?.entries.find(
      (entry) => entry.requestId === requestId,
    );
  }

  async checkRequest(
    _accountId: string,
    request: { requestId: string; sessionId: string; sourceMessageId: string },
    now = Date.now(),
  ) {
    return checkSuggestionPolicy(this.state, request, now);
  }

  async transaction<T>(
    _accountId: string,
    operation: (state: MiniAppSuggestionState) => Promise<T> | T,
  ): Promise<T> {
    return operation(this.state);
  }
}

function preference(enabled = true): MiniAppSuggestionAccountPreferencePort {
  return {
    read: () => ({ enabled }),
    write: (next) => ({ enabled: next }),
  };
}

function setupService(
  options: {
    readonly verdict?: boolean | 'unavailable' | 'needs_turn';
    readonly review?: MiniAppSuggestionQualityPort['review'];
    readonly reader?: MiniAppSuggestionReviewSourceReader;
  } = {},
) {
  const store = new MemoryStore();
  const review =
    options.review ?? vi.fn(async () => options.verdict ?? true);
  const read = vi.fn(
    async () => material(),
  );
  const reader = options.reader ?? { read };
  const service = new MiniAppSuggestionService({
    store: store as unknown as MiniAppSuggestionStore,
    preference: preference(),
    qualityGate: new SuggestionQualityGate(50),
    qualityPort: { review },
    sourceReader: reader,
    nowMs: () => 1_000,
  });
  return { service, store, review, read };
}

describe('the Mini App suggestion policy', () => {
  it('admits one suggestion and keeps a retried display request idempotent', () => {
    const state: MiniAppSuggestionState = {};
    const first = admitSuggestion(state, REQUEST, 1_000);
    expect(first).toEqual({ admitted: true, reason: 'admitted' });
    expect(state.suggestionPolicy?.entries).toHaveLength(1);
    expect(admitSuggestion(state, REQUEST, 2_000)).toEqual({
      admitted: true,
      reason: 'admitted',
    });
    expect(state.suggestionPolicy?.entries).toHaveLength(1);
  });

  it('closes a session after one attempt and enforces the account cooldown', () => {
    const state: MiniAppSuggestionState = {};
    admitSuggestion(state, REQUEST, 1_000);
    const sameSession = checkSuggestionPolicy(
      state,
      { requestId: 'suggestion-2', sessionId: 'session-1', sourceMessageId: 'message-9' },
      10 * 60 * 60 * 1000,
    );
    expect(sameSession).toEqual({ admitted: false, reason: 'session_suggested' });
    const otherSessionInCooldown = checkSuggestionPolicy(
      state,
      { requestId: 'suggestion-3', sessionId: 'session-2', sourceMessageId: 'message-9' },
      2_000,
    );
    expect(otherSessionInCooldown).toEqual({
      admitted: false,
      reason: 'frequency_limited',
    });
    expect(
      checkSuggestionPolicy(
        state,
        { requestId: 'suggestion-4', sessionId: 'session-2', sourceMessageId: 'message-9' },
        3 * 60 * 60 * 1000,
      ).admitted,
    ).toBe(true);
  });

  it('allows at most three exposures in one local day', () => {
    const policy = {
      timeZone: 'UTC',
      entries: [1, 2, 3].map((index) => ({
        requestId: `suggestion-${index}`,
        sessionId: `session-${index}`,
        sourceMessageId: `message-${index}`,
        exposedAt: 1_000,
      })),
    };
    // Same instant is also inside the two-hour cooldown.
    const limited = checkNewSuggestionPolicy(policy, 'session-4', 2_000);
    expect(limited).toBe('frequency_limited');
    // The third exposure was in the previous local day.
    const nextDay = Date.UTC(2026, 0, 2, 0, 0, 1);
    const entries = [1, 2, 3].map((index) => ({
      requestId: `suggestion-${index}`,
      sessionId: `session-${index}`,
      sourceMessageId: `message-${index}`,
      exposedAt: Date.UTC(2026, 0, 1, 1 + index, 0, 0),
    }));
    expect(checkNewSuggestionPolicy({ timeZone: 'UTC', entries }, 'session-4', nextDay)).toBeUndefined();
  });

  it('refuses dismissed and cancelled request ids terminally', () => {
    const state: MiniAppSuggestionState = {};
    admitSuggestion(state, REQUEST, 1_000);
    dismissSuggestion(state, REQUEST.requestId, 1_500);
    expect(state.suggestionPolicy?.entries[0]?.dismissedAt).toBe(1_500);
    expect(checkSuggestionPolicy(state, REQUEST, 2_000)).toEqual({
      admitted: false,
      reason: 'dismissed',
    });

    const second = { ...REQUEST, requestId: 'suggestion-2', sessionId: 'session-2' };
    cancelSuggestion(state, second.requestId);
    expect(checkSuggestionPolicy(state, second, 2_000)).toEqual({
      admitted: false,
      reason: 'cancelled',
    });
    expect(admitSuggestion(state, second, 2_000)).toEqual({
      admitted: false,
      reason: 'cancelled',
    });
  });

  it('keeps cancelled ids bounded and fails closed for unusable history', () => {
    const state: MiniAppSuggestionState = {};
    for (let index = 0; index < 150; index += 1) {
      cancelSuggestion(state, `cancelled-${index}`);
    }
    expect(state.suggestionPolicy?.cancelledRequestIds).toHaveLength(128);
    expect(state.suggestionPolicy?.cancelledRequestIds?.includes('cancelled-0')).toBe(false);

    const damaged: MiniAppSuggestionState = {
      suggestionPolicy: {
        timeZone: 'UTC',
        entries: [{ requestId: '', sessionId: '', sourceMessageId: '', exposedAt: Number.NaN }],
      },
    };
    expect(
      checkSuggestionPolicy(
        damaged,
        { ...REQUEST, sessionId: 'session-9' },
        1_000,
      ),
    ).toEqual({ admitted: false, reason: 'history_unusable' });
    expect(
      checkSuggestionPolicy(
        damaged,
        { ...REQUEST, sessionId: 'session-9' },
        1_000 + 24 * 60 * 60 * 1000,
      ).admitted,
    ).toBe(true);
  });
});

describe('Mini App review material', () => {
  it('builds bounded material from a committed wrap_up proposal and approval', () => {
    const built = miniAppReviewMaterial(reviewMessages());
    expect(built).toBeDefined();
    expect(built?.legacyTag).toBe(false);
    expect(built?.revision).toMatch(/^[0-9a-f]{64}$/);
    const material = JSON.parse(built!.material) as {
      requirements: unknown[];
      artifact: unknown[];
      suggestion: unknown[];
    };
    expect(material.requirements).toHaveLength(2);
    expect(material.artifact.length).toBeGreaterThan(0);
    expect(material.suggestion).toHaveLength(6);
    expect(JSON.parse(built!.authoringReference)).toEqual({
      requirements: material.requirements,
      artifact: material.artifact,
    });
  });

  it('reads a legacy inline tag and refuses incomplete text histories', () => {
    const legacy: MiniAppReviewMessage[] = [
      { role: 'user', msgContent: '做一个记账本', turnId: 'turn-1' },
      {
        role: 'assistant',
        msgContent: '记账本包含月汇总',
        finishReason: 'stop',
        turnId: 'turn-1',
      },
      { role: 'user', msgContent: '可以', turnId: 'turn-2' },
      {
        role: 'assistant',
        finishReason: 'stop',
        turnId: 'turn-2',
        msgContent:
          '<genui-miniapp-suggestion title="月度记账" reason="重复记账" accepted="用户认可月汇总" rules="保留月汇总" inputs="消费记录" outputs="月度报表"/>',
      },
    ];
    expect(miniAppReviewMaterial(legacy)?.legacyTag).toBe(true);

    const incomplete: MiniAppReviewMessage[] = [
      { role: 'user', msgContent: '做一个记账本' },
      { role: 'assistant', msgContent: '   ', finishReason: 'stop' },
      { role: 'user', msgContent: '可以' },
      ...reviewMessages().slice(-1),
    ];
    expect(miniAppReviewMaterial(incomplete)).toBeUndefined();
    expect(miniAppReviewMaterial(reviewMessages().slice(0, 2))).toBeUndefined();
  });
});

describe('the suggestion quality gate', () => {
  it('deduplicates one review and re-validates on retry after needs-turn', async () => {
    const gate = new SuggestionQualityGate(50);
    let reads = 0;
    let verdict: boolean | 'needs_turn' = 'needs_turn';
    const readSource = async () => {
      reads += 1;
      return {
        ...material(),
        review: async () => verdict,
      };
    };
    const input = {
      accountId: 'alice',
      requestId: 'suggestion-1',
      sessionId: 'session-1',
      messageId: 'message-4',
      readSource,
    };
    expect(await gate.review(input)).toBe(REVIEW_NEEDS_TURN);
    expect(await gate.review(input)).toBe(REVIEW_NEEDS_TURN);
    expect(reads).toBe(2);

    verdict = true;
    const [first, second] = await Promise.all([
      gate.review(input),
      gate.review(input),
    ]);
    expect(first).toBe('rev-1');
    expect(second).toBe('rev-1');
    expect(reads).toBe(3);
  });

  it('cancels an active review and returns unavailable when the provider fails', async () => {
    const gate = new SuggestionQualityGate(50);
    const pending = gate.review({
      accountId: 'alice',
      requestId: 'suggestion-1',
      sessionId: 'session-1',
      messageId: 'message-4',
      readSource: async () => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        return { ...material(), review: async () => true };
      },
    });
    expect(gate.isActive('alice', 'suggestion-1')).toBe(true);
    gate.cancel('alice', 'suggestion-1');
    expect(await pending).toBeUndefined();
    expect(gate.isActive('alice', 'suggestion-1')).toBe(false);

    const unavailable = await gate.review({
      accountId: 'alice',
      requestId: 'suggestion-2',
      sessionId: 'session-1',
      messageId: 'message-4',
      readSource: async () => {
        throw new Error('provider offline');
      },
    });
    expect(unavailable).toBeUndefined();
  });
});

describe('the suggestion service admission flow', () => {
  it('admits only after a true review and current revision, then is idempotent', async () => {
    const { service, store, read } = setupService();
    const first = await service.request('alice', {
      action: 'suggestion-expose',
      ...REQUEST,
    });
    expect(first).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: true },
    });
    expect(store.state.suggestionPolicy?.entries).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(2); // initial material + post-review revalidation

    const again = await service.request('alice', {
      action: 'suggestion-expose',
      ...REQUEST,
    });
    expect(again).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: true },
    });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('fails closed when review rejects, is unavailable, needs a turn, or source moved', async () => {
    const rejected = setupService({ verdict: false });
    expect(
      await rejected.service.request('alice', {
        action: 'suggestion-expose',
        ...REQUEST,
      }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
    expect(rejected.store.state.suggestionPolicy?.entries).toHaveLength(0);

    const unavailable = setupService({ verdict: 'unavailable' });
    expect(
      await unavailable.service.request('alice', {
        action: 'suggestion-expose',
        ...REQUEST,
      }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });

    const needsTurn = setupService({ verdict: 'needs_turn' });
    expect(
      await needsTurn.service.request('alice', {
        action: 'suggestion-expose',
        ...REQUEST,
      }),
    ).toEqual({ ok: false, code: 'review_needs_turn' });

    let reads = 0;
    const moved = setupService({
      reader: {
        read: async () => {
          reads += 1;
          return material({ revision: reads === 1 ? 'rev-1' : 'rev-2' });
        },
      },
    });
    expect(
      await moved.service.request('alice', {
        action: 'suggestion-expose',
        ...REQUEST,
      }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
    expect(moved.store.state.suggestionPolicy?.entries).toHaveLength(0);
  });

  it('honours disabled preference and prepareOnly without consuming an exposure', async () => {
    const { store, read } = setupService();
    const disabled = new MiniAppSuggestionService({
      store: store as unknown as MiniAppSuggestionStore,
      preference: preference(false),
      qualityGate: new SuggestionQualityGate(50),
      qualityPort: { review: async () => true },
      sourceReader: { read },
      nowMs: () => 1_000,
    });
    expect(
      await disabled.request('alice', {
        action: 'suggestion-expose',
        ...REQUEST,
      }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
    expect(read).not.toHaveBeenCalled();

    const prepared = setupService();
    const input: MiniAppSuggestionExposeInput = {
      ...REQUEST,
      prepareOnly: true,
    };
    expect(await prepared.service.request('alice', { action: 'suggestion-expose', ...input })).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: true },
    });
    expect(prepared.store.state.suggestionPolicy?.entries).toHaveLength(0);
  });

  it('uses the composed effective switch when present instead of the preference fallback', async () => {
    const { store, read, review } = setupService();
    let enabled = false;
    const service = new MiniAppSuggestionService({
      store: store as unknown as MiniAppSuggestionStore,
      preference: preference(true),
      enabled: () => enabled,
      qualityGate: new SuggestionQualityGate(50),
      qualityPort: { review },
      sourceReader: { read },
      nowMs: () => 1_000,
    });
    expect(
      await service.request('alice', { action: 'suggestion-expose', ...REQUEST }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
    expect(read).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();

    enabled = true;
    expect(
      await service.request('alice', { action: 'suggestion-expose', ...REQUEST }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: true },
    });
    expect(read).toHaveBeenCalled();
    expect(review).toHaveBeenCalled();
  });

  it('dismisses and cancels terminally, and cancels an in-flight review', async () => {
    const { service, store, review } = setupService();
    await service.request('alice', { action: 'suggestion-expose', ...REQUEST });
    expect(
      await service.request('alice', {
        action: 'suggestion-dismiss',
        requestId: REQUEST.requestId,
      }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
    expect(store.state.suggestionPolicy?.entries[0]?.dismissedAt).toBe(1_000);
    expect(
      await service.request('alice', { action: 'suggestion-expose', ...REQUEST }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
    expect(review).toHaveBeenCalledTimes(1);

    const pendingReview = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      return true;
    });
    const pending = setupService({ review: pendingReview });
    const exposing = pending.service.request('alice', {
      action: 'suggestion-expose',
      ...REQUEST,
    });
    expect(
      await pending.service.request('alice', {
        action: 'suggestion-cancel',
        requestId: REQUEST.requestId,
      }),
    ).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
    expect(await exposing).toEqual({
      ok: true,
      suggestion: { requestId: REQUEST.requestId, admitted: false },
    });
  });

  it('reports unavailable without review ports and keeps creation references scoped', async () => {
    const store = new MemoryStore();
    const noPorts = new MiniAppSuggestionService({
      store: store as unknown as MiniAppSuggestionStore,
      preference: preference(),
    });
    expect(
      await noPorts.request('alice', { action: 'suggestion-expose', ...REQUEST }),
    ).toEqual({ ok: false, code: 'unavailable' });

    const { service } = setupService();
    await service.request('alice', { action: 'suggestion-expose', ...REQUEST });
    expect(
      await service.referenceForCreation('alice', 'session-1', REQUEST.requestId),
    ).toBe('{"requirements":[],"artifact":[]}');
    expect(
      await service.referenceForCreation('alice', 'session-2', REQUEST.requestId),
    ).toBeUndefined();
    expect(
      await service.referenceForCreation('alice', 'session-1', 'missing'),
    ).toBeUndefined();
  });
});
