// Unit tests for M4 Agent Hive coordinator, Split/Think modes, per-seat
// permission policies (including full-access still intercepting gui_sensitive),
// and exact-once unified approval queue submission.

import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PermissionReply } from "@mavis/local-runtime-v2/cli-service";
import { createRuntimeHiveTaskExecutor } from "../../src/runtime/harness/lan-hive.js";
import type { WebuiRuntimeHostHandle } from "../../src/runtime/harness/host-contract.js";
import { evaluateSeatPermission } from "../../src/runtime/lan-hive/approval-queue.js";
import { createLanHiveCoordinator, type LanHiveTaskExecutor } from "../../src/runtime/lan-hive/coordinator.js";
import { createLanDesktopService } from "../../src/runtime/lan-desktop/service.js";
import { createLanMeshService } from "../../src/runtime/lan-mesh/service.js";
import type {
  LanDesktopNativeBackend,
  LanDesktopUiTreeRaw,
} from "../../src/runtime/lan-desktop/win32-bridge.js";

function createHarness(
  tree: LanDesktopUiTreeRaw,
  options?: { readonly taskExecutor?: LanHiveTaskExecutor },
) {
  const dir = mkdtempSync(join(tmpdir(), "lan-hive-unit-"));
  let currentTree = tree;
  const backend: LanDesktopNativeBackend = {
    supported: true,
    getScreenSize: async () => ({ width: 1000, height: 1000 }),
    getCursorPos: async () => ({ x: 10, y: 10 }),
    captureJpeg: async () => ({
      width: 1000,
      height: 1000,
      dataBase64: Buffer.from("img").toString("base64"),
    }),
    sendPointer: async () => undefined,
    sendWheel: async () => undefined,
    sendKey: async () => undefined,
    typeTextViaClipboard: async () => undefined,
    getUiTree: async () => currentTree,
    dispose: async () => undefined,
  };
  const mesh = createLanMeshService({
    dataDir: dir,
    ignoreEnvFlag: true,
    deviceName: "Hive-Local",
  });
  const desktop = createLanDesktopService({ mesh, backend, brakePollIntervalMs: 5_000 });
  const hive = createLanHiveCoordinator({
    dataDir: dir,
    mesh,
    desktop,
    ...(options?.taskExecutor ? { taskExecutor: options.taskExecutor } : {}),
  });
  return {
    mesh,
    desktop,
    hive,
    setTree: (next: LanDesktopUiTreeRaw) => {
      currentTree = next;
    },
    cleanup: async () => {
      await hive.dispose();
      await desktop.dispose();
      await mesh.dispose();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

describe("M4 Agent Hive permission policy", () => {
  it("ALWAYS intercepts gui_sensitive even under full-access", () => {
    expect(evaluateSeatPermission("full-access", "gui_sensitive")).toBe("require_approval");
    expect(evaluateSeatPermission("smart", "gui_sensitive", { lowRisk: true })).toBe(
      "require_approval",
    );
    expect(evaluateSeatPermission("ask", "gui_sensitive")).toBe("require_approval");
    expect(evaluateSeatPermission("read-only", "gui_sensitive")).toBe("require_approval");

    expect(evaluateSeatPermission("full-access", "shell")).toBe("allow");
    expect(evaluateSeatPermission("full-access", "file")).toBe("allow");
    expect(evaluateSeatPermission("read-only", "shell")).toBe("deny");
    expect(evaluateSeatPermission("read-only", "file")).toBe("deny");
    expect(evaluateSeatPermission("ask", "shell")).toBe("require_approval");
    expect(evaluateSeatPermission("smart", "shell", { lowRisk: true })).toBe("allow");
    expect(evaluateSeatPermission("smart", "shell", { lowRisk: false })).toBe(
      "require_approval",
    );
  });
});

describe("M4 Agent Hive coordinator Split/Think & deduped approvals", () => {
  it("creates exactly one approval item for a local sensitive GUI intercept even under full-access", async () => {
    const h = createHarness({
      windowTitle: "登录密码确认",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [
        {
          id: "p1",
          name: "密码",
          controlType: "ControlType.Edit",
          isPassword: true,
          isEnabled: true,
          bounds: { x: 100, y: 100, width: 200, height: 40 },
          center: { x: 200, y: 120 },
        },
      ],
    });
    try {
      const localId = h.mesh.getLocalIdentity().deviceId;
      const room = await h.hive.createRoom({
        name: "Sensitive Test Room",
        mode: "split",
        deviceIds: [localId],
        defaultPermission: "full-access",
      });
      await h.hive.createTask({
        roomId: room.roomId,
        title: "点击密码框",
        prompt: "click password",
        assigneeDeviceId: localId,
        actionKind: "gui",
        guiTool: "desktop_click",
        guiArgs: { x: 200, y: 120 },
      });
      const after = await h.hive.dispatchRoom({ roomId: room.roomId });
      expect(after.tasks[0]?.status).toBe("waiting_approval");
      const pending = h.hive.approvalQueue.listPending();
      expect(pending).toHaveLength(1);
      expect(pending[0]?.kind).toBe("gui_sensitive");

      // Rejecting updates the linked task cleanly.
      await h.hive.resolveApproval({
        approvalId: pending[0]!.approvalId,
        decision: "reject",
      });
      const snap = await h.hive.getSnapshot();
      expect(snap.rooms[0]?.tasks[0]?.status).toBe("failed");
    } finally {
      await h.cleanup();
    }
  });

  it("fails closed on non-GUI tasks when no taskExecutor is injected", async () => {
    const h = createHarness({
      windowTitle: "Editor",
      screenWidth: 1000,
      screenHeight: 1000,
      controls: [],
    });
    try {
      const localId = h.mesh.getLocalIdentity().deviceId;
      const room = await h.hive.createRoom({
        name: "No Executor Room",
        mode: "think",
        deviceIds: [localId],
        defaultPermission: "full-access",
      });
      const done = await h.hive.dispatchRoom({
        roomId: room.roomId,
        prompt: "不应返回假完成",
      });
      expect(done.tasks[0]?.status).toBe("failed");
      expect(done.tasks[0]?.error).toContain("未配置运行时任务执行器");
      expect(done.tasks[0]?.output).toBeUndefined();
    } finally {
      await h.cleanup();
    }
  });

  it("fans out Think comparison tasks across seats and enforces read-only seat denial", async () => {
    const executedPrompts: string[] = [];
    const h = createHarness(
      {
        windowTitle: "Editor",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [],
      },
      {
        taskExecutor: async (task, ctx) => {
          executedPrompts.push(`${ctx.deviceName}:${task.prompt}`);
          return { ok: true, output: `real-exec(${ctx.deviceName}): ${task.prompt}` };
        },
      },
    );
    try {
      const localId = h.mesh.getLocalIdentity().deviceId;
      const thinkRoom = await h.hive.createRoom({
        name: "Think Room",
        mode: "think",
        deviceIds: [localId],
        defaultPermission: "read-only",
      });
      const done = await h.hive.dispatchRoom({
        roomId: thinkRoom.roomId,
        prompt: "比较两种缓存策略",
      });
      expect(done.tasks).toHaveLength(1);
      expect(done.tasks[0]?.status).toBe("done");
      expect(done.tasks[0]?.output).toBe("real-exec(Hive-Local): 比较两种缓存策略");
      expect(executedPrompts).toEqual(["Hive-Local:比较两种缓存策略"]);

      // Read-only denies shell mutation.
      await h.hive.createTask({
        roomId: thinkRoom.roomId,
        title: "危险命令",
        prompt: "rm -rf /tmp/x",
        assigneeDeviceId: localId,
        actionKind: "shell",
      });
      const afterShell = await h.hive.dispatchRoom({ roomId: thinkRoom.roomId });
      const shellTask = afterShell.tasks.find((t) => t.actionKind === "shell");
      expect(shellTask?.status).toBe("failed");
      expect(shellTask?.error).toContain("read-only");
    } finally {
      await h.cleanup();
    }
  });

  it("handles concurrent permission.ask events on ask seats with real fields and waiting_approval state", async () => {
    const replies: Array<{ name: string; requestId: string; reply: PermissionReply }> = [];
    let emitEvent!: (event: { type: string; payload: Record<string, unknown> }) => void;
    let finishTurn!: () => void;

    const fakeCliService = {
      createSession: async () => ({
        session: { sessionId: "sess-ask-1", agentName: "main" },
      }),
      watchEvents: async function* (signal: AbortSignal) {
        const buffer: Array<{ type: string; payload: Record<string, unknown> }> = [];
        let wake: (() => void) | undefined;
        emitEvent = (ev) => {
          buffer.push(ev);
          const fn = wake;
          wake = undefined;
          fn?.();
        };
        const onAbort = () => {
          const fn = wake;
          wake = undefined;
          fn?.();
        };
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          while (!signal.aborted) {
            if (buffer.length > 0) {
              yield buffer.shift()!;
              continue;
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        } finally {
          signal.removeEventListener("abort", onAbort);
        }
      },
      replyPermission: async (input: { name: string; requestId: string; reply: PermissionReply }) => {
        replies.push(input);
      },
      sendMessage: async () => ({
        ok: true,
        source: (async function* () {
          await new Promise<void>((resolve) => {
            finishTurn = resolve;
          });
          yield {
            dataJson: JSON.stringify({
              data: {
                agent_message_chunk: {
                  content: "both tools approved",
                },
              },
            }),
          };
        })(),
      }),
      listMessages: async () => ({ messages: [] }),
      abortSession: async () => undefined,
    };

    const fakeHost = {
      cliService: fakeCliService,
    } as unknown as WebuiRuntimeHostHandle;

    const h = createHarness(
      {
        windowTitle: "Editor",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [],
      },
      {
        taskExecutor: createRuntimeHiveTaskExecutor(() => fakeHost),
      },
    );

    try {
      const localId = h.mesh.getLocalIdentity().deviceId;
      const room = await h.hive.createRoom({
        name: "Ask Concurrent Permissions",
        mode: "think",
        deviceIds: [localId],
        defaultPermission: "ask",
      });
      const dispatchPromise = h.hive.dispatchRoom({
        roomId: room.roomId,
        prompt: "run two guarded tools",
      });

      // Wait for watchEvents & sendMessage to attach.
      for (let i = 0; i < 40 && (!emitEvent || !finishTurn); i += 1) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(emitEvent).toBeDefined();
      expect(finishTurn).toBeDefined();

      emitEvent({
        type: "permission.ask",
        payload: {
          requestId: "req-1",
          sessionId: "sess-ask-1",
          agentName: "worker-shell",
          toolName: "bash",
          toolDescription: "Run status check",
          toolInput: "git status --short",
          ruleContents: ["git status"],
          reason: "需要确认只读命令",
        },
      });
      emitEvent({
        type: "permission.ask",
        payload: {
          requestId: "req-2",
          sessionId: "sess-ask-1",
          agentName: "worker-file",
          toolName: "write_file",
          toolDescription: "Write report",
          toolInput: "summary.md",
          ruleContents: ["summary.md"],
          reason: "需要确认写入文件",
        },
      });

      // Both approvals must appear concurrently without blocking the event stream.
      for (let i = 0; i < 40 && h.hive.approvalQueue.listPending().length < 2; i += 1) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const pending = h.hive.approvalQueue.listPending();
      expect(pending).toHaveLength(2);
      const bashApproval = pending.find((a) => a.title.includes("bash"));
      const fileApproval = pending.find((a) => a.title.includes("write_file"));
      expect(bashApproval?.kind).toBe("shell");
      expect(bashApproval?.detail).toContain("Run status check");
      expect(bashApproval?.detail).toContain("git status --short");
      expect(bashApproval?.reason).toContain("需要确认只读命令");
      expect(fileApproval?.kind).toBe("file");
      expect(fileApproval?.detail).toContain("summary.md");

      // Task status must reflect waiting_approval while approvals are pending.
      const waitingSnap = await h.hive.getSnapshot();
      expect(waitingSnap.rooms[0]?.tasks[0]?.status).toBe("waiting_approval");

      // Approve first item: still one pending -> task stays waiting_approval.
      await h.hive.resolveApproval({
        approvalId: bashApproval!.approvalId,
        decision: "approve",
      });
      const stillWaitingSnap = await h.hive.getSnapshot();
      expect(stillWaitingSnap.rooms[0]?.tasks[0]?.status).toBe("waiting_approval");

      // Approve second item: count reaches 0 -> task returns to running.
      await h.hive.resolveApproval({
        approvalId: fileApproval!.approvalId,
        decision: "approve",
      });
      const runningSnap = await h.hive.getSnapshot();
      expect(runningSnap.rooms[0]?.tasks[0]?.status).toBe("running");

      for (let i = 0; i < 40 && replies.length < 2; i += 1) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(replies).toEqual(
        expect.arrayContaining([
          { name: "worker-shell", requestId: "req-1", reply: PermissionReply.AllowOnce },
          { name: "worker-file", requestId: "req-2", reply: PermissionReply.AllowOnce },
        ]),
      );

      finishTurn();
      const finished = await dispatchPromise;
      expect(finished.tasks[0]?.status).toBe("done");
      expect(finished.tasks[0]?.output).toContain("both tools approved");
    } finally {
      await h.cleanup();
    }
  });
});
