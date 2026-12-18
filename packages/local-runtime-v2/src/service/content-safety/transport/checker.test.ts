import { afterEach, describe, expect, it, vi } from 'vitest';

import { runWithBoundAuth } from '../../model-system/turn-auth-context.js';
import { SAFETY_CHECK_V2_SCENE } from '@mavis/shared/safety-check-v2';
import { SAFETY_SCENE } from '../contracts.js';
import { callSafetyApi } from './api.js';
import { callLocalSafetyCheckV2 } from './api-v2.js';
import { createContentSafetyChecker } from './checker.js';

const region = () => 'cn' as const;
const buildEnv = () => 'test' as const;

const previousToken = process.env.MAVIS_ACCESS_TOKEN;

afterEach(() => {
  if (previousToken === undefined) delete process.env.MAVIS_ACCESS_TOKEN;
  else process.env.MAVIS_ACCESS_TOKEN = previousToken;
  vi.restoreAllMocks();
});

describe('content-safety bound auth isolation', () => {
  it.each(['missing', 'pending', 'logged-out'] as const)(
    'fails closed with zero transport requests when the bound credential is %s',
    async (mode) => {
      process.env.MAVIS_ACCESS_TOKEN = 'env-global-token';
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        Response.json({ pass: true, action: 1 }),
      );
      const boundAuth =
        mode === 'missing'
          ? undefined
          : {
              accessToken: 'stale-account-token',
              loginEpoch: 'epoch-b',
              authState: mode === 'pending' ? ('pending' as const) : ('logged_out' as const),
            };
      const check = createContentSafetyChecker({
        apiVersion: 'v2',
        // A host-global getter exists, but the explicit bound scope must win.
        authContextGetter: () => ({ accessToken: 'host-global-token', loginEpoch: 'global' }),
        authContextInvalidator: vi.fn(async () => undefined),
        fetchImpl,
        region,
        buildEnv,
      });
      const result = await runWithBoundAuth(
        {
          authContextGetter: () => boundAuth,
          authContextInvalidator: async () => undefined,
          accountRef: 'account-b',
          authorizationRevision: 'rev-b',
        },
        () => check('review me', SAFETY_SCENE.UserInput),
      );
      expect(result).toMatchObject({ pass: false, errorKind: 'auth_error' });
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it.each(['v2', 'v1'] as const)(
    'fails closed with zero transport requests through the %s checker when the bound credential is missing',
    async (version) => {
      process.env.MAVIS_ACCESS_TOKEN = 'env-global-token';
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        Response.json({ pass: true, action: 1 }),
      );
      const check = createContentSafetyChecker({
        ...(version === 'v2' ? { apiVersion: 'v2' as const } : {}),
        authContextGetter: () => ({ accessToken: 'host-global-token' }),
        fetchImpl,
        region,
        buildEnv,
      });
      const result = await runWithBoundAuth(
        {
          authContextGetter: () => undefined,
          authContextInvalidator: async () => undefined,
          accountRef: 'account-b',
          authorizationRevision: 'rev-b',
        },
        () =>
          check(
            'review me',
            version === 'v2' ? SAFETY_SCENE.UserInput : SAFETY_SCENE.MessageOutput,
          ),
      );
      expect(result).toMatchObject({ pass: false, errorKind: 'auth_error' });
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it('direct safety transports ignore stale auth snapshots and env while a bound credential is missing', async () => {
    process.env.MAVIS_ACCESS_TOKEN = 'env-global-token';
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ pass: true, action: 1 }),
    );
    const scope = {
      authContextGetter: () => undefined,
      authContextInvalidator: async () => undefined,
      accountRef: 'account-b',
      authorizationRevision: 'rev-b',
    };
    await runWithBoundAuth(scope, async () => {
      await expect(
        callSafetyApi({
          content: 'review me',
          scene: SAFETY_SCENE.MessageOutput,
          authContext: { accessToken: 'stale-primary-token' },
          fetchImpl,
          region,
          buildEnv,
        }),
      ).resolves.toMatchObject({ pass: false, errorKind: 'auth_error' });
      await expect(
        callLocalSafetyCheckV2({
          request: { scene: SAFETY_CHECK_V2_SCENE.DesktopUserQuery, content_text: 'review me' },
          authContext: { accessToken: 'stale-primary-token' },
          fetchImpl,
          region,
          buildEnv,
        }),
      ).rejects.toMatchObject({ kind: 'auth' });
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['v2', 'v1'] as const)(
    'uses only the bound token and never env/global credentials: %s',
    async (version) => {
      process.env.MAVIS_ACCESS_TOKEN = 'env-global-token';
      const fetchImpl = vi.fn<typeof fetch>(async () =>
        Response.json({ pass: true, action: 1 }),
      );
      const check = createContentSafetyChecker({
        ...(version === 'v2' ? { apiVersion: 'v2' as const } : {}),
        authContextGetter: () => ({ accessToken: 'host-global-token', loginEpoch: 'global' }),
        fetchImpl,
        region,
        buildEnv,
      });
      const result = await runWithBoundAuth(
        {
          authContextGetter: () => ({
            accessToken: 'bound-account-token',
            loginEpoch: 'epoch-b',
          }),
          authContextInvalidator: async () => undefined,
          accountRef: 'account-b',
          authorizationRevision: 'rev-b',
        },
        () =>
          check(
            'review me',
            version === 'v2' ? SAFETY_SCENE.UserInput : SAFETY_SCENE.MessageOutput,
          ),
      );
      expect(result).toMatchObject({ pass: true });
      expect(fetchImpl).toHaveBeenCalledOnce();
      const headers = new Headers(fetchImpl.mock.calls[0]?.[1]?.headers);
      expect(headers.get('Authorization')).toBe('Bearer bound-account-token');
    },
  );
});
