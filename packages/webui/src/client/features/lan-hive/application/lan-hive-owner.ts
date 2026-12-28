// Framework-free owner for Agent Hive multi-machine rooms & unified approvals.

import type {
  WebuiLanHiveCreateRoomRequest,
  WebuiLanHiveCreateTaskRequest,
  WebuiLanHiveDispatchRoomRequest,
  WebuiLanHiveResolveApprovalRequest,
  WebuiLanHiveSetSeatPermissionRequest,
} from "../../../../shared/contracts/lan-hive.js";
import type { LanHivePort } from "../contracts/lan-hive-port.js";
import type { WebuiLanHiveOwnerSnapshot } from "../projection/lan-hive-view.js";

export type WebuiLanHiveMutation =
  | { readonly ok: true; readonly message?: string }
  | { readonly ok: false; readonly message: string };

export interface WebuiLanHiveOwner {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WebuiLanHiveOwnerSnapshot;
  readonly load: () => Promise<void>;
  readonly createRoom: (
    request: WebuiLanHiveCreateRoomRequest,
  ) => Promise<WebuiLanHiveMutation>;
  readonly deleteRoom: (roomId: string) => Promise<WebuiLanHiveMutation>;
  readonly setSeatPermission: (
    request: WebuiLanHiveSetSeatPermissionRequest,
  ) => Promise<WebuiLanHiveMutation>;
  readonly createTask: (
    request: WebuiLanHiveCreateTaskRequest,
  ) => Promise<WebuiLanHiveMutation>;
  readonly dispatchRoom: (
    request: WebuiLanHiveDispatchRoomRequest,
  ) => Promise<WebuiLanHiveMutation>;
  readonly resolveApproval: (
    request: WebuiLanHiveResolveApprovalRequest,
  ) => Promise<WebuiLanHiveMutation>;
  readonly dispose: () => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

export function createWebuiLanHiveOwner(options: {
  readonly port: LanHivePort;
}): WebuiLanHiveOwner {
  const { port } = options;
  const listeners = new Set<() => void>();
  let disposed = false;
  let stopWatch: (() => void) | undefined;
  let snapshot: WebuiLanHiveOwnerSnapshot = {
    status: port.lanHiveGetSnapshot ? "idle" : "unavailable",
    enabled: false,
    devices: [],
    rooms: [],
    approvals: [],
  };

  const publish = (next: WebuiLanHiveOwnerSnapshot): void => {
    if (disposed) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const ensureWatching = (): void => {
    if (stopWatch || !port.lanHiveWatchState || disposed) return;
    stopWatch = port.lanHiveWatchState(
      (next) => {
        publish({
          status: "ready",
          enabled: next.enabled,
          localDeviceId: next.localDeviceId,
          devices: next.devices,
          rooms: next.rooms,
          approvals: next.approvals,
          error: undefined,
        });
      },
      (error) => {
        publish({
          ...snapshot,
          error: error.message,
        });
      },
    );
  };

  const load = async (): Promise<void> => {
    if (disposed || !port.lanHiveGetSnapshot) return;
    if (snapshot.status === "idle") {
      publish({ ...snapshot, status: "loading" });
    }
    try {
      const next = await port.lanHiveGetSnapshot();
      publish({
        status: "ready",
        enabled: next.enabled,
        localDeviceId: next.localDeviceId,
        devices: next.devices,
        rooms: next.rooms,
        approvals: next.approvals,
        error: undefined,
      });
      if (next.enabled) ensureWatching();
    } catch (error) {
      publish({
        ...snapshot,
        status: "error",
        error: errorMessage(error, "读取蜂巢房间状态失败。"),
      });
    }
  };

  const runMutation = async (
    action: () => Promise<unknown>,
    successMsg: string,
    fallbackErr: string,
  ): Promise<WebuiLanHiveMutation> => {
    try {
      await action();
      await load();
      return { ok: true, message: successMsg };
    } catch (error) {
      return { ok: false, message: errorMessage(error, fallbackErr) };
    }
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    load,
    createRoom: (request) =>
      port.lanHiveCreateRoom
        ? runMutation(
            () => port.lanHiveCreateRoom!(request),
            "已创建蜂巢房间",
            "创建蜂巢房间失败",
          )
        : Promise.resolve({ ok: false, message: "当前宿主未启用蜂巢能力" }),
    deleteRoom: (roomId) =>
      port.lanHiveDeleteRoom
        ? runMutation(
            () => port.lanHiveDeleteRoom!({ roomId }),
            "已删除蜂巢房间",
            "删除蜂巢房间失败",
          )
        : Promise.resolve({ ok: false, message: "当前宿主未启用蜂巢能力" }),
    setSeatPermission: (request) =>
      port.lanHiveSetSeatPermission
        ? runMutation(
            () => port.lanHiveSetSeatPermission!(request),
            "已更新席位权限策略",
            "更新席位权限失败",
          )
        : Promise.resolve({ ok: false, message: "当前宿主未启用蜂巢能力" }),
    createTask: (request) =>
      port.lanHiveCreateTask
        ? runMutation(
            () => port.lanHiveCreateTask!(request),
            "已添加任务到共享看板",
            "添加任务失败",
          )
        : Promise.resolve({ ok: false, message: "当前宿主未启用蜂巢能力" }),
    dispatchRoom: (request) =>
      port.lanHiveDispatchRoom
        ? runMutation(
            () => port.lanHiveDispatchRoom!(request),
            "已向房间各节点并行派发任务",
            "派发任务失败",
          )
        : Promise.resolve({ ok: false, message: "当前宿主未启用蜂巢能力" }),
    resolveApproval: (request) =>
      port.lanHiveResolveApproval
        ? runMutation(
            () => port.lanHiveResolveApproval!(request),
            request.decision === "approve"
              ? "已批准执行"
              : request.decision === "takeover"
                ? "已进入人工接管"
                : "已拒绝执行",
            "处理审批请求失败",
          )
        : Promise.resolve({ ok: false, message: "当前宿主未启用蜂巢能力" }),
    dispose: () => {
      disposed = true;
      stopWatch?.();
      stopWatch = undefined;
      listeners.clear();
    },
  };
}
