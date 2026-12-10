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
      await writeFile(join(dataDir, "config.yaml"), "# shared-resolver fixture\n", { mode: 0o600 });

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
      expect(before).toMatchObject({ mode: "native", source: "build" });
      expect(session.session?.toolCallMode).toBe("native");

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
});
