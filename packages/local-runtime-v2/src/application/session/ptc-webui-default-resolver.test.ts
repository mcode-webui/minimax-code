import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { PtcConfigView } from "@mavis/config";

import { DatabaseClient } from "../../infra/db/client.js";
import { initializeDatabase } from "../../infra/db/initialize.js";
import { readPreferenceValue } from "../../infra/db/preference-values.js";
import { preferences } from "../../infra/db/schema/preferences.js";
import { sessions } from "../../infra/db/schema/sessions.js";
import {
  PTC_SHARED_COHORT_KEY,
  PTC_WEBUI_META_KEY,
  PTC_WEBUI_OVERLAY_KEY_PREFIX,
  createPtcWebuiDefaultState,
  subjectFingerprintKey,
  type PtcWebuiDefaultState,
} from "./ptc-webui-default-state.js";
import {
  createPtcWebuiResolver,
  type PtcWebuiRemoteAnswer,
  type PtcWebuiResolver,
  type PtcWebuiSubject,
} from "./ptc-webui-default-resolver.js";

/**
 * The plan's decision table (D1–D25, minus the process-level cases) against the
 * real SQLite KV table, not a mock: the overlay, the shared record and the CAS
 * are what is under test. The remote answer is injected because the endpoint
 * needs credentials; the values are fixture variants, never the observed rollout.
 */

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

/** Build default off, so "build" is deterministic and unrelated to this build. */
const BASE_CONFIG: PtcConfigView = { ptcSurfaceDefault: false };

const remoteOn: PtcWebuiRemoteAnswer = {
  configured: true,
  hit: true,
  enabled: true,
  version: "fixture-rollout-on",
};
const remoteOff: PtcWebuiRemoteAnswer = {
  configured: true,
  hit: true,
  enabled: false,
  version: "fixture-rollout-off",
};
const remoteUnconfigured: PtcWebuiRemoteAnswer = { configured: false, hit: false, version: "" };
const remoteNotHit: PtcWebuiRemoteAnswer = {
  configured: true,
  hit: false,
  enabled: true,
  version: "fixture-rollout-on",
};

interface Harness {
  readonly state: PtcWebuiDefaultState;
  readonly db: DatabaseClient["db"];
  readonly resolver: PtcWebuiResolver;
  readonly calls: { count: number };
  readonly remote: { answer: PtcWebuiRemoteAnswer | undefined };
  readonly account: { uid: string | undefined; epoch: number };
  readonly verified: { value: boolean };
  readonly now: { value: number };
  readonly config: { value: PtcConfigView };
  subject(): PtcWebuiSubject | undefined;
  login(uid: string): void;
  switchTo(uid: string): void;
  overlayKey(): string | undefined;
}

async function harness(
  options: {
    readonly answer?: PtcWebuiRemoteAnswer;
    readonly withSession?: boolean;
    readonly uid?: string;
  } = {},
): Promise<Harness> {
  const dataDir = await mkdtemp(join(tmpdir(), "ptc-webui-default-"));
  cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
  const dbClient = new DatabaseClient({ dataDir });
  cleanup.push(() => dbClient.close());
  await initializeDatabase({ database: dbClient, dataDir });
  if (options.withSession) {
    dbClient.db
      .insert(sessions)
      .values({
        sessionId: "existing-session",
        recordJson: "{}",
        updatedAtMs: 1,
        sessionKind: "conversation",
      })
      .run();
  }
  const now = { value: 1_000 };
  const state = createPtcWebuiDefaultState(dbClient.db, { nowMs: () => now.value });
  const account = { uid: options.uid, epoch: 1 };
  const verified = { value: true };
  const config = { value: BASE_CONFIG };
  const remote = { answer: options.answer ?? remoteOn };
  const calls = { count: 0 };
  const subject = (): PtcWebuiSubject | undefined => {
    if (!account.uid) return undefined;
    const salt = state.readInstallSalt();
    return { ...subjectFingerprintKey(salt, account.uid), epoch: account.epoch };
  };
  const resolver = createPtcWebuiResolver({
    state,
    readConfig: () => config.value,
    subject,
    subjectsVerified: () => verified.value,
    readRemoteDefault: async () => {
      calls.count += 1;
      return remote.answer;
    },
    nowMs: () => now.value,
    appVersion: "fixture-0.0.1",
  });
  return {
    state,
    db: dbClient.db,
    resolver,
    calls,
    remote,
    account,
    verified,
    now,
    config,
    subject,
    login(uid) {
      account.uid = uid;
      account.epoch += 1;
      resolver.invalidate();
    },
    switchTo(uid) {
      account.uid = uid;
      account.epoch += 1;
      resolver.invalidate();
    },
    overlayKey() {
      return subject()?.key;
    },
  };
}

function overlayOf(h: Harness): Record<string, unknown> | undefined {
  const key = h.overlayKey();
  return key ? readPreferenceValue<Record<string, unknown>>(h.db, key) : undefined;
}

function overlayRows(h: Harness): Array<Record<string, unknown>> {
  return h.db
    .select()
    .from(preferences)
    .all()
    .filter((row) => row.key.startsWith(PTC_WEBUI_OVERLAY_KEY_PREFIX))
    .map((row) => JSON.parse(row.valueJson) as Record<string, unknown>);
}

function insertPreference(h: Harness, key: string, value: unknown): void {
  h.db.insert(preferences).values({ key, valueJson: JSON.stringify(value) }).run();
}

describe("PTC WebUI isolated default", () => {
  it("applies a remote on to a new device once, in the overlay only (D1)", async () => {
    const h = await harness({ uid: "user-a" });
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "ptc", source: "remote-webui", remote: "applied" });
    expect(h.calls.count).toBe(1);
    expect(readPreferenceValue(h.db, PTC_SHARED_COHORT_KEY)).toBeUndefined();
    const overlay = overlayOf(h);
    expect(overlay).toMatchObject({
      schemaVersion: 2,
      cohort: "new",
      remoteApplied: true,
      appliedValue: true,
      remoteVersion: "fixture-rollout-on",
    });
    expect(overlay?.subjectFingerprint).toBe(h.subject()?.fingerprint);
    // The fingerprint is a hash; the account id never reaches the row.
    expect(JSON.stringify(overlay)).not.toContain("user-a");
  });

  it("applies enabled=false as native, not as unconfigured (D2)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOff });
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "native", source: "remote-webui", remote: "applied" });
    expect(overlayOf(h)).toMatchObject({ remoteApplied: true, appliedValue: false });
  });

  it("signed out: no request, no overlay, build mode (D3)", async () => {
    const h = await harness({});
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "native", source: "build", remote: "signed-out" });
    expect(h.calls.count).toBe(0);
    expect(overlayRows(h)).toHaveLength(0);
  });

  it("an explicit beta.ptc wins and the overlay is never read (D4/D5)", async () => {
    for (const [ptc, mode] of [
      [true, "ptc"],
      [false, "native"],
    ] as const) {
      const h = await harness({ uid: "user-a" });
      h.config.value = { ...BASE_CONFIG, beta: { ptc }, explicitPtc: ptc };
      const decision = await h.resolver.resolve();
      expect(decision).toEqual({ mode, source: "user", remote: "not-requested" });
      expect(h.calls.count).toBe(0);
      expect(overlayRows(h)).toHaveLength(0);
    }
  });

  it("a shared existing record is obeyed and marks an existing overlay (D6)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    await h.resolver.resolve();
    insertPreference(h, PTC_SHARED_COHORT_KEY, { cohort: "existing" });
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "native", source: "build", remote: "ignored-shared" });
    expect(overlayOf(h)).toMatchObject({ superseded: true, supersededReason: "shared-present" });
    expect(readPreferenceValue(h.db, PTC_SHARED_COHORT_KEY)).toEqual({ cohort: "existing" });
  });

  it("a shared applied new record is build, never ptc (D7)", async () => {
    const h = await harness({ uid: "user-a" });
    insertPreference(h, PTC_SHARED_COHORT_KEY, { cohort: "new", ptcRemoteApplied: true });
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "native", source: "build", remote: "ignored-shared" });
    expect(h.calls.count).toBe(0);
  });

  it("never creates an overlay while a shared record exists (D9)", async () => {
    const h = await harness({ uid: "user-a" });
    insertPreference(h, PTC_SHARED_COHORT_KEY, { cohort: "new" });
    h.remote.answer = undefined;
    await h.resolver.resolve();
    expect(overlayRows(h)).toHaveLength(0);
  });

  it("keeps accounts apart: B never reads A's applied row (D10/S2/S4)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    await h.resolver.resolve();
    const keyA = h.subject()?.key;
    const overlayA = overlayOf(h);
    expect(overlayA).toMatchObject({ remoteApplied: true, appliedValue: true });

    h.switchTo("user-b");
    h.remote.answer = undefined;
    const decisionB = await h.resolver.resolve();
    expect(decisionB.mode).toBe("native");
    expect(decisionB.source).toBe("build");

    expect(readPreferenceValue(h.db, keyA!)).toEqual(overlayA);
    expect(h.subject()?.key).not.toBe(keyA);
    expect(overlayRows(h)).toHaveLength(2);

    const callsBefore = h.calls.count;
    h.switchTo("user-a");
    const again = await h.resolver.resolve();
    expect(again).toEqual({ mode: "ptc", source: "remote-webui", remote: "stored" });
    expect(h.calls.count).toBe(callsBefore);
  });

  it("drops an in-flight answer when the account changed meanwhile (D11/S5)", async () => {
    const h = await harness({ uid: "user-a" });
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let fetchCount = 0;
    const resolver = createPtcWebuiResolver({
      state: h.state,
      readConfig: () => h.config.value,
      subject: h.subject,
      subjectsVerified: () => h.verified.value,
      readRemoteDefault: async () => {
        fetchCount += 1;
        if (fetchCount > 1) throw new Error("no second request in this case");
        await gate;
        return remoteOn;
      },
      nowMs: () => h.now.value,
      appVersion: "fixture-0.0.1",
    });
    const pending = resolver.resolve();
    h.login("user-b");
    release?.();
    const decision = await pending;
    expect(decision.mode).toBe("native");
    expect(decision.source).toBe("build");
    // Neither A's nor B's row claims that late answer as applied.
    expect(overlayRows(h).some((row) => row.remoteApplied === true)).toBe(false);
  });

  it("prefers explicit over an in-flight remote answer (D24/R16)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const resolver = createPtcWebuiResolver({
      state: h.state,
      readConfig: () => h.config.value,
      subject: h.subject,
      subjectsVerified: () => h.verified.value,
      readRemoteDefault: async () => {
        await gate;
        return remoteOn;
      },
      nowMs: () => h.now.value,
      appVersion: "fixture-0.0.1",
    });
    const pending = resolver.resolve();
    h.config.value = { ...BASE_CONFIG, beta: { ptc: false }, explicitPtc: false };
    release?.();
    const decision = await pending;
    expect(decision).toEqual({ mode: "native", source: "user", remote: "not-requested" });
    expect(overlayOf(h)?.remoteApplied).toBeUndefined();
  });

  it("drops a remote answer when a shared record appears meanwhile (D23/R16)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const resolver = createPtcWebuiResolver({
      state: h.state,
      readConfig: () => h.config.value,
      subject: h.subject,
      subjectsVerified: () => h.verified.value,
      readRemoteDefault: async () => {
        await gate;
        return remoteOn;
      },
      nowMs: () => h.now.value,
      appVersion: "fixture-0.0.1",
    });
    const pending = resolver.resolve();
    insertPreference(h, PTC_SHARED_COHORT_KEY, { cohort: "new", ptcRemoteApplied: true });
    release?.();
    const decision = await pending;
    expect(decision.remote).toBe("ignored-shared");
    expect(overlayOf(h)?.remoteApplied).toBeUndefined();
  });

  it("reuses a settled overlay when identity is unavailable (D13/D14)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOff });
    expect((await h.resolver.resolve()).mode).toBe("native");
    h.verified.value = false;
    h.remote.answer = remoteOn;
    const settled = await h.resolver.resolve();
    expect(settled).toEqual({ mode: "native", source: "remote-webui", remote: "stored" });
    h.switchTo("user-b");
    const fresh = await h.resolver.resolve();
    expect(fresh).toEqual({ mode: "native", source: "build", remote: "identity-unavailable" });
  });

  it("ignores a legacy single-row overlay and creates the v2 row (D15)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    insertPreference(h, PTC_WEBUI_OVERLAY_KEY_PREFIX.replace(/:$/u, ""), {
      cohort: "existing",
      ptcRemoteApplied: true,
    });
    const decision = await h.resolver.resolve();
    expect(decision.mode).toBe("ptc");
    expect(overlayOf(h)).toMatchObject({ schemaVersion: 2, cohort: "new", remoteApplied: true });
  });

  it("shares one request per snapshot and stops fetching once settled (D16/R13)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    await Promise.all([h.resolver.resolve(), h.resolver.resolve(), h.resolver.resolve()]);
    expect(h.calls.count).toBe(1);
    h.remote.answer = remoteOff;
    h.now.value += 60_001;
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "ptc", source: "remote-webui", remote: "stored" });
    expect(h.calls.count).toBe(1);
  });

  it("settles concurrent commits to one row and one applied value (D25)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    const second = createPtcWebuiResolver({
      state: h.state,
      readConfig: () => h.config.value,
      subject: h.subject,
      subjectsVerified: () => h.verified.value,
      readRemoteDefault: async () => remoteOn,
      nowMs: () => h.now.value,
      appVersion: "fixture-0.0.1",
    });
    const [first, other] = await Promise.all([h.resolver.resolve(), second.resolve()]);
    expect(overlayRows(h)).toHaveLength(1);
    expect(overlayOf(h)).toMatchObject({ remoteApplied: true, appliedValue: true });
    expect(first.mode).toBe("ptc");
    expect(other.mode).toBe("ptc");
  });

  it("fails closed on an unavailable or unusable answer (D21/R6)", async () => {
    const h = await harness({ uid: "user-a" });
    h.remote.answer = undefined;
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "native", source: "build", remote: "fetch-failed" });
    expect(overlayOf(h)?.remoteApplied).toBeUndefined();

    h.now.value += 15_001;
    h.remote.answer = { configured: true, hit: true, version: "no-enabled" };
    const unconfigured = await h.resolver.resolve();
    expect(unconfigured.remote).toBe("unconfigured");
    expect(overlayOf(h)?.remoteApplied).toBeUndefined();
  });

  it("distinguishes configured-but-not-hit from unconfigured (plan #6/#15)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteNotHit });
    const decision = await h.resolver.resolve();
    expect(decision).toEqual({ mode: "native", source: "build", remote: "not-hit" });
    h.now.value += 60_001;
    h.remote.answer = remoteUnconfigured;
    expect((await h.resolver.resolve()).remote).toBe("unconfigured");
  });

  it("answers a new Session from the cached snapshot after priming (D16/D20/R12)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    await h.resolver.prime();
    expect(h.resolver.resolveCached()).toEqual({
      mode: "ptc",
      source: "remote-webui",
      remote: "stored",
    });
    expect(h.calls.count).toBe(1);
    h.resolver.resolveCached();
    expect(h.calls.count).toBe(1);
  });

  it("writes the install salt once and reuses it for every subject (S1/S6)", async () => {
    const h = await harness({ uid: "user-a", answer: remoteOn });
    const salt = h.state.readInstallSalt();
    expect(salt).toMatch(/^[0-9a-f]{64}$/u);
    expect(h.state.readInstallSalt()).toBe(salt);
    expect(readPreferenceValue(h.db, PTC_WEBUI_META_KEY)).toEqual({
      schemaVersion: 1,
      installSalt: salt,
    });
  });
});
