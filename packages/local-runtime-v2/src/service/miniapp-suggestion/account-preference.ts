import { getRuntimeBuildEnv, getRuntimeRegion } from '@mavis/config';

import type { AppDb } from '../../infra/db/client.js';
import {
  readPreferenceValue,
  upsertPreferenceValue,
} from '../../infra/db/preference-values.js';
import type {
  MiniAppSuggestionAccountPreferencePort,
  MiniAppSuggestionPreference,
} from './contracts.js';

const ACCOUNT_PREFERENCE_KEY_PREFIX = 'miniapp-suggestion.enabled.v1';

function miniAppSuggestionAccountPreferenceKey(scope: {
  readonly principalId: string;
  readonly deployment: string;
}): string {
  return `${ACCOUNT_PREFERENCE_KEY_PREFIX}:${JSON.stringify([scope.principalId, scope.deployment])}`;
}

export interface CreateMiniAppSuggestionAccountPreferenceOptions {
  readonly nowMs?: () => number;
  readonly authContextGetter?: () => { readonly realUserID?: string } | undefined;
  /** Overrides the region/build-env deployment key for tests and embedded hosts. */
  readonly deployment?: string;
}

/**
 * The signed-in account's own MiniApp suggestion switch, stored in the shared
 * local runtime KV table. The key carries the account and the deployment, so
 * two accounts on one machine never read each other's choice.
 *
 * The runtime composes this port because it owns the account store; the v1
 * shell only reads it through the effective config boundary.
 */
export function createMiniAppSuggestionAccountPreference(
  db: AppDb,
  options: CreateMiniAppSuggestionAccountPreferenceOptions = {},
): MiniAppSuggestionAccountPreferencePort {
  const now = options.nowMs ?? (() => Date.now());
  const scope = () => {
    const principalId = options.authContextGetter?.()?.realUserID?.trim();
    return principalId
      ? {
          principalId,
          deployment: options.deployment ?? `${getRuntimeRegion()}-${getRuntimeBuildEnv()}`,
        }
      : undefined;
  };
  const CACHE_MS = 5_000;
  let cached:
    | {
        readonly key: string;
        readonly checkedAt: number;
        readonly value: MiniAppSuggestionPreference | undefined;
      }
    | undefined;
  const readStored = (key: string) =>
    parseAccountPreference(readPreferenceValue(db, key));

  return {
    read() {
      const current = scope();
      if (!current) {
        cached = undefined;
        return undefined;
      }
      const key = miniAppSuggestionAccountPreferenceKey(current);
      const checkedAt = now();
      if (
        cached?.key === key &&
        checkedAt >= cached.checkedAt &&
        checkedAt - cached.checkedAt < CACHE_MS
      ) {
        return cached.value;
      }
      const value = readStored(key);
      cached = { key, checkedAt, value };
      return value;
    },
    write(enabled) {
      const current = scope();
      if (!current) return undefined;
      const key = miniAppSuggestionAccountPreferenceKey(current);
      const previous = readStored(key);
      // The account's first explicit opt-in also starts a fresh display window,
      // so earlier proposals do not suddenly appear. A config-file write only
      // restamps false -> true; an explicit account choice additionally stamps
      // its first true. Turning it off keeps the last stamp.
      let enabledSince = previous?.enabledSince;
      if (enabled) {
        // A re-enable restamps the moment; a first choice stamps it too.
        enabledSince = previous?.enabled === false ? now() : (enabledSince ?? now());
      }
      const stored: MiniAppSuggestionPreference = {
        enabled,
        ...(typeof enabledSince === 'number' ? { enabledSince } : {}),
      };
      upsertPreferenceValue(db, key, stored);
      cached = { key, checkedAt: now(), value: stored };
      return stored;
    },
  };
}

/** One stored record; an unreadable or malformed record means "not decided". */
function parseAccountPreference(stored: unknown): MiniAppSuggestionPreference | undefined {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return undefined;
  const record = stored as Record<string, unknown>;
  if (typeof record.enabled !== 'boolean') return undefined;
  return {
    enabled: record.enabled,
    ...(typeof record.enabledSince === 'number' && Number.isFinite(record.enabledSince)
      ? { enabledSince: record.enabledSince }
      : {}),
  };
}
