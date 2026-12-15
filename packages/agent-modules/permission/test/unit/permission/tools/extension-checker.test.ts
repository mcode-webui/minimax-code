import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createToolPermissionContext,
  EXTENSION_DEV_ROOT_SEGMENTS,
  ExtensionToolPermissionChecker,
  PermissionEngine,
} from "../../../../src/index.js";
import { registerDefaultCheckers } from "../../../../src/tools/index.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function context(dataDir: string, sessionId = "session-1", rules: unknown[] = []) {
  return createToolPermissionContext({
    workingDirectory: dataDir,
    dataDir,
    homeDir: dataDir,
    sessionId,
    platform: process.platform,
    shellFamily: "posix",
    rules: rules as never,
  });
}

function devDirectory(dataDir: string, pluginId = "sprint-board", sessionId = "session-1"): string {
  const dir = path.join(dataDir, ...EXTENSION_DEV_ROOT_SEGMENTS, sessionId, pluginId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe("ExtensionToolPermissionChecker", () => {
  it("allows init/inspect/withdraw and asks for preview and outside test runs", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-perm-"));
    dirs.push(dataDir);
    const checker = new ExtensionToolPermissionChecker();
    const ctx = context(dataDir);
    for (const action of ["init", "inspect", "withdraw"]) {
      expect(
        checker.checkPermissions("extension", { action, pluginId: "sprint-board" }, ctx),
      ).toMatchObject({ behavior: "allow" });
    }
    expect(
      checker.checkPermissions("extension", { action: "preview", pluginId: "sprint-board" }, ctx),
    ).toMatchObject({
      behavior: "ask",
      reason: { type: "safetyCheck" },
      ruleContents: ["preview"],
    });
    const dev = devDirectory(dataDir);
    const insideTest = checker.checkPermissions(
      "extension",
      { action: "test", pluginId: "sprint-board", sourcePath: dev },
      ctx,
    );
    expect(insideTest).toMatchObject({ behavior: "allow" });
    const nestedTest = checker.checkPermissions(
      "extension",
      { action: "test", pluginId: "sprint-board", sourcePath: path.join(dev, "hooks") },
      ctx,
    );
    expect(nestedTest).toMatchObject({ behavior: "allow" });
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "ext-outside-"));
    dirs.push(outside);
    const outsideTest = checker.checkPermissions(
      "extension",
      { action: "test", pluginId: "sprint-board", sourcePath: outside },
      ctx,
    );
    expect(outsideTest).toMatchObject({
      behavior: "ask",
      ruleContents: ["test"],
      reason: { type: "safetyCheck" },
    });
  });

  it("honours action rules, whole-tool rules and deny precedence", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-perm-"));
    dirs.push(dataDir);
    const checker = new ExtensionToolPermissionChecker();
    const allowPreview = {
      source: "session",
      ruleBehavior: "allow",
      ruleValue: { toolName: "extension", ruleContent: "preview" },
    };
    expect(
      checker.checkPermissions(
        "extension",
        { action: "preview", pluginId: "sprint-board" },
        context(dataDir, "session-1", [allowPreview]),
      ),
    ).toMatchObject({ behavior: "allow", reason: { type: "rule" } });
    const denyTest = {
      source: "global",
      ruleBehavior: "deny",
      ruleValue: { toolName: "extension", matcher: { kind: "command", pattern: "test" } },
    };
    const allowTest = {
      source: "session",
      ruleBehavior: "allow",
      ruleValue: { toolName: "extension", ruleContent: "test" },
    };
    expect(
      checker.checkPermissions(
        "extension",
        { action: "test", pluginId: "sprint-board", sourcePath: "/tmp/somewhere" },
        context(dataDir, "session-1", [allowTest, denyTest]),
      ),
    ).toMatchObject({ behavior: "deny", reason: { type: "rule" } });
    const wholeToolAsk = {
      source: "global",
      ruleBehavior: "ask",
      ruleValue: { toolName: "extension", matcher: { kind: "tool" } },
    };
    expect(
      checker.checkPermissions(
        "extension",
        { action: "preview", pluginId: "sprint-board" },
        context(dataDir, "session-1", [wholeToolAsk, allowPreview]),
      ),
    ).toMatchObject({ behavior: "ask", reason: { type: "rule" } });
  });

  it("uses real paths so a symlink cannot alias an outside directory into the dev directory", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-perm-"));
    dirs.push(dataDir);
    const dev = devDirectory(dataDir);
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "ext-outside-"));
    dirs.push(outside);
    const link = path.join(dataDir, "alias");
    fs.symlinkSync(outside, link);
    const checker = new ExtensionToolPermissionChecker();
    expect(
      checker.checkPermissions(
        "extension",
        { action: "test", pluginId: "sprint-board", sourcePath: link },
        context(dataDir),
      ),
    ).toMatchObject({ behavior: "ask" });
    expect(
      checker.checkPermissions(
        "extension",
        { action: "test", pluginId: "sprint-board", sourcePath: `${dev}/../${path.basename(dev)}` },
        context(dataDir),
      ),
    ).toMatchObject({ behavior: "allow" });
  });

  it("is registered by registerDefaultCheckers", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ext-perm-"));
    dirs.push(dataDir);
    const engine = new PermissionEngine();
    registerDefaultCheckers(engine);
    const decision = engine.checkPermission(
      "extension",
      { action: "preview", pluginId: "sprint-board" },
      context(dataDir),
      { policyOwner: "core" },
    );
    expect(decision.behavior).toBe("ask");
    expect(decision.ruleContents).toEqual(["preview"]);
  });
});
