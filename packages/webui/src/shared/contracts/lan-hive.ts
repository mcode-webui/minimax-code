// Shared contracts for Agent Hive multi-machine rooms (Split / Think),
// per-seat permission policies, and the global Unified Approval Queue.

import type { LanDesktopToolName } from "./lan-desktop.js";
import type { LanMeshDevicePlatform, WebuiLanMeshDevice } from "./lan-mesh.js";

export type LanHiveRoomMode = "split" | "think";

export type LanHiveSeatPermission = "ask" | "smart" | "full-access" | "read-only";

export type LanHiveApprovalKind = "shell" | "file" | "gui_sensitive";

export type LanHiveApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "human_takeover";

export type LanHiveTaskStatus =
  | "todo"
  | "running"
  | "waiting_approval"
  | "done"
  | "failed";

export interface LanHiveSeat {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly isLocal: boolean;
  readonly online: boolean;
  readonly permission: LanHiveSeatPermission;
  readonly roleLabel?: string;
}

export interface LanHiveTask {
  readonly taskId: string;
  readonly roomId: string;
  readonly title: string;
  readonly prompt: string;
  readonly assigneeDeviceId?: string;
  readonly actionKind?: "shell" | "file" | "gui" | "think";
  readonly guiTool?: LanDesktopToolName;
  readonly guiArgs?: Record<string, unknown>;
  readonly status: LanHiveTaskStatus;
  readonly output?: string;
  readonly error?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LanHiveRoom {
  readonly roomId: string;
  readonly name: string;
  readonly mode: LanHiveRoomMode;
  readonly seats: readonly LanHiveSeat[];
  readonly tasks: readonly LanHiveTask[];
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface LanHiveApprovalItem {
  readonly approvalId: string;
  readonly roomId?: string;
  readonly taskId?: string;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly kind: LanHiveApprovalKind;
  readonly title: string;
  readonly detail: string;
  readonly reason: string;
  readonly status: LanHiveApprovalStatus;
  readonly requestedAt: number;
  readonly resolvedAt?: number;
  readonly desktopTakeoverRecommended: boolean;
}

export interface WebuiLanHiveSnapshot {
  readonly enabled: boolean;
  readonly localDeviceId: string;
  readonly devices: readonly WebuiLanMeshDevice[];
  readonly rooms: readonly LanHiveRoom[];
  readonly approvals: readonly LanHiveApprovalItem[];
}

export interface WebuiLanHiveCreateRoomRequest {
  readonly name: string;
  readonly mode: LanHiveRoomMode;
  readonly deviceIds: readonly string[];
  readonly defaultPermission?: LanHiveSeatPermission;
}

export interface WebuiLanHiveDeleteRoomRequest {
  readonly roomId: string;
}

export interface WebuiLanHiveDeleteRoomResult {
  readonly ok: boolean;
  readonly roomId: string;
}

export interface WebuiLanHiveSetSeatPermissionRequest {
  readonly roomId: string;
  readonly deviceId: string;
  readonly permission: LanHiveSeatPermission;
}

export interface WebuiLanHiveCreateTaskRequest {
  readonly roomId: string;
  readonly title: string;
  readonly prompt: string;
  readonly assigneeDeviceId?: string;
  readonly actionKind?: "shell" | "file" | "gui" | "think";
  readonly guiTool?: LanDesktopToolName;
  readonly guiArgs?: Record<string, unknown>;
}

export interface WebuiLanHiveUpdateTaskRequest {
  readonly roomId: string;
  readonly taskId: string;
  readonly status?: LanHiveTaskStatus;
  readonly assigneeDeviceId?: string;
  readonly output?: string;
  readonly error?: string;
}

export interface WebuiLanHiveDispatchRoomRequest {
  readonly roomId: string;
  readonly prompt?: string;
}

export interface WebuiLanHiveSubmitApprovalRequest {
  readonly roomId?: string;
  readonly taskId?: string;
  readonly deviceId?: string;
  readonly deviceName?: string;
  readonly kind: LanHiveApprovalKind;
  readonly title: string;
  readonly detail: string;
  readonly reason: string;
  readonly desktopTakeoverRecommended?: boolean;
}

export interface WebuiLanHiveResolveApprovalRequest {
  readonly approvalId: string;
  readonly decision: "approve" | "reject" | "takeover";
}

export interface WebuiLanHiveResolveApprovalResult {
  readonly ok: boolean;
  readonly item?: LanHiveApprovalItem;
  readonly message?: string;
}

export type WebuiLanHiveWatchStateResult =
  | {
      readonly ok: true;
      readonly source: AsyncIterable<WebuiLanHiveSnapshot>;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly body: {
        readonly key?: string;
        readonly message: string;
        readonly detail?: string;
      };
    };
