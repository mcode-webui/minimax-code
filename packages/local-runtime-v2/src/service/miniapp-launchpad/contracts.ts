import type {
  MiniAppCreation,
  MiniAppCreationObservation,
  MiniAppCreationSummary,
} from '@mavis/shared/miniapp-launchpad';

/**
 * Which records one store read covers.
 *
 * `create` is the slot check a new creation performs: it reads the unfinished
 * set and, in the same transaction, the capacity counts that decide whether the
 * new one is allowed. The other selections answer detail reads.
 */
export type MiniAppCreationSelection =
  | { readonly kind: 'unfinished' }
  | { readonly kind: 'id'; readonly id: string }
  | { readonly kind: 'create'; readonly id: string }
  | { readonly kind: 'session'; readonly sessionId: string }
  | { readonly kind: 'plugin'; readonly pluginId: string };

/** What one read returns; capacity accompanies the create slot check only. */
export interface MiniAppLaunchpadReadState {
  readonly creations: readonly MiniAppCreation[];
  readonly capacity?: {
    readonly unfinished: number;
    readonly building: number;
  };
}

export interface MiniAppCreationObservationSink {
  (accountId: string): ((observation: MiniAppCreationObservation) => void) | undefined;
}

/**
 * The record the Launchpad application drives.
 *
 * A port rather than the class so the workflow can be tested without a database,
 * and so a host that composes no Launchpad still has a name for the absence.
 */
export interface MiniAppLaunchpadStorePort {
  ensureHostSession(
    accountId: string,
    create: (purpose: string) => Promise<string>,
  ): Promise<string>;
  transaction<T>(
    accountId: string,
    selection: MiniAppCreationSelection,
    operation: (state: MiniAppLaunchpadReadState) => Promise<T>,
  ): Promise<T>;
  /** Persist one transaction's records; the option maps drive observation only. */
  write(
    accountId: string,
    state: MiniAppLaunchpadReadState,
    options?: {
      readonly unobserved?: ReadonlySet<string>;
      readonly confirmed?: ReadonlySet<string>;
      /**
       * What to do when a row changed since this state was read by another
       * process. `skip` keeps the newer row (reconciliation and stream
       * updates); `throw` rejects with `BUSY` so a user action cannot report
       * success for a write that lost a race.
       */
      readonly conflict?: 'skip' | 'throw';
    },
  ): Promise<void>;
  summaries(accountId: string): readonly MiniAppCreationSummary[];
  linkedSessionIds(accountId: string, candidates: readonly string[]): ReadonlySet<string>;
}
