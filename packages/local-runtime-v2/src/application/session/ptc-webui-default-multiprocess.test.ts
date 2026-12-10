import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { DatabaseClient } from "../../infra/db/client.js";
import { initializeDatabase } from "../../infra/db/initialize.js";
import { readPreferenceValue } from "../../infra/db/preference-values.js";
import { preferences } from "../../infra/db/schema/preferences.js";
import { createPtcWebuiDefaultState } from "./ptc-webui-default-state.js";

/**
 * D25/R9 across two OS processes.
 *
 * The in-process cases prove the resolver re-decides after a lost swap; this one
 * proves the swap itself serialises two real SQLite writers, which is the
 * property the plan relies on ("多进程允许重复请求，事务/CAS 收敛").
 */
const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const CHILD = fileURLToPath(new URL("../../../test/fixtures/ptc-webui-cas-child.mjs", import.meta.url));

function runChild(
  databasePath: string,
  key: string,
  expected: string,
  next: string,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CHILD, databasePath, key, expected, next], {
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

describe("PTC WebUI overlay CAS across processes", () => {
  it("lets exactly one of two processes commit the observed row", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ptc-webui-cas-"));
    cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
    const client = new DatabaseClient({ dataDir });
    cleanup.push(() => client.close());
    await initializeDatabase({ database: client, dataDir });
    const databasePath = join(dataDir, "v2", "sqlite", "runtime-state.sqlite");

    const state = createPtcWebuiDefaultState(client.db, { nowMs: () => 1 });
    const key = "ptc-default-webui-state:cas-processes";
    const observed = JSON.stringify({
      schemaVersion: 2,
      subjectFingerprint: "fp",
      cohort: "new",
      decidedAt: 1,
      appVersion: "fixture",
    });
    client.db.insert(preferences).values({ key, valueJson: observed }).run();
    void state;

    const first = JSON.stringify({
      schemaVersion: 2,
      subjectFingerprint: "fp",
      cohort: "new",
      decidedAt: 1,
      appVersion: "fixture",
      remoteApplied: true,
      appliedValue: true,
    });
    // Both children observed the same row; exactly one conditional UPDATE wins.
    const exits = await Promise.all([
      runChild(databasePath, key, observed, first),
      runChild(databasePath, key, observed, first),
    ]);
    expect(exits.filter((code) => code === 0)).toHaveLength(1);
    expect(exits.filter((code) => code === 1)).toHaveLength(1);
    expect(readPreferenceValue(client.db, key)).toEqual(JSON.parse(first));

    // The loser's next attempt — now observing the winner's row — succeeds and
    // does not resurrect its own lost answer: it writes from the NEW observed
    // value, which is the retry the resolver performs after reading again.
    const second = JSON.stringify({
      schemaVersion: 2,
      subjectFingerprint: "fp",
      cohort: "new",
      decidedAt: 2,
      appVersion: "fixture",
      remoteApplied: true,
      appliedValue: false,
    });
    expect(await runChild(databasePath, key, first, second)).toBe(0);
    expect(readPreferenceValue(client.db, key)).toEqual(JSON.parse(second));
  });
});
