/**
 * WebUI-only state for the remote PTC default (`agent_config.ptc_default`).
 *
 * The shared data directory is read by every host on the machine, and Desktop
 * decides its device cohort there exactly once, irreversibly. A WebUI that wrote
 * that record would almost always count as `existing` (it has Session rows), so
 * it would permanently disable Apollo for the device just because somebody
 * opened a browser tab. This module therefore never touches the shared cohort or
 * `beta.ptc`: it keeps a per-subject overlay in the same KV table under a key
 * Desktop never reads (`ptc-default-webui-state:<fingerprint>`), and only reads
 * the shared record to obey it.
 *
 * The overlay is keyed by a fingerprint of `installSalt + realUserID`, so one
 * account's decided result is never served to another account. The salt lives in
 * a second WebUI-only key; the fingerprint, the uid and the token are never
 * logged.
 *
 * Every write here is either insert-if-absent or a compare-and-swap on the value
 * it observed, so two processes can both fetch and both try to commit while the
 * table still ends with one row per subject and no lost update.
 */

import { createHash, randomBytes } from 'node:crypto';
import { and, eq, like } from 'drizzle-orm';

import type { AppDb } from '../../infra/db/client.js';
import {
  deletePreferenceValue,
  insertPreferenceValueIfAbsent,
  readPreferenceValue,
  upsertPreferenceValue,
} from '../../infra/db/preference-values.js';
import { preferences } from '../../infra/db/schema/preferences.js';
import { sessions } from '../../infra/db/schema/sessions.js';

/** Desktop's key; WebUI reads it and never writes it. */
export const PTC_SHARED_COHORT_KEY = 'ptc-default-device-cohort';

/** Per-subject overlay rows: `ptc-default-webui-state:<16 hex chars>`. */
export const PTC_WEBUI_OVERLAY_KEY_PREFIX = 'ptc-default-webui-state:';

/** The install salt record. Not an identity: it only makes fingerprints local. */
export const PTC_WEBUI_META_KEY = 'ptc-default-webui-meta';

export type PtcIsolatedCohort = 'new' | 'existing';

/** The shared device record as Desktop writes it, reduced to what decides reach. */
export interface PtcSharedCohort {
  readonly cohort: PtcIsolatedCohort;
  /** `existing` counts as applied even without the flag (an older build's record). */
  readonly applied: boolean;
}

/** One subject's isolated decision. `schemaVersion` 2 is the fingerprinted shape. */
export interface PtcWebuiOverlayRecord {
  readonly schemaVersion: 2;
  readonly subjectFingerprint: string;
  readonly cohort: PtcIsolatedCohort;
  readonly decidedAt: number;
  readonly appVersion: string;
  readonly remoteApplied?: boolean;
  readonly appliedValue?: boolean;
  readonly remoteVersion?: string;
  readonly superseded?: boolean;
  readonly supersededReason?: string;
}

/** A stored overlay row plus the exact text it was read as, for a later CAS. */
export interface PtcWebuiOverlayRow {
  readonly key: string;
  readonly rawValueJson: string;
  readonly record: PtcWebuiOverlayRecord;
}

export interface PtcWebuiMetaRecord {
  readonly schemaVersion: 1;
  readonly installSalt: string;
}

const INSTALL_SALT_BYTES = 32;
const SALT_PATTERN = /^[0-9a-f]{64}$/u;

function readRawPreference(db: AppDb, key: string): string | undefined {
  const row = db
    .select({ valueJson: preferences.valueJson })
    .from(preferences)
    .where(eq(preferences.key, key))
    .get();
  return row?.valueJson;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Desktop's reading of the record: the cohort has to be one of the two known
 * values, and `existing` implies applied because startup marks those devices.
 * Anything else is "no record", which is what a malformed row should mean.
 */
export function parseSharedCohort(value: unknown): PtcSharedCohort | undefined {
  if (!isRecord(value)) return undefined;
  const cohort = value.cohort;
  if (cohort !== 'new' && cohort !== 'existing') return undefined;
  return { cohort, applied: cohort === 'existing' || value.ptcRemoteApplied === true };
}

/** Whether a stored value is the current overlay shape for this fingerprint. */
export function parseOverlayRecord(
  value: unknown,
  subjectFingerprint: string,
): PtcWebuiOverlayRecord | undefined {
  if (!isRecord(value)) return undefined;
  if (value.schemaVersion !== 2) return undefined;
  if (value.subjectFingerprint !== subjectFingerprint) return undefined;
  const cohort = value.cohort;
  if (cohort !== 'new' && cohort !== 'existing') return undefined;
  return {
    schemaVersion: 2,
    subjectFingerprint,
    cohort,
    decidedAt: typeof value.decidedAt === 'number' ? value.decidedAt : 0,
    appVersion: typeof value.appVersion === 'string' ? value.appVersion : '',
    ...(value.remoteApplied === true ? { remoteApplied: true } : {}),
    ...(value.remoteApplied === true && typeof value.appliedValue === 'boolean'
      ? { appliedValue: value.appliedValue }
      : {}),
    ...(typeof value.remoteVersion === 'string' ? { remoteVersion: value.remoteVersion } : {}),
    ...(value.superseded === true ? { superseded: true } : {}),
    ...(value.superseded === true && typeof value.supersededReason === 'string'
      ? { supersededReason: value.supersededReason }
      : {}),
  };
}

/** The fingerprint and the key suffix it addresses. Both derive from the uid. */
export function subjectFingerprintKey(
  installSalt: string,
  realUserID: string,
): { readonly fingerprint: string; readonly key: string } {
  const fingerprint = createHash('sha256')
    .update(`${installSalt}\0${realUserID}`)
    .digest('hex');
  return { fingerprint, key: `${PTC_WEBUI_OVERLAY_KEY_PREFIX}${fingerprint.slice(0, 16)}` };
}

/** The WebUI side of the shared KV table. Pure storage; no decision lives here. */
export function createPtcWebuiDefaultState(db: AppDb, options: { readonly nowMs: () => number }) {
  const { nowMs } = options;

  const readInstallSalt = (): string => {
    const raw = readPreferenceValue<PtcWebuiMetaRecord>(db, PTC_WEBUI_META_KEY);
    if (raw && raw.schemaVersion === 1 && SALT_PATTERN.test(raw.installSalt)) {
      return raw.installSalt;
    }
    const generated = {
      schemaVersion: 1,
      installSalt: randomBytes(INSTALL_SALT_BYTES).toString('hex'),
    } satisfies PtcWebuiMetaRecord;
    if (raw === undefined) {
      // First use: insert only when absent, then re-read so two processes that
      // raced here agree on the winner's salt.
      insertPreferenceValueIfAbsent(db, PTC_WEBUI_META_KEY, generated);
    } else {
      // A present-but-invalid record cannot be repaired by insert-if-absent: the
      // key exists, so the insert is a no-op and the row would stay unreadable
      // forever. Replacing it is the recovery path the comment promises.
      upsertPreferenceValue(db, PTC_WEBUI_META_KEY, generated);
    }
    const won = readPreferenceValue<PtcWebuiMetaRecord>(db, PTC_WEBUI_META_KEY);
    if (!won || won.schemaVersion !== 1 || !SALT_PATTERN.test(won.installSalt)) {
      throw new Error('PTC WebUI install salt is unreadable');
    }
    return won.installSalt;
  };

  return {
    readInstallSalt,

    readSharedCohort: (): PtcSharedCohort | undefined =>
      parseSharedCohort(readPreferenceValue(db, PTC_SHARED_COHORT_KEY)),

    hasSessions: (): boolean =>
      db.select({ id: sessions.sessionId }).from(sessions).limit(1).get() !== undefined,

    hasAnyOverlay: (): boolean =>
      db
        .select({ key: preferences.key })
        .from(preferences)
        .where(like(preferences.key, `${PTC_WEBUI_OVERLAY_KEY_PREFIX}%`))
        .limit(1)
        .get() !== undefined,

    readOverlay: (key: string, subjectFingerprint: string): PtcWebuiOverlayRow | undefined => {
      const rawValueJson = readRawPreference(db, key);
      if (rawValueJson === undefined) return undefined;
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawValueJson) as unknown;
      } catch {
        return undefined;
      }
      const record = parseOverlayRecord(parsed, subjectFingerprint);
      return record ? { key, rawValueJson, record } : undefined;
    },

    /**
     * Create the row for one subject when it is still absent. An existing
     * current-shape row is returned untouched, so a second process (or a retry)
     * cannot reset a decision that just landed.
     */
    writeOverlayIfAbsent: (input: {
      readonly key: string;
      readonly subjectFingerprint: string;
      readonly cohort: PtcIsolatedCohort;
      readonly appVersion: string;
    }): PtcWebuiOverlayRecord => {
      const record: PtcWebuiOverlayRecord = {
        schemaVersion: 2,
        subjectFingerprint: input.subjectFingerprint,
        cohort: input.cohort,
        decidedAt: nowMs(),
        appVersion: input.appVersion,
      };
      insertPreferenceValueIfAbsent(db, input.key, record);
      const stored = readPreferenceValue(db, input.key);
      const parsed = parseOverlayRecord(stored, input.subjectFingerprint);
      return parsed ?? record;
    },

    /**
     * Compare-and-swap the row observed at `expectedRawValueJson`. Returns false
     * when another writer got there first; the caller then re-reads and decides
     * from the new state instead of overwriting it.
     */
    updateOverlayIfUnchanged: (input: {
      readonly row: PtcWebuiOverlayRow;
      readonly next: PtcWebuiOverlayRecord;
    }): boolean => {
      const valueJson = JSON.stringify(input.next);
      const result = db
        .update(preferences)
        .set({ valueJson })
        .where(
          and(
            eq(preferences.key, input.row.key),
            eq(preferences.valueJson, input.row.rawValueJson),
          ),
        )
        .run();
      return result.changes === 1;
    },

    /** Mark a row on the current subject as superseded; never creates or deletes. */
    markOverlaySuperseded: (input: {
      readonly key: string;
      readonly subjectFingerprint: string;
      readonly reason: string;
    }): void => {
      const row = readRawPreference(db, input.key);
      if (row === undefined) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(row) as unknown;
      } catch {
        return;
      }
      const record = parseOverlayRecord(parsed, input.subjectFingerprint);
      if (!record || record.superseded) return;
      const superseded: PtcWebuiOverlayRecord = {
        ...record,
        superseded: true,
        supersededReason: input.reason,
      };
      db.update(preferences)
        .set({ valueJson: JSON.stringify(superseded) })
        .where(
          and(
            eq(preferences.key, input.key),
            eq(preferences.valueJson, row),
          ),
        )
        .run();
      // best-effort: a competing writer wins and the row keeps its newer state
    },

    /** Rollback path: deleting the subject's row returns it to the build default. */
    deleteOverlay: (key: string): void => {
      deletePreferenceValue(db, key);
    },
  };
}

export type PtcWebuiDefaultState = ReturnType<typeof createPtcWebuiDefaultState>;
