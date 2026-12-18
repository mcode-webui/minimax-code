import { describe, expect, it, vi } from 'vitest';

import type { LocalRuntimeConfig, LocalModelProviderService } from './contracts.js';
import type {
  BoundAuth,
  ManagedAccountsPort,
  ManagedAccountsSnapshot,
} from './managed-accounts-contract.js';
import {
  ManagedAccountsPortError,
  SINGLE_ACCOUNT_HOST_REF,
} from './managed-accounts-contract.js';
import { createModelRouteCoordinator, ModelRouteError } from './model-routing.js';
import { createSubmissionModelResolver } from './acceptance.js';
import { readAccountBinding } from './account-binding.js';
import { createQueuedModelIdentityValidator } from '../turn-system/queued-model-identity.js';
import { ModelProviderApplication } from '../../application/session/model-provider-application.js';
import { toUserModelSelection } from '../../application/conversation/model-selection.js';
import { toQueuedMessageItemView, toQueueModelOverride } from '../../application/queue/wire.js';
import {
  agentHostModelFromQueue,
  queueModelFromAgentHost,
} from '../turn-system/agent-host/preparation/contracts.js';
import type {
  ModelProviderSessionView,
} from '../../application/session/model-provider-contracts.js';
import type { ModelSource } from './model-source.js';

function addModelSourceToModelSelection<T extends object>(
  selection: T,
  modelSource: ModelSource,
  expectedAccountRevision?: number,
): T {
  return {
    ...selection,
    modelSource,
    ...(expectedAccountRevision !== undefined ? { expectedAccountRevision } : {}),
  };
}

function config(overrides: Partial<LocalRuntimeConfig> = {}): LocalRuntimeConfig {
  return {
    dataDir: '/isolated-model-routing',
    defaultModel: 'minimax/MiniMax-M3',
    provider: {
      minimax: {
        name: 'MiniMax',
        options: {
          authMode: 'managed-login',
          baseURL: 'https://agent.minimax.io/mavis/api/v1/llm/v1',
          apiKey: 'placeholder',
        },
        models: { 'MiniMax-M3': {}, 'MiniMax-M3.1': {} },
      },
    },
    custom_provider: {
      local: {
        name: 'Local',
        api: 'openai-completions',
        options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'sk-local' },
        models: { localModel: {} },
      },
    },
    ...overrides,
  };
}

function fakePort(snapshot: ManagedAccountsSnapshot) {
  const tokens = new Map<string, { token: string; epoch: string }>();
  let invalidated: Array<{ rejected?: string; epoch?: string }> = [];
  const port: ManagedAccountsPort = {
    snapshot: vi.fn(async () => snapshot),
    bind: vi.fn(async (source, expectedRevision) => {
      if (expectedRevision !== undefined && expectedRevision !== snapshot.revision) {
        throw new ManagedAccountsPortError({
          code: 'ACTIVE_ACCOUNT_CHANGED',
          message: 'stale account revision',
          snapshot,
        });
      }
      if (source.kind === 'follow-active') {
        const active = snapshot.accounts.find((account) => account.accountRef === snapshot.activeRef);
        if (!active) {
          throw new ManagedAccountsPortError({
            code: 'ACCOUNT_UNAVAILABLE',
            message: 'no active account',
            snapshot,
          });
        }
        if (active.status !== 'ready') {
          throw new ManagedAccountsPortError({
            code: active.status === 'reauth' ? 'REAUTH_REQUIRED' : 'IDENTITY_UNVERIFIED',
            message: 'active account is not ready',
            accountRef: active.accountRef,
            snapshot,
          });
        }
        return { accountRef: active.accountRef, authorizationRevision: `rev-${active.accountRef}-1` };
      }
      const account = snapshot.accounts.find((entry) => entry.accountRef === source.accountRef);
      if (!account) {
        throw new ManagedAccountsPortError({
          code: 'ACCOUNT_UNAVAILABLE',
          message: 'account missing',
          accountRef: source.accountRef,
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
      if (account.status === 'unverified') {
        throw new ManagedAccountsPortError({
          code: 'IDENTITY_UNVERIFIED',
          message: 'identity unverified',
          accountRef: account.accountRef,
          snapshot,
        });
      }
      return { accountRef: account.accountRef, authorizationRevision: `rev-${account.accountRef}-1` };
    }),
    open: vi.fn(async (binding): Promise<BoundAuth> => {
      const current = tokens.get(binding.accountRef) ?? {
        token: `token-${binding.accountRef}`,
        epoch: `epoch-${binding.accountRef}`,
      };
      tokens.set(binding.accountRef, current);
      return {
        binding,
        authContextGetter: () => ({
          accessToken: tokens.get(binding.accountRef)?.token,
          loginEpoch: tokens.get(binding.accountRef)?.epoch,
          realUserID: `uid-${binding.accountRef}`,
        }),
        authContextInvalidator: async (rejected, epoch) => {
          invalidated.push({ rejected, epoch });
          const entry = tokens.get(binding.accountRef);
          if (entry) entry.token = `${entry.token}-refreshed`;
        },
      };
    }),
  };
  return { port, tokens, invalidated: () => invalidated };
}

const SNAPSHOT: ManagedAccountsSnapshot = {
  revision: 7,
  activeRef: 'account-a',
  accounts: [
    { accountRef: 'account-a', displayName: 'Account A', status: 'ready' },
    { accountRef: 'account-b', displayName: 'Account B', status: 'ready' },
    { accountRef: 'account-c', displayName: 'Account C', status: 'reauth' },
  ],
};

describe('ModelRouteCoordinator', () => {
  it('lets single-account hosts follow the global login but never resolves a pinned source to it', async () => {
    const globalGetter = vi.fn(() => ({
      accessToken: 'cli-token',
      loginEpoch: 'cli-epoch',
      realUserID: 'cli-user',
    }));
    const routing = createModelRouteCoordinator({
      config: () => config(),
      authContextGetter: globalGetter,
    });
    const follow = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'follow-active' },
    });
    expect(follow.executionRoute).toEqual({
      kind: 'managed',
      principal: {
        accountRef: SINGLE_ACCOUNT_HOST_REF,
        authorizationRevision: 'host-single-authorization',
      },
    });
    const stale = routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'follow-active' },
      expectedAccountRevision: 1,
    });
    await expect(stale).rejects.toMatchObject({
      code: 'ACTIVE_ACCOUNT_CHANGED',
      status: 409,
    });
    await expect(
      routing.resolveSelection({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE', status: 400 });
    const opened = await routing.open(follow.executionRoute);
    expect(opened?.authContextGetter()).toMatchObject({ accessToken: 'cli-token' });
    expect(globalGetter).toHaveBeenCalled();
    expect(await routing.accountSnapshot()).toBeUndefined();
  });

  it('binds follow-active and pinned sources to the account catalog and validates revisions', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    expect(routing.hasManagedAccountsHost).toBe(true);
    const follow = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'follow-active' },
      expectedAccountRevision: 7,
    });
    expect(follow).toEqual({
      modelSource: { kind: 'follow-active' },
      executionRoute: {
        kind: 'managed',
        principal: {
          accountRef: 'account-a',
          authorizationRevision: 'rev-account-a-1',
        },
      },
    });
    const pinned = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    expect(pinned.executionRoute).toMatchObject({
      kind: 'managed',
      principal: { accountRef: 'account-b' },
    });
    await expect(
      routing.resolveSelection({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
        expectedAccountRevision: 6,
      }),
    ).rejects.toMatchObject({
      code: 'ACTIVE_ACCOUNT_CHANGED',
      snapshot: SNAPSHOT,
    });
    await expect(
      routing.resolveSelection({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-c' },
      }),
    ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    await expect(
      routing.resolveSelection({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        modelSource: { kind: 'provider-owned' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
    await expect(
      routing.resolveSelection({
        providerId: 'custom_provider:local',
        modelId: 'localModel',
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
  });

  it('opens the same authorization round and rejects a mismatched open', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const resolved = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    const opened = await routing.open(resolved.executionRoute);
    expect(opened?.binding).toEqual({
      accountRef: 'account-b',
      authorizationRevision: 'rev-account-b-1',
    });
    expect(opened?.authContextGetter()).toMatchObject({
      accessToken: 'token-account-b',
      loginEpoch: 'epoch-account-b',
    });
    const mismatched: ManagedAccountsPort = {
      snapshot: fake.port.snapshot,
      bind: fake.port.bind,
      open: async (binding) => ({
        binding: { ...binding, authorizationRevision: 'new-round' },
        authContextGetter: () => undefined,
        authContextInvalidator: () => undefined,
      }),
    };
    const other = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: mismatched,
    });
    await expect(other.open(resolved.executionRoute)).rejects.toMatchObject({
      code: 'AUTHORIZATION_CHANGED',
      status: 409,
    });
  });

  it('rejects a provider-owned route after its endpoint changes and tracks provider revision without keys', async () => {
    let current = config();
    const routing = createModelRouteCoordinator({ config: () => current });
    const resolved = await routing.resolveSelection({
      providerId: 'custom_provider:local',
      modelId: 'localModel',
    });
    expect(resolved.modelSource).toEqual({ kind: 'provider-owned' });
    expect(resolved.executionRoute.kind).toBe('provider-owned');
    routing.verifyAcceptedRoute({
      route: resolved.executionRoute,
      providerId: 'custom_provider:local',
      modelId: 'localModel',
    });
    const sameWithDifferentKey = config();
    sameWithDifferentKey.custom_provider!.local!.options!.apiKey = 'sk-other-key';
    current = sameWithDifferentKey;
    // Key rotation alone is not a route change.
    routing.verifyAcceptedRoute({
      route: resolved.executionRoute,
      providerId: 'custom_provider:local',
      modelId: 'localModel',
    });
    const moved = config();
    moved.custom_provider!.local!.options!.baseURL = 'http://127.0.0.1:10/v1';
    current = moved;
    expect(() =>
      routing.verifyAcceptedRoute({
        route: resolved.executionRoute,
        providerId: 'custom_provider:local',
        modelId: 'localModel',
      }),
    ).toThrow(ModelRouteError);
  });

  it('rejects an accepted official route after the channel switches to API key', () => {
    let current = config();
    const routing = createModelRouteCoordinator({ config: () => current });
    const route = {
      kind: 'managed' as const,
      principal: { accountRef: 'account-a', authorizationRevision: 'rev-1' },
    };
    current = config({ minimaxModelSource: 'minimax_api_key' });
    expect(() =>
      routing.verifyAcceptedRoute({ route, providerId: 'minimax', modelId: 'MiniMax-M3' }),
    ).toThrow(expect.objectContaining({ code: 'MODEL_SOURCE_UNAVAILABLE' }));
  });
});

describe('submission acceptance binding', () => {
  it('binds explicit pinned selections and session follow-active snapshots before execution', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const resolve = createSubmissionModelResolver({
      routing,
      config: () => config(),
      readSession: async (sessionId) =>
        sessionId === 'session-a'
          ? {
              effectiveModel: 'minimax/MiniMax-M3',
              modelSource: { kind: 'follow-active' },
            }
          : undefined,
    });
    const explicit = await resolve({
      sessionId: 'session-a',
      provenance: {},
      input: {
        text: 'hello',
        model: addModelSourceToModelSelection(
          { providerId: 'minimax', modelId: 'MiniMax-M3' },
          { kind: 'pinned', accountRef: 'account-b' },
        ),
      },
    });
    expect(readAccountBinding(explicit.model)).toMatchObject({
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
      executionRoute: {
        kind: 'managed',
        principal: { accountRef: 'account-b' },
      },
    });

    const follow = await resolve({
      sessionId: 'session-a',
      provenance: {},
      input: { text: 'next' },
    });
    expect(follow.model).toMatchObject({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
    });
    expect(readAccountBinding(follow.model)).toMatchObject({
      modelSource: { kind: 'follow-active' },
      executionRoute: {
        kind: 'managed',
        principal: { accountRef: 'account-a' },
      },
    });
  });

  it('binds follow-active submissions to the currently active account at acceptance', async () => {
    const snapshot: ManagedAccountsSnapshot = {
      ...SNAPSHOT,
      revision: 8,
      activeRef: 'account-b',
    };
    const fake = fakePort(snapshot);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const resolve = createSubmissionModelResolver({
      routing,
      config: () => config(),
      readSession: async () => ({
        effectiveModel: 'minimax/MiniMax-M3',
        modelSource: { kind: 'follow-active' },
      }),
    });
    const switched = await resolve({
      sessionId: 'session-a',
      provenance: {},
      input: { text: 'after switch' },
    });
    expect(readAccountBinding(switched.model)?.executionRoute).toMatchObject({
      kind: 'managed',
      principal: { accountRef: 'account-b' },
    });
  });

  it('rejects stale expected revisions at acceptance with the structured code', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const resolve = createSubmissionModelResolver({
      routing,
      config: () => config(),
      readSession: async () => ({
        effectiveModel: 'minimax/MiniMax-M3',
        modelSource: { kind: 'follow-active' },
      }),
    });
    await expect(
      resolve({
        sessionId: 'session-a',
        provenance: {},
        input: {
          text: 'stale',
          model: addModelSourceToModelSelection(
            { providerId: 'minimax', modelId: 'MiniMax-M3' },
            { kind: 'follow-active' },
            6,
          ),
        },
      }),
    ).rejects.toMatchObject({
      code: 'ACTIVE_ACCOUNT_CHANGED',
      status: 409,
      snapshot: SNAPSHOT,
    });
  });
});

describe('ModelProviderApplication account catalog and selection', () => {
  function createApplication(snapshot = SNAPSHOT) {
    const fake = fakePort(snapshot);
    const sessions = new Map<string, ModelProviderSessionView>([
      [
        'session-a',
        {
          sessionKind: 'conversation',
          effectiveModel: 'minimax/MiniMax-M3',
          modelSource: { kind: 'follow-active' },
        },
      ],
    ]);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const setDefaultModel = vi.fn(async () => undefined);
    const application = new ModelProviderApplication({
      config: () => config(),
      providers: {
        loadCacheData: () => undefined,
        assertModelSelectable: () => undefined,
      } as unknown as LocalModelProviderService,
      sessions: {
        get: async (sessionId) => sessions.get(sessionId),
        update: async (sessionId, fields) => {
          const current = sessions.get(sessionId);
          if (!current) throw new Error('missing session');
          sessions.set(sessionId, { ...current, ...fields });
        },
        updateAdvisor: async () => undefined,
      },
      setDefaultModel,
      setDefaultAdvisor: async () => undefined,
      modelRouting: routing,
    });
    return { application, sessions, fake, setDefaultModel };
  }

  it('lists follow-active, per-account pinned, and provider-owned rows with distinct identity', async () => {
    const { application } = createApplication();
    const rows = await application.list();
    const official = rows.filter((row) => row.providerId === 'minimax');
    expect(official.map((row) => row.modelSource)).toEqual([
      { kind: 'follow-active' },
      { kind: 'pinned', accountRef: 'account-a' },
      { kind: 'pinned', accountRef: 'account-b' },
      { kind: 'pinned', accountRef: 'account-c' },
      { kind: 'follow-active' },
      { kind: 'pinned', accountRef: 'account-a' },
      { kind: 'pinned', accountRef: 'account-b' },
      { kind: 'pinned', accountRef: 'account-c' },
    ]);
    expect(official[0]).toMatchObject({
      modelId: 'MiniMax-M3',
      selected: true,
      modelSource: { kind: 'follow-active' },
      accountLabel: 'Account A',
      resolvedAccountRef: 'account-a',
      availability: 'candidate',
    });
    expect(official[0]?.available).toBeUndefined();
    expect(official[1]).toMatchObject({
      modelSource: { kind: 'pinned', accountRef: 'account-a' },
      accountLabel: 'Account A',
      availability: 'candidate',
    });
    expect(official[1]?.available).toBeUndefined();
    expect(official[2]).toMatchObject({
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
      accountLabel: 'Account B',
      availability: 'candidate',
    });
    expect(official[3]).toMatchObject({
      modelSource: { kind: 'pinned', accountRef: 'account-c' },
      accountLabel: 'Account C',
      availability: 'unavailable',
      available: false,
    });
    const selected = official.find((row) => row.selected);
    expect(selected).toMatchObject({
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'follow-active' },
      accountLabel: 'Account A',
    });
    const local = rows.filter((row) => row.providerId === 'custom_provider:local');
    expect(local).toHaveLength(1);
    expect(local[0]).toMatchObject({
      modelId: 'localModel',
      modelSource: { kind: 'provider-owned' },
      availability: 'available',
      available: true,
    });
    expect(local[0]?.resolvedAccountRef).toBeUndefined();
    expect(local[0]?.accountLabel).toBeUndefined();
  });

  it('persists pinned source in the session, keeps it on parameter edits, and resets it on model changes', async () => {
    const { application, sessions } = createApplication();
    await application.select({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      sessionId: 'session-a',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    expect(sessions.get('session-a')).toMatchObject({
      effectiveModel: 'minimax/MiniMax-M3',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    const rows = await application.list({ sessionId: 'session-a' });
    const selectedRows = rows.filter((row) => row.selected);
    expect(selectedRows).toHaveLength(1);
    expect(selectedRows[0]).toMatchObject({
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });

    // Parameter update on the same model keeps the pinned source.
    await application.select({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      sessionId: 'session-a',
    });
    expect(sessions.get('session-a')?.modelSource).toEqual({
      kind: 'pinned',
      accountRef: 'account-b',
    });

    // Selecting a local provider model stores provider-owned and never leaks the pin.
    await application.select({
      providerId: 'custom_provider:local',
      modelId: 'localModel',
      sessionId: 'session-a',
    });
    expect(sessions.get('session-a')).toMatchObject({
      effectiveModel: 'custom_provider:local/localModel',
      modelSource: { kind: 'provider-owned' },
    });

    // A different official model with no source defaults to follow-active.
    await application.select({
      providerId: 'minimax',
      modelId: 'MiniMax-M3.1',
      sessionId: 'session-a',
    });
    expect(sessions.get('session-a')?.modelSource).toEqual({ kind: 'follow-active' });
  });

  it('rejects pinned global defaults and stale writes', async () => {
    const { application, setDefaultModel } = createApplication();
    await expect(
      application.select({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE', status: 400 });
    expect(setDefaultModel).not.toHaveBeenCalled();
    await expect(
      application.select({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        sessionId: 'session-a',
        modelSource: { kind: 'follow-active' },
        expectedAccountRevision: 3,
      }),
    ).rejects.toMatchObject({
      code: 'ACTIVE_ACCOUNT_CHANGED',
      snapshot: SNAPSHOT,
    });
  });

  it('marks a removed pinned account row unavailable while keeping the selection visible', async () => {
    const { application } = createApplication();
    await application.select({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      sessionId: 'session-a',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    const rows = await application.list({ sessionId: 'session-a' });
    const selectedRows = rows.filter((row) => row.selected);
    expect(selectedRows).toHaveLength(1);
    expect(selectedRows[0]).toMatchObject({
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
      resolvedAccountRef: 'account-b',
      availability: 'candidate',
    });
    expect(selectedRows[0]?.available).toBeUndefined();
  });
});


describe('queue admission carries the accepted account binding', () => {
  it('round-trips wire intent through acceptance, queue override, and AgentHost restore', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const resolve = createSubmissionModelResolver({
      routing,
      config: () => config(),
      readSession: async () => ({
        effectiveModel: 'minimax/MiniMax-M3',
        modelSource: { kind: 'follow-active' },
      }),
    });
    const wireSelection = addModelSourceToModelSelection(
      { providerId: 'minimax', modelId: 'MiniMax-M3' },
      { kind: 'pinned', accountRef: 'account-b' },
      7,
    );
    const fromWireQueueOverride = toQueueModelOverride(wireSelection as never);
    expect(fromWireQueueOverride).toMatchObject({
      provider_id: 'minimax',
      model_id: 'MiniMax-M3',
      accountModelSource: { kind: 'pinned', accountRef: 'account-b' },
      expectedAccountRevision: 7,
    });

    const harnessModel = toUserModelSelection(wireSelection as never);
    expect(harnessModel).toMatchObject({ providerId: 'minimax', modelId: 'MiniMax-M3' });
    const accepted = await resolve({
      sessionId: 'session-a',
      provenance: { source: 'api' },
      input: { text: 'queued', model: harnessModel },
    });
    const override = queueModelFromAgentHost(accepted.model);
    expect(override).toMatchObject({
      provider_id: 'minimax',
      model_id: 'MiniMax-M3',
      accountModelSource: { kind: 'pinned', accountRef: 'account-b' },
      accountExecutionRoute: {
        kind: 'managed',
        principal: { accountRef: 'account-b', authorizationRevision: 'rev-account-b-1' },
      },
    });
    const restored = agentHostModelFromQueue(override);
    expect(readAccountBinding(restored)).toEqual({
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
      executionRoute: {
        kind: 'managed',
        principal: { accountRef: 'account-b', authorizationRevision: 'rev-account-b-1' },
      },
    });
  });
});


describe('auxiliary model binding for provider-owned parents and sessions', () => {
  it('rejects an unspecified official auxiliary call under a provider-owned turn scope', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const local = await routing.resolveSelection({
      providerId: 'custom_provider:local',
      modelId: 'localModel',
    });
    routing.registerTurnScope('turn-local', {
      route: local.executionRoute,
      modelSource: local.modelSource,
      scope: {
        authContextGetter: () => undefined,
        authContextInvalidator: () => undefined,
      },
    });
    await expect(
      routing.authForExecution({
        sessionId: 'session-local',
        turnId: 'turn-local',
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE', status: 409 });
    // Local auxiliary calls still resolve without an account.
    await expect(
      routing.authForExecution({
        sessionId: 'session-local',
        turnId: 'turn-local',
        providerId: 'custom_provider:local',
        modelId: 'localModel',
      }),
    ).resolves.toMatchObject({
      modelSource: { kind: 'provider-owned' },
      executionRoute: { kind: 'provider-owned' },
    });
    // A provider-owned active session route also blocks an unspecified official auxiliary call.
    const release = routing.registerActiveRoute('session-active-local', local.executionRoute);
    await expect(
      routing.authForExecution({
        sessionId: 'session-active-local',
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
    release();
    release();
  });

  it('rejects session-derived official calls for a provider-owned or legacy local session', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
      readSession: async (sessionId) =>
        sessionId === 'session-local-source'
          ? {
              effectiveModel: 'custom_provider:local/localModel',
              modelSource: { kind: 'provider-owned' },
            }
          : sessionId === 'session-local-legacy'
            ? { effectiveModel: 'custom_provider:local/localModel' }
            : sessionId === 'session-pinned'
              ? {
                  effectiveModel: 'minimax/MiniMax-M3',
                  modelSource: { kind: 'pinned', accountRef: 'account-b' },
                }
              : undefined,
    });
    for (const sessionId of ['session-local-source', 'session-local-legacy']) {
      await expect(
        routing.authForExecution({
          sessionId,
          providerId: 'minimax',
          modelId: 'MiniMax-M3.1',
        }),
      ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE', status: 409 });
    }
    // A pinned session inherits its pinned account even for a different official auxiliary model.
    const pinned = await routing.authForExecution({
      sessionId: 'session-pinned',
      providerId: 'minimax',
      modelId: 'MiniMax-M3.1',
    });
    expect(pinned.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-b' });
    expect(pinned.executionRoute).toMatchObject({
      kind: 'managed',
      principal: { accountRef: 'account-b' },
    });
    expect(pinned.bound?.authContextGetter()).toMatchObject({
      accessToken: 'token-account-b',
    });
    expect(fake.port.bind).toHaveBeenCalledWith(
      { kind: 'pinned', accountRef: 'account-b' },
      undefined,
    );
  });

  it('inherits a managed turn scope across official auxiliary models', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const pinned = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    const bound = await routing.open(pinned.executionRoute);
    routing.registerTurnScope('turn-pinned', {
      route: pinned.executionRoute,
      modelSource: pinned.modelSource,
      ...(bound ? { bound } : {}),
      scope: {
        authContextGetter: bound?.authContextGetter ?? (() => undefined),
        authContextInvalidator: bound?.authContextInvalidator ?? (() => undefined),
      },
    });
    const derived = await routing.authForExecution({
      sessionId: 'session-pinned',
      turnId: 'turn-pinned',
      providerId: 'minimax',
      modelId: 'MiniMax-M3.1',
    });
    expect(derived.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-b' });
    expect(derived.bound?.binding).toEqual({
      accountRef: 'account-b',
      authorizationRevision: 'rev-account-b-1',
    });
  });
});

describe('queued legacy items without confirmed execution identity', () => {
  it('rejects unbound official queue rows on managed hosts while allowing trusted inheritance and local models', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const validate = createQueuedModelIdentityValidator({
      routing,
      config: () => config(),
      readSession: async (sessionId) =>
        sessionId === 'session-pinned'
          ? {
              effectiveModel: 'minimax/MiniMax-M3',
              modelSource: { kind: 'pinned', accountRef: 'account-b' },
            }
          : sessionId === 'session-legacy'
            ? { effectiveModel: 'minimax/MiniMax-M3' }
            : sessionId === 'session-local'
              ? { effectiveModel: 'custom_provider:local/localModel' }
              : undefined,
    });
    const claim = (sessionId: string, model?: Record<string, unknown>) =>
      ({
        sessionId,
        claimId: 'claim-1',
        item: {
          sessionId,
          itemId: 'item-1',
          agentName: 'mavis',
          source: 'api',
          status: 'claimed',
          message: { content: 'hello', attachments: [] },
          createdAt: 1,
          ...(model ? { model } : {}),
        },
      }) as never;

    await expect(validate(claim('session-legacy'))).resolves.toBe(
      'policy:model-source-unconfirmed',
    );
    await expect(
      validate(
        claim('session-legacy', {
          provider_id: 'minimax',
          model_id: 'MiniMax-M3',
        }),
      ),
    ).resolves.toBe('policy:model-source-unconfirmed');
    await expect(
      validate(
        claim('session-legacy', {
          provider_id: 'minimax',
          model_id: 'MiniMax-M3',
          accountModelSource: { kind: 'follow-active' },
        }),
      ),
    ).resolves.toBe('policy:model-source-unconfirmed');
    await expect(validate(claim('session-pinned'))).resolves.toBeUndefined();
    await expect(validate(claim('session-local'))).resolves.toBeUndefined();
    await expect(
      validate(claim('session-legacy', { provider_id: 'custom_provider:local', model_id: 'localModel' })),
    ).resolves.toBeUndefined();
    await expect(
      validate(
        claim('session-pinned', {
          provider_id: 'minimax',
          model_id: 'MiniMax-M3',
          accountModelSource: { kind: 'pinned', accountRef: 'account-b' },
          accountExecutionRoute: {
            kind: 'managed',
            principal: { accountRef: 'account-b', authorizationRevision: 'rev-b-1' },
          },
        }),
      ),
    ).resolves.toBeUndefined();
    // Single-account hosts keep legacy queue behavior unchanged.
    const single = createQueuedModelIdentityValidator({
      routing: createModelRouteCoordinator({ config: () => config() }),
      config: () => config(),
      readSession: async () => ({ effectiveModel: 'minimax/MiniMax-M3' }),
    });
    await expect(single(claim('session-legacy'))).resolves.toBeUndefined();
  });
});

describe('official catalog isolation on a multi-account host', () => {
  it('marks unavailable account rows from snapshot status and never runs the shared-config refresh', async () => {
    const snapshot: ManagedAccountsSnapshot = {
      revision: 3,
      activeRef: 'account-a',
      accounts: [
        { accountRef: 'account-a', displayName: 'Account A', status: 'ready' },
        { accountRef: 'account-b', displayName: 'Account B', status: 'reauth' },
        { accountRef: 'account-c', displayName: 'Account C', status: 'unverified' },
      ],
    };
    const fake = fakePort(snapshot);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const refreshOfficialModels = vi.fn(async () => undefined);
    const readConfig = vi.fn(() => config());
    const application = new ModelProviderApplication({
      config: readConfig,
      providers: {
        loadCacheData: () => ({
          version: 3,
          provider_status: {},
          model_status: {
            'minimax/MiniMax-M3': { state: 'available', last_tested_at: 1 },
          },
        }),
        assertModelSelectable: () => undefined,
      } as unknown as LocalModelProviderService,
      sessions: {
        get: async () => undefined,
        update: async () => undefined,
        updateAdvisor: async () => undefined,
      },
      setDefaultModel: async () => undefined,
      setDefaultAdvisor: async () => undefined,
      refreshOfficialModels,
      modelRouting: routing,
    });
    const rows = await application.list();
    expect(refreshOfficialModels).not.toHaveBeenCalled();
    const official = rows.filter((row) => row.providerId === 'minimax');
    expect(official).toHaveLength(6); // 2 models x (follow-active + pinned A + pinned B reauth); unverified C hidden
    expect(official.slice(0, 3).map((row) => row.modelSource)).toEqual([
      { kind: 'follow-active' },
      { kind: 'pinned', accountRef: 'account-a' },
      { kind: 'pinned', accountRef: 'account-b' },
    ]);
    expect(official[0]).toMatchObject({ availability: 'candidate', accountLabel: 'Account A' });
    expect(official[0]?.available).toBeUndefined();
    expect(official[1]).toMatchObject({ availability: 'candidate', accountLabel: 'Account A' });
    expect(official[1]?.available).toBeUndefined();
    expect(official[2]).toMatchObject({
      availability: 'unavailable',
      available: false,
      accountLabel: 'Account B',
    });
    // Shared provider/model probe status is not copied onto account-scoped official rows.
    expect(official.every((row) => row.status === undefined)).toBe(true);
    // Shared config object is read, never mutated by listing.
    expect(readConfig()).toEqual(config());
  });

  it('keeps local rows available and marks official rows unavailable when the account snapshot fails', async () => {
    const port: ManagedAccountsPort = {
      snapshot: async () => {
        throw new Error('directory offline');
      },
      bind: async () => {
        throw new Error('unused');
      },
      open: async () => {
        throw new Error('unused');
      },
    };
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: port,
    });
    const application = new ModelProviderApplication({
      config: () => config(),
      providers: {
        loadCacheData: () => undefined,
        assertModelSelectable: () => undefined,
      } as unknown as LocalModelProviderService,
      sessions: {
        get: async () => undefined,
        update: async () => undefined,
        updateAdvisor: async () => undefined,
      },
      setDefaultModel: async () => undefined,
      setDefaultAdvisor: async () => undefined,
      modelRouting: routing,
    });
    const rows = await application.list();
    const officialRows = rows.filter((row) => row.providerId === 'minimax');
    expect(officialRows.length).toBeGreaterThan(0);
    expect(
      officialRows.every(
        (row) => row.available === false && row.availability === 'unavailable',
      ),
    ).toBe(true);
    const localRows = rows.filter((row) => row.providerId === 'custom_provider:local');
    expect(localRows).toHaveLength(1);
    expect(localRows[0]).toMatchObject({
      modelSource: { kind: 'provider-owned' },
      availability: 'available',
      available: true,
    });
  });
});


describe('concurrent acceptance during an active-account switch', () => {
  it('keeps each bind on the account observed when it was accepted and opens that same round', async () => {
    let activeRef = 'account-a';
    let bindCalls = 0;
    let markFirstStarted!: () => void;
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const port: ManagedAccountsPort = {
      snapshot: async () => ({
        revision: activeRef === 'account-a' ? 1 : 2,
        activeRef,
        accounts: [
          { accountRef: 'account-a', displayName: 'A', status: 'ready' },
          { accountRef: 'account-b', displayName: 'B', status: 'ready' },
        ],
      }),
      bind: async (source) => {
        bindCalls += 1;
        const captured = source.kind === 'pinned' ? source.accountRef : activeRef;
        if (bindCalls === 1) {
          markFirstStarted();
          await firstGate;
        }
        return { accountRef: captured, authorizationRevision: `rev-${captured}-1` };
      },
      open: async (binding) => ({
        binding,
        authContextGetter: () => ({
          accessToken: `token-${binding.accountRef}`,
          loginEpoch: `epoch-${binding.accountRef}`,
          realUserID: `uid-${binding.accountRef}`,
        }),
        authContextInvalidator: () => undefined,
      }),
    };
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: port,
    });
    const first = routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'follow-active' },
      expectedAccountRevision: 1,
    });
    await firstStarted;
    // The active account switches while the first acceptance is still in its bind.
    activeRef = 'account-b';
    const second = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'follow-active' },
      expectedAccountRevision: 2,
    });
    expect(second.executionRoute).toMatchObject({
      kind: 'managed',
      principal: { accountRef: 'account-b' },
    });
    releaseFirst();
    const accepted = await first;
    expect(accepted.executionRoute).toMatchObject({
      kind: 'managed',
      principal: { accountRef: 'account-a' },
    });
    const opened = await routing.open(accepted.executionRoute);
    expect(opened?.authContextGetter()).toMatchObject({ accessToken: 'token-account-a' });
  });
});


describe('client-supplied execution routes and queue projection', () => {
  it('ignores a forged accountBinding supplied on submission and resolves from server intent', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const resolve = createSubmissionModelResolver({
      routing,
      config: () => config(),
      readSession: async () => ({
        effectiveModel: 'minimax/MiniMax-M3',
        modelSource: { kind: 'follow-active' },
      }),
    });
    const forged = {
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      accountBinding: {
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
        executionRoute: {
          kind: 'managed',
          principal: { accountRef: 'account-b', authorizationRevision: 'rev-account-b-1' },
        },
      },
    };
    const accepted = await resolve({
      sessionId: 'session-a',
      provenance: {},
      input: { text: 'forged', model: forged as never },
    });
    // Active account A wins because the caller's binding was stripped and ignored.
    expect(readAccountBinding(accepted.model)).toMatchObject({
      modelSource: { kind: 'follow-active' },
      executionRoute: {
        kind: 'managed',
        principal: { accountRef: 'account-a', authorizationRevision: 'rev-account-a-1' },
      },
    });
    // On a single-account host the same forged binding is replaced by the
    // server-resolved follow-active route rather than being trusted.
    const single = createSubmissionModelResolver({
      routing: createModelRouteCoordinator({ config: () => config() }),
      config: () => config(),
      readSession: async () => ({
        effectiveModel: 'custom_provider:local/localModel',
        modelSource: { kind: 'provider-owned' },
      }),
    });
    const singleAccepted = await single({
      sessionId: 'session-local',
      provenance: {},
      input: { text: 'forged-local', model: forged as never },
    });
    expect(readAccountBinding(singleAccepted.model)).toMatchObject({
      modelSource: { kind: 'follow-active' },
    });
    // A model carrying only a forged binding without provider/model is
    // resolved from the session source (provider-owned here), not passed through.
    const stripped = await single({
      sessionId: 'session-local',
      provenance: {},
      input: {
        text: 'forged-only',
        model: { accountBinding: forged.accountBinding } as never,
      },
    });
    expect(readAccountBinding(stripped.model)?.modelSource).toEqual({
      kind: 'provider-owned',
    });
  });

  it('projects the accepted source and resolved account ref without exposing the revision', () => {
    const view = toQueuedMessageItemView({
      itemId: 'item-1',
      sessionId: 'session-a',
      status: 'queued',
      source: 'api',
      message: { content: 'queued', attachments: [] },
      createdAt: 1,
      model: {
        provider_id: 'minimax',
        model_id: 'MiniMax-M3',
        accountModelSource: { kind: 'pinned', accountRef: 'account-b' },
        accountExecutionRoute: {
          kind: 'managed',
          principal: { accountRef: 'account-b', authorizationRevision: 'rev-account-b-1' },
        },
      },
    } as never);
    expect(view.modelInfo).toMatchObject({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
      resolvedAccountRef: 'account-b',
    });
    expect(JSON.stringify(view)).not.toContain('rev-account-b-1');
    // Older rows without a persisted source keep no projected account metadata.
    const legacy = toQueuedMessageItemView({
      itemId: 'item-2',
      sessionId: 'session-a',
      status: 'queued',
      source: 'api',
      message: { content: 'legacy', attachments: [] },
      createdAt: 1,
      model: { provider_id: 'minimax', model_id: 'MiniMax-M3' },
    } as never);
    expect(legacy.modelInfo).toEqual({ providerId: 'minimax', modelId: 'MiniMax-M3' });
  });
});


describe('active route scopes release independently', () => {
  it('keeps earlier concurrent same-session routes active and removes only the released scope', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const routeA = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'pinned', accountRef: 'account-a' },
    });
    const routeB = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    const releaseA = routing.registerActiveRoute('session-concurrent', routeA.executionRoute);
    const releaseB = routing.registerActiveRoute('session-concurrent', routeB.executionRoute);
    expect(routing.activeRoute('session-concurrent')).toEqual(routeB.executionRoute);
    // Releasing the newest scope restores the still-running earlier scope.
    releaseB();
    expect(routing.activeRoute('session-concurrent')).toEqual(routeA.executionRoute);
    // Out-of-order release never removes another scope's route.
    const releaseA2 = routing.registerActiveRoute('session-concurrent', routeA.executionRoute);
    releaseA();
    expect(routing.activeRoute('session-concurrent')).toEqual(routeA.executionRoute);
    releaseA2();
    expect(routing.activeRoute('session-concurrent')).toBeUndefined();
    // Double release stays idempotent.
    releaseA2();
    releaseB();
    expect(routing.activeRoute('session-concurrent')).toBeUndefined();
  });
});

describe('saved model channel incompatibility', () => {
  it('rejects an incompatible saved source for the same model instead of silently switching channels', async () => {
    const fake = fakePort(SNAPSHOT);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    await expect(
      routing.resolveSelection({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        previousSource: { kind: 'provider-owned' },
        previousModelKey: 'minimax/MiniMax-M3',
      }),
    ).rejects.toMatchObject({
      code: 'MODEL_SOURCE_UNAVAILABLE',
      status: 409,
    });
    // API-key channel is provider-owned; a saved official source is incompatible.
    const apiConfig = config({ minimaxModelSource: 'minimax_api_key' });
    const apiRouting = createModelRouteCoordinator({
      config: () => apiConfig,
      managedAccounts: fake.port,
    });
    await expect(
      apiRouting.resolveSelection({
        providerId: 'minimax',
        modelId: 'MiniMax-M3',
        previousSource: { kind: 'pinned', accountRef: 'account-b' },
        previousModelKey: 'minimax/MiniMax-M3',
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE', status: 409 });
    // A user who actively changes channels (explicit model choice/source) still succeeds.
    const explicitLocal = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      previousSource: { kind: 'provider-owned' },
      previousModelKey: 'minimax/MiniMax-M3',
      modelSource: { kind: 'follow-active' },
    });
    expect(explicitLocal.modelSource).toEqual({ kind: 'follow-active' });
    const explicitOfficialOnApi = await apiRouting.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      previousSource: { kind: 'pinned', accountRef: 'account-b' },
      previousModelKey: 'minimax/MiniMax-M3',
      modelSource: { kind: 'provider-owned' },
    });
    expect(explicitOfficialOnApi.modelSource).toEqual({ kind: 'provider-owned' });
    // Changing to a different model is an active channel switch too and uses the new default.
    const differentModel = await routing.resolveSelection({
      providerId: 'minimax',
      modelId: 'MiniMax-M3.1',
      previousSource: { kind: 'provider-owned' },
      previousModelKey: 'minimax/MiniMax-M3',
    });
    expect(differentModel.modelSource).toEqual({ kind: 'follow-active' });
  });

  it('leaves no catalogue row selected when the saved source no longer matches the channel', async () => {
    const fake = fakePort(SNAPSHOT);
    const sessions = new Map<string, ModelProviderSessionView>([
      [
        'session-a',
        {
          sessionKind: 'conversation',
          effectiveModel: 'minimax/MiniMax-M3',
          modelSource: { kind: 'provider-owned' },
        },
      ],
    ]);
    const routing = createModelRouteCoordinator({
      config: () => config(),
      managedAccounts: fake.port,
    });
    const application = new ModelProviderApplication({
      config: () => config(),
      providers: {
        loadCacheData: () => undefined,
        assertModelSelectable: () => undefined,
      } as unknown as LocalModelProviderService,
      sessions: {
        get: async (sessionId) => sessions.get(sessionId),
        update: async (sessionId, fields) => {
          const current = sessions.get(sessionId);
          if (!current) throw new Error('missing session');
          sessions.set(sessionId, { ...current, ...fields });
        },
        updateAdvisor: async () => undefined,
      },
      setDefaultModel: async () => undefined,
      setDefaultAdvisor: async () => undefined,
      modelRouting: routing,
    });
    const rows = await application.list({ sessionId: 'session-a' });
    const official = rows.filter((row) => row.providerId === 'minimax');
    expect(official.length).toBeGreaterThan(0);
    expect(official.filter((row) => row.selected)).toHaveLength(0);
    // An explicit server-validated selection restores a selected row and persists it.
    await application.select({
      providerId: 'minimax',
      modelId: 'MiniMax-M3',
      sessionId: 'session-a',
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
    });
    const selected = (await application.list({ sessionId: 'session-a' })).filter(
      (row) => row.selected,
    );
    expect(selected).toHaveLength(1);
    expect(selected[0]).toMatchObject({
      modelSource: { kind: 'pinned', accountRef: 'account-b' },
      availability: 'candidate',
    });
  });
});
