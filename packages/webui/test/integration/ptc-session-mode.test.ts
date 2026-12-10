/**
 * The real WebUI host decides a Session's PTC mode from the config it already
 * reads. This is the S2 real-entry gate: no fixture session, no stub port.
 *
 * It also proves the fail-closed default of the isolated remote default: the
 * WebUI host does not pass a `ptcWebuiDefault` port (the identity-bearing read
 * has not been verified against the service), so no overlay row and no shared
 * cohort may be written while that is true.
 */
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { DatabaseClient } from "../../../local-runtime-v2/src/infra/db/client.js";
import { PTC_SHARED_COHORT_KEY } from "../../../local-runtime-v2/src/application/session/ptc-webui-default-state.js";
import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const cleanup: Array<() => Promise<void> | void> = [];
const previousBuildEnv = process.env.MAVIS_BUILD_ENV;
const previousRegion = process.env.MAVIS_REGION;
const previousDataDir = process.env.MINIMAX_DATA_DIR;
afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.MINIMAX_DATA_DIR;
  else process.env.MINIMAX_DATA_DIR = previousDataDir;
  if (previousBuildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = previousBuildEnv;
  if (previousRegion === undefined) delete process.env.MAVIS_REGION;
  else process.env.MAVIS_REGION = previousRegion;
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe("PTC session mode through the real WebUI host", () => {
  it(
    "routes the Settings switch through the same resolver and leaves existing rows byte-identical",
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), "webui-ptc-shared-"));
      cleanup.push(() => removeRealHostDataDir(dataDir));
      const workspaceDir = join(dataDir, "workspace");
      process.env.MAVIS_REGION = "en";
      process.env.MAVIS_BUILD_ENV = "prod";
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();
      await writeFile(
        join(dataDir, "config.yaml"),
        [
          "# shared-resolver fixture",
          "permissionMode: bypassPermissions",
          "beta:",
          "  mcodeTools: true",
          "",
        ].join("\n"),
        { mode: 0o600 },
      );

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");

      // First boot creates the schema; close it before seeding "existing" rows.
      const first = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-shared" });
      await first.host.apiHost.close().catch(() => undefined);

      const { DatabaseClient } = await import("../../../local-runtime-v2/src/infra/db/client.js");
      const { PTC_SHARED_COHORT_KEY } = await import(
        "../../../local-runtime-v2/src/application/session/ptc-webui-default-state.js"
      );
      const { preferences } = await import("../../../local-runtime-v2/src/infra/db/schema/preferences.js");
      const seeder = new DatabaseClient({ dataDir });
      const sharedValue = JSON.stringify({ cohort: "new", ptcRemoteApplied: true, decidedAt: 7 });
      const overlayKey = "ptc-default-webui-state:existing-row";
      const overlayValue = JSON.stringify({ schemaVersion: 2, subjectFingerprint: "x", cohort: "new" });
      seeder.db.insert(preferences).values({ key: PTC_SHARED_COHORT_KEY, valueJson: sharedValue }).run();
      seeder.db.insert(preferences).values({ key: overlayKey, valueJson: overlayValue }).run();
      seeder.close();

      // The port is enabled but nobody is signed in: the resolver must fail
      // closed (no request, no write) and the Settings read must come from the
      // SAME resolver the Session policy uses.
      const assembled = await createWebuiRuntimeHost({
        dataDir,
        appVersion: "ptc-shared",
        webuiPtcDefault: { enabled: true, subjectsVerified: true },
      });
      cleanup.push(async () => {
        await assembled.host.apiHost.close().catch(() => undefined);
      });
      const port = createHarnessPortFromHost(assembled.host);
      expect(port.getPtcSwitch).toBeTypeOf("function");
      const before = await port.getPtcSwitch!();
      const created = await port.createSession({ name: "main", workspaceDir });
      const session = await port.getSession({ id: created.session?.sessionId as string });
      // Settings and the Session policy agree once the run starts from one
      // resolver. `prod` build default is native and there is no explicit value.
      // The `remote` reason is resolver-specific: the config-only fallback has
      // no such field, so this assertion distinguishes the shared path from it.
      expect(before).toMatchObject({ mode: "native", source: "build", remote: "ignored-shared" });
      expect(session.session?.toolCallMode).toBe("native");

      // The real write path: only `beta.ptc` changes, sibling beta keys and the
      // rest of the file stay byte-identical.
      const written = await port.setPtcSwitch!({ enabled: true });
      expect(written).toMatchObject({ mode: "ptc", source: "user", explicit: true });
      const { readFile } = await import("node:fs/promises");
      const configAfter = await readFile(join(dataDir, "config.yaml"), "utf8");
      // The writer's contract is key preservation, not comment preservation:
      // `updateLocalConfigFile` re-serializes YAML and every settings write
      // (memory, browser authorization) behaves the same way. Sibling beta keys
      // and unrelated roots must survive, and the PTC write must add only ptc.
      expect(configAfter).toContain("mcodeTools: true");
      expect(configAfter).toContain("permissionMode: bypassPermissions");
      expect(configAfter).toMatch(/ptc:\s*true/u);

      const verify = new DatabaseClient({ dataDir });
      const rows = verify.db.select().from(preferences).all();
      verify.close();
      const sharedAfter = rows.find((row) => row.key === PTC_SHARED_COHORT_KEY);
      const overlayAfter = rows.find((row) => row.key === overlayKey);
      // Existing rows are byte-identical: the guard covers records this build
      // did not write, not only the empty table.
      expect(sharedAfter?.valueJson).toBe(sharedValue);
      expect(overlayAfter?.valueJson).toBe(overlayValue);
      expect(rows.filter((row) => row.key.startsWith("ptc-default-webui-state:")).length).toBe(1);
    },
    240_000,
  );

  it(
    "takes the build default when nothing is set, and native when beta.ptc is false",
    async () => {
      // PTC's declared default visibility is `test`, so the default-on case has
      // to run as a test build; a production build defaults it off. The host
      // only takes an explicit pair (`MAVIS_REGION` + `MAVIS_BUILD_ENV`);
      // a lone variable is replaced by the auth scope's own pair.
      process.env.MAVIS_REGION = "en";
      process.env.MAVIS_BUILD_ENV = "test";
      for (const [ptc, expected] of [
        [undefined, "ptc"],
        [false, "native"],
      ] as const) {
        const dataDir = await mkdtemp(join(tmpdir(), "webui-ptc-mode-"));
        cleanup.push(() => removeRealHostDataDir(dataDir));
        const workspaceDir = join(dataDir, "workspace");
        const config = [
          "# webui ptc-session-mode fixture",
          ...(ptc === undefined ? [] : ["beta:", `  ptc: ${ptc}`]),
          "",
        ].join("\n");
        await writeFile(join(dataDir, "config.yaml"), config, { mode: 0o600 });
        process.env.MINIMAX_DATA_DIR = dataDir;
        (await import("@mavis/config")).resetConfig();
        const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
        const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
        const assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-session-mode" });
        cleanup.push(async () => {
          await assembled.host.apiHost.close().catch(() => undefined);
        });
        const cfg = (await import("@mavis/config")).getConfig();
        const port = createHarnessPortFromHost(assembled.host);
        const created = await port.createSession({ name: "main", workspaceDir });
        const sessionId = created.session?.sessionId;
        expect(typeof sessionId).toBe("string");
        const session = await port.getSession({ id: sessionId as string });
        expect(session.session?.toolCallMode).toBe(expected);

        // Fail-closed: without the injected WebUI port, nothing reads or writes
        // the isolated default's state.
        const database = new DatabaseClient({ dataDir });
        cleanup.push(() => database.close());
        const keys = database.db
          .select()
          .from(
            (
              await import("../../../local-runtime-v2/src/infra/db/schema/preferences.js")
            ).preferences,
          )
          .all()
          .map((row) => row.key);
        expect(keys.filter((key) => key.startsWith("ptc-default-webui-state:")).length).toBe(0);
        expect(keys).not.toContain(PTC_SHARED_COHORT_KEY);
      }
    },
    240_000,
  );

  it(
    "guards existing rows when the flag is off",
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), "webui-ptc-guard-off-"));
      cleanup.push(() => removeRealHostDataDir(dataDir));
      process.env.MAVIS_REGION = "en";
      process.env.MAVIS_BUILD_ENV = "prod";
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();
      await writeFile(join(dataDir, "config.yaml"), "# guard-off fixture\n", { mode: 0o600 });

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const first = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-guard-off" });
      await first.host.apiHost.close().catch(() => undefined);

      const { DatabaseClient } = await import("../../../local-runtime-v2/src/infra/db/client.js");
      const { PTC_SHARED_COHORT_KEY } = await import(
        "../../../local-runtime-v2/src/application/session/ptc-webui-default-state.js"
      );
      const { preferences } = await import("../../../local-runtime-v2/src/infra/db/schema/preferences.js");
      const seeder = new DatabaseClient({ dataDir });
      const sharedValue = JSON.stringify({ cohort: "existing", decidedAt: 3 });
      const overlayValue = JSON.stringify({
        schemaVersion: 2,
        subjectFingerprint: "fp",
        cohort: "new",
        remoteApplied: true,
        appliedValue: true,
      });
      const overlayKey = "ptc-default-webui-state:guard-existing";
      seeder.db.insert(preferences).values({ key: PTC_SHARED_COHORT_KEY, valueJson: sharedValue }).run();
      seeder.db.insert(preferences).values({ key: overlayKey, valueJson: overlayValue }).run();
      seeder.close();

      // Flag off (the shipped default): no port, so the guard-off path must not
      // touch either existing record and the Settings answer is config-only.
      const assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-guard-off" });
      cleanup.push(async () => {
        await assembled.host.apiHost.close().catch(() => undefined);
      });
      const port = createHarnessPortFromHost(assembled.host);
      const view = await port.getPtcSwitch!();
      expect(view.mode).toBe("native");
      expect("remote" in view).toBe(false);

      const verify = new DatabaseClient({ dataDir });
      const rows = verify.db.select().from(preferences).all();
      verify.close();
      expect(rows.find((row) => row.key === PTC_SHARED_COHORT_KEY)?.valueJson).toBe(sharedValue);
      expect(rows.find((row) => row.key === overlayKey)?.valueJson).toBe(overlayValue);
      expect(rows.filter((row) => row.key.startsWith("ptc-default-webui-state:")).length).toBe(1);
    },
    240_000,
  );

  it(
    "activates the remote-default port from the real config flag",
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), "webui-ptc-flag-"));
      cleanup.push(() => removeRealHostDataDir(dataDir));
      process.env.MAVIS_REGION = "en";
      process.env.MAVIS_BUILD_ENV = "prod";
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();
      await writeFile(
        join(dataDir, "config.yaml"),
        ["# product-entry flag fixture", "beta:", "  webuiPtcDefault: true", ""].join("\n"),
        { mode: 0o600 },
      );

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-flag" });
      cleanup.push(async () => {
        await assembled.host.apiHost.close().catch(() => undefined);
      });
      const port = createHarnessPortFromHost(assembled.host);
      // No login during this boot, so the resolver answers signed-out. The
      // presence of that resolver-specific reason proves the product entry
      // (config.yaml -> assembly) wired the port, not a test option.
      const view = await port.getPtcSwitch!();
      expect(view).toMatchObject({ mode: "native", source: "build", remote: "signed-out" });
    },
    240_000,
  );

  // Opt-in real-chain case. It reads the operator's existing prod/cn OAuth
  // credential (never printed) and exercises the production reader against the
  // real service. The account id comes from the server's own /user/info answer,
  // not from a client assertion, so the read is authenticated as that subject.
  // Skipped unless WEBUI_PTC_REAL_ENDPOINT=1: the suite never depends on network.
  it.skipIf(process.env.WEBUI_PTC_REAL_ENDPOINT !== "1")(
    "reads the authenticated agent_config through the production reader",
    async () => {
      const { readFile, readdir, stat } = await import("node:fs/promises");
      const { homedir } = await import("node:os");
      const { createHash } = await import("node:crypto");
      const { createWebuiPtcDefaultReader } = await import(
        "../../src/runtime/ptc-default-reader.js"
      );
      const { webuiFirstPartySignatureHeaders } = await import("../../src/runtime/signing.js");
      // Portable across machines and regions: find the newest usable PRODUCTION
      // login in the shared OAuth namespace instead of hard-coding `prod/cn`.
      // Only `prod` can reach the real agent host; test/dev/staging presets point
      // at reserved test hosts, so those scopes are skipped honestly.
      const authRoot = join(homedir(), ".minimax", "auth");
      const candidates: Array<{ token: string; origin: string; scope: string; modifiedAt: number }> = [];
      for (const buildEnv of ["prod"]) {
        for (const region of ["cn", "en"]) {
          const scopeDir = join(authRoot, buildEnv, region, "mcode-public");
          let state: { status?: string } | undefined;
          try {
            state = JSON.parse(await readFile(join(scopeDir, "auth-state.json"), "utf8")) as { status?: string };
          } catch {
            continue;
          }
          if (!state.status || !["authenticated", "authorizing", "refreshing", "expired", "scope_upgrade_required"].includes(state.status)) continue;
          let store: { records?: Record<string, { accessToken?: string; expiresAtMs?: number }> };
          try {
            store = JSON.parse(await readFile(join(scopeDir, "auth.json"), "utf8")) as typeof store;
          } catch {
            continue;
          }
          const record = Object.values(store.records ?? {})[0];
          if (!record?.accessToken || typeof record.expiresAtMs !== "number" || record.expiresAtMs - Date.now() < 120_000) continue;
          const modifiedAt = (await stat(join(scopeDir, "auth-state.json"))).mtimeMs;
          candidates.push({
            token: record.accessToken,
            origin: region === "cn" ? "https://agent.minimax.cn" : "https://agent.minimax.io",
            scope: `${buildEnv}/${region}`,
            modifiedAt,
          });
        }
      }
      candidates.sort((left, right) => right.modifiedAt - left.modifiedAt);
      const credential = candidates[0];
      if (!credential) {
        throw new Error(
          "no usable production OAuth login in the shared namespace (needs an authenticated prod/cn or prod/en scope)",
        );
      }
      const token = credential.token;
      const origin = credential.origin;
      const now = Date.now();
      const infoUrl = new URL("/v1/api/user/info", origin);
      infoUrl.search = new URLSearchParams({
        device_platform: "mcode",
        biz_id: "3",
        app_id: "3001",
        version_code: "22201",
        unix: String(now),
        timezone_offset: "28800",
        sys_language: "zh",
        lang: "zh",
        device_id: "0",
        os_name: process.platform,
        browser_name: "mcode",
        user_id: "0",
        client: "mcode",
      }).toString();
      const infoResponse = await fetch(infoUrl, {
        headers: {
          Accept: "application/json",
          "User-Agent": "MiniMaxCode",
          Authorization: `Bearer ${token}`,
          ...webuiFirstPartySignatureHeaders({
            pathWithSearch: `${infoUrl.pathname}${infoUrl.search}`,
            nowMs: now,
          }),
        },
        signal: AbortSignal.timeout(8_000),
      });
      expect(infoResponse.status).toBe(200);
      const infoBody = (await infoResponse.json()) as {
        data?: { userInfo?: { realUserID?: string } };
      };
      const realUserID = infoBody.data?.userInfo?.realUserID;
      expect(typeof realUserID).toBe("string");
      expect((realUserID as string).length).toBeGreaterThan(0);

      const read = createWebuiPtcDefaultReader({
        getAuth: () => ({ accessToken: token, realUserID }),
        getOrigin: () => origin,
      });
      // V1-b against the real service: the production port's verifySubject asks
      // the server which account this token is and compares it with the subject.
      const { createWebuiPtcDefaultPort } = await import("../../src/runtime/ptc-default-reader.js");
      const port = createWebuiPtcDefaultPort({
        enabled: true,
        subjectsVerified: false,
        appVersion: "real-endpoint",
        configGetter: () => ({}),
        fallbackOrigin: origin,
        auth: { getter: () => ({ accessToken: token, realUserID }) },
      });
      expect(port).toBeDefined();
      expect(await port!.verifySubject({ uid: realUserID as string, epoch: 1 })).toBe(true);
      const answer = await read({ uid: realUserID as string });
      expect(answer).toMatchObject({ configured: true });
      expect(typeof answer?.hit).toBe("boolean");
      if (answer?.configured) expect(typeof answer.enabled).toBe("boolean");
      // The answer carries no credential and no account id.
      expect(JSON.stringify(answer)).not.toContain(token);
      expect(JSON.stringify(answer)).not.toContain(realUserID as string);
      void createHash;
    },
    240_000,
  );

  it(
    "lets an explicit host option disable a config-enabled port",
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), "webui-ptc-forced-off-"));
      cleanup.push(() => removeRealHostDataDir(dataDir));
      process.env.MAVIS_REGION = "en";
      process.env.MAVIS_BUILD_ENV = "prod";
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();
      await writeFile(
        join(dataDir, "config.yaml"),
        ["# forced-off fixture", "beta:", "  webuiPtcDefault: true", ""].join("\n"),
        { mode: 0o600 },
      );
      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      // The host option is the whole answer when present: an embedding that
      // forces P1 off must beat a deployment flag it did not set.
      const assembled = await createWebuiRuntimeHost({
        dataDir,
        appVersion: "ptc-forced-off",
        webuiPtcDefault: { enabled: false },
      });
      cleanup.push(async () => {
        await assembled.host.apiHost.close().catch(() => undefined);
      });
      const port = createHarnessPortFromHost(assembled.host);
      const view = await port.getPtcSwitch!();
      expect("remote" in view).toBe(false);
    },
    240_000,
  );
});
