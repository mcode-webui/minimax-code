import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DatabaseClient } from '../../src/infra/db/client.js';
import { initializeDatabase } from '../../src/infra/db/initialize.js';
import { Scheduler } from '../../src/infra/scheduler/index.js';
import type {
  BoundAuth,
  ManagedAccountsPort,
  ManagedAccountsSnapshot,
} from '../../src/service/model-system/managed-accounts-contract.js';
import { ManagedAccountsPortError } from '../../src/service/model-system/managed-accounts-contract.js';
import { createModelRouteCoordinator } from '../../src/service/model-system/model-routing.js';
import { composeCronService } from '../../src/service/cron/composition.js';
import { createCronModelBindingPort } from '../../src/service/cron/model-binding.js';
import type { CronSessionCreationRequest } from '../../src/service/cron/contracts.js';

const disposers: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose();
});

async function temporaryDataDir(): Promise<string> {
  const dataDir = await mkdtemp(join(tmpdir(), 'cron-model-source-'));
  disposers.push(() => rm(dataDir, { recursive: true, force: true }));
  return dataDir;
}

function config() {
  return {
    dataDir: '/isolated-cron-model-source',
    defaultModel: 'minimax/MiniMax-M3',
    provider: {
      minimax: {
        name: 'MiniMax',
        options: {
          authMode: 'managed-login' as const,
          baseURL: 'https://agent.minimax.io/mavis/api/v1/llm/v1',
          apiKey: 'placeholder',
        },
        models: {
          'MiniMax-M3': {
            reasoning: true,
            thinking_config: { mode: 'switchable' as const, default_value: 'true' },
          },
          'MiniMax-M3.1': {
            reasoning: true,
            thinking_config: { mode: 'switchable' as const, default_value: 'true' },
          },
        },
      },
      custom_provider: {
        local: {
          name: 'Local',
          api: 'openai-completions' as const,
          options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'sk-local' },
          models: { localModel: {} },
        },
      },
    },
  };
}

function fakePort(snapshot: ManagedAccountsSnapshot): ManagedAccountsPort {
  let bindRound = 0;
  return {
    snapshot: async () => snapshot,
    bind: async (source, expectedRevision) => {
      if (expectedRevision !== undefined && expectedRevision !== snapshot.revision) {
        throw new ManagedAccountsPortError({
          code: 'ACTIVE_ACCOUNT_CHANGED',
          message: 'stale account revision',
          snapshot,
        });
      }
      const accountRef = source.kind === 'pinned' ? source.accountRef : snapshot.activeRef;
      const account = snapshot.accounts.find((entry) => entry.accountRef === accountRef);
      if (!account) {
        throw new ManagedAccountsPortError({
          code: 'ACCOUNT_UNAVAILABLE',
          message: 'account missing',
          ...(accountRef ? { accountRef } : {}),
          snapshot,
        });
      }
      if (account.status === 'reauth') {
        throw new ManagedAccountsPortError({
          code: 'REAUTH_REQUIRED',
          message: 'account needs reauth',
          accountRef: account.accountRef,
          snapshot,
        });
      }
      // Every bind produces a fresh authorization round; scheduled tasks store only the
      // fixed accountRef and treat each independent run as a new submission.
      bindRound += 1;
      return {
        accountRef: account.accountRef,
        authorizationRevision: `rev-${account.accountRef}-${bindRound}`,
      };
    },
    open: async (binding): Promise<BoundAuth> => ({
      binding,
      authContextGetter: () => undefined,
      authContextInvalidator: () => undefined,
    }),
  };
}

const FAR_FUTURE = Date.now() + 24 * 60 * 60 * 1000;

describe('scheduled task model source persistence and old task ambiguity', () => {
  it(
    'blocks unconfirmed legacy official tasks and persists fixed sources through edits and runs',
    async () => {
      const dataDir = await temporaryDataDir();
      const client = new DatabaseClient({ dataDir });
      disposers.push(() => client.close());
      await initializeDatabase({ database: client, dataDir });
      const scheduler = new Scheduler({ db: client.db });
      const createdRequests: CronSessionCreationRequest[] = [];
      const deliveredRunIds: string[] = [];
      const first = composeCronService({
        db: client.db,
        scheduler,
        modelSelection: { resolve: (model) => ({ kind: 'resolved', modelKey: model }) },
        sessionPorts: {
          sessionCreation: {
            create: async (request) => {
              createdRequests.push(request);
              return { sessionId: `session-${request.runId}` };
            },
          },
          delivery: {
            deliver: async (request) => {
              deliveredRunIds.push(request.runId);
              return { delivered: true };
            },
          },
        },
      });
      disposers.push(() => first.close());
      scheduler.start({ restorePersistedJobExecution: false });
      // Simulate an old host writing a definition before model sources existed.
      const legacy = await first.service.createDefinition({
        name: 'legacy official task',
        agentName: 'agent-one',
        schedule: { kind: 'once', runAtMs: FAR_FUTURE },
        prompt: 'legacy prompt',
        sessionTarget: { mode: 'new' },
        model: 'minimax/MiniMax-M3',
      });
      expect(legacy.modelSource).toBeUndefined();
      scheduler.stop();
      await first.close();
      disposers.pop();

      const snapshot: ManagedAccountsSnapshot = {
        revision: 7,
        activeRef: 'account-a',
        accounts: [
          { accountRef: 'account-a', displayName: 'Account A', status: 'ready' },
          { accountRef: 'account-b', displayName: 'Account B', status: 'ready' },
          { accountRef: 'account-c', displayName: 'Account C', status: 'reauth' },
        ],
      };
      const routing = createModelRouteCoordinator({
        config,
        managedAccounts: fakePort(snapshot),
      });
      const scheduler2 = new Scheduler({ db: client.db });
      disposers.push(() => scheduler2.stop());
      const second = composeCronService({
        db: client.db,
        scheduler: scheduler2,
        modelSelection: { resolve: (model) => ({ kind: 'resolved', modelKey: model }) },
        modelBinding: createCronModelBindingPort({ config, modelRouting: routing }),
        sessionPorts: {
          sessionCreation: {
            create: async (request) => {
              createdRequests.push(request);
              return { sessionId: `session-${request.runId}` };
            },
          },
          delivery: {
            deliver: async (request) => {
              deliveredRunIds.push(request.runId);
              return { delivered: true };
            },
          },
        },
      });
      disposers.push(() => second.close());
      scheduler2.start({ restorePersistedJobExecution: false });

      const listed = second.service.listDefinitions({});
      expect(listed.items).toHaveLength(1);
      expect(listed.items[0]?.modelSource).toBeUndefined();
      const oldRun = await second.executor.runManual({ cronId: legacy.cronId });
      expect(oldRun.status).toBe('failed');
      expect(oldRun.errorCode).toBe('MODEL_SOURCE_UNAVAILABLE');
      expect(createdRequests).toHaveLength(0);

      // Editing only the prompt must not silently confirm the legacy official source.
      const editedPrompt = await second.service.updateDefinition({
        cronId: legacy.cronId,
        prompt: 'edited legacy prompt',
      });
      expect(editedPrompt.modelSource).toBeUndefined();
      const stillBlocked = await second.executor.runManual({ cronId: legacy.cronId });
      expect(stillBlocked.status).toBe('failed');
      expect(stillBlocked.errorCode).toBe('MODEL_SOURCE_UNAVAILABLE');
      expect(createdRequests).toHaveLength(0);

      // Stale revision is rejected without changing the stored definition.
      await expect(
        second.service.updateDefinition({
          cronId: legacy.cronId,
          model: 'minimax/MiniMax-M3',
          modelSource: { kind: 'follow-active' },
          expectedAccountRevision: 6,
        }),
      ).rejects.toMatchObject({ code: 'ACTIVE_ACCOUNT_CHANGED' });
      expect(second.service.getDefinition(legacy.cronId)?.modelSource).toBeUndefined();

      // Explicit follow-active confirms and pins the account active at write time (A).
      const confirmed = await second.service.updateDefinition({
        cronId: legacy.cronId,
        model: 'minimax/MiniMax-M3',
        modelSource: { kind: 'follow-active' },
        expectedAccountRevision: 7,
      });
      expect(confirmed.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-a' });
      expect(second.service.getDefinition(legacy.cronId)?.modelSource).toEqual({
        kind: 'pinned',
        accountRef: 'account-a',
      });

      // Switching the active account to B after creation must not change the stored task source.
      snapshot.activeRef = 'account-b';
      snapshot.revision = 8;
      const runA = await second.executor.runManual({ cronId: legacy.cronId });
      expect(runA.status).toBe('delivered');
      expect(deliveredRunIds).toHaveLength(1);
      expect(createdRequests).toHaveLength(1);
      expect(createdRequests[0]?.modelSource).toEqual({
        kind: 'pinned',
        accountRef: 'account-a',
      });

      // A prompt edit on the confirmed task preserves its fixed source.
      const editedConfirmed = await second.service.updateDefinition({
        cronId: legacy.cronId,
        prompt: 'confirmed prompt edit',
        expectedAccountRevision: 8,
      });
      expect(editedConfirmed.modelSource).toEqual({
        kind: 'pinned',
        accountRef: 'account-a',
      });

      await expect(
        second.service.updateDefinition({
          cronId: legacy.cronId,
          prompt: 'stale edit',
          expectedAccountRevision: 7,
        }),
      ).rejects.toMatchObject({ code: 'ACTIVE_ACCOUNT_CHANGED' });

      // A local model cannot keep an official pin; switching without a source picks provider-owned.
      await expect(
        second.service.updateDefinition({
          cronId: legacy.cronId,
          model: 'custom_provider:local/localModel',
          modelSource: { kind: 'pinned', accountRef: 'account-b' },
        }),
      ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
      const local = await second.service.updateDefinition({
        cronId: legacy.cronId,
        model: 'custom_provider:local/localModel',
      });
      expect(local.modelSource).toEqual({ kind: 'provider-owned' });
      const localRun = await second.executor.runManual({ cronId: legacy.cronId });
      expect(localRun.status).toBe('delivered');
      expect(createdRequests[1]?.modelSource).toEqual({ kind: 'provider-owned' });

      // Returning to an official model without a source pins the currently active account (B).
      const officialAgain = await second.service.updateDefinition({
        cronId: legacy.cronId,
        model: 'minimax/MiniMax-M3',
      });
      expect(officialAgain.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-b' });

      // An explicit pin to a reauth account is rejected at write time.
      await expect(
        second.service.updateDefinition({
          cronId: legacy.cronId,
          modelSource: { kind: 'pinned', accountRef: 'account-c' },
        }),
      ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });

      // Explicit pin to A persists and executes on A even while B is active.
      const pinnedA = await second.service.updateDefinition({
        cronId: legacy.cronId,
        modelSource: { kind: 'pinned', accountRef: 'account-a' },
      });
      expect(pinnedA.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-a' });
      const runPinned = await second.executor.runManual({ cronId: legacy.cronId });
      expect(runPinned.status).toBe('delivered');
      expect(createdRequests[2]?.modelSource).toEqual({
        kind: 'pinned',
        accountRef: 'account-a',
      });
    },
    30_000,
  );
});
