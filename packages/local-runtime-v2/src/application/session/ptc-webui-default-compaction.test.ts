import { describe, expect, it, vi } from "vitest";

import { refreshToolCallModeAfterCompaction } from "../../service/session-system/sessions/support/tool-call-mode.js";
import { createPtcWebuiSessionPolicy } from "./ptc-webui-default-policy.js";
import type { PtcWebuiDecision, PtcWebuiResolver } from "./ptc-webui-default-resolver.js";

/**
 * D19: a WebUI Session adopts the new PTC decision only after a summary
 * (`llm_checkpoint`) compaction. A segment rebuild keeps recent tool calls, so
 * switching the catalog there would mix two tool tables in one history.
 */
const decision: PtcWebuiDecision = { mode: "ptc", source: "remote-webui", remote: "applied" };

function stubResolver(): PtcWebuiResolver {
  return {
    resolve: async () => decision,
    resolveCached: () => decision,
    prime: async () => decision,
    invalidate: () => undefined,
    describe: async () => decision,
  };
}

function sessions(toolCallMode: "ptc" | "native") {
  const update = vi.fn(async () => undefined);
  return {
    update,
    repo: {
      get: async () => ({ sessionId: "s1", toolCallMode }),
      update,
    },
  };
}

describe("PTC WebUI post-compaction refresh", () => {
  it("switches the Session after a summary compaction", async () => {
    const store = sessions("native");
    const policy = createPtcWebuiSessionPolicy({ resolver: stubResolver() });
    await refreshToolCallModeAfterCompaction(
      { policy, sessions: store.repo },
      "s1",
      "llm_checkpoint",
    );
    expect(store.update).toHaveBeenCalledWith("s1", { toolCallMode: "ptc" });
  });

  it("keeps the Session mode across a segment rebuild", async () => {
    const store = sessions("native");
    const policy = createPtcWebuiSessionPolicy({ resolver: stubResolver() });
    await refreshToolCallModeAfterCompaction(
      { policy, sessions: store.repo },
      "s1",
      "llm_segment_checkpoint",
    );
    expect(store.update).not.toHaveBeenCalled();
  });
});
