/**
 * The one WebUI resolver for the PTC default. Settings and the Session policy
 * both call it, so the switch the user reads and the mode a new Session takes
 * cannot disagree.
 *
 * It implements exactly the plan's decision table:
 *
 * 1. an explicit `beta.ptc` wins and nothing else is read;
 * 2. a shared device record makes WebUI obey it (never fetch, never create an
 *    overlay row, only mark a row that already exists as superseded);
 * 3. otherwise the current subject's overlay decides: `existing` never fetches,
 *    an applied row returns its stored value even when a later fetch fails, and
 *    a `new` row fetches the remote default once per snapshot window;
 * 4. signed out means no overlay and no request.
 *
 * The remote answer is injected, so this module never sees a token, a uid or a
 * response body. The caller (the WebUI runtime) performs the authenticated read
 * and passes only `{ configured, hit, enabled, version }`; `undefined` means the
 * read failed and the decision must fail closed.
 *
 * Remote state converges through the store's compare-and-swap: two processes may
 * both fetch, but only the one that observed the row it is replacing writes, and
 * the loser re-decides from the new state instead of overwriting it.
 *
 * `resolve()` may fetch and is what startup and the Settings read await.
 * `resolveCached()` is synchronous for `SessionToolCallModePolicy.current()`: it
 * only uses a fresh snapshot and otherwise answers from stored state while a
 * refresh runs in the background.
 */

import { resolveEffectivePtc, type PtcConfigView } from '@mavis/config';

import type {
  PtcIsolatedCohort,
  PtcSharedCohort,
  PtcWebuiDefaultState,
  PtcWebuiOverlayRecord,
  PtcWebuiOverlayRow,
} from './ptc-webui-default-state.js';

export type PtcWebuiMode = 'ptc' | 'native';
export type PtcWebuiDecisionSource = 'user' | 'build' | 'remote-webui';

/**
 * Why the remote default did or did not decide this answer. Reported only as a
 * diagnostic; it carries no identity and no response content.
 */
export type PtcWebuiRemoteState =
  | 'not-requested'
  | 'ignored-shared'
  | 'signed-out'
  | 'not-eligible'
  | 'stored'
  | 'identity-unavailable'
  | 'fetch-failed'
  | 'deferred'
  | 'unconfigured'
  | 'not-hit'
  | 'applied'
  | 'commit-conflict';

export interface PtcWebuiDecision {
  readonly mode: PtcWebuiMode;
  readonly source: PtcWebuiDecisionSource;
  readonly remote: PtcWebuiRemoteState;
}

/** What the authenticated reader hands the resolver. Never raw response data. */
export interface PtcWebuiRemoteAnswer {
  /** `isPtcDefaultConfigured`: `enabled` was a boolean. */
  readonly configured: boolean;
  /** `matchPtcDefaultUser`: allowlist or rollout hash hit. */
  readonly hit: boolean;
  /** Apollo's requested `beta.ptc`, present only when configured. */
  readonly enabled?: boolean;
  readonly version: string;
}

export interface PtcWebuiSubject {
  readonly fingerprint: string;
  readonly key: string;
  /** Bumped on sign-in, sign-out and account switch; stale answers are dropped. */
  readonly epoch: number;
}

export interface PtcWebuiResolverOptions {
  readonly state: PtcWebuiDefaultState;
  /** The config the Turn builder reads; never a second copy of the decision. */
  readonly readConfig: () => PtcConfigView;
  /** The current subject, or `undefined` when nobody is signed in. */
  readonly subject: () => PtcWebuiSubject | undefined;
  /**
   * Whether the identity-bearing path is usable for this subject. `false` makes
   * every remote read fail closed; it is what keeps an unauthenticated read from
   * ever deciding a mode.
   */
  readonly subjectsVerified: () => boolean;
  /**
   * Async subject verification (V1-b): the owner asks the service which account
   * the current token is and answers whether it is the account being decided
   * for. When present it gates the remote read, replacing the sync flag.
   */
  readonly verifySubject?: () => Promise<boolean>;
  /** Authenticated read; `undefined` = unavailable (failed, timed out, malformed). */
  readonly readRemoteDefault: () => Promise<PtcWebuiRemoteAnswer | undefined>;
  readonly nowMs: () => number;
  readonly appVersion: string;
  readonly logger?: {
    info(fields: Record<string, unknown>, message: string): void;
    warn(fields: Record<string, unknown>, message: string): void;
  };
}

const SUCCESS_TTL_MS = 60_000;
const FAILURE_TTL_MS = 15_000;
/** One fetch, one commit retry, then fail closed instead of looping. */
const MAX_STEPS = 6;

interface SnapshotEntry {
  readonly answer: PtcWebuiRemoteAnswer | undefined;
  readonly fetchedAtMs: number;
}

export interface PtcWebuiResolver {
  /** Full resolution; may perform the authenticated read. */
  resolve(): Promise<PtcWebuiDecision>;
  /** Synchronous resolution for the Session policy; refreshes in the background. */
  resolveCached(): PtcWebuiDecision;
  /** Warm the snapshot so `resolveCached` is complete before the first Session. */
  prime(): Promise<PtcWebuiDecision>;
  /** Drop the cached snapshot (account switch / logout). */
  invalidate(): void;
  /** Diagnostic read for the settings surface; same answer as `resolve()`. */
  describe(): Promise<PtcWebuiDecision>;
}

type Step =
  | { readonly kind: 'decision'; readonly decision: PtcWebuiDecision }
  | { readonly kind: 'fetch'; readonly subject: PtcWebuiSubject }
  | {
      readonly kind: 'commit';
      readonly subject: PtcWebuiSubject;
      readonly enabled: boolean;
      readonly version: string;
      readonly persistOverlay: boolean;
      /** The shared record the answer was decided under, re-checked on commit. */
      readonly expectedShared?: PtcSharedCohort;
    };

function buildDecision(config: PtcConfigView): PtcWebuiDecision {
  return { mode: resolveEffectivePtc(config).mode, source: 'build', remote: 'not-requested' };
}

function buildMode(config: PtcConfigView): PtcWebuiMode {
  return resolveEffectivePtc(config).mode;
}

function explicitDecision(config: PtcConfigView): PtcWebuiDecision | undefined {
  const effective = resolveEffectivePtc(config);
  return effective.source === 'user'
    ? { mode: effective.mode, source: 'user', remote: 'not-requested' }
    : undefined;
}

/**
 * Whether a fetched answer can decide a mode. `configured` and `hit` are Apollo
 * facts; an absent `enabled` is not `false`, so it cannot be applied either.
 */
function answerStep(
  answer: PtcWebuiRemoteAnswer,
  config: PtcConfigView,
  open: {
    readonly subject: PtcWebuiSubject;
    readonly persistOverlay: boolean;
    readonly expectedShared?: PtcSharedCohort;
  },
): Step {
  if (!answer.configured) {
    return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'unconfigured' } };
  }
  if (!answer.hit) {
    return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'not-hit' } };
  }
  if (typeof answer.enabled !== 'boolean') {
    return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'unconfigured' } };
  }
  return {
    kind: 'commit',
    subject: open.subject,
    enabled: answer.enabled,
    version: answer.version,
    persistOverlay: open.persistOverlay,
    ...(open.expectedShared ? { expectedShared: open.expectedShared } : {}),
  };
}

export function createPtcWebuiResolver(options: PtcWebuiResolverOptions): PtcWebuiResolver {
  const { state } = options;
  const snapshots = new Map<string, SnapshotEntry>();
  const inFlight = new Map<string, Promise<PtcWebuiRemoteAnswer | undefined>>();
  let backgroundRefresh: Promise<PtcWebuiDecision> | undefined;

  const log = (level: 'info' | 'warn', fields: Record<string, unknown>, message: string): void => {
    try {
      options.logger?.[level](fields, message);
    } catch {
      // Diagnostics must never decide a mode.
    }
  };

  const cacheKey = (subject: PtcWebuiSubject): string => `${subject.fingerprint}\0${subject.epoch}`;

  const invalidate = (): void => {
    snapshots.clear();
    inFlight.clear();
  };

  const freshSnapshot = (subject: PtcWebuiSubject): SnapshotEntry | undefined => {
    const cached = snapshots.get(cacheKey(subject));
    if (!cached) return undefined;
    const ttl = cached.answer === undefined ? FAILURE_TTL_MS : SUCCESS_TTL_MS;
    return options.nowMs() - cached.fetchedAtMs < ttl ? cached : undefined;
  };

  const loadSnapshot = async (subject: PtcWebuiSubject): Promise<PtcWebuiRemoteAnswer | undefined> => {
    const fresh = freshSnapshot(subject);
    if (fresh) return fresh.answer;
    const key = cacheKey(subject);
    const existing = inFlight.get(key);
    if (existing) return existing;
    const pending = (async () => {
      let answer: PtcWebuiRemoteAnswer | undefined;
      try {
        answer = await options.readRemoteDefault();
      } catch {
        answer = undefined;
      }
      snapshots.set(key, { answer, fetchedAtMs: options.nowMs() });
      inFlight.delete(key);
      return answer;
    })();
    inFlight.set(key, pending);
    return pending;
  };

  const decideIsolatedCohort = (): PtcIsolatedCohort =>
    state.hasSessions() || options.readConfig().explicitPtc !== undefined ? 'existing' : 'new';

  /** Mark the current subject's row as superseded; never creates a row. */
  const markSuperseded = (subject: PtcWebuiSubject | undefined, reason: string): void => {
    if (!subject) return;
    try {
      state.markOverlaySuperseded({
        key: subject.key,
        subjectFingerprint: subject.fingerprint,
        reason,
      });
    } catch {
      // A row that could not be marked is still ignored while shared exists.
    }
  };

  const remoteStep = (
    config: PtcConfigView,
    subject: PtcWebuiSubject,
    persistOverlay: boolean,
    cachedOnly: boolean,
    expectedShared?: PtcSharedCohort,
  ): Step => {
    const cached = freshSnapshot(subject);
    if (cached) {
      if (cached.answer === undefined) {
        return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'fetch-failed' } };
      }
      return answerStep(cached.answer, config, {
        subject,
        persistOverlay,
        ...(expectedShared ? { expectedShared } : {}),
      });
    }
    if (!cachedOnly) return { kind: 'fetch', subject };
    scheduleRefresh();
    return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'deferred' } };
  };

  /**
   * One decision without awaiting anything. Returns a fetch/commit step when the
   * remote default still has to be read or persisted.
   */
  const step = (cachedOnly: boolean): Step => {
    const config = options.readConfig();
    const explicit = explicitDecision(config);
    if (explicit) return { kind: 'decision', decision: explicit };

    const subject = options.subject();
    const shared = state.readSharedCohort();
    if (shared) {
      if (state.hasAnyOverlay()) markSuperseded(subject, 'shared-present');
      if (shared.cohort === 'existing' || shared.applied) {
        return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'ignored-shared' } };
      }
      if (!subject || (!options.verifySubject && !options.subjectsVerified())) {
        return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'identity-unavailable' } };
      }
      return remoteStep(config, subject, false, cachedOnly, shared);
    }

    if (!subject) {
      return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'signed-out' } };
    }

    let overlay: PtcWebuiOverlayRecord | undefined =
      state.readOverlay(subject.key, subject.fingerprint)?.record;
    if (!overlay) {
      overlay = state.writeOverlayIfAbsent({
        key: subject.key,
        subjectFingerprint: subject.fingerprint,
        cohort: decideIsolatedCohort(),
        appVersion: options.appVersion,
      });
    }
    if (overlay.cohort === 'existing') {
      return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'not-eligible' } };
    }
    if (overlay.remoteApplied) {
      return {
        kind: 'decision',
        decision: {
          mode: overlay.appliedValue === true ? 'ptc' : 'native',
          source: 'remote-webui',
          remote: 'stored',
        },
      };
    }
    if (!options.verifySubject && !options.subjectsVerified()) {
      return { kind: 'decision', decision: { mode: buildMode(config), source: 'build', remote: 'identity-unavailable' } };
    }
    return remoteStep(config, subject, true, cachedOnly);
  };

  const commitStep = (commit: Extract<Step, { kind: 'commit' }>): PtcWebuiDecision | 'retry' => {
    const config = options.readConfig();
    // Re-check after the await: a sign-in/out, an explicit switch or a shared
    // record that appeared while the request was in flight wins over this answer.
    const now = options.subject();
    if (
      !now ||
      now.fingerprint !== commit.subject.fingerprint ||
      now.epoch !== commit.subject.epoch
    ) {
      return 'retry';
    }
    if (explicitDecision(config)) return 'retry';
    const sharedNow = state.readSharedCohort();
    if (commit.persistOverlay) {
      // The overlay branch loses to any shared record that appeared meanwhile.
      if (sharedNow) return 'retry';
    } else {
      // The shared branch was obeying one specific record. If it is gone, or its
      // cohort/applied changed while the request was in flight, the answer was
      // decided under a state that no longer exists: discard it and re-decide.
      const expected = commit.expectedShared;
      if (
        !sharedNow ||
        !expected ||
        sharedNow.cohort !== expected.cohort ||
        sharedNow.applied !== expected.applied
      ) {
        return 'retry';
      }
      return { mode: commit.enabled ? 'ptc' : 'native', source: 'remote-webui', remote: 'applied' };
    }
    const row: PtcWebuiOverlayRow | undefined = state.readOverlay(now.key, now.fingerprint);
    if (!row || row.record.cohort === 'existing' || row.record.remoteApplied) return 'retry';
    const next: PtcWebuiOverlayRecord = {
      ...row.record,
      remoteApplied: true,
      appliedValue: commit.enabled,
      remoteVersion: commit.version,
    };
    if (!state.updateOverlayIfUnchanged({ row, next })) return 'retry';
    log(
      'info',
      { outcome: 'applied', enabled: commit.enabled, version: commit.version },
      'ptc remote default applied (webui)',
    );
    return { mode: commit.enabled ? 'ptc' : 'native', source: 'remote-webui', remote: 'applied' };
  };

  const resolveOnce = async (): Promise<PtcWebuiDecision> => {
    for (let attempt = 0; attempt < MAX_STEPS; attempt += 1) {
      const current = step(false);
      if (current.kind === 'decision') return current.decision;
      if (current.kind === 'fetch') {
        if (options.verifySubject) {
          let verified = false;
          try {
            verified = await options.verifySubject();
          } catch {
            verified = false;
          }
          if (!verified) {
            return {
              mode: buildMode(options.readConfig()),
              source: 'build',
              remote: 'identity-unavailable',
            };
          }
        }
        await loadSnapshot(current.subject);
        continue;
      }
      const committed = commitStep(current);
      if (committed !== 'retry') return committed;
      if (attempt >= MAX_STEPS - 2) {
        return { mode: buildMode(options.readConfig()), source: 'build', remote: 'commit-conflict' };
      }
    }
    return { mode: buildMode(options.readConfig()), source: 'build', remote: 'commit-conflict' };
  };

  const scheduleRefresh = (): void => {
    if (backgroundRefresh) return;
    if (!options.subject()) return;
    backgroundRefresh = resolveOnce()
      .catch(() => buildDecision(options.readConfig()))
      .finally(() => {
        backgroundRefresh = undefined;
      });
  };

  return {
    async resolve() {
      try {
        const decision = await resolveOnce();
        log('info', decisionLogFields(decision), 'ptc remote default resolved (webui)');
        return decision;
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        log('warn', { reason }, 'ptc remote default resolution failed (webui)');
        return { mode: buildMode(options.readConfig()), source: 'build', remote: 'fetch-failed' };
      }
    },
    resolveCached() {
      try {
        // A fresh snapshot is committed here, synchronously: the overlay write
        // is a synchronous SQLite compare-and-swap, so a Session created in this
        // turn persists the applied value instead of reading it and dropping it.
        // Without this the first Session could report `applied` while the row
        // stayed unapplied until the next TTL expired.
        for (let attempt = 0; attempt < MAX_STEPS; attempt += 1) {
          const current = step(true);
          if (current.kind === 'decision') return current.decision;
          if (current.kind === 'fetch') {
            scheduleRefresh();
            return { mode: buildMode(options.readConfig()), source: 'build', remote: 'deferred' };
          }
          const committed = commitStep(current);
          if (committed !== 'retry') return committed;
        }
        return { mode: buildMode(options.readConfig()), source: 'build', remote: 'commit-conflict' };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        log('warn', { reason }, 'ptc remote default cached resolution failed (webui)');
        return { mode: buildMode(options.readConfig()), source: 'build', remote: 'fetch-failed' };
      }
    },
    prime: () => resolveOnce().catch(() => buildDecision(options.readConfig())),
    invalidate,
    describe: () => resolveOnce().catch(() => buildDecision(options.readConfig())),
  };
}

/**
 * The one diagnostic line per decision. The resolver never logs an identity, a
 * fingerprint or a response body; these fields are the decision itself.
 */
function decisionLogFields(decision: PtcWebuiDecision): Record<string, unknown> {
  return { mode: decision.mode, source: decision.source, remote: decision.remote };
}
