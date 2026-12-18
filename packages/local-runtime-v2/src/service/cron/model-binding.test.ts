import { describe, expect, it } from 'vitest';

import type { LocalRuntimeConfig } from '../model-system/contracts.js';
import type {
  BoundAuth,
  ManagedAccountsPort,
  ManagedAccountsSnapshot,
} from '../model-system/managed-accounts-contract.js';
import { ManagedAccountsPortError } from '../model-system/managed-accounts-contract.js';
import { createModelRouteCoordinator } from '../model-system/model-routing.js';
import { createCronModelBindingPort } from './model-binding.js';

function config(overrides: Partial<LocalRuntimeConfig> = {}): LocalRuntimeConfig {
  return {
    dataDir: '/isolated-cron-binding',
    defaultModel: 'minimax/MiniMax-M3',
    provider: {
      minimax: {
        name: 'MiniMax',
        options: {
          authMode: 'managed-login',
          baseURL: 'https://agent.minimax.io/mavis/api/v1/llm/v1',
          apiKey: 'placeholder',
        },
        models: {
          'MiniMax-M3': {
            reasoning: true,
            thinking_config: { mode: 'switchable', default_value: 'true' },
          },
          'MiniMax-M3.1': {
            reasoning: true,
            thinking_config: { mode: 'switchable', default_value: 'true' },
          },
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
    },
    ...overrides,
  };
}

function fakePort(snapshot: ManagedAccountsSnapshot) {
  const port: ManagedAccountsPort = {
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
      if (account.status === 'unverified') {
        throw new ManagedAccountsPortError({
          code: 'IDENTITY_UNVERIFIED',
          message: 'identity unverified',
          accountRef: account.accountRef,
          snapshot,
        });
      }
      return {
        accountRef: account.accountRef,
        authorizationRevision: `rev-${account.accountRef}-1`,
      };
    },
    open: async (binding): Promise<BoundAuth> => ({
      binding,
      authContextGetter: () => undefined,
      authContextInvalidator: () => undefined,
    }),
  };
  return port;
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

describe('cron model binding on a multi-account host', () => {
  it('pins follow-active or omitted official model sources at write time', async () => {
    const port = fakePort(SNAPSHOT);
    const binding = createCronModelBindingPort({
      config: () => config(),
      modelRouting: createModelRouteCoordinator({ config: () => config(), managedAccounts: port }),
    });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        expectedAccountRevision: 7,
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-a' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: false,
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-b' });
    // No model field uses the configured default model and binds the active account.
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: undefined,
        modelProvided: false,
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-a' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'custom_provider:local/localModel',
        modelProvided: true,
      }),
    ).resolves.toEqual({ kind: 'provider-owned' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        modelSource: { kind: 'provider-owned' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'custom_provider:local/localModel',
        modelProvided: true,
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        expectedAccountRevision: 6,
      }),
    ).rejects.toMatchObject({ code: 'ACTIVE_ACCOUNT_CHANGED', snapshot: SNAPSHOT });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        modelSource: { kind: 'pinned', accountRef: 'account-c' },
      }),
    ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        modelSource: { kind: 'pinned', accountRef: 'account-missing' },
      }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_UNAVAILABLE' });
  });

  it('preserves a fixed source on edits and confirms legacy official tasks on model edits', async () => {
    const port = fakePort(SNAPSHOT);
    const binding = createCronModelBindingPort({
      config: () => config(),
      modelRouting: createModelRouteCoordinator({ config: () => config(), managedAccounts: port }),
    });
    // Prompt-only edits on a legacy task keep it unconfirmed.
    await expect(
      binding.bindWrite({
        mode: 'update',
        model: undefined,
        modelProvided: false,
        current: { model: 'minimax/MiniMax-M3' },
      }),
    ).resolves.toBeUndefined();
    // Changing the model of a legacy task confirms the current active account.
    await expect(
      binding.bindWrite({
        mode: 'update',
        model: 'minimax/MiniMax-M3.1',
        modelProvided: true,
        current: { model: 'minimax/MiniMax-M3' },
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-a' });
    // Changing between official models preserves an existing pinned account instead of following active.
    await expect(
      binding.bindWrite({
        mode: 'update',
        model: 'minimax/MiniMax-M3.1',
        modelProvided: true,
        current: {
          model: 'minimax/MiniMax-M3',
          modelSource: { kind: 'pinned', accountRef: 'account-b' },
        },
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-b' });
    // Switching to a local model clears the pin; switching back binds the active account again.
    await expect(
      binding.bindWrite({
        mode: 'update',
        model: 'custom_provider:local/localModel',
        modelProvided: true,
        current: {
          model: 'minimax/MiniMax-M3',
          modelSource: { kind: 'pinned', accountRef: 'account-b' },
        },
      }),
    ).resolves.toEqual({ kind: 'provider-owned' });
    await expect(
      binding.bindWrite({
        mode: 'update',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        current: {
          model: 'custom_provider:local/localModel',
          modelSource: { kind: 'provider-owned' },
        },
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-a' });
    // An explicit source edit rebinds to the chosen account.
    await expect(
      binding.bindWrite({
        mode: 'update',
        model: undefined,
        modelProvided: false,
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
        current: {
          model: 'minimax/MiniMax-M3',
          modelSource: { kind: 'pinned', accountRef: 'account-a' },
        },
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-b' });
    await expect(
      binding.bindWrite({
        mode: 'update',
        model: undefined,
        modelProvided: false,
        expectedAccountRevision: 5,
        current: {
          model: 'minimax/MiniMax-M3',
          modelSource: { kind: 'pinned', accountRef: 'account-b' },
        },
      }),
    ).rejects.toMatchObject({ code: 'ACTIVE_ACCOUNT_CHANGED' });
  });

  it('rejects legacy and follow-active official tasks at execution without falling back', async () => {
    const snapshot = {
      ...SNAPSHOT,
      activeRef: 'account-b',
    } satisfies ManagedAccountsSnapshot;
    const binding = createCronModelBindingPort({
      config: () => config(),
      modelRouting: createModelRouteCoordinator({
        config: () => config(),
        managedAccounts: fakePort(snapshot),
      }),
    });
    await expect(
      binding.bindExecution({ model: 'minimax/MiniMax-M3' }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
    await expect(
      binding.bindExecution({
        model: 'minimax/MiniMax-M3',
        modelSource: { kind: 'follow-active' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
    // Pinned remains on B even though the active account is also B currently; switching active later
    // does not affect the stored pinned ref. A removed/reauth pinned account fails closed.
    await expect(
      binding.bindExecution({
        model: 'minimax/MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-a' },
      }),
    ).resolves.toEqual({ kind: 'pinned', accountRef: 'account-a' });
    // Provider-owned legacy definitions stay allowed without account fallback.
    await expect(
      binding.bindExecution({ model: 'custom_provider:local/localModel' }),
    ).resolves.toEqual({ kind: 'provider-owned' });
    await expect(
      binding.bindExecution({
        model: 'minimax/MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-c' },
      }),
    ).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    await expect(
      binding.bindExecution({
        model: 'minimax/MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-missing' },
      }),
    ).rejects.toMatchObject({ code: 'ACCOUNT_UNAVAILABLE' });
    await expect(
      binding.bindExecution({
        model: 'custom_provider:local/localModel',
        modelSource: { kind: 'pinned', accountRef: 'account-a' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
  });
});

describe('cron model binding on a single-account host', () => {
  it('keeps legacy omission and validates explicit sources without accepting pins', async () => {
    const authGetter = () => ({
      accessToken: 'cli-token',
      loginEpoch: 'cli-epoch',
      realUserID: 'cli-user',
    });
    const routing = createModelRouteCoordinator({
      config: () => config(),
      authContextGetter: authGetter,
    });
    const binding = createCronModelBindingPort({
      config: () => config(),
      modelRouting: routing,
    });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
      }),
    ).resolves.toBeUndefined();
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        modelSource: { kind: 'follow-active' },
      }),
    ).resolves.toEqual({ kind: 'follow-active' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'custom_provider:local/localModel',
        modelProvided: true,
        modelSource: { kind: 'provider-owned' },
      }),
    ).resolves.toEqual({ kind: 'provider-owned' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        modelSource: { kind: 'pinned', accountRef: 'account-a' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
    await expect(
      binding.bindWrite({
        mode: 'create',
        model: 'minimax/MiniMax-M3',
        modelProvided: true,
        expectedAccountRevision: 1,
      }),
    ).rejects.toMatchObject({ code: 'ACTIVE_ACCOUNT_CHANGED' });
    await expect(
      binding.bindExecution({ model: 'minimax/MiniMax-M3' }),
    ).resolves.toBeUndefined();
    await expect(
      binding.bindExecution({
        model: 'minimax/MiniMax-M3',
        modelSource: { kind: 'follow-active' },
      }),
    ).resolves.toEqual({ kind: 'follow-active' });
    await expect(
      binding.bindExecution({ model: 'custom_provider:local/localModel' }),
    ).resolves.toBeUndefined();
    await expect(
      binding.bindExecution({
        model: 'minimax/MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-a' },
      }),
    ).rejects.toMatchObject({ code: 'MODEL_SOURCE_UNAVAILABLE' });
  });
});
