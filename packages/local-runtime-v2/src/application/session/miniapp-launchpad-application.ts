import type { MiniAppLaunchpadResponse } from '@mavis/shared/miniapp-launchpad';

import type { MiniAppLaunchpadStorePort } from '../../service/miniapp-launchpad/index.js';

/**
 * The Launchpad's read surface.
 *
 * Creation execution is an ordinary Session, so this class owns no workflow: it
 * answers the records the store holds for the signed-in account. Every read
 * re-reads the account identity, because a login change can land between the
 * request and its answer and the previous account's records must not be
 * returned.
 */
export class MiniAppLaunchpadApplication {
  constructor(
    private readonly store: Pick<MiniAppLaunchpadStorePort, 'summaries'>,
    private readonly accountId: () => string | undefined,
  ) {}

  async list(): Promise<MiniAppLaunchpadResponse> {
    const accountId = this.currentAccountId();
    if (!accountId) return { ok: false, code: 'unavailable' };
    try {
      const creations = this.store.summaries(accountId);
      return this.currentAccountId() === accountId
        ? { ok: true, state: { creations } }
        : { ok: false, code: 'unavailable' };
    } catch {
      return { ok: false, code: 'failed' };
    }
  }

  private currentAccountId(): string | undefined {
    return this.accountId()?.trim() || undefined;
  }
}
