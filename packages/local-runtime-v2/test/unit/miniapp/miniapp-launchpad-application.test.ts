/**
 * The Launchpad read's account and failure rules.
 *
 * The store is stubbed here: these cases are about what the application answers
 * when it has no account, when the account changes under it, or when storage
 * fails — not about the SQL, which the store integration suite owns.
 */
import { describe, expect, it, vi } from 'vitest';

import { MiniAppLaunchpadApplication } from '../../../src/application/session/miniapp-launchpad-application.js';
import type { MiniAppLaunchpadStorePort } from '../../../src/service/miniapp-launchpad/index.js';

function store(overrides: Partial<MiniAppLaunchpadStorePort> = {}): MiniAppLaunchpadStorePort {
  return {
    summaries: () => [],
    transaction: async (_accountId, _selection, operation) =>
      operation({ creations: [] } as never),
    write: async () => undefined,
    ensureHostSession: async (_accountId, create) => create('purpose'),
    linkedSessionIds: () => new Set(),
    ...overrides,
  } as MiniAppLaunchpadStorePort;
}

describe('the Launchpad application read', () => {
  it('answers unavailable without a signed-in account', async () => {
    const app = new MiniAppLaunchpadApplication(store(), () => undefined);

    expect(await app.list()).toEqual({ ok: false, code: 'unavailable' });
  });

  it('answers unavailable when the account changes while reading', async () => {
    let call = 0;
    const app = new MiniAppLaunchpadApplication(store(), () => {
      call += 1;
      return call === 1 ? 'alice' : undefined;
    });

    expect(await app.list()).toEqual({ ok: false, code: 'unavailable' });
  });

  it('answers failed when storage throws', async () => {
    const app = new MiniAppLaunchpadApplication(
      store({
        summaries: () => {
          throw new Error('disk unavailable');
        },
      }),
      () => 'alice',
    );

    expect(await app.list()).toEqual({ ok: false, code: 'failed' });
  });

  it('refuses a detail read that names neither or both records', async () => {
    const app = new MiniAppLaunchpadApplication(store(), () => 'alice');

    expect(await app.get({})).toEqual({ ok: false, code: 'invalid_request' });
  });
});
