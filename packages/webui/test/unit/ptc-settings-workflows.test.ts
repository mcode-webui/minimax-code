// The PTC switch through the settings workflow owner.
//
// The owner is framework-free, so these run the real decisions the card
// delegates to: what a read reports (its own outcome, and whether the host has
// the capability at all), what a write sends and commits, and that a refusal
// leaves the last committed value alone instead of showing an intent that never
// landed.
//
// The port here is the narrow settings slice; the PTC methods are optional, so
// "absent" and "present and failing" are two distinct states and both are pinned.

import { describe, expect, it, vi } from "vitest";

import { createWebuiSettingsWorkflows } from "../../src/client/features/settings/application/settings-workflows.js";
import { WebuiWireError } from "../../src/shared/envelope.js";
import type { WebuiPtcSwitchView } from "../../src/shared/contracts/ptc.js";

function workflowsWith(port: Record<string, unknown>) {
  return createWebuiSettingsWorkflows({ port: port as never });
}

const followingBuild = (explicitMode: "ptc" | "native"): WebuiPtcSwitchView => ({
  mode: explicitMode,
  source: "build",
});

const writtenAs = (enabled: boolean): WebuiPtcSwitchView => ({
  mode: enabled ? "ptc" : "native",
  source: "user",
  explicit: enabled,
});

describe("reading the PTC switch", () => {
  it("reports the port's answer and exposes the capability", async () => {
    const answer: WebuiPtcSwitchView = { mode: "ptc", source: "remote-webui", remote: "on" };
    const workflows = workflowsWith({
      getPtcSwitch: async () => answer,
      setPtcSwitch: async () => answer,
    });

    expect(workflows.canReadPtcSwitch).toBe(true);
    expect(workflows.canWritePtcSwitch).toBe(true);

    const outcome = await workflows.loadPtcSwitch();
    expect(outcome.status).toBe("ready");
    if (outcome.status !== "ready") throw new Error("unreachable");
    expect(outcome.value).toEqual(answer);
    // The snapshot is what the card renders, so the same answer has to be there.
    expect(workflows.getSnapshot().ptcSwitch.value).toEqual(answer);
    workflows.dispose();
  });

  it("reports an absent capability as unsupported rather than an idle read", async () => {
    const workflows = workflowsWith({});

    expect(workflows.canReadPtcSwitch).toBe(false);
    expect(workflows.canWritePtcSwitch).toBe(false);

    const outcome = await workflows.loadPtcSwitch();
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") throw new Error("unreachable");
    expect(outcome.error instanceof Error && outcome.error.message).toBe(
      "当前运行时不支持 PTC 开关。",
    );
    // The panel reads the same fact off the snapshot, with the owner's wording.
    expect(workflows.getSnapshot().ptcSwitch).toEqual({
      status: "error",
      error: "当前运行时不支持 PTC 开关。",
    });
    workflows.dispose();
  });
});

describe("writing the PTC switch", () => {
  it("sends exactly the enabled boolean and commits the runtime's answer", async () => {
    const set = vi.fn(async ({ enabled }: { readonly enabled: boolean }) => writtenAs(enabled));
    const workflows = workflowsWith({
      getPtcSwitch: async () => followingBuild("native"),
      setPtcSwitch: set,
    });

    // The publication subscription a surface renders through is installed by the
    // first read, so the fixture opens the card before it toggles.
    await workflows.loadPtcSwitch();
    const before = workflows.getSnapshot().revision;

    const answered = await workflows.savePtcSwitch(true);

    expect(set).toHaveBeenCalledTimes(1);
    expect(set).toHaveBeenCalledWith({ enabled: true });
    // The runtime's answer wins over the intent in the component.
    expect(answered).toEqual(writtenAs(true));
    expect(workflows.getSnapshot().ptcSwitch.value).toEqual(writtenAs(true));
    expect(workflows.getSnapshot().revision).toBe(before + 1);
    workflows.dispose();
  });

  it("rejects a write against an absent capability", async () => {
    const workflows = workflowsWith({
      getPtcSwitch: async () => followingBuild("native"),
    });

    await expect(workflows.savePtcSwitch(true)).rejects.toThrow(
      "当前运行时不支持 PTC 开关。",
    );
    workflows.dispose();
  });

  it("keeps the committed value when the runtime refuses the write", async () => {
    // The wire's own refusal shape: a structured error the command layer raises
    // (`permission_denied` is classified as `refused`, an answer rather than a
    // transport fact). A refused write did not happen, so the card must keep
    // showing what was last accepted.
    const refusal = new WebuiWireError("permission_denied", "写 PTC 开关被拒绝", "ptc-write");
    const committed = followingBuild("native");
    const workflows = workflowsWith({
      getPtcSwitch: async () => committed,
      setPtcSwitch: async () => {
        throw refusal;
      },
    });

    await workflows.loadPtcSwitch();
    const before = workflows.getSnapshot().ptcSwitch;

    await expect(workflows.savePtcSwitch(true)).rejects.toBe(refusal);

    expect(workflows.getSnapshot().ptcSwitch).toEqual(before);
    expect(workflows.getSnapshot().ptcSwitch.value).toEqual(committed);
    workflows.dispose();
  });
});
