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

function readRequestMessages(body: string): string[] {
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
    });
  } catch {
    return [];
  }
}

function firstRequestHasCustomType(body: string): boolean {
  try {
    const parsed = JSON.parse(body) as { messages?: Array<{ customType?: unknown }> };
    return (parsed.messages ?? []).some((message) => typeof message.customType === "string");
  } catch {
    return false;
  }
}

function readMarkerMessages(
  body: string,
  expected: string,
): Array<{ readonly customType?: string }> {
  try {
    const parsed = JSON.parse(body) as {
      messages?: Array<{ content?: unknown; customType?: unknown }>;
    };
    return (parsed.messages ?? []).flatMap((message) => {
      const content = message.content;
      const texts =
        typeof content === "string"
          ? [content.trim()]
          : Array.isArray(content)
            ? content.flatMap((part) =>
                part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
                  ? [(part as { text: string }).text.trim()]
                  : [],
              )
            : [];
      if (!texts.includes(expected)) return [];
      return [
        {
          ...(typeof message.customType === "string"
            ? { customType: message.customType }
            : {}),
        },
      ];
    });
  } catch {
    return [];
  }
}

function markerCount(body: string, expected: string): number {
  try {
    const parsed = JSON.parse(body) as { messages?: Array<{ content?: unknown }> };
    return (parsed.messages ?? [])
      .flatMap((message) => {
        const content = message.content;
        if (typeof content === "string") return [content.trim()];
        if (!Array.isArray(content)) return [];
        return content.flatMap((part) =>
          part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
            ? [(part as { text: string }).text.trim()]
            : [],
        );
      })
      .filter((content) => content === expected).length;
  } catch {
    return 0;
  }
}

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

      // This process requests no program, so its Turn makes exactly one model
      // request: there is no iteration and therefore no compaction here. The
      // first request assertion is therefore strictly "after restart, before any
      // phase-2 compaction"; the only marker source is phase 1's history.
      const stub = await startModelStub({ toolCall: false });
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
          // The review's strict requirement: the FIRST model request after the
          // restart carries the persisted marker exactly once. Phase 2 omits the
          // compaction trigger, so this process cannot compact and cannot create
          // the marker it is asserting; the only source is phase 1's history.
          // One request, so this process cannot have compacted before it.
          expect(turnBodies).toHaveLength(1);
          const firstRequest = turnBodies[0]!;
          expect(markerCount(firstRequest, expectedMarker)).toBe(1);
          // The same reminder sentence also appears inside the turn's user
          // prefix. Counting only messages whose content EQUALS the persisted
          // marker excludes that source; assert both halves so the distinction is
          // visible: at least one message CONTAINS the sentence, exactly one is
          // equal to it.
          const firstMessages = readRequestMessages(firstRequest);
          const containing = firstMessages.filter((text) => text.includes(expectedMarker));
          expect(containing.length).toBeGreaterThanOrEqual(1);
          expect(containing.filter((text) => text === expectedMarker)).toHaveLength(1);

          // If request conversion preserves the custom marker type, use that
          // structured identity directly; otherwise the protocol has reduced the
          // marker to text and exact-content equality is the boundary this test
          // can claim (reported as such).
          const structuredMarkers = readMarkerMessages(firstRequest, expectedMarker);
          expect(structuredMarkers).toHaveLength(1);
          if (firstRequestHasCustomType(firstRequest)) {
            expect(structuredMarkers[0]?.customType).toBe("ptc_compaction_reminder");
          }

          // Counterexample that would fail a prefix-counting implementation: a
          // user message that only CONTAINS the same sentence is not a marker.
          const prefixMessage = JSON.stringify({ messages: [{ role: "user", content: `${expectedMarker}\n\nand again after restart` }] });
          expect(markerCount(prefixMessage, expectedMarker)).toBe(0);

          // Self-check that the assertion can fail: the same first request with
          // its marker messages removed must count zero. A counting bug that
          // always returned one would not survive this.
          const withoutMarker = JSON.parse(firstRequest) as { messages?: Array<{ content?: unknown }> };
          withoutMarker.messages = (withoutMarker.messages ?? []).filter((message) => {
            const content = message.content;
            const texts =
              typeof content === "string"
                ? [content.trim()]
                : Array.isArray(content)
                  ? content.flatMap((part) =>
                      part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
                        ? [(part as { text: string }).text.trim()]
                        : [],
                    )
                  : [];
            return !texts.includes(expectedMarker);
          });
          expect(markerCount(JSON.stringify(withoutMarker), expectedMarker)).toBe(0);

          // Later requests of the same Turn may repeat the single persisted
          // marker (e.g. a shared-prefix request), but never more than once.
          for (const body of turnBodies.slice(1)) {
            expect(markerCount(body, expectedMarker)).toBeLessThanOrEqual(1);
          }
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
