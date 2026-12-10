// One process running the REAL WebUI PTC resolver against the shared database.
//
// The parent starts two of these concurrently: each one performs the state read,
// the remote decision (a fixture answer, no network) and the compare-and-swap
// commit through production code. The printed line is the decision that process
// converged on.
import { DatabaseClient } from '../../src/infra/db/client.js';
import { createPtcWebuiDefaultState } from '../../src/application/session/ptc-webui-default-state.js';
import { createPtcWebuiResolver } from '../../src/application/session/ptc-webui-default-resolver.js';

const [dataDir, fingerprint, key] = process.argv.slice(2);
if (!dataDir || !fingerprint || !key) process.exit(2);

const client = new DatabaseClient({ dataDir });
try {
  const now = Date.now();
  const state = createPtcWebuiDefaultState(client.db, { nowMs: () => now });
  const resolver = createPtcWebuiResolver({
    state,
    readConfig: () => ({ ptcSurfaceDefault: false }),
    subject: () => ({ fingerprint, key, epoch: 1 }),
    subjectsVerified: () => true,
    readRemoteDefault: async () => ({
      configured: true,
      hit: true,
      enabled: true,
      version: 'fixture-multiprocess',
    }),
    nowMs: () => now,
    appVersion: 'fixture',
  });
  const decision = await resolver.resolve();
  process.stdout.write(`${JSON.stringify({ mode: decision.mode, source: decision.source, remote: decision.remote })}\n`);
  process.exit(0);
} catch {
  process.exit(2);
} finally {
  client.close();
}
