/**
 * Phase 2 of the OS-process restart acceptance (§4.2 item 3).
 *
 * A NEW process boots a NEW host over the data directory phase 1 left behind
 * (including the marker its real compaction persisted) and sends the next
 * request. The marker must appear exactly once in that request.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  SESSION_FILE,
  findCompactionMarker,
  restartDataDir,
  setRestartEnvironment,
  startModelStub,
  writeRestartConfig,
} from "./ptc-restart-helpers.js";

describe("PTC restart phase 2 (new OS process, next request)", () => {
  it.skipIf(process.env.PTC_OS_RESTART_PHASE !== "verify")(
    "sends the persisted reminder exactly once in the first request after restart",
    async () => {
      const dataDir = restartDataDir();
      expect(dataDir, "PTC_OS_RESTART_DATA_DIR must name the shared isolated data dir").not.toBe("");
      const sessionId = (await readFile(join(dataDir, SESSION_FILE), "utf8")).trim();
      expect(sessionId.length).toBeGreaterThan(0);

      const marker = await findCompactionMarker(dataDir);
      expect(marker, "phase 1 must have persisted the marker").toBeDefined();
      if (!marker) return;
      const expectedMarker = marker.text.trim();

      const stub = await startModelStub();
      try {
        setRestartEnvironment(dataDir);
        await writeRestartConfig(dataDir, stub);
        (await import("@mavis/config")).resetConfig();

        const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
        const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
        const host = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-os-restart-b" });
        try {
          const port = createHarnessPortFromHost(host.host);
          const sent = await port.sendMessage({ id: sessionId, content: "and again after restart" });
          expect(sent.ok).toBe(true);
          if (sent.ok) for await (const _frame of sent.source) void _frame;

          const turnBodies = stub.bodies.filter((body) => !body.includes("submit_session_title"));
          expect(turnBodies.length).toBeGreaterThan(0);
          // Count the persisted MARKER MESSAGE, not the reminder sentence: the
          // same sentence also appears in the turn's user prefix and the tool
          // descriptions, so a raw substring count would be inherently > 1.
          // Per request, the persisted marker message must appear at most once
          // (the plan's "same request, exactly once"); and at least one request
          // in the restarted turn must carry it, otherwise the restart lost it.
          const markerCountsPerRequest = turnBodies.map((body) => {
            try {
              const parsed = JSON.parse(body) as { messages?: Array<{ content?: unknown }> };
              return (parsed.messages ?? []).flatMap((message) => {
                const content = message.content;
                if (typeof content === "string") return [content.trim()];
                if (!Array.isArray(content)) return [];
                return content.flatMap((part) =>
                  part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
                    ? [(part as { text: string }).text.trim()]
                    : [],
                );
              }).filter((content) => content === expectedMarker).length;
            } catch {
              return 0;
            }
          });
          // Every request carries it at most once; a turn may make more than one
          // request (e.g. a shared-prefix checkpoint attempt), so more than one
          // request may legitimately contain the single persisted marker.
          expect(Math.max(...markerCountsPerRequest)).toBe(1);
          expect(markerCountsPerRequest.some((count) => count === 1)).toBe(true);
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
