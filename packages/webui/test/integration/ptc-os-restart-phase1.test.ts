/**
 * Phase 1 of the OS-process restart acceptance (§4.2 item 3).
 *
 * This file and phase 2 run as two separate vitest processes over one data
 * directory. This process produces the reminder the REAL way: the production
 * host compacts a long Turn through the automatic compactor, which persists the
 * hidden `ptc_compaction_reminder` marker in canonical history. Nothing here
 * writes that marker by hand.
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  SESSION_FILE,
  countCompactionMarkers,
  findCompactionMarker,
  restartDataDir,
  setRestartEnvironment,
  startModelStub,
  writeRestartConfig,
} from "./ptc-restart-helpers.js";

describe("PTC restart phase 1 (produce a real compaction)", () => {
  it.skipIf(process.env.PTC_OS_RESTART_PHASE !== "produce")(
    "compacts a long Turn and persists the marker before the process exits",
    async () => {
      const dataDir = restartDataDir();
      expect(dataDir, "PTC_OS_RESTART_DATA_DIR must name the shared isolated data dir").not.toBe("");
      const stub = await startModelStub({ toolCall: true });
      try {
        setRestartEnvironment(dataDir);
        await writeRestartConfig(dataDir, stub, { compactionTriggerAt: 30000 });
        (await import("@mavis/config")).resetConfig();

        const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
        const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
        const host = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-os-restart-a" });
        try {
          const port = createHarnessPortFromHost(host.host);
          const created = await port.createSession({ name: "main", workspaceDir: join(dataDir, "workspace") });
          const sessionId = created.session?.sessionId as string;
          expect(typeof sessionId).toBe("string");

          // One short Turn: the stub answers with a single run_code call whose
          // program returns a large result, so the ITERATION request compacts
          // after the child result. Compacting there is what makes the PTC
          // restorer persist its marker (no user reminder survives the summary).
          const sent = await port.sendMessage({ id: sessionId, content: "run the compaction probe" });
          expect(sent.ok).toBe(true);
          if (sent.ok) for await (const _frame of sent.source) void _frame;

          const marker = await findCompactionMarker(dataDir);
          expect(
            marker,
            "the production compactor must persist a ptc_compaction_reminder marker",
          ).toBeDefined();
          expect(marker?.text.length).toBeGreaterThan(0);
          // The compaction produced exactly one marker, not one per attempt.
          expect(await countCompactionMarkers(dataDir)).toBe(1);
          await writeFile(join(dataDir, SESSION_FILE), sessionId, "utf8");
        } finally {
          await host.host.apiHost.close().catch(() => undefined);
        }
      } finally {
        await stub.close();
      }
    },
    240_000,
  );
});
