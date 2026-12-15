import type { AppDb } from '../../infra/db/client.js';
import type { MiniAppCreationObservationSink } from './contracts.js';
import { MiniAppLaunchpadStore } from './launchpad-store.service.js';

/** Assembles the store over the Runtime database; creation execution stays in Sessions. */
export function initializeMiniAppLaunchpad(
  db: AppDb,
  deployment: string,
  onChanged: (accountId: string) => void = () => undefined,
  createObservationSink?: MiniAppCreationObservationSink,
): MiniAppLaunchpadStore {
  return new MiniAppLaunchpadStore(db, deployment, onChanged, createObservationSink);
}
