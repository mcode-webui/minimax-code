import { inArray } from 'drizzle-orm';

import { KeyedOperationLane } from '@mavis/shared/keyed-operation-lane';

import type { AppDb } from '../../infra/db/client.js';
import {
  readPreferenceValue,
  upsertPreferenceValue,
} from '../../infra/db/preference-values.js';
import { sessions } from '../../infra/db/schema/sessions.js';
import type {
  MiniAppSuggestionEntry,
  MiniAppSuggestionState,
} from './contracts.js';
import {
  checkNewSuggestionPolicy,
  checkSuggestionPolicy,
} from './suggestion-policy.js';

const DAY_MS = 86_400_000;
const DELETED_SESSION_RETENTION_MS = 30 * DAY_MS;
const lanes = new WeakMap<AppDb, KeyedOperationLane<string>>();

/** Frequency decisions only: no conversation text, proposals or new database tables. */
export class MiniAppSuggestionStore {
  private readonly lane: KeyedOperationLane<string>;

  constructor(
    private readonly db: AppDb,
    private readonly deployment: string,
    private readonly nowMs: () => number = Date.now,
  ) {
    this.lane = lanes.get(db) ?? new KeyedOperationLane<string>();
    lanes.set(db, this.lane);
  }

  key(accountId: string): string {
    return `miniapp-suggestion.policy.v1:${JSON.stringify([this.deployment, accountId])}`;
  }

  readState(key: string): MiniAppSuggestionState {
    const raw = readPreferenceValue(this.db, key);
    const state: MiniAppSuggestionState =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as MiniAppSuggestionState)
        : {};
    if (
      state.suggestionPolicy &&
      (!Array.isArray(state.suggestionPolicy.entries) ||
        typeof state.suggestionPolicy.timeZone !== 'string')
    ) {
      throw new Error('invalid_state');
    }
    return state;
  }

  /** Checks without claiming quota, persisting a changed history cooldown if necessary. */
  async canGenerate(
    accountId: string,
    sessionId: string,
    now = this.nowMs(),
  ): Promise<boolean> {
    const key = this.key(accountId);
    return this.lane.run(key, async () => {
      const state = this.readState(key);
      const policy = state.suggestionPolicy;
      if (!policy) return true;
      const previous = policy.historyUnusableSince;
      const lastCleanup = policy.lastHistoryCleanupAt;
      this.cleanDeletedSessionHistory(state, now);
      const reason = checkNewSuggestionPolicy(policy, sessionId, now);
      if (
        policy.historyUnusableSince !== previous ||
        policy.lastHistoryCleanupAt !== lastCleanup
      ) {
        upsertPreferenceValue(this.db, key, state);
      }
      return !reason && !policy.generated?.some((entry) => entry.sessionId === sessionId);
    });
  }

  /** Reads the admission decision without claiming an exposure. */
  async checkRequest(
    accountId: string,
    request: {
      readonly requestId: string;
      readonly sessionId: string;
      readonly sourceMessageId: string;
    },
    now = this.nowMs(),
  ) {
    const key = this.key(accountId);
    return this.lane.run(key, async () => {
      const state = this.readState(key);
      const policy = state.suggestionPolicy;
      if (!policy) return checkSuggestionPolicy(state, request, now);
      const previous = policy.historyUnusableSince;
      const lastCleanup = policy.lastHistoryCleanupAt;
      this.cleanDeletedSessionHistory(state, now);
      const decision = checkSuggestionPolicy(state, request, now);
      if (
        policy.historyUnusableSince !== previous ||
        policy.lastHistoryCleanupAt !== lastCleanup
      ) {
        upsertPreferenceValue(this.db, key, state);
      }
      return decision;
    });
  }

  /** A committed candidate consumes the session's generation chance, not its display quota. */
  async recordGeneration(accountId: string, sessionId: string): Promise<void> {
    await this.transaction(accountId, async (state) => {
      const policy = (state.suggestionPolicy ??= {
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        entries: [],
      });
      if (policy.entries.some((entry) => entry?.sessionId === sessionId)) return;
      const generated = (policy.generated ??= []);
      if (!generated.some((entry) => entry.sessionId === sessionId)) {
        generated.push({ sessionId, generatedAt: this.nowMs() });
      }
    });
  }

  async getEntry(
    accountId: string,
    requestId: string,
  ): Promise<MiniAppSuggestionEntry | undefined> {
    const key = this.key(accountId);
    return this.lane.run(key, async () =>
      this.readState(key).suggestionPolicy?.entries.find(
        (entry) => entry?.requestId === requestId,
      ),
    );
  }

  cleanDeletedSessionHistory(state: MiniAppSuggestionState, now = this.nowMs()): void {
    const policy = state.suggestionPolicy;
    if (!policy || now - (policy.lastHistoryCleanupAt ?? 0) < DAY_MS) return;
    const cutoff = now - DELETED_SESSION_RETENTION_MS;
    const expired = (entry: MiniAppSuggestionEntry) =>
      Boolean(entry?.sessionId) &&
      Number.isFinite(entry.exposedAt) &&
      entry.exposedAt < cutoff &&
      (entry.dismissedAt ?? 0) < cutoff;
    const candidates = [
      ...new Set([
        ...policy.entries.filter(expired).map((entry) => entry.sessionId),
        ...(policy.generated ?? [])
          .filter((entry) => entry.generatedAt < cutoff)
          .map((entry) => entry.sessionId),
      ]),
    ];
    const retained = new Set<string>();
    for (let offset = 0; offset < candidates.length; offset += 200) {
      for (const row of this.db
        .select({ id: sessions.sessionId })
        .from(sessions)
        .where(inArray(sessions.sessionId, candidates.slice(offset, offset + 200)))
        .all()) {
        retained.add(row.id);
      }
    }
    policy.entries = policy.entries.filter(
      (entry) => !expired(entry) || retained.has(entry.sessionId),
    );
    if (policy.generated) {
      policy.generated = policy.generated.filter(
        (entry) => entry.generatedAt >= cutoff || retained.has(entry.sessionId),
      );
    }
    policy.lastHistoryCleanupAt = now;
  }

  async transaction<T>(
    accountId: string,
    operation: (state: MiniAppSuggestionState) => Promise<T> | T,
  ): Promise<T> {
    const key = this.key(accountId);
    return this.lane.run(key, async () => {
      const state = this.readState(key);
      this.cleanDeletedSessionHistory(state);
      const result = await operation(state);
      upsertPreferenceValue(this.db, key, state);
      return result;
    });
  }
}
