import {
  isLaunchpadErrorCode,
  type MiniAppCreation,
  type MiniAppCreationSummary,
  type MiniAppLaunchpadResponse,
} from '@mavis/shared/miniapp-launchpad';

import type { MiniAppLaunchpadStorePort } from '../../service/miniapp-launchpad/index.js';
import type {
  MiniAppCreationStartInput,
  MiniAppCreationWorkflow,
} from './miniapp-creation-workflow.js';

type Store = Pick<MiniAppLaunchpadStorePort, 'summaries' | 'transaction' | 'write'>;

/**
 * The Launchpad's read and creation surface.
 *
 * Creation execution is an ordinary Session, so this class owns the records and
 * the commands that move them, never the agent that builds the app. Every call
 * re-reads the account identity, because a login change can land between the
 * request and its answer and the previous account's records must not be
 * returned.
 */
export class MiniAppLaunchpadApplication {
  constructor(
    private readonly store: Store,
    private readonly accountId: () => string | undefined,
    private readonly workflow?: MiniAppCreationWorkflow,
  ) {}

  async list(): Promise<MiniAppLaunchpadResponse> {
    const accountId = this.currentAccountId();
    if (!accountId) return { ok: false, code: 'unavailable' };
    try {
      await this.reconcile(accountId);
      const creations = this.store.summaries(accountId);
      return this.currentAccountId() === accountId
        ? { ok: true, state: { creations } }
        : { ok: false, code: 'unavailable' };
    } catch {
      return { ok: false, code: 'failed' };
    }
  }

  async get(input: {
    readonly creationId?: string;
    readonly sessionId?: string;
  }): Promise<MiniAppLaunchpadResponse> {
    const accountId = this.currentAccountId();
    if (!accountId) return { ok: false, code: 'unavailable' };
    const selection =
      input.creationId !== undefined
        ? ({ kind: 'id', id: input.creationId } as const)
        : input.sessionId !== undefined
          ? ({ kind: 'session', sessionId: input.sessionId } as const)
          : undefined;
    if (!selection) return { ok: false, code: 'invalid_request' };
    try {
      return await this.store.transaction(accountId, selection, async (state) => {
        if (this.currentAccountId() !== accountId) return { ok: false, code: 'unavailable' };
        const creation = state.creations.find((item: MiniAppCreation) =>
          input.creationId !== undefined
            ? item.id === input.creationId
            : item.sessionId === input.sessionId,
        );
        return creation === undefined
          ? { ok: false as const, code: 'invalid_request' as const }
          : { ok: true as const, creation };
      });
    } catch {
      return { ok: false, code: 'failed' };
    }
  }

  async start(input: MiniAppCreationStartInput): Promise<MiniAppLaunchpadResponse> {
    const accountId = this.currentAccountId();
    if (!accountId) return { ok: false, code: 'unavailable' };
    if (!this.workflow) return { ok: false, code: 'unavailable' };
    try {
      return await this.store.transaction(
        accountId,
        { kind: 'create', id: input.requestId },
        async (state) => {
          if (this.currentAccountId() !== accountId) return { ok: false, code: 'unavailable' };
          const creation = await this.workflow!.start(accountId, state, input);
          return { ok: true as const, creation };
        },
      );
    } catch (error) {
      return failure(error);
    }
  }

  async stop(creationId: string): Promise<MiniAppLaunchpadResponse> {
    return this.mutate(creationId, 'creation-stop');
  }

  async remove(creationId: string): Promise<MiniAppLaunchpadResponse> {
    return this.mutate(creationId, 'creation-remove');
  }

  private async mutate(
    creationId: string,
    action: 'creation-stop' | 'creation-remove',
  ): Promise<MiniAppLaunchpadResponse> {
    const accountId = this.currentAccountId();
    if (!accountId) return { ok: false, code: 'unavailable' };
    if (!this.workflow) return { ok: false, code: 'unavailable' };
    try {
      return await this.store.transaction(
        accountId,
        { kind: 'id', id: creationId },
        async (state) => {
          if (this.currentAccountId() !== accountId) return { ok: false, code: 'unavailable' };
          await this.workflow!.stopOrRemove(accountId, state, action, creationId);
          return { ok: true as const, success: true as const };
        },
      );
    } catch (error) {
      return failure(error);
    }
  }

  /** The rows a read returns, without the full requirements body. */
  summaries(): readonly MiniAppCreationSummary[] {
    const accountId = this.currentAccountId();
    return accountId ? this.store.summaries(accountId) : [];
  }

  private async reconcile(accountId: string): Promise<void> {
    if (!this.workflow) return;
    await this.store.transaction(accountId, { kind: 'unfinished' }, async (state) => {
      if (this.closed()) return;
      const repaired = await this.workflow!.reconcile(accountId, state);
      if (repaired.changed || repaired.confirmed.size > 0)
        await this.store.write(accountId, state, {
          unobserved: repaired.guessed,
          confirmed: repaired.confirmed,
        });
    });
  }

  private closed(): boolean {
    return this.currentAccountId() === undefined;
  }

  private currentAccountId(): string | undefined {
    return this.accountId()?.trim() || undefined;
  }
}

function failure(error: unknown): MiniAppLaunchpadResponse {
  const code = error instanceof Error ? error.message : undefined;
  if (code === 'BUSY') return { ok: false, code: 'busy' };
  if (code && isLaunchpadErrorCode(code)) return { ok: false, code };
  return { ok: false, code: 'failed' };
}
