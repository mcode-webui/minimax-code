// Real loopback two-node (+ wrong-account third node) integration test covering
// M1 zero-config discovery & encrypted pairing, M2 human click auto-brake (409),
// M3 Chinese desktop_type & sensitive password interception, and M4 Split room
// parallel dispatch + Unified Approval Queue aggregation on Node A.

import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLanMeshService } from "../../src/runtime/lan-mesh/service.js";
import { createLanDesktopService } from "../../src/runtime/lan-desktop/service.js";
import { createLanHiveCoordinator, type LanHiveTaskExecutor } from "../../src/runtime/lan-hive/coordinator.js";
import type {
  LanDesktopNativeBackend,
  LanDesktopUiTreeRaw,
} from "../../src/runtime/lan-desktop/win32-bridge.js";

function createMockBackend(initialTree: LanDesktopUiTreeRaw) {
  let tree = initialTree;
  const typedTexts: string[] = [];
  const clicks: string[] = [];
  const backend: LanDesktopNativeBackend = {
    supported: true,
    getScreenSize: async () => ({ width: 1000, height: 1000 }),
    getCursorPos: async () => ({ x: 100, y: 100 }),
    captureJpeg: async () => ({
      width: 1000,
      height: 1000,
      dataBase64: Buffer.from("fake-jpeg").toString("base64"),
    }),
    sendPointer: async (input) => {
      clicks.push(`${input.action}:${input.x},${input.y}`);
    },
    sendWheel: async () => undefined,
    sendKey: async () => undefined,
    typeTextViaClipboard: async (text) => {
      typedTexts.push(text);
    },
    getUiTree: async () => tree,
    dispose: async () => undefined,
  };
  return {
    backend,
    typedTexts,
    clicks,
    setTree: (next: LanDesktopUiTreeRaw) => {
      tree = next;
    },
  };
}

describe("LAN Hive two-node loopback integration", () => {
  it("runs discovery, rejects wrong account, pairs A<->B, dispatches Split room Chinese GUI typing, intercepts password into Node A queue, and brakes on human click", async () => {
    const dirA = mkdtempSync(join(tmpdir(), "hive-node-a-"));
    const dirB = mkdtempSync(join(tmpdir(), "hive-node-b-"));
    const dirC = mkdtempSync(join(tmpdir(), "hive-node-c-"));

    const mockA = createMockBackend({
      windowTitle: "PowerShell",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [],
    });
    const mockB = createMockBackend({
      windowTitle: "无标题 - 记事本",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [],
    });

    const meshA = createLanMeshService({
      dataDir: dirA,
      deviceName: "Win-A",
      getAccountId: () => "acct-hive-demo",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 0,
      broadcastIntervalMs: 500,
      ignoreEnvFlag: true,
    });
    const meshB = createLanMeshService({
      dataDir: dirB,
      deviceName: "Win-B",
      getAccountId: () => "acct-hive-demo",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 0,
      broadcastIntervalMs: 500,
      ignoreEnvFlag: true,
    });
    const meshC = createLanMeshService({
      dataDir: dirC,
      deviceName: "Stranger-C",
      getAccountId: () => "acct-stranger",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 0,
      broadcastIntervalMs: 500,
      ignoreEnvFlag: true,
    });

    const desktopA = createLanDesktopService({ mesh: meshA, backend: mockA.backend, brakePollIntervalMs: 5_000 });
    const desktopB = createLanDesktopService({ mesh: meshB, backend: mockB.backend, brakePollIntervalMs: 5_000 });
    const makeCoordinatorTestExecutor = (): LanHiveTaskExecutor => async (task, ctx) => {
      if (task.actionKind === "gui" && task.guiTool) {
        const res = await ctx.desktop.invokeTool({
          deviceId: ctx.deviceId,
          tool: task.guiTool,
          args: task.guiArgs,
          approvedOverride: ctx.approvedOverride,
        });
        if (res.ok) {
          return {
            ok: true,
            output: JSON.stringify({ tool: task.guiTool, device: ctx.deviceName, result: res.data }),
          };
        }
        return {
          ok: false,
          code: res.code,
          status: res.status,
          error: res.message ?? `GUI tool ${task.guiTool} failed`,
          sensitiveReason: res.sensitiveHit?.reason,
          ...(res.sensitiveHit?.approvalId ? { approvalId: res.sensitiveHit.approvalId } : {}),
        };
      }
      return { ok: true, output: `executed:${ctx.deviceName}:${task.prompt}` };
    };
    const hiveA = createLanHiveCoordinator({
      dataDir: dirA,
      mesh: meshA,
      desktop: desktopA,
      taskExecutor: makeCoordinatorTestExecutor(),
    });
    const hiveB = createLanHiveCoordinator({
      dataDir: dirB,
      mesh: meshB,
      desktop: desktopB,
      taskExecutor: makeCoordinatorTestExecutor(),
    });

    try {
      const settingsA = await meshA.setSettings(true);
      const settingsB = await meshB.setSettings(true);
      const settingsC = await meshC.setSettings(true);
      expect(settingsA.gatewayPort).toBeGreaterThan(0);
      expect(settingsB.gatewayPort).toBeGreaterThan(0);
      expect(settingsC.gatewayPort).toBeGreaterThan(0);

      // Pair C -> B (different account) MUST be rejected.
      const badPair = await meshC.requestPair({
        host: "127.0.0.1",
        port: settingsB.gatewayPort!,
      });
      expect(badPair.ok).toBe(false);

      // Pair A <-> B via QR one-time code (X25519 + AES-256-GCM).
      const qrB = await meshB.getPairingQr();
      const pairRes = await meshA.requestPair({ qrPayload: qrB.payload });
      expect(pairRes.ok).toBe(true);
      expect(pairRes.status).toBe("paired");

      const idA = meshA.getLocalIdentity().deviceId;
      const idB = meshB.getLocalIdentity().deviceId;

      // Create Split room on Node A containing Node A + Node B (full-access seats).
      const room = await hiveA.createRoom({
        name: "双机测试房间",
        mode: "split",
        deviceIds: [idA, idB],
        defaultPermission: "full-access",
      });
      // Ensure both seats exist even without waiting for UDP beacon timer.
      if (room.seats.length < 2) {
        const snapA = await meshA.listDevices();
        expect(snapA.devices.some((d) => d.deviceId === idB && d.paired)).toBe(true);
      }
      expect(room.seats.map((s) => s.deviceId).sort()).toEqual([idA, idB].sort());

      // Task 1: script task on Node A; Task 2: Chinese desktop_type on Node B.
      await hiveA.createTask({
        roomId: room.roomId,
        title: "节点A数据整理",
        prompt: "整理CSV统计",
        assigneeDeviceId: idA,
        actionKind: "shell",
      });
      await hiveA.createTask({
        roomId: room.roomId,
        title: "节点B记事本输入",
        prompt: "输入中文验收口令",
        assigneeDeviceId: idB,
        actionKind: "gui",
        guiTool: "desktop_type",
        guiArgs: { text: "蜂巢虚拟桌面测试成功" },
      });

      const afterDispatch = await hiveA.dispatchRoom({ roomId: room.roomId });
      expect(afterDispatch.tasks.every((t) => t.status === "done")).toBe(true);
      expect(mockB.typedTexts).toContain("蜂巢虚拟桌面测试成功");

      // Sensitive password dialog on Node B MUST still intercept even under full-access
      // and appear in Node A's Unified Approval Queue.
      mockB.setTree({
        windowTitle: "账户登录 - 请输入密码",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [
          {
            id: "pwd-box",
            name: "登录密码",
            controlType: "ControlType.Edit",
            isPassword: true,
            isEnabled: true,
            bounds: { x: 200, y: 200, width: 200, height: 36 },
            center: { x: 300, y: 218 },
          },
        ],
      });
      const sensitiveRes = await desktopA.invokeTool({
        deviceId: idB,
        tool: "desktop_click",
        args: { x: 300, y: 218 },
      });
      expect(sensitiveRes.ok).toBe(false);
      expect(sensitiveRes.status).toBe(423);
      expect(sensitiveRes.code).toBe("SENSITIVE_ACTION_INTERCEPTED");
      expect(hiveA.approvalQueue.listPending().some((a) => a.kind === "gui_sensitive" && a.deviceId === idB)).toBe(true);

      // Resume Node B, switch back to Notepad, trigger human click brake from Node A.
      await desktopA.setBrake({ deviceId: idB, action: "resume" });
      mockB.setTree({
        windowTitle: "无标题 - 记事本",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [],
      });
      const humanClick = await desktopA.sendInput({
        deviceId: idB,
        actor: "human",
        event: { kind: "click", x: 300, y: 300 },
      });
      expect(humanClick.ok).toBe(true);
      expect(humanClick.brakeState).toBe("PAUSED_BY_HUMAN");

      const blockedAi = await desktopA.sendInput({
        deviceId: idB,
        actor: "ai",
        event: { kind: "text", text: "blocked" },
      });
      expect(blockedAi.ok).toBe(false);
      expect(blockedAi.code).toBe("HUMAN_TAKEOVER_CONFLICT");

      // Resume AI and confirm input succeeds again.
      const resumed = await desktopA.setBrake({ deviceId: idB, action: "resume" });
      expect(resumed.state).toBe("IDLE");
      const allowedAi = await desktopA.sendInput({
        deviceId: idB,
        actor: "ai",
        event: { kind: "text", text: "恢复成功" },
      });
      expect(allowedAi.ok).toBe(true);
      expect(mockB.typedTexts).toContain("恢复成功");
    } finally {
      await hiveA.dispose();
      await hiveB.dispose();
      await desktopA.dispose();
      await desktopB.dispose();
      await meshA.dispose();
      await meshB.dispose();
      await meshC.dispose();
      rmSync(dirA, { recursive: true, force: true });
      rmSync(dirB, { recursive: true, force: true });
      rmSync(dirC, { recursive: true, force: true });
    }
  });

  it("routes remote ask-seat runtime approvals back to coordinator Node A and cleans up on abort", async () => {
    const dirA = mkdtempSync(join(tmpdir(), "hive-rt-apr-a-"));
    const dirB = mkdtempSync(join(tmpdir(), "hive-rt-apr-b-"));
    const mockA = createMockBackend({
      windowTitle: "Editor-A",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [],
    });
    const mockB = createMockBackend({
      windowTitle: "Editor-B",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [],
    });

    const meshA = createLanMeshService({
      dataDir: dirA,
      deviceName: "NodeA-Coord",
      getAccountId: () => "acct-rt-apr",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 0,
      ignoreEnvFlag: true,
    });
    const meshB = createLanMeshService({
      dataDir: dirB,
      deviceName: "NodeB-Worker",
      getAccountId: () => "acct-rt-apr",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 0,
      ignoreEnvFlag: true,
    });

    const desktopA = createLanDesktopService({ mesh: meshA, backend: mockA.backend, brakePollIntervalMs: 5_000 });
    const desktopB = createLanDesktopService({ mesh: meshB, backend: mockB.backend, brakePollIntervalMs: 5_000 });

    let workerAbortCtrl: AbortController | undefined;
    const workerExecutor: LanHiveTaskExecutor = async (task, ctx) => {
      if (!ctx.requestRuntimeApproval) {
        return { ok: false, error: "missing requestRuntimeApproval" };
      }
      const ac = new AbortController();
      workerAbortCtrl = ac;
      const decision = await ctx.requestRuntimeApproval({
        kind: task.prompt.includes("abort-case") ? "file" : "shell",
        title: `${task.title} · 请求权限 (bash)`,
        detail: `cmd:${task.prompt}`,
        reason: "远端席位需要审批",
        signal: ac.signal,
      });
      if (decision !== "approve") {
        return { ok: false, error: `denied:${decision}` };
      }
      return { ok: true, output: `remote-approved:${ctx.deviceName}:${task.prompt}` };
    };

    const hiveA = createLanHiveCoordinator({
      dataDir: dirA,
      mesh: meshA,
      desktop: desktopA,
    });
    const hiveB = createLanHiveCoordinator({
      dataDir: dirB,
      mesh: meshB,
      desktop: desktopB,
      taskExecutor: workerExecutor,
    });

    try {
      await Promise.all([meshA.setSettings(true), meshB.setSettings(true)]);
      const qrB = await meshB.getPairingQr();
      const pairRes = await meshA.requestPair({ qrPayload: qrB.payload });
      expect(pairRes.ok).toBe(true);

      const idB = meshB.getLocalIdentity().deviceId;
      const room = await hiveA.createRoom({
        name: "Cross-Node Approval Room",
        mode: "think",
        deviceIds: [idB],
        defaultPermission: "ask",
      });

      // Case 1: approve on Node A unblocks Node B and finishes task.
      const dispatch1 = hiveA.dispatchRoom({
        roomId: room.roomId,
        prompt: "approve-case",
      });
      for (let i = 0; i < 60 && hiveA.approvalQueue.listPending().length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      const pending1 = hiveA.approvalQueue.listPending();
      expect(pending1).toHaveLength(1);
      expect(pending1[0]?.deviceId).toBe(idB);
      expect(pending1[0]?.detail).toBe("cmd:approve-case");
      // Node B must NOT hoard the approval locally.
      expect(hiveB.approvalQueue.listPending()).toHaveLength(0);

      const waitSnap = await hiveA.getSnapshot();
      expect(waitSnap.rooms[0]?.tasks[0]?.status).toBe("waiting_approval");

      await hiveA.resolveApproval({
        approvalId: pending1[0]!.approvalId,
        decision: "approve",
      });
      const done1 = await dispatch1;
      const approvedTask = done1.tasks.find((t) => t.prompt === "approve-case");
      expect(approvedTask?.status).toBe("done");
      expect(approvedTask?.output).toBe("remote-approved:NodeB-Worker:approve-case");

      // Case 2: worker abort cleans up pending approval on Node A (no zombie item).
      const dispatch2 = hiveA.dispatchRoom({
        roomId: room.roomId,
        prompt: "abort-case",
      });
      for (let i = 0; i < 60 && hiveA.approvalQueue.listPending().length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      const pending2 = hiveA.approvalQueue.listPending();
      expect(pending2).toHaveLength(1);
      expect(pending2[0]?.kind).toBe("file");
      expect(workerAbortCtrl).toBeDefined();

      workerAbortCtrl!.abort();
      const done2 = await dispatch2;
      const abortedTask = done2.tasks.find((t) => t.prompt === "abort-case");
      expect(abortedTask?.status).toBe("failed");

      for (let i = 0; i < 60 && hiveA.approvalQueue.listPending().length > 0; i += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(hiveA.approvalQueue.listPending()).toHaveLength(0);
    } finally {
      await hiveA.dispose();
      await hiveB.dispose();
      await desktopA.dispose();
      await desktopB.dispose();
      await meshA.dispose();
      await meshB.dispose();
      rmSync(dirA, { recursive: true, force: true });
      rmSync(dirB, { recursive: true, force: true });
    }
  });
});
