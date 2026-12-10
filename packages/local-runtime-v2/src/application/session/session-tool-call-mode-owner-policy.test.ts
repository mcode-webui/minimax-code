import { describe, expect, it } from "vitest";

import {
  ownsConfigToolCallMode,
  toolCallModePolicyForOwner,
} from "./session-tool-call-mode-owner-policy.js";

const policy = () => ({ current: () => ({ mode: "ptc" as const, source: "build" as const }) });

describe("tool call mode ownership", () => {
  it("lets the WebUI owner read its config", () => {
    expect(ownsConfigToolCallMode("webui")).toBe(true);
    expect(toolCallModePolicyForOwner("webui", policy)?.current().mode).toBe("ptc");
  });

  it("keeps every pre-existing owner on its previous default", () => {
    // The TUI and mcode exec had no policy wired before this change; giving
    // them one here would flip their sessions to PTC without a TUI/exec test.
    for (const owner of ["tui", "cli", "electron", "runtime", undefined]) {
      expect(ownsConfigToolCallMode(owner), String(owner)).toBe(false);
      expect(toolCallModePolicyForOwner(owner, policy), String(owner)).toBeUndefined();
    }
  });
});
