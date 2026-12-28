// Unit tests for M3 6 atomic GUI tools, UI Automation tree, and sensitive redline guard.

import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLanMeshService } from "../../src/runtime/lan-mesh/service.js";
import { createLanDesktopService } from "../../src/runtime/lan-desktop/service.js";
import { LAN_DESKTOP_TOOL_DEFINITIONS } from "../../src/runtime/lan-desktop/tools.js";
import type {
  LanDesktopNativeBackend,
  LanDesktopUiTreeRaw,
} from "../../src/runtime/lan-desktop/win32-bridge.js";
import type { LanDesktopSensitiveHit } from "../../src/shared/contracts/lan-desktop.js";

function createTestSetup(initialTree: LanDesktopUiTreeRaw) {
  const dir = mkdtempSync(join(tmpdir(), "lan-m3-"));
  let tree = initialTree;
  const executed: string[] = [];
  const backend: LanDesktopNativeBackend = {
    supported: true,
    getScreenSize: async () => ({ width: 1000, height: 1000 }),
    getCursorPos: async () => ({ x: 50, y: 50 }),
    captureJpeg: async () => ({
      width: 1000,
      height: 1000,
      dataBase64: Buffer.from("jpeg-bytes").toString("base64"),
    }),
    sendPointer: async (input) => {
      executed.push(`pointer:${input.action}:${input.x},${input.y}`);
    },
    sendWheel: async (input) => {
      executed.push(`wheel:${input.deltaY}`);
    },
    sendKey: async (input) => {
      executed.push(`key:${(input.modifiers ?? []).join("+")}+${input.key}`);
    },
    typeTextViaClipboard: async (text) => {
      executed.push(`type:${text}`);
    },
    getUiTree: async () => tree,
    dispose: async () => undefined,
  };
  const mesh = createLanMeshService({
    dataDir: dir,
    ignoreEnvFlag: true,
    deviceName: "Node-M3",
  });
  const desktop = createLanDesktopService({
    mesh,
    backend,
    brakePollIntervalMs: 5_000,
  });
  return {
    desktop,
    executed,
    setTree: (next: LanDesktopUiTreeRaw) => {
      tree = next;
    },
    cleanup: async () => {
      await desktop.dispose();
      await mesh.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("M3 6 atomic GUI tools and sensitive redline guard", () => {
  it("exposes and executes all 6 atomic tools cleanly on safe windows", async () => {
    expect(LAN_DESKTOP_TOOL_DEFINITIONS.map((t) => t.name)).toEqual([
      "desktop_screenshot",
      "desktop_ui_tree",
      "desktop_click",
      "desktop_mouse",
      "desktop_type",
      "desktop_hotkey",
    ]);

    const setup = createTestSetup({
      windowTitle: "无标题 - 记事本",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [
        {
          id: "c-1",
          name: "文本编辑器",
          controlType: "ControlType.Edit",
          isPassword: false,
          isEnabled: true,
          bounds: { x: 100, y: 100, width: 600, height: 400 },
          center: { x: 400, y: 300 },
        },
      ],
    });
    try {
      const shot = await setup.desktop.invokeTool({ tool: "desktop_screenshot" });
      expect(shot.ok).toBe(true);

      const tree = await setup.desktop.invokeTool({ tool: "desktop_ui_tree" });
      expect(tree.ok).toBe(true);

      expect((await setup.desktop.invokeTool({ tool: "desktop_click", args: { x: 400, y: 300 } })).ok).toBe(true);
      expect((await setup.desktop.invokeTool({ tool: "desktop_mouse", args: { action: "wheel", x: 400, y: 300, deltaY: -120 } })).ok).toBe(true);
      expect((await setup.desktop.invokeTool({ tool: "desktop_type", args: { text: "蜂巢虚拟桌面测试成功" } })).ok).toBe(true);
      expect((await setup.desktop.invokeTool({ tool: "desktop_hotkey", args: { key: "s", modifiers: ["ctrl"] } })).ok).toBe(true);

      expect(setup.executed).toContain("type:蜂巢虚拟桌面测试成功");
      expect(setup.executed).toContain("key:ctrl+s");
    } finally {
      await setup.cleanup();
    }
  });

  it("intercepts password, payment, UAC, and destructive delete redlines and trips brake", async () => {
    const setup = createTestSetup({
      windowTitle: "系统登录",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [
        {
          id: "pwd",
          name: "账户",
          controlType: "ControlType.Edit",
          isPassword: true,
          isEnabled: true,
          bounds: { x: 100, y: 100, width: 200, height: 40 },
          center: { x: 200, y: 120 },
        },
      ],
    });
    const intercepted: LanDesktopSensitiveHit[] = [];
    setup.desktop.setSensitiveInterceptHandler((hit) => {
      intercepted.push(hit);
      return `approval-${intercepted.length}`;
    });

    try {
      // 1. Password box (IsPassword=true)
      const r1 = await setup.desktop.invokeTool({
        tool: "desktop_click",
        args: { x: 200, y: 120 },
      });
      expect(r1.ok).toBe(false);
      expect(r1.status).toBe(423);
      expect(r1.code).toBe("SENSITIVE_ACTION_INTERCEPTED");
      expect(r1.sensitiveHit?.category).toBe("password");
      expect(r1.sensitiveHit?.approvalId).toBe("approval-1");
      expect(setup.desktop.brakeGuard.getSnapshot().state).toBe("PAUSED_BY_HUMAN");
      expect(setup.executed).toHaveLength(0);

      // While paused by human, mutating tools return 409 while read-only tools work.
      const blocked = await setup.desktop.invokeTool({
        tool: "desktop_type",
        args: { text: "should-block" },
      });
      expect(blocked.status).toBe(409);
      expect(blocked.code).toBe("HUMAN_TAKEOVER_CONFLICT");
      expect((await setup.desktop.invokeTool({ tool: "desktop_screenshot" })).ok).toBe(true);

      // 2. Payment button
      setup.desktop.brakeGuard.resumeAi();
      setup.setTree({
        windowTitle: "收银台",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [
          {
            id: "pay",
            name: "立即付款",
            controlType: "ControlType.Button",
            isPassword: false,
            isEnabled: true,
            bounds: { x: 300, y: 300, width: 120, height: 40 },
            center: { x: 360, y: 320 },
          },
        ],
      });
      const r2 = await setup.desktop.invokeTool({
        tool: "desktop_click",
        args: { x: 360, y: 320 },
      });
      expect(r2.status).toBe(423);
      expect(r2.sensitiveHit?.category).toBe("payment");

      // 3. UAC dialog
      setup.desktop.brakeGuard.resumeAi();
      setup.setTree({
        windowTitle: "用户账户控制 (User Account Control)",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [],
      });
      const r3 = await setup.desktop.invokeTool({
        tool: "desktop_hotkey",
        args: { key: "Enter" },
      });
      expect(r3.status).toBe(423);
      expect(r3.sensitiveHit?.category).toBe("uac");

      // 4. Destructive delete confirmation
      setup.desktop.brakeGuard.resumeAi();
      setup.setTree({
        windowTitle: "确认删除 - 永久删除文件",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [],
      });
      const r4 = await setup.desktop.invokeTool({
        tool: "desktop_click",
        args: { x: 500, y: 500 },
      });
      expect(r4.status).toBe(423);
      expect(r4.sensitiveHit?.category).toBe("destructive_delete");

      expect(intercepted).toHaveLength(4);
      expect(setup.executed).toHaveLength(0);

      // 5. desktop_type in ANY window title (even "无标题 - 记事本") with an enabled IsPassword control MUST intercept.
      setup.desktop.brakeGuard.resumeAi();
      setup.setTree({
        windowTitle: "无标题 - 记事本",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [
          {
            id: "pwd-any",
            name: "Secret",
            controlType: "ControlType.Edit",
            isPassword: true,
            isEnabled: true,
            bounds: { x: 100, y: 100, width: 200, height: 40 },
            center: { x: 200, y: 120 },
          },
        ],
      });
      const r5 = await setup.desktop.invokeTool({
        tool: "desktop_type",
        args: { text: "secret-text" },
      });
      expect(r5.ok).toBe(false);
      expect(r5.status).toBe(423);
      expect(r5.code).toBe("SENSITIVE_ACTION_INTERCEPTED");
      expect(r5.sensitiveHit?.category).toBe("password");
      expect(setup.executed).toHaveLength(0);
    } finally {
      await setup.cleanup();
    }
  });
});
