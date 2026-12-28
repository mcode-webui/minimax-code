// Agent Hive multi-machine coordinator: manages Split/Think rooms, dispatches
// tasks in parallel across local & paired LAN devices over encrypted RPC, hooks
// sensitive GUI intercepts into the Unified Approval Queue, and streams live
// snapshots to WebUI clients.

import type {
  LanHiveApprovalItem,
  LanHiveRoom,
  LanHiveSeat,
  LanHiveSeatPermission,
  LanHiveTask,
  WebuiLanHiveCreateRoomRequest,
  WebuiLanHiveCreateTaskRequest,
  WebuiLanHiveDeleteRoomResult,
  WebuiLanHiveDispatchRoomRequest,
  WebuiLanHiveResolveApprovalRequest,
  WebuiLanHiveResolveApprovalResult,
  WebuiLanHiveSetSeatPermissionRequest,
  WebuiLanHiveSnapshot,
  WebuiLanHiveSubmitApprovalRequest,
  WebuiLanHiveUpdateTaskRequest,
  WebuiLanHiveWatchStateResult,
} from "../../shared/contracts/lan-hive.js";
import type { LanDesktopService } from "../lan-desktop/service.js";
import type { LanMeshService } from "../lan-mesh/service.js";
import {
  evaluateSeatPermission,
  LanHiveApprovalQueue,
} from "./approval-queue.js";
import { LanHiveRoomStore } from "./room-store.js";
import {
  buildThinkComparisonTasks,
  createHiveTaskRecord,
  patchHiveTask,
} from "./task-board.js";

export type LanHiveRuntimeApprovalRequester = (input: {
  readonly kind?: "shell" | "file";
  readonly title: string;
  readonly detail: string;
  readonly reason: string;
  readonly signal: AbortSignal;
}) => Promise<"approve" | "reject" | "takeover">;

export type LanHiveTaskExecutor = (
  task: LanHiveTask,
  context: {
    readonly deviceId: string;
    readonly deviceName: string;
    readonly desktop: LanDesktopService;
    readonly approvedOverride?: boolean;
    readonly seatPermission?: LanHiveSeatPermission;
    readonly requestRuntimeApproval?: LanHiveRuntimeApprovalRequester;
  },
) => Promise<{
  readonly ok: boolean;
  readonly output?: string;
  readonly error?: string;
  readonly code?: string;
  readonly status?: number;
  readonly sensitiveReason?: string;
  readonly approvalId?: string;
}>;

export interface LanHiveCoordinatorOptions {
  readonly dataDir: string;
  readonly mesh: LanMeshService;
  readonly desktop: LanDesktopService;
  readonly taskExecutor?: LanHiveTaskExecutor;
}

export interface LanHiveCoordinator {
  readonly getSnapshot: () => Promise<WebuiLanHiveSnapshot>;
  readonly createRoom: (request: WebuiLanHiveCreateRoomRequest) => Promise<LanHiveRoom>;
  readonly deleteRoom: (roomId: string) => Promise<WebuiLanHiveDeleteRoomResult>;
  readonly setSeatPermission: (
    request: WebuiLanHiveSetSeatPermissionRequest,
  ) => Promise<LanHiveRoom>;
  readonly createTask: (request: WebuiLanHiveCreateTaskRequest) => Promise<LanHiveRoom>;
  readonly updateTask: (request: WebuiLanHiveUpdateTaskRequest) => Promise<LanHiveRoom>;
  readonly dispatchRoom: (request: WebuiLanHiveDispatchRoomRequest) => Promise<LanHiveRoom>;
  readonly submitApproval: (
    request: WebuiLanHiveSubmitApprovalRequest,
  ) => Promise<LanHiveApprovalItem>;
  readonly resolveApproval: (
    request: WebuiLanHiveResolveApprovalRequest,
  ) => Promise<WebuiLanHiveResolveApprovalResult>;
  readonly watchState: (signal: AbortSignal) => Promise<WebuiLanHiveWatchStateResult>;
  readonly approvalQueue: LanHiveApprovalQueue;
  readonly dispose: () => Promise<void>;
}

const HIVE_TASK_RPC_TIMEOUT_MS = 5 * 60_000;

const defaultTaskExecutor: LanHiveTaskExecutor = async (task, ctx) => {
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
  return {
    ok: false,
    status: 501,
    code: "TASK_EXECUTOR_UNAVAILABLE",
    error: "当前节点未配置运行时任务执行器，无法执行非 GUI 任务。",
  };
};

export function createLanHiveCoordinator(
  options: LanHiveCoordinatorOptions,
): LanHiveCoordinator {
  const { mesh, desktop } = options;
  const executor = options.taskExecutor ?? defaultTaskExecutor;
  const store = new LanHiveRoomStore(options.dataDir);
  const approvalQueue = new LanHiveApprovalQueue();
  const stateListeners = new Set<() => void>();
  const pendingApprovalTasks = new Map<
    string,
    { readonly roomId: string; readonly taskId: string }
  >();
  const pendingRuntimeApprovals = new Map<
    string,
    (decision: "approve" | "reject" | "takeover") => void
  >();
  const remoteRuntimeApprovals = new Map<
    string,
    {
      readonly peerDeviceId: string;
      readonly roomId?: string;
      readonly taskId?: string;
    }
  >();
  const activeTaskApprovals = new Map<string, number>();

  const taskApprovalKey = (roomId: string, taskId: string): string =>
    `${roomId}:${taskId}`;

  const markTaskWaitingApproval = (roomId?: string, taskId?: string): void => {
    if (!roomId || !taskId) return;
    const key = taskApprovalKey(roomId, taskId);
    activeTaskApprovals.set(key, (activeTaskApprovals.get(key) ?? 0) + 1);
    const room = store.get(roomId);
    const task = room?.tasks.find((t) => t.taskId === taskId);
    if (room && task && task.status === "running") {
      store.updateTasks(roomId, (tasks) =>
        patchHiveTask(tasks, taskId, { status: "waiting_approval" }),
      );
      notify();
    }
  };

  const unmarkTaskWaitingApproval = (roomId?: string, taskId?: string): void => {
    if (!roomId || !taskId) return;
    const key = taskApprovalKey(roomId, taskId);
    const next = (activeTaskApprovals.get(key) ?? 0) - 1;
    if (next > 0) {
      activeTaskApprovals.set(key, next);
      return;
    }
    activeTaskApprovals.delete(key);
    const room = store.get(roomId);
    const task = room?.tasks.find((t) => t.taskId === taskId);
    if (room && task && task.status === "waiting_approval") {
      store.updateTasks(roomId, (tasks) =>
        patchHiveTask(tasks, taskId, { status: "running" }),
      );
      notify();
    }
  };

  const notify = (): void => {
    for (const listener of stateListeners) listener();
  };

  approvalQueue.onChange(notify);

  const createRuntimeApprovalRequester = (meta: {
    readonly roomId?: string;
    readonly taskId?: string;
    readonly deviceId: string;
    readonly deviceName: string;
    readonly coordinatorDeviceId?: string;
  }): LanHiveRuntimeApprovalRequester => {
    const local = mesh.getLocalIdentity();
    const isRemoteCoordinator =
      meta.coordinatorDeviceId !== undefined &&
      meta.coordinatorDeviceId !== local.deviceId;

    if (!isRemoteCoordinator) {
      return ({ kind, title, detail, reason, signal }) => {
        if (signal.aborted) {
          return Promise.resolve("reject");
        }
        const item = approvalQueue.submit({
          ...(meta.roomId ? { roomId: meta.roomId } : {}),
          ...(meta.taskId ? { taskId: meta.taskId } : {}),
          deviceId: meta.deviceId,
          deviceName: meta.deviceName,
          kind: kind ?? "shell",
          title,
          detail,
          reason,
          desktopTakeoverRecommended: false,
        });
        markTaskWaitingApproval(meta.roomId, meta.taskId);
        return new Promise<"approve" | "reject" | "takeover">((resolve) => {
          let settled = false;
          const settle = (decision: "approve" | "reject" | "takeover"): void => {
            if (settled) return;
            settled = true;
            signal.removeEventListener("abort", onAbort);
            pendingRuntimeApprovals.delete(item.approvalId);
            unmarkTaskWaitingApproval(meta.roomId, meta.taskId);
            resolve(decision);
          };
          const onAbort = (): void => {
            if (approvalQueue.get(item.approvalId)?.status === "pending") {
              approvalQueue.resolve(item.approvalId, "reject");
            }
            settle("reject");
          };
          pendingRuntimeApprovals.set(item.approvalId, settle);
          signal.addEventListener("abort", onAbort, { once: true });
        });
      };
    }

    const coordinatorDeviceId = meta.coordinatorDeviceId!;
    return async ({ kind, title, detail, reason, signal }) => {
      if (signal.aborted) {
        return "reject";
      }
      let remoteItem: LanHiveApprovalItem;
      try {
        remoteItem = await mesh.callPeerRpc<LanHiveApprovalItem>(
          coordinatorDeviceId,
          "hive.submitApproval",
          {
            ...(meta.roomId ? { roomId: meta.roomId } : {}),
            ...(meta.taskId ? { taskId: meta.taskId } : {}),
            deviceId: meta.deviceId,
            deviceName: meta.deviceName,
            kind: kind ?? "shell",
            title,
            detail,
            reason,
            desktopTakeoverRecommended: false,
          },
        );
      } catch {
        return "reject";
      }
      if (signal.aborted) {
        void mesh
          .callPeerRpc(coordinatorDeviceId, "hive.resolveApproval", {
            approvalId: remoteItem.approvalId,
            decision: "reject",
          })
          .catch(() => undefined);
        return "reject";
      }
      return new Promise<"approve" | "reject" | "takeover">((resolve) => {
        let settled = false;
        const settle = (decision: "approve" | "reject" | "takeover"): void => {
          if (settled) return;
          settled = true;
          signal.removeEventListener("abort", onAbort);
          pendingRuntimeApprovals.delete(remoteItem.approvalId);
          resolve(decision);
        };
        const onAbort = (): void => {
          settle("reject");
          void mesh
            .callPeerRpc(coordinatorDeviceId, "hive.resolveApproval", {
              approvalId: remoteItem.approvalId,
              decision: "reject",
            })
            .catch(() => undefined);
        };
        pendingRuntimeApprovals.set(remoteItem.approvalId, settle);
        signal.addEventListener("abort", onAbort, { once: true });
      });
    };
  };

  // Hook ALL sensitive GUI interceptions (local & remote) into Unified Approval Queue.
  desktop.setSensitiveInterceptHandler((hit, ctx) => {
    const item = approvalQueue.submit({
      deviceId: ctx.deviceId,
      deviceName: ctx.deviceName,
      kind: "gui_sensitive",
      title: `敏感桌面操作已拦截 (${ctx.tool})`,
      detail: `${hit.windowTitle ? `窗口「${hit.windowTitle}」` : ""}${hit.controlName ? ` 控件「${hit.controlName}」` : ""}`.trim() || ctx.tool,
      reason: hit.reason,
      desktopTakeoverRecommended: true,
    });
    return item.approvalId;
  });

  // Register encrypted peer RPC handlers so remote peers can run tasks and sync approvals.
  mesh.registerRpcHandler("hive.executeTask", async (params, rpcCtx) => {
    const rec = params as {
      readonly task: LanHiveTask;
      readonly roomId?: string;
      readonly approvedOverride?: boolean;
      readonly seatPermission?: LanHiveSeatPermission;
    };
    const local = mesh.getLocalIdentity();
    return executor(rec.task, {
      deviceId: local.deviceId,
      deviceName: local.deviceName,
      desktop,
      approvedOverride: rec.approvedOverride,
      ...(rec.seatPermission ? { seatPermission: rec.seatPermission } : {}),
      requestRuntimeApproval: createRuntimeApprovalRequester({
        ...(rec.roomId ? { roomId: rec.roomId } : {}),
        taskId: rec.task.taskId,
        deviceId: local.deviceId,
        deviceName: local.deviceName,
        coordinatorDeviceId: rpcCtx.fromDeviceId,
      }),
    });
  });

  mesh.registerRpcHandler("hive.submitApproval", async (params, rpcCtx) => {
    const rec = params as WebuiLanHiveSubmitApprovalRequest;
    const local = mesh.getLocalIdentity();
    const item = approvalQueue.submit({
      ...rec,
      deviceId: rec.deviceId ?? local.deviceId,
      deviceName: rec.deviceName ?? local.deviceName,
    });
    if (rpcCtx.fromDeviceId && rpcCtx.fromDeviceId !== local.deviceId) {
      remoteRuntimeApprovals.set(item.approvalId, {
        peerDeviceId: rpcCtx.fromDeviceId,
        ...(item.roomId ? { roomId: item.roomId } : {}),
        ...(item.taskId ? { taskId: item.taskId } : {}),
      });
      markTaskWaitingApproval(item.roomId, item.taskId);
    }
    return item;
  });

  mesh.registerRpcHandler("hive.resolveApproval", async (params) => {
    const rec = params as WebuiLanHiveResolveApprovalRequest;
    const item = approvalQueue.resolve(rec.approvalId, rec.decision);
    const runtimeWaiter = pendingRuntimeApprovals.get(rec.approvalId);
    if (runtimeWaiter) {
      runtimeWaiter(rec.decision);
    }
    const remoteMeta = remoteRuntimeApprovals.get(rec.approvalId);
    if (remoteMeta) {
      remoteRuntimeApprovals.delete(rec.approvalId);
      unmarkTaskWaitingApproval(remoteMeta.roomId, remoteMeta.taskId);
    }
    return { ok: item !== undefined || runtimeWaiter !== undefined, item };
  });

  const getSnapshot = async (): Promise<WebuiLanHiveSnapshot> => {
    const local = mesh.getLocalIdentity();
    const deviceList = await mesh.listDevices();
    return {
      enabled: deviceList.enabled,
      localDeviceId: local.deviceId,
      devices: [deviceList.localDevice, ...deviceList.devices],
      rooms: store.list(),
      approvals: approvalQueue.listAll(),
    };
  };

  const executeTaskOnSeat = async (
    room: LanHiveRoom,
    task: LanHiveTask,
    approvedOverride: boolean = false,
  ): Promise<void> => {
    const local = mesh.getLocalIdentity();
    const targetDeviceId = task.assigneeDeviceId ?? local.deviceId;
    const seat = room.seats.find((s) => s.deviceId === targetDeviceId) ?? room.seats[0];
    const deviceName = seat?.deviceName ?? targetDeviceId;
    const permission = seat?.permission ?? "ask";

    // Policy check for shell/file actions before dispatching (unless human already approved).
    if (
      !approvedOverride &&
      (task.actionKind === "shell" || task.actionKind === "file")
    ) {
      const decision = evaluateSeatPermission(permission, task.actionKind, {
        lowRisk: false,
      });
      if (decision === "deny") {
        store.updateTasks(room.roomId, (tasks) =>
          patchHiveTask(tasks, task.taskId, {
            status: "failed",
            error: `席位 ${deviceName} 当前为只读权限 (read-only)，已拒绝执行 ${task.actionKind} 操作。`,
          }),
        );
        notify();
        return;
      }
      if (decision === "require_approval") {
        const item = approvalQueue.submit({
          roomId: room.roomId,
          taskId: task.taskId,
          deviceId: targetDeviceId,
          deviceName,
          kind: task.actionKind,
          title: `${task.title} (${task.actionKind})`,
          detail: task.prompt,
          reason: `席位策略 (${permission}) 要求人工确认后再在「${deviceName}」执行。`,
          desktopTakeoverRecommended: false,
        });
        pendingApprovalTasks.set(item.approvalId, {
          roomId: room.roomId,
          taskId: task.taskId,
        });
        store.updateTasks(room.roomId, (tasks) =>
          patchHiveTask(tasks, task.taskId, { status: "waiting_approval" }),
        );
        notify();
        return;
      }
    }

    store.updateTasks(room.roomId, (tasks) =>
      patchHiveTask(tasks, task.taskId, { status: "running", error: undefined }),
    );
    notify();

    try {
      const res =
        targetDeviceId === local.deviceId
          ? await executor(task, {
              deviceId: local.deviceId,
              deviceName: local.deviceName,
              desktop,
              approvedOverride,
              seatPermission: permission,
              requestRuntimeApproval: createRuntimeApprovalRequester({
                roomId: room.roomId,
                taskId: task.taskId,
                deviceId: local.deviceId,
                deviceName: local.deviceName,
              }),
            })
          : await mesh.callPeerRpc<Awaited<ReturnType<LanHiveTaskExecutor>>>(
              targetDeviceId,
              "hive.executeTask",
              { task, roomId: room.roomId, approvedOverride, seatPermission: permission },
              { timeoutMs: HIVE_TASK_RPC_TIMEOUT_MS },
            );

      if (res.ok) {
        store.updateTasks(room.roomId, (tasks) =>
          patchHiveTask(tasks, task.taskId, {
            status: "done",
            output: res.output ?? "完成",
            error: undefined,
          }),
        );
      } else if (res.code === "SENSITIVE_ACTION_INTERCEPTED") {
        const existing = res.approvalId ? approvalQueue.get(res.approvalId) : undefined;
        const approvalId = existing
          ? existing.approvalId
          : approvalQueue.submit({
              roomId: room.roomId,
              taskId: task.taskId,
              deviceId: targetDeviceId,
              deviceName,
              kind: "gui_sensitive",
              title: `敏感桌面操作已拦截：${task.title}`,
              detail: task.prompt,
              reason: res.sensitiveReason ?? res.error ?? "命中敏感操作红线",
              desktopTakeoverRecommended: true,
            }).approvalId;
        pendingApprovalTasks.set(approvalId, {
          roomId: room.roomId,
          taskId: task.taskId,
        });
        store.updateTasks(room.roomId, (tasks) =>
          patchHiveTask(tasks, task.taskId, {
            status: "waiting_approval",
            error: res.error,
          }),
        );
      } else {
        store.updateTasks(room.roomId, (tasks) =>
          patchHiveTask(tasks, task.taskId, {
            status: "failed",
            error: res.error ?? "执行失败",
          }),
        );
      }
    } catch (error) {
      store.updateTasks(room.roomId, (tasks) =>
        patchHiveTask(tasks, task.taskId, {
          status: "failed",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    notify();
  };

  return {
    approvalQueue,
    getSnapshot,
    createRoom: async (request) => {
      const deviceList = await mesh.listDevices();
      const all = [deviceList.localDevice, ...deviceList.devices];
      const requested = new Set(
        request.deviceIds.length > 0 ? request.deviceIds : [deviceList.localDevice.deviceId],
      );
      const seats: LanHiveSeat[] = all
        .filter((d) => requested.has(d.deviceId))
        .map((d) => ({
          deviceId: d.deviceId,
          deviceName: d.deviceName,
          platform: d.platform,
          isLocal: d.isLocal === true,
          online: d.online,
          permission: request.defaultPermission ?? "ask",
        }));
      if (seats.length === 0) {
        seats.push({
          deviceId: deviceList.localDevice.deviceId,
          deviceName: deviceList.localDevice.deviceName,
          platform: deviceList.localDevice.platform,
          isLocal: true,
          online: true,
          permission: request.defaultPermission ?? "ask",
        });
      }
      const room = store.create({
        name: request.name,
        mode: request.mode,
        seats,
      });
      notify();
      return room;
    },
    deleteRoom: async (roomId) => {
      const ok = store.delete(roomId);
      if (ok) notify();
      return { ok, roomId };
    },
    setSeatPermission: async (request) => {
      const updated = store.setSeatPermission(
        request.roomId,
        request.deviceId,
        request.permission,
      );
      if (!updated) {
        throw new Error(`Hive room not found: ${request.roomId}`);
      }
      notify();
      return updated;
    },
    createTask: async (request) => {
      const room = store.get(request.roomId);
      if (!room) throw new Error(`Hive room not found: ${request.roomId}`);
      const task = createHiveTaskRecord(request);
      const updated = store.updateTasks(request.roomId, (tasks) => [...tasks, task])!;
      notify();
      return updated;
    },
    updateTask: async (request) => {
      const updated = store.updateTasks(request.roomId, (tasks) =>
        patchHiveTask(tasks, request.taskId, {
          status: request.status,
          assigneeDeviceId: request.assigneeDeviceId,
          output: request.output,
          error: request.error,
        }),
      );
      if (!updated) throw new Error(`Hive room not found: ${request.roomId}`);
      notify();
      return updated;
    },
    dispatchRoom: async (request) => {
      let room = store.get(request.roomId);
      if (!room) throw new Error(`Hive room not found: ${request.roomId}`);

      let toRun: readonly LanHiveTask[];
      if (room.mode === "think" && request.prompt?.trim()) {
        const thinkTasks = buildThinkComparisonTasks(room, request.prompt.trim());
        room = store.updateTasks(room.roomId, (tasks) => [...tasks, ...thinkTasks])!;
        toRun = thinkTasks;
      } else {
        toRun = room.tasks.filter((t) => t.status === "todo");
      }

      const currentRoom = room;
      await Promise.allSettled(
        toRun.map((task) => executeTaskOnSeat(currentRoom, task, false)),
      );
      return store.get(request.roomId) ?? currentRoom;
    },
    submitApproval: async (request) => {
      const local = mesh.getLocalIdentity();
      const item = approvalQueue.submit({
        ...request,
        deviceId: request.deviceId ?? local.deviceId,
        deviceName: request.deviceName ?? local.deviceName,
      });
      if (request.roomId && request.taskId) {
        pendingApprovalTasks.set(item.approvalId, {
          roomId: request.roomId,
          taskId: request.taskId,
        });
      }
      return item;
    },
    resolveApproval: async (request) => {
      const item = approvalQueue.resolve(request.approvalId, request.decision);
      if (!item) {
        return { ok: false, message: "未找到对应的待审批项" };
      }
      const runtimeWaiter = pendingRuntimeApprovals.get(request.approvalId);
      if (runtimeWaiter) {
        runtimeWaiter(request.decision);
      }
      const remoteMeta = remoteRuntimeApprovals.get(request.approvalId);
      if (remoteMeta) {
        remoteRuntimeApprovals.delete(request.approvalId);
        unmarkTaskWaitingApproval(remoteMeta.roomId, remoteMeta.taskId);
        await mesh
          .callPeerRpc(remoteMeta.peerDeviceId, "hive.resolveApproval", {
            approvalId: request.approvalId,
            decision: request.decision,
          })
          .catch(() => undefined);
      }
      const linked = pendingApprovalTasks.get(request.approvalId);
      pendingApprovalTasks.delete(request.approvalId);
      if (linked) {
        const room = store.get(linked.roomId);
        const task = room?.tasks.find((t) => t.taskId === linked.taskId);
        if (room && task) {
          if (request.decision === "approve") {
            await executeTaskOnSeat(room, task, true);
          } else if (request.decision === "reject") {
            store.updateTasks(room.roomId, (tasks) =>
              patchHiveTask(tasks, task.taskId, {
                status: "failed",
                error: "人工已拒绝执行",
              }),
            );
          } else {
            store.updateTasks(room.roomId, (tasks) =>
              patchHiveTask(tasks, task.taskId, {
                status: "waiting_approval",
                error: "已跳转桌面人工接管",
              }),
            );
          }
          notify();
        }
      }
      return {
        ok: true,
        item,
        message:
          request.decision === "approve"
            ? "已批准"
            : request.decision === "takeover"
              ? "已进入人工接管"
              : "已拒绝",
      };
    },
    watchState: async (signal) => {
      const source = (async function* (): AsyncIterable<WebuiLanHiveSnapshot> {
        let wake: (() => void) | undefined;
        let dirty = true;
        const onChange = (): void => {
          dirty = true;
          const fn = wake;
          wake = undefined;
          fn?.();
        };
        stateListeners.add(onChange);
        const onAbort = (): void => {
          const fn = wake;
          wake = undefined;
          fn?.();
        };
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          while (!signal.aborted) {
            if (dirty) {
              dirty = false;
              yield await getSnapshot();
              continue;
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
        } finally {
          signal.removeEventListener("abort", onAbort);
          stateListeners.delete(onChange);
        }
      })();
      return { ok: true, source };
    },
    dispose: async () => {
      desktop.setSensitiveInterceptHandler(undefined);
      for (const settle of [...pendingRuntimeApprovals.values()]) {
        settle("reject");
      }
      pendingRuntimeApprovals.clear();
      remoteRuntimeApprovals.clear();
      activeTaskApprovals.clear();
      stateListeners.clear();
      pendingApprovalTasks.clear();
    },
  };
}
