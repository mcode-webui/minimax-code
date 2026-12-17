/**
 * Suggestion frequency state and account preference over the real local DB.
 *
 * The policy decisions are unit-tested; this suite proves the persistence
 * boundaries: account and deployment separation, generation chance, stale
 * history cleanup, malformed-state refusal, and the account switch cache.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DatabaseClient } from '../../src/infra/db/client.js';
import { initializeDatabase } from '../../src/infra/db/initialize.js';
import { upsertPreferenceValue } from '../../src/infra/db/preference-values.js';
import {
  admitSuggestion,
  createMiniAppSuggestionAccountPreference,
  initializeMiniAppSuggestion,
} from '../../src/service/miniapp-suggestion/index.js';

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), 'miniapp-suggestion-'));
  const client = new DatabaseClient({ dataDir });
  await initializeDatabase({ database: client, dataDir });
  cleanup.push(
    () => rm(dataDir, { recursive: true, force: true }),
    () => client.close(),
  );
  return client;
}

const REQUEST = {
  requestId: 'suggestion-1',
  sessionId: 'session-1',
  sourceMessageId: 'message-1',
};

describe('the Mini App suggestion store', () => {
  it('persists an admission per account and deployment', async () => {
    const client = await setup();
    const china = initializeMiniAppSuggestion(client.db, 'cn-prod', () => 10_000);
    const global = initializeMiniAppSuggestion(client.db, 'global-prod', () => 10_000);

    const decision = await china.transaction('alice', (state) =>
      admitSuggestion(state, REQUEST, 10_000),
    );
    expect(decision).toEqual({ admitted: true, reason: 'admitted' });
    expect(await china.getEntry('alice', REQUEST.requestId)).toMatchObject({
      requestId: REQUEST.requestId,
      sessionId: REQUEST.sessionId,
      exposedAt: 10_000,
    });
    expect(await china.getEntry('bob', REQUEST.requestId)).toBeUndefined();
    expect(await global.getEntry('alice', REQUEST.requestId)).toBeUndefined();
  });

  it('consumes one generation chance per session and clears it on admission', async () => {
    const client = await setup();
    const store = initializeMiniAppSuggestion(client.db, 'cn-prod', () => 10_000);

    expect(await store.canGenerate('alice', 'session-1', 10_000)).toBe(true);
    await store.recordGeneration('alice', 'session-1');
    expect(await store.canGenerate('alice', 'session-1', 10_000)).toBe(false);
    expect(await store.canGenerate('alice', 'session-2', 10_000)).toBe(true);
    await store.transaction('alice', (state) => {
      expect(state.suggestionPolicy?.generated?.map((item) => item.sessionId)).toEqual([
        'session-1',
      ]);
      return admitSuggestion(state, REQUEST, 10_000);
    });
    await store.transaction('alice', (state) => {
      expect(state.suggestionPolicy?.generated).toEqual([]);
    });
  });

  it('separates accounts and cleans history older than thirty days', async () => {
    const client = await setup();
    const store = initializeMiniAppSuggestion(client.db, 'cn-prod');
    const now = 40 * 24 * 60 * 60 * 1000;
    const state = {
      suggestionPolicy: {
        timeZone: 'UTC',
        entries: [
          {
            requestId: 'old',
            sessionId: 'deleted-session',
            sourceMessageId: 'm1',
            exposedAt: 1_000,
            dismissedAt: 2_000,
          },
          {
            requestId: 'recent',
            sessionId: 'live-session',
            sourceMessageId: 'm2',
            exposedAt: now - 1_000,
          },
        ],
        generated: [
          { sessionId: 'deleted-session', generatedAt: 1_000 },
          { sessionId: 'recent-session', generatedAt: now - 1_000 },
        ],
      },
    };
    store.cleanDeletedSessionHistory(state, now);
    expect(state.suggestionPolicy.entries.map((item) => item.requestId)).toEqual(['recent']);
    expect(state.suggestionPolicy.generated).toEqual([
      { sessionId: 'recent-session', generatedAt: now - 1_000 },
    ]);
    expect(state.suggestionPolicy.lastHistoryCleanupAt).toBe(now);
  });

  it('refuses malformed stored policy instead of treating it as empty', async () => {
    const client = await setup();
    const store = initializeMiniAppSuggestion(client.db, 'cn-prod');
    upsertPreferenceValue(client.db, store.key('alice'), {
      suggestionPolicy: { timeZone: 'UTC', entries: 'broken' },
    });
    await expect(store.getEntry('alice', REQUEST.requestId)).rejects.toThrow(
      'invalid_state',
    );
  });
});

describe('the Mini App suggestion account preference', () => {
  it('partitions by account and deployment', async () => {
    const client = await setup();
    let account: string | undefined = 'alice';
    const china = createMiniAppSuggestionAccountPreference(client.db, {
      authContextGetter: () => (account ? { realUserID: account } : undefined),
      deployment: 'cn-prod',
      nowMs: () => 10_000,
    });
    const global = createMiniAppSuggestionAccountPreference(client.db, {
      authContextGetter: () => (account ? { realUserID: account } : undefined),
      deployment: 'global-prod',
      nowMs: () => 10_000,
    });
    expect(china.read()).toBeUndefined();
    expect(china.write(true)).toEqual({ enabled: true, enabledSince: 10_000 });
    expect(china.read()).toEqual({ enabled: true, enabledSince: 10_000 });
    expect(global.read()).toBeUndefined();
    account = 'bob';
    expect(china.read()).toBeUndefined();
    account = undefined;
    expect(china.read()).toBeUndefined();
    expect(china.write(true)).toBeUndefined();
  });

  it('restamps only false to true and expires the five-second read cache', async () => {
    const client = await setup();
    let now = 10_000;
    let account = 'alice';
    const read = createMiniAppSuggestionAccountPreference(client.db, {
      authContextGetter: () => ({ realUserID: account }),
      deployment: 'cn-prod',
      nowMs: () => now,
    });
    const write = createMiniAppSuggestionAccountPreference(client.db, {
      authContextGetter: () => ({ realUserID: account }),
      deployment: 'cn-prod',
      nowMs: () => now + 6_000,
    });
    expect(read.write(true)).toEqual({ enabled: true, enabledSince: 10_000 });
    expect(read.write(false)).toEqual({ enabled: false, enabledSince: 10_000 });
    now = 20_000;
    expect(read.write(true)).toEqual({ enabled: true, enabledSince: 20_000 });

    // A cached reader keeps its answer briefly, then sees another writer's change.
    expect(read.read()).toEqual({ enabled: true, enabledSince: 20_000 });
    write.write(false);
    now = 21_000;
    expect(read.read()).toEqual({ enabled: true, enabledSince: 20_000 });
    now = 26_500;
    expect(read.read()).toEqual({ enabled: false, enabledSince: 20_000 });
    account = 'other';
    expect(read.read()).toBeUndefined();
  });
});
