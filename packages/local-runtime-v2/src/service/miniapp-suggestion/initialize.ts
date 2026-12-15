import { getRuntimeBuildEnv, getRuntimeRegion } from '@mavis/config';

import type { AppDb } from '../../infra/db/client.js';
import { MiniAppSuggestionStore } from './suggestion-store.service.js';

export function initializeMiniAppSuggestion(
  db: AppDb,
  deployment = `${getRuntimeRegion()}-${getRuntimeBuildEnv()}`,
  nowMs: () => number = Date.now,
): MiniAppSuggestionStore {
  return new MiniAppSuggestionStore(db, deployment, nowMs);
}
