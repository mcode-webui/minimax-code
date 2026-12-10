import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";
import { afterEach, describe, expect, it } from "vitest";

import { DatabaseClient } from "../../infra/db/client.js";
import { initializeDatabase } from "../../infra/db/initialize.js";
import { readPreferenceValue } from "../../infra/db/preference-values.js";
import {
  createPtcWebuiDefaultState,
  subjectFingerprintKey,
} from "./ptc-webui-default-state.js";
import { preferences } from "../../infra/db/schema/preferences.js";

/**
 * D25/R9 across two OS processes, through PRODUCTION code.
 *
 * The child process bundles this repository's `createPtcWebuiDefaultState` and
 * calls `updateOverlayIfUnchanged`, so what is proven is the real compare-and-
 * swap (row read, exact JSON comparison, conditional UPDATE) under two SQLite
 * writers — not a hand-written SQL proxy.
 */
const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const CHILD_SOURCE = fileURLToPath(
  new URL("../../../test/fixtures/ptc-webui-cas-child.ts", import.meta.url),
);
const RESOLVER_CHILD_SOURCE = fileURLToPath(
  new URL("../../../test/fixtures/ptc-webui-resolver-child.ts", import.meta.url),
);

async function bundleChild(source: string, outfile: string): Promise<void> {
  await build({
    entryPoints: [source],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    outfile,
    packages: "external",
    // The workspace package resolves through the TypeScript path map, which
    // plain esbuild does not read.
    plugins: [
      {
        name: "workspace-source",
        setup(build) {
          const root = process.cwd();
          build.onResolve({ filter: /^@mavis\/config$/ }, () => ({
            path: join(root, "packages/config/src/index.ts"),
          }));
          build.onResolve({ filter: /^@mavis\/shared(\/.*)?$/ }, (args) => {
            const sub = args.path.slice("@mavis/shared".length).replace(/^\//u, "");
            const alias: Record<string, string> = { "": "index" };
            return {
              path: join(root, "packages/shared/src", `${alias[sub] ?? sub}.ts`),
            };
          });
        },
      },
    ],
    logLevel: "silent",
  });
}

function runResolverChild(
  childScript: string,
  dataDir: string,
  fingerprint: string,
  key: string,
): Promise<{ readonly code: number; readonly stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [childScript, dataDir, fingerprint, key], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.once("error", reject);
    child.once("exit", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

function runChild(
  childScript: string,
  dataDir: string,
  key: string,
  fingerprint: string,
  expected: string,
  next: string,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [childScript, dataDir, key, fingerprint, expected, next],
      { stdio: "ignore" },
    );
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

    const state = createPtcWebuiDefaultState(client.db, { nowMs: () => 1 });
    const key = "ptc-default-webui-state:cas-processes";
    const fingerprint = "sha-256-fixture";
    const created = state.writeOverlayIfAbsent({
      key,
      subjectFingerprint: fingerprint,
      cohort: "new",
      appVersion: "fixture",
    });
    const observed = state.readOverlay(key, fingerprint)!.rawValueJson;
    expect(observed).toContain('"schemaVersion":2');

    // Inside the repository's node_modules so the child's ESM imports resolve
    // `better-sqlite3` from the same install the parent uses; the directory is
    // temporary and removed with the test.
    const childDirectory = await mkdtemp(join(process.cwd(), "node_modules", ".ptc-cas-"));
    cleanup.push(() => rm(childDirectory, { recursive: true, force: true }));
    const childScript = join(childDirectory, "ptc-cas-child.mjs");
    await bundleChild(CHILD_SOURCE, childScript);

    const first = JSON.stringify({ ...created, remoteApplied: true, appliedValue: true });
    const exits = await Promise.all([
      runChild(childScript, dataDir, key, fingerprint, observed, first),
      runChild(childScript, dataDir, key, fingerprint, observed, first),
    ]);
    expect(exits.filter((code) => code === 0)).toHaveLength(1);
    expect(exits.filter((code) => code === 1)).toHaveLength(1);
    expect(readPreferenceValue(client.db, key)).toEqual(JSON.parse(first));

    // The loser's next attempt reads the winner's row and swaps from it; the
    // production CAS accepts that as the new observed state. No lost update.
    const second = JSON.stringify({ ...created, remoteApplied: true, appliedValue: false });
    expect(await runChild(childScript, dataDir, key, fingerprint, first, second)).toBe(0);
    expect(readPreferenceValue(client.db, key)).toEqual(JSON.parse(second));
  });

  it("converges two production resolver processes onto one applied row", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "ptc-webui-resolver-cas-"));
    cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
    const client = new DatabaseClient({ dataDir });
    cleanup.push(() => client.close());
    await initializeDatabase({ database: client, dataDir });

    const state = createPtcWebuiDefaultState(client.db, { nowMs: () => 1 });
    const salt = state.readInstallSalt();
    const { fingerprint, key } = subjectFingerprintKey(salt, "user-a");

    const childDirectory = await mkdtemp(join(process.cwd(), "node_modules", ".ptc-cas-"));
    cleanup.push(() => rm(childDirectory, { recursive: true, force: true }));
    const resolverChild = join(childDirectory, "ptc-resolver-child.mjs");
    await bundleChild(RESOLVER_CHILD_SOURCE, resolverChild);

    const exits = await Promise.all([
      runResolverChild(resolverChild, dataDir, fingerprint, key),
      runResolverChild(resolverChild, dataDir, fingerprint, key),
    ]);
    expect(exits.map((entry) => `${entry.code}:${entry.stderr}`)).toEqual(["0:", "0:"]);
    const decisions = exits.map(
      (entry) =>
        JSON.parse(entry.stdout.trim()) as {
          mode: string;
          source: string;
          remote: string;
        },
    );
    // Both processes converge on the remote decision; one may have applied it and
    // the other read the settled row, but neither overwrites with a stale value.
    for (const decision of decisions) {
      expect(decision).toMatchObject({ mode: "ptc", source: "remote-webui" });
      expect(["applied", "stored"]).toContain(decision.remote);
    }
    const rows = client.db.select().from(preferences).all();
    const overlays = rows.filter((row) =>
      row.key.startsWith("ptc-default-webui-state:"),
    );
    expect(overlays).toHaveLength(1);
    expect(JSON.parse(overlays[0]!.valueJson)).toMatchObject({
      remoteApplied: true,
      appliedValue: true,
    });
  });
});
