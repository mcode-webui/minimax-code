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
afterEach(async () => {
  if (previousBuildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = previousBuildEnv;
  if (previousRegion === undefined) delete process.env.MAVIS_REGION;
  else process.env.MAVIS_REGION = previousRegion;
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe("PTC session mode through the real WebUI host", () => {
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
