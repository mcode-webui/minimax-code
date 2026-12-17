import { and, eq, sql } from 'drizzle-orm';

import {
  isMiniAppCreationEndStatus,
  type MiniAppCreation,
  type MiniAppCreationObservation,
} from '@mavis/shared/miniapp-launchpad';
import { KeyedOperationLane } from '@mavis/shared/keyed-operation-lane';

import type { AppDb } from '../../infra/db/client.js';
import { miniAppCreations } from '../../infra/db/schema/miniapp-launchpad.js';
import { sessions } from '../../infra/db/schema/sessions.js';
import { logger } from '../../infra/logging/logger.js';
import type {
  MiniAppCreationObservationSink,
  MiniAppCreationSelection,
  MiniAppLaunchpadReadState,
  MiniAppLaunchpadStorePort,
} from './contracts.js';
import {
  creationFromRow,
  readCreationCapacity,
  readCreationRecords,
  readCreationSummaries,
  readLinkedSessionIds,
} from './launchpad-queries.js';

interface PersistedRecord {
  readonly json: string;
  readonly status: MiniAppCreation['status'];
  readonly observed: boolean;
}

interface StateSnapshot {
  readonly accountId: string;
  readonly records: ReadonlyMap<string, PersistedRecord>;
}

/**
 * The Launchpad's records, partitioned by account and deployment like Plugin state.
 *
 * The store owns persistence, not creation: an ordinary Session builds the app and
 * reports through the record. That split is why this class can be tested with a
 * plain database and why a host that composes no Launchpad simply has no records.
 */
export class MiniAppLaunchpadStore implements MiniAppLaunchpadStorePort {
  private readonly lane = new KeyedOperationLane<string>();
  private readonly snapshots = new WeakMap<MiniAppLaunchpadReadState, StateSnapshot>();
  private observationFailureLogged = false;

  constructor(
    private readonly db: AppDb,
    private readonly deployment: string,
    private readonly onChanged: (accountId: string) => void = () => undefined,
    private readonly createObservationSink?: MiniAppCreationObservationSink,
  ) {}

  /** The existing account lane prevents duplicate hosts on simultaneous opens. */
  ensureHostSession(
    accountId: string,
    create: (purpose: string) => Promise<string>,
  ): Promise<string> {
    return this.lane.run(accountId, async () => {
      const purpose = `miniapp-host:${this.deployment}:${accountId}`;
      const existing = this.db
        .select({ id: sessions.sessionId })
        .from(sessions)
        .where(
          and(
            eq(sessions.purpose, purpose),
            sql`${sessions.columnarVersion} = 3 AND ${sessions.archived} = 0 AND ${sessions.visibility} = 'hidden'`,
          ),
        )
        .limit(1)
        .get();
      return existing?.id ?? create(purpose);
    });
  }

  async transaction<T>(
    accountId: string,
    selection: MiniAppCreationSelection,
    operation: (state: MiniAppLaunchpadReadState) => Promise<T>,
  ): Promise<T> {
    return this.lane.run(accountId, async () => operation(this.read(accountId, selection)));
  }

  private read(accountId: string, selection: MiniAppCreationSelection): MiniAppLaunchpadReadState {
    return this.db.transaction((db) => {
      const rows = readCreationRecords(db, accountId, this.deployment, selection);
      const read = rows.map((row) => ({
        item: creationFromRow(row),
        observed: row.statusObserved,
      }));
      const creations = read.map(({ item }) => item);
      const state: MiniAppLaunchpadReadState = {
        creations,
        ...(selection.kind === 'create'
          ? { capacity: readCreationCapacity(db, accountId, this.deployment) }
          : {}),
      };
      this.snapshots.set(state, {
        accountId,
        records: new Map(read.map(({ item, observed }) => [item.id, snapshotOf(item, observed)])),
      });
      return state;
    });
  }

  /**
   * `unobserved`: creations whose new status this write inferred rather than observed; it is
   * persisted but not reported. `confirmed`: creations whose current, unchanged status this write
   * read from its source (session state or stream). It matters only when the persisted status was
   * inferred: the status becomes observed, is persisted as such and, being an end status, reported.
   */
  async write(
    accountId: string,
    state: MiniAppLaunchpadReadState,
    options: {
      readonly unobserved?: ReadonlySet<string>;
      readonly confirmed?: ReadonlySet<string>;
      readonly conflict?: 'skip' | 'throw';
    } = {},
  ): Promise<void> {
    const snapshot = this.snapshots.get(state);
    if (!snapshot || snapshot.accountId !== accountId) throw new Error('invalid_state');
    const { unobserved, confirmed, conflict = 'skip' } = options;
    const old = snapshot.records;
    const next = (state.creations ?? []).map((item) => {
      const previous = old.get(item.id);
      const observed =
        previous?.status !== item.status
          ? !unobserved?.has(item.id)
          : confirmed?.has(item.id) || previous.observed;
      return { item, previous, persisted: snapshotOf(item, observed) };
    });
    const serialized = new Map(next.map(({ item, persisted }) => [item.id, persisted]));
    // The single definition of what this write changes: persisted below and observed after commit.
    // An inferred status this write confirmed is a change even though the record reads the same.
    const changed = next.filter(
      ({ item, previous, persisted }) =>
        previous?.json !== persisted.json ||
        (confirmed?.has(item.id) === true && previous.observed === false),
    );
    const deletions = [...old.entries()].filter(([id]) => !serialized.has(id));
    if (changed.length === 0 && deletions.length === 0) return;
    const applied: typeof changed = [];
    const deleted: string[] = [];
    this.db.transaction((db) => {
      const readCurrent = (id: string): PersistedRecord | undefined => {
        const row = db
          .select()
          .from(miniAppCreations)
          .where(this.recordScope(accountId, id))
          .get();
        return row ? snapshotOf(creationFromRow(row), row.statusObserved) : undefined;
      };
      const unchanged = (
        current: PersistedRecord | undefined,
        previous: PersistedRecord | undefined,
      ): boolean =>
        previous === undefined
          ? current === undefined
          : current !== undefined &&
            current.json === previous.json &&
            current.observed === previous.observed;
      const conflicts = new Set<string>();
      for (const { item, previous } of changed) {
        if (!unchanged(readCurrent(item.id), previous)) conflicts.add(item.id);
      }
      for (const [id, previous] of deletions) {
        if (!unchanged(readCurrent(id), previous)) conflicts.add(id);
      }
      if (conflicts.size > 0 && conflict === 'throw') throw new Error('BUSY');
      for (const { item, persisted } of changed) {
        if (conflicts.has(item.id)) continue;
        const row = {
          ...creationColumns(item),
          statusObserved: persisted.observed,
          accountId,
          deployment: this.deployment,
        };
        db.insert(miniAppCreations)
          .values(row)
          .onConflictDoUpdate({
            target: [
              miniAppCreations.accountId,
              miniAppCreations.deployment,
              miniAppCreations.id,
            ],
            set: row,
          })
          .run();
        applied.push({ item, previous: old.get(item.id), persisted });
      }
      for (const [id] of deletions) {
        if (conflicts.has(id)) continue;
        db.delete(miniAppCreations).where(this.recordScope(accountId, id)).run();
        deleted.push(id);
      }
    });
    const persistedRecords = new Map(old);
    for (const id of deleted) persistedRecords.delete(id);
    for (const { item, persisted } of applied) persistedRecords.set(item.id, persisted);
    this.snapshots.set(state, { accountId, records: persistedRecords });
    if (applied.length > 0 || deleted.length > 0) {
      try {
        this.onChanged(accountId);
      } catch {
        /* Reconnect/focus reads recover missed events. */
      }
      this.observeEndStates(accountId, applied);
    }
  }

  summaries(accountId: string) {
    return this.db.transaction((db) => readCreationSummaries(db, accountId, this.deployment));
  }

  linkedSessionIds(accountId: string, candidates: readonly string[]): ReadonlySet<string> {
    return readLinkedSessionIds(this.db, accountId, this.deployment, candidates);
  }

  /**
   * Product observation is a weak dependency: it never changes what was committed. A host that
   * wires no sink is the normal case for CLI and tests, so that is silent; a sink that fails is
   * logged once per store so a missing `miniapp_create_result` can be told apart from a quiet day.
   */
  private observeEndStates(
    accountId: string,
    changed: readonly { item: MiniAppCreation; previous?: PersistedRecord; persisted: PersistedRecord }[],
  ): void {
    if (!this.createObservationSink) return;
    const events = endStatesOf(changed, Date.now());
    if (events.length === 0) return;
    try {
      const sink = this.createObservationSink(accountId);
      if (!sink) return;
      for (const event of events) {
        try {
          sink(event);
        } catch (error) {
          this.logObservationFailure(error);
        }
      }
    } catch (error) {
      this.logObservationFailure(error);
    }
  }

  private logObservationFailure(error: unknown): void {
    if (this.observationFailureLogged) return;
    this.observationFailureLogged = true;
    logger.warn(
      { error: error instanceof Error ? error.message : String(error) },
      'Mini App creation observation sink failed; further failures in this process are not logged',
    );
  }

  private recordScope(accountId: string, id: string) {
    return and(
      eq(miniAppCreations.accountId, accountId),
      eq(miniAppCreations.deployment, this.deployment),
      eq(miniAppCreations.id, id),
    );
  }
}

function creationColumns(item: MiniAppCreation) {
  return {
    ...item,
    sessionId: item.sessionId ?? null,
    sourceSessionId: item.sourceSessionId ?? null,
    recommendationId: item.recommendationId ?? null,
    sourceSummary: item.sourceSummary ?? null,
    sourceTitle: item.sourceTitle ?? null,
    sourceCapturedAt: item.sourceCapturedAt ?? null,
    workspaceDir: item.workspaceDir ?? null,
    error: item.error ?? null,
  };
}

function snapshotOf(item: MiniAppCreation, observed: boolean): PersistedRecord {
  return { json: JSON.stringify(item), status: item.status, observed };
}

/**
 * End states this write reached, taken from the records `write` persisted: a changed record whose
 * terminal status was observed and that the previous snapshot did not already hold as observed.
 * An inferred status is persisted but not reported; once observed, the same status is reported
 * once. Using `write`'s own change set keeps observation from reporting a transition that was not
 * persisted, or missing one.
 */
function endStatesOf(
  changed: readonly { item: MiniAppCreation; previous?: PersistedRecord; persisted: PersistedRecord }[],
  at: number,
): readonly MiniAppCreationObservation[] {
  const observations: MiniAppCreationObservation[] = [];
  for (const { item, previous, persisted } of changed) {
    if (!isMiniAppCreationEndStatus(item.status) || !persisted.observed) continue;
    if (previous?.status === item.status && previous.observed) continue;
    observations.push({ creationId: item.id, pluginId: item.pluginId, status: item.status, at });
  }
  return observations;
}
