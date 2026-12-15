import { describe, expect, it, vi } from "vitest";

import { createWebuiSettingsWorkflows } from "../../src/client/features/settings/application/settings-workflows.js";
import { WebuiWireError } from "../../src/shared/envelope.js";

function workflowsWith(port: Record<string, unknown>) {
  return createWebuiSettingsWorkflows({ port: port as never });
}

const CASES = [
  {
    name: "prompt suggestion",
    load: "loadPromptSuggestionEnabled",
    save: "savePromptSuggestionEnabled",
    getter: "getPromptSuggestionEnabled",
    setter: "setPromptSuggestionEnabled",
    canRead: "canReadPromptSuggestionEnabled",
    canWrite: "canWritePromptSuggestionEnabled",
    resource: "promptSuggestionEnabled",
    missing: "当前运行时不支持下一句建议开关。",
  },
  {
    name: "Mini App suggestion",
    load: "loadMiniAppSuggestionEnabled",
    save: "saveMiniAppSuggestionEnabled",
    getter: "getMiniAppSuggestionEnabled",
    setter: "setMiniAppSuggestionEnabled",
    canRead: "canReadMiniAppSuggestionEnabled",
    canWrite: "canWriteMiniAppSuggestionEnabled",
    resource: "miniAppSuggestionEnabled",
    missing: "当前运行时不支持轻应用创建建议开关。",
  },
] as const;

describe.each(CASES)("$name switch settings workflow", (testCase) => {
  it("reads the port answer and reports capability", async () => {
    const workflows = workflowsWith({
      [testCase.getter]: async () => true,
      [testCase.setter]: async ({ enabled }: { enabled: boolean }) => enabled,
    });
    expect(workflows[testCase.canRead]).toBe(true);
    expect(workflows[testCase.canWrite]).toBe(true);
    const outcome = await workflows[testCase.load]();
    expect(outcome.status).toBe("ready");
    if (outcome.status !== "ready") throw new Error("unreachable");
    expect(outcome.value).toBe(true);
    expect(workflows.getSnapshot()[testCase.resource]?.value).toBe(true);
    workflows.dispose();
  });

  it("reports the absent capability as unsupported", async () => {
    const workflows = workflowsWith({});
    expect(workflows[testCase.canRead]).toBe(false);
    expect(workflows[testCase.canWrite]).toBe(false);
    const outcome = await workflows[testCase.load]();
    expect(outcome.status).toBe("failed");
    if (outcome.status !== "failed") throw new Error("unreachable");
    expect(outcome.error instanceof Error && outcome.error.message).toBe(
      testCase.missing,
    );
    expect(workflows.getSnapshot()[testCase.resource]).toEqual({
      status: "error",
      error: testCase.missing,
    });
    workflows.dispose();
  });

  it("sends the boolean, commits the runtime answer and advances the revision", async () => {
    const set = vi.fn(async ({ enabled }: { readonly enabled: boolean }) => !enabled);
    const workflows = workflowsWith({
      [testCase.getter]: async () => false,
      [testCase.setter]: set,
    });
    await workflows[testCase.load]();
    const before = workflows.getSnapshot().revision;

    const answered = await workflows[testCase.save](false);

    expect(set).toHaveBeenCalledWith({ enabled: false });
    expect(answered).toBe(true);
    expect(workflows.getSnapshot()[testCase.resource]?.value).toBe(true);
    expect(workflows.getSnapshot().revision).toBe(before + 1);
    workflows.dispose();
  });

  it("rejects a write against an absent capability", async () => {
    const workflows = workflowsWith({});
    await expect(workflows[testCase.save](true)).rejects.toThrow(testCase.missing);
    workflows.dispose();
  });

  it("keeps the committed value when the runtime refuses the write", async () => {
    const refusal = new WebuiWireError("permission_denied", "写开关被拒绝", "test");
    const workflows = workflowsWith({
      [testCase.getter]: async () => true,
      [testCase.setter]: async () => {
        throw refusal;
      },
    });
    await workflows[testCase.load]();
    const before = workflows.getSnapshot()[testCase.resource];
    await expect(workflows[testCase.save](false)).rejects.toBe(refusal);
    expect(workflows.getSnapshot()[testCase.resource]).toEqual(before);
    expect(workflows.getSnapshot()[testCase.resource]?.value).toBe(true);
    workflows.dispose();
  });
});
