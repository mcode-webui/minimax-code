import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildLocalExtensionTool } from "@mavis/agent-tools/desktop";

import { createExtensionService } from "./extension.service.js";
import { createExtensionToolAdapter } from "./extension-tool-adapter.js";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function execute(tool: ReturnType<typeof buildLocalExtensionTool>, input: unknown, sessionId = "session-1") {
  return (tool as unknown as { impl: { execute: (ctx: unknown, input: unknown, signal?: AbortSignal) => Promise<{ text: string; isError?: boolean }> } }).impl.execute(
    { sessionId },
    input,
    undefined,
  );
}

describe("extension agent tool", () => {
  it("runs init, preview, inspect and withdraw through the tool result envelope", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "extension-tool-"));
    dirs.push(dataDir);
    const service = createExtensionService({ dataDir });
    const tool = buildLocalExtensionTool(createExtensionToolAdapter(service));

    const init = await execute(tool, { action: "init", pluginId: "sprint-board", title: "Sprint" });
    expect(init.isError).toBeUndefined();
    expect(JSON.parse(init.text)).toMatchObject({ ok: true, action: "init", result: { pluginId: "sprint-board" } });

    const preview = await execute(tool, { action: "preview", pluginId: "sprint-board" });
    expect(JSON.parse(preview.text)).toMatchObject({
      ok: true,
      action: "preview",
      result: { status: "activated" },
    });

    const inspect = await execute(tool, { action: "inspect", pluginId: "sprint-board" });
    expect(JSON.parse(inspect.text)).toMatchObject({
      ok: true,
      action: "inspect",
      result: { preview: { entries: ["above-prompt"] } },
    });

    const withdraw = await execute(tool, { action: "withdraw", pluginId: "sprint-board" });
    expect(JSON.parse(withdraw.text)).toMatchObject({ ok: true, action: "withdraw", result: { withdrawn: true } });
  });

  it("rejects invalid arguments and runs the scaffolded extension test", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "extension-tool-"));
    dirs.push(dataDir);
    const service = createExtensionService({ dataDir });
    const tool = buildLocalExtensionTool(createExtensionToolAdapter(service));

    const bad = await execute(tool, { action: "inspect", pluginId: "Bad Name" });
    expect(bad.isError).toBe(true);
    expect(JSON.parse(bad.text)).toMatchObject({ ok: false, error: { code: "INVALID_ARGUMENTS" } });

    await execute(tool, { action: "init", pluginId: "sprint-board" });
    const test = await execute(tool, { action: "test", pluginId: "sprint-board" });
    expect(test.isError).toBeUndefined();
    expect(JSON.parse(test.text)).toMatchObject({
      ok: true,
      action: "test",
      result: { status: "ran", report: { passed: 1, failed: 0 } },
    });
  });
});
