// Wire operation descriptors and validators for Agent Hive operations.

import type {
  LanHiveApprovalKind,
  LanHiveRoomMode,
  LanHiveSeatPermission,
  LanHiveTaskStatus,
  WebuiLanHiveCreateRoomRequest,
  WebuiLanHiveCreateTaskRequest,
  WebuiLanHiveDeleteRoomRequest,
  WebuiLanHiveDispatchRoomRequest,
  WebuiLanHiveResolveApprovalRequest,
  WebuiLanHiveSetSeatPermissionRequest,
  WebuiLanHiveSubmitApprovalRequest,
  WebuiLanHiveUpdateTaskRequest,
} from "../../shared/contracts/lan-hive.js";
import type { LanDesktopToolName } from "../../shared/contracts/lan-desktop.js";
import {
  LAN_HIVE_CREATE_ROOM_OPERATION_NAME,
  LAN_HIVE_CREATE_TASK_OPERATION_NAME,
  LAN_HIVE_DELETE_ROOM_OPERATION_NAME,
  LAN_HIVE_DISPATCH_ROOM_OPERATION_NAME,
  LAN_HIVE_GET_SNAPSHOT_OPERATION_NAME,
  LAN_HIVE_RESOLVE_APPROVAL_OPERATION_NAME,
  LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME,
  LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME,
  LAN_HIVE_UPDATE_TASK_OPERATION_NAME,
  LAN_HIVE_WATCH_STATE_OPERATION_NAME,
} from "../../shared/operation-names.js";
import {
  invalidBody,
  requireNonEmptyString,
  requireRecord,
  type WebuiOperation,
} from "./operation-contract.js";

const VALID_PERMISSIONS: readonly LanHiveSeatPermission[] = [
  "ask",
  "smart",
  "full-access",
  "read-only",
];
const VALID_KINDS: readonly LanHiveApprovalKind[] = ["shell", "file", "gui_sensitive"];
const VALID_STATUSES: readonly LanHiveTaskStatus[] = [
  "todo",
  "running",
  "waiting_approval",
  "done",
  "failed",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const lanHiveGetSnapshotOperation: WebuiOperation<undefined> = {
  name: LAN_HIVE_GET_SNAPSHOT_OPERATION_NAME,
  validate: () => ({ ok: true, body: undefined }),
};

export const lanHiveWatchStateOperation: WebuiOperation<undefined> = {
  name: LAN_HIVE_WATCH_STATE_OPERATION_NAME,
  validate: () => ({ ok: true, body: undefined }),
};

export const lanHiveCreateRoomOperation: WebuiOperation<WebuiLanHiveCreateRoomRequest> = {
  name: LAN_HIVE_CREATE_ROOM_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_CREATE_ROOM_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const name = requireNonEmptyString(LAN_HIVE_CREATE_ROOM_OPERATION_NAME, r.body, "name");
    if (typeof name !== "string") return name;
    const mode = r.body.mode;
    if (mode !== "split" && mode !== "think") {
      return invalidBody(`${LAN_HIVE_CREATE_ROOM_OPERATION_NAME} mode must be split or think`);
    }
    const deviceIds = Array.isArray(r.body.deviceIds)
      ? r.body.deviceIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
    const defaultPermission = r.body.defaultPermission;
    if (
      defaultPermission !== undefined &&
      !VALID_PERMISSIONS.includes(defaultPermission as LanHiveSeatPermission)
    ) {
      return invalidBody(`${LAN_HIVE_CREATE_ROOM_OPERATION_NAME} invalid defaultPermission`);
    }
    return {
      ok: true,
      body: {
        name,
        mode: mode as LanHiveRoomMode,
        deviceIds,
        ...(defaultPermission
          ? { defaultPermission: defaultPermission as LanHiveSeatPermission }
          : {}),
      },
    };
  },
};

export const lanHiveDeleteRoomOperation: WebuiOperation<WebuiLanHiveDeleteRoomRequest> = {
  name: LAN_HIVE_DELETE_ROOM_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_DELETE_ROOM_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const roomId = requireNonEmptyString(LAN_HIVE_DELETE_ROOM_OPERATION_NAME, r.body, "roomId");
    if (typeof roomId !== "string") return roomId;
    return { ok: true, body: { roomId } };
  },
};

export const lanHiveSetSeatPermissionOperation: WebuiOperation<WebuiLanHiveSetSeatPermissionRequest> = {
  name: LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const roomId = requireNonEmptyString(LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME, r.body, "roomId");
    if (typeof roomId !== "string") return roomId;
    const deviceId = requireNonEmptyString(LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME, r.body, "deviceId");
    if (typeof deviceId !== "string") return deviceId;
    const permission = r.body.permission;
    if (!VALID_PERMISSIONS.includes(permission as LanHiveSeatPermission)) {
      return invalidBody(`${LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME} invalid permission`);
    }
    return {
      ok: true,
      body: { roomId, deviceId, permission: permission as LanHiveSeatPermission },
    };
  },
};

export const lanHiveCreateTaskOperation: WebuiOperation<WebuiLanHiveCreateTaskRequest> = {
  name: LAN_HIVE_CREATE_TASK_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_CREATE_TASK_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const roomId = requireNonEmptyString(LAN_HIVE_CREATE_TASK_OPERATION_NAME, r.body, "roomId");
    if (typeof roomId !== "string") return roomId;
    const title = requireNonEmptyString(LAN_HIVE_CREATE_TASK_OPERATION_NAME, r.body, "title");
    if (typeof title !== "string") return title;
    const prompt = requireNonEmptyString(LAN_HIVE_CREATE_TASK_OPERATION_NAME, r.body, "prompt");
    if (typeof prompt !== "string") return prompt;
    return {
      ok: true,
      body: {
        roomId,
        title,
        prompt,
        ...(typeof r.body.assigneeDeviceId === "string" && r.body.assigneeDeviceId.trim()
          ? { assigneeDeviceId: r.body.assigneeDeviceId.trim() }
          : {}),
        ...(r.body.actionKind === "shell" ||
        r.body.actionKind === "file" ||
        r.body.actionKind === "gui" ||
        r.body.actionKind === "think"
          ? { actionKind: r.body.actionKind }
          : {}),
        ...(typeof r.body.guiTool === "string"
          ? { guiTool: r.body.guiTool as LanDesktopToolName }
          : {}),
        ...(isRecord(r.body.guiArgs) ? { guiArgs: r.body.guiArgs } : {}),
      },
    };
  },
};

export const lanHiveUpdateTaskOperation: WebuiOperation<WebuiLanHiveUpdateTaskRequest> = {
  name: LAN_HIVE_UPDATE_TASK_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_UPDATE_TASK_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const roomId = requireNonEmptyString(LAN_HIVE_UPDATE_TASK_OPERATION_NAME, r.body, "roomId");
    if (typeof roomId !== "string") return roomId;
    const taskId = requireNonEmptyString(LAN_HIVE_UPDATE_TASK_OPERATION_NAME, r.body, "taskId");
    if (typeof taskId !== "string") return taskId;
    const status = r.body.status;
    if (status !== undefined && !VALID_STATUSES.includes(status as LanHiveTaskStatus)) {
      return invalidBody(`${LAN_HIVE_UPDATE_TASK_OPERATION_NAME} invalid status`);
    }
    return {
      ok: true,
      body: {
        roomId,
        taskId,
        ...(status ? { status: status as LanHiveTaskStatus } : {}),
        ...(typeof r.body.assigneeDeviceId === "string"
          ? { assigneeDeviceId: r.body.assigneeDeviceId }
          : {}),
        ...(typeof r.body.output === "string" ? { output: r.body.output } : {}),
        ...(typeof r.body.error === "string" ? { error: r.body.error } : {}),
      },
    };
  },
};

export const lanHiveDispatchRoomOperation: WebuiOperation<WebuiLanHiveDispatchRoomRequest> = {
  name: LAN_HIVE_DISPATCH_ROOM_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_DISPATCH_ROOM_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const roomId = requireNonEmptyString(LAN_HIVE_DISPATCH_ROOM_OPERATION_NAME, r.body, "roomId");
    if (typeof roomId !== "string") return roomId;
    return {
      ok: true,
      body: {
        roomId,
        ...(typeof r.body.prompt === "string" ? { prompt: r.body.prompt } : {}),
      },
    };
  },
};

export const lanHiveSubmitApprovalOperation: WebuiOperation<WebuiLanHiveSubmitApprovalRequest> = {
  name: LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const kind = r.body.kind;
    if (!VALID_KINDS.includes(kind as LanHiveApprovalKind)) {
      return invalidBody(`${LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME} invalid kind`);
    }
    const title = requireNonEmptyString(LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME, r.body, "title");
    if (typeof title !== "string") return title;
    const detail = typeof r.body.detail === "string" ? r.body.detail : "";
    const reason = requireNonEmptyString(LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME, r.body, "reason");
    if (typeof reason !== "string") return reason;
    return {
      ok: true,
      body: {
        kind: kind as LanHiveApprovalKind,
        title,
        detail,
        reason,
        ...(typeof r.body.roomId === "string" ? { roomId: r.body.roomId } : {}),
        ...(typeof r.body.taskId === "string" ? { taskId: r.body.taskId } : {}),
        ...(typeof r.body.deviceId === "string" ? { deviceId: r.body.deviceId } : {}),
        ...(typeof r.body.deviceName === "string" ? { deviceName: r.body.deviceName } : {}),
        ...(typeof r.body.desktopTakeoverRecommended === "boolean"
          ? { desktopTakeoverRecommended: r.body.desktopTakeoverRecommended }
          : {}),
      },
    };
  },
};

export const lanHiveResolveApprovalOperation: WebuiOperation<WebuiLanHiveResolveApprovalRequest> = {
  name: LAN_HIVE_RESOLVE_APPROVAL_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_HIVE_RESOLVE_APPROVAL_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const approvalId = requireNonEmptyString(
      LAN_HIVE_RESOLVE_APPROVAL_OPERATION_NAME,
      r.body,
      "approvalId",
    );
    if (typeof approvalId !== "string") return approvalId;
    const decision = r.body.decision;
    if (decision !== "approve" && decision !== "reject" && decision !== "takeover") {
      return invalidBody(
        `${LAN_HIVE_RESOLVE_APPROVAL_OPERATION_NAME} decision must be approve, reject, or takeover`,
      );
    }
    return { ok: true, body: { approvalId, decision } };
  },
};
