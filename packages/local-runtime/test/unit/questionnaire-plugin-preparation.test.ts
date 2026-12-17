import { describe, expect, it, vi } from 'vitest';

import { LocalQuestionnaireService } from '../../src/questionnaire/service.js';
import {
  buildQuestionnaireServiceDeps,
  type RouteContextHostHandle,
} from '../../src/api/host-route-contexts.js';
import { isOwnedQuestionnaireRequest } from '../../src/questionnaire/owned-action-lifecycle.js';
import type { QuestionnaireRequestRecord } from '../../src/questionnaire/store.js';

function createService(): {
  service: LocalQuestionnaireService;
  records: Map<string, QuestionnaireRequestRecord>;
} {
  const records = new Map<string, QuestionnaireRequestRecord>();
  const store = {
    upsert: vi.fn(async (record: QuestionnaireRequestRecord) => {
      records.set(record.requestId, record);
    }),
    supersedePendingBySession: vi.fn(async () => []),
    get: vi.fn(async (requestId: string) => records.get(requestId) ?? null),
    findPluginPreparationsBySession: vi.fn(async (sessionId: string) =>
      [...records.values()]
        .filter(
          (record) =>
            record.sessionId === sessionId &&
            record.request.mode === 'plugin-preparation',
        )
        .sort((left, right) => left.createdAt - right.createdAt),
    ),
    settleReply: vi.fn(async () => true),
    markInjected: vi.fn(async () => true),
  };
  const host = {
    agentName: 'mavis',
    nowMs: () => 10,
    configGetter: () => ({ dataDir: '/data' }),
    emitBusEvent: vi.fn(),
    publishGlobalEvent: vi.fn(),
    getSessionById: async () => ({ sessionId: 'session-1', agentName: 'mavis' }),
    questionnaireStore: store,
    questionnaireAutoReplyScheduler: { schedule: vi.fn(), cancel: vi.fn() },
    threadGoal: { store: { getBySession: async () => undefined } },
  } as unknown as RouteContextHostHandle;
  return { service: new LocalQuestionnaireService(buildQuestionnaireServiceDeps(host)), records };
}

describe('Plugin preparation questionnaire', () => {
  it('creates an inline card request with the mode payload and no composer replacement', async () => {
    const { service, records } = createService();

    const result = await service.beginPluginPreparation({
      sessionId: 'session-1',
      agentName: 'mavis',
      runId: 'turn-1',
      callId: 'call-1',
      pluginName: 'feishu',
      reason: '汇总飞书群待办时需要它',
      requiredApps: ['feishu'],
    });

    expect(result.record.request).toMatchObject({
      mode: 'plugin-preparation',
      presentation: {
        replaceComposer: false,
        showProgress: false,
        allowBackNavigation: false,
      },
      modePayload: {
        pluginPreparation: {
          pluginName: 'feishu',
          reason: '汇总飞书群待办时需要它',
          requiredApps: ['feishu'],
        },
      },
    });
    expect(result.record.request.steps).toHaveLength(1);
    expect(result.record.request.steps[0]?.options?.[0]?.id).toBe('ready');
    expect(records.get(result.requestId)?.status).toBe('pending');
  });

  it('lets the inline card use the ordinary reply path instead of an owned action', async () => {
    const { service } = createService();
    const { record } = await service.beginPluginPreparation({
      sessionId: 'session-1',
      agentName: 'mavis',
      pluginName: 'feishu',
      reason: 'reason',
    });

    expect(isOwnedQuestionnaireRequest(record.request)).toBe(false);
    expect(record.request.mode).toBe('plugin-preparation');
  });

  it('lists this conversation card states for the recommendation extension', async () => {
    const { service, records } = createService();
    const pending = await service.beginPluginPreparation({
      sessionId: 'session-1',
      agentName: 'mavis',
      pluginName: 'feishu',
      reason: 'reason',
      readiness: 'needs-install',
    });
    const dismissed = await service.beginPluginPreparation({
      sessionId: 'session-1',
      agentName: 'mavis',
      pluginName: 'notion',
      reason: 'reason',
    });
    const notion = records.get(dismissed.requestId)!;
    records.set(dismissed.requestId, {
      ...notion,
      status: 'dismissed',
      dismissedAt: 20,
    });

    expect(await service.listPluginPreparations('session-1')).toEqual([
      {
        requestId: pending.requestId,
        pluginName: 'feishu',
        status: 'pending',
        createdAt: pending.record.createdAt,
        ...(pending.record.request.expiresAt !== undefined
          ? { expiresAt: pending.record.request.expiresAt }
          : {}),
      },
      {
        requestId: dismissed.requestId,
        pluginName: 'notion',
        status: 'dismissed',
        createdAt: dismissed.record.createdAt,
        ...(dismissed.record.request.expiresAt !== undefined
          ? { expiresAt: dismissed.record.request.expiresAt }
          : {}),
      },
    ]);
  });
});
