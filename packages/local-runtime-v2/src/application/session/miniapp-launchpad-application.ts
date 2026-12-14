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
    const selection = validateLookup(input);
    if (!selection) return { ok: false, code: 'invalid_request' };
    try {
      return await this.store.transaction(accountId, selection, async (state) => {
        if (this.currentAccountId() !== accountId) return { ok: false, code: 'unavailable' };
        await this.reconcileState(accountId, state);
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
    if (!validateStart(input)) return { ok: false, code: 'invalid_request' };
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
          // The account can switch while a Session is created; the caller must
          // not receive the previous account's just-created record.
          return this.currentAccountId() === accountId
            ? { ok: true as const, creation }
            : { ok: false as const, code: 'unavailable' as const };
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
    if (!isLaunchpadId(creationId)) return { ok: false, code: 'invalid_request' };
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
          return this.currentAccountId() === accountId
            ? { ok: true as const, success: true as const }
            : { ok: false as const, code: 'unavailable' as const };
        },
      );
    } catch (error) {
      return failure(error);
    }
  }

  /** Stops the workflow's in-flight observers; the host calls this at shutdown. */
  async close(): Promise<void> {
    await this.workflow?.close();
  }

  /** The rows a read returns, without the full requirements body. */
  summaries(): readonly MiniAppCreationSummary[] {
    const accountId = this.currentAccountId();
    return accountId ? this.store.summaries(accountId) : [];
  }

  private async reconcile(accountId: string): Promise<void> {
    if (!this.workflow) return;
    await this.store.transaction(accountId, { kind: 'unfinished' }, async (state) => {
      await this.reconcileState(accountId, state);
    });
  }

  /** Reconcile exactly the records one transaction read, never the whole account. */
  private async reconcileState(
    accountId: string,
    state: Parameters<Parameters<Store['transaction']>[2]>[0],
  ): Promise<void> {
    if (!this.workflow || this.closed()) return;
    const repaired = await this.workflow.reconcile(accountId, state);
    if (repaired.changed || repaired.confirmed.size > 0)
      await this.store.write(accountId, state, {
        unobserved: repaired.guessed,
        confirmed: repaired.confirmed,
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

const ID_PATTERN = /^[a-zA-Z0-9_.:-]+$/;
const MAX_ID = 128;
const MAX_REQUIREMENTS = 12_000;
const MAX_SUMMARY = 12_000;
const MAX_PATH = 4_096;

function isLaunchpadId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID && ID_PATTERN.test(value);
}

function validateLookup(input: {
  readonly creationId?: string;
  readonly sessionId?: string;
}):
  | { readonly kind: 'id'; readonly id: string }
  | { readonly kind: 'session'; readonly sessionId: string }
  | undefined {
  const hasCreation = input.creationId !== undefined;
  const hasSession = input.sessionId !== undefined;
  if (hasCreation === hasSession) return undefined;
  if (hasCreation)
    return isLaunchpadId(input.creationId) ? { kind: 'id', id: input.creationId! } : undefined;
  return isLaunchpadId(input.sessionId)
    ? { kind: 'session', sessionId: input.sessionId! }
    : undefined;
}

function validateStart(input: MiniAppCreationStartInput): boolean {
  if (!isLaunchpadId(input.requestId)) return false;
  if (typeof input.requirements !== 'string' || input.requirements.length > MAX_REQUIREMENTS)
    return false;
  if (!input.requirements.trim() && input.sourceSessionId === undefined) return false;
  if (input.workspaceDir !== undefined) {
    if (
      typeof input.workspaceDir !== 'string' ||
      input.workspaceDir.length > MAX_PATH ||
      !input.workspaceDir.trim() ||
      input.workspaceDir.includes('\0')
    )
      return false;
  }
  if (input.sourceSessionId !== undefined && !isLaunchpadId(input.sourceSessionId)) return false;
  if (input.sourceSummary !== undefined) {
    if (
      input.sourceSessionId === undefined ||
      typeof input.sourceSummary !== 'string' ||
      input.sourceSummary.length > MAX_SUMMARY
    )
      return false;
  }
  if (input.recommendationId !== undefined && !isLaunchpadId(input.recommendationId)) return false;
  return true;
}
