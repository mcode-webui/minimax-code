// One process's attempt to commit a PTC WebUI overlay row through PRODUCTION code.
//
// The parent bundles this file and runs two copies, so the compare-and-swap under
// test is `createPtcWebuiDefaultState.updateOverlayIfUnchanged`, not a hand
// written SQL statement. Exit 0 = this process swapped the observed row, 1 = the
// row moved first, 2 = usage error, 3 = observed row missing.
import { DatabaseClient } from '../../src/infra/db/client.js';
import { createPtcWebuiDefaultState } from '../../src/application/session/ptc-webui-default-state.js';

const [dataDir, key, fingerprint, expected, next] = process.argv.slice(2);
if (!dataDir || !key || !fingerprint || !expected || !next) process.exit(2);

const client = new DatabaseClient({ dataDir });
try {
  const state = createPtcWebuiDefaultState(client.db, { nowMs: () => 1 });
  const row = state.readOverlay(key, fingerprint);
  // The caller passes the exact JSON it expects to replace; a mismatch here means
  // another process already moved on, which is the conflict this test races for.
  if (!row || row.rawValueJson !== expected) process.exit(1);
  const nextRecord = JSON.parse(next) as Parameters<
    typeof state.updateOverlayIfUnchanged
  >[0]['next'];
  process.exit(state.updateOverlayIfUnchanged({ row, next: nextRecord }) ? 0 : 1);
} catch {
  process.exit(2);
} finally {
  client.close();
}
