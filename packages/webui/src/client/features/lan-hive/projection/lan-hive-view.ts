// Pure display projections for Agent Hive rooms, seats, permissions, and approvals.

import type {
  LanHiveApprovalItem,
  LanHiveApprovalKind,
  LanHiveRoom,
  LanHiveRoomMode,
  LanHiveSeatPermission,
  LanHiveTaskStatus,
} from "../../../../shared/contracts/lan-hive.js";
import type { WebuiLanMeshDevice } from "../../../../shared/contracts/lan-mesh.js";

export interface WebuiLanHiveOwnerSnapshot {
  readonly status: "idle" | "loading" | "ready" | "unavailable" | "error";
  readonly enabled: boolean;
  readonly localDeviceId?: string;
  readonly devices: readonly WebuiLanMeshDevice[];
  readonly rooms: readonly LanHiveRoom[];
  readonly approvals: readonly LanHiveApprovalItem[];
  readonly error?: string;
}

export const HIVE_PERMISSION_OPTIONS: readonly {
  readonly value: LanHiveSeatPermission;
  readonly label: string;
}[] = [
  { value: "ask", label: "逐项确认" },
  { value: "smart", label: "智能放行" },
  { value: "full-access", label: "完全访问" },
  { value: "read-only", label: "只读观察" },
];

export function hiveModeLabel(mode: LanHiveRoomMode): string {
  return mode === "think" ? "Think 并行对比" : "Split 分工看板";
}

export function hiveApprovalKindLabel(kind: LanHiveApprovalKind): string {
  switch (kind) {
    case "gui_sensitive":
      return "敏感桌面操作";
    case "shell":
      return "终端命令";
    case "file":
      return "文件变更";
  }
}

export function hiveTaskStatusLabel(status: LanHiveTaskStatus): string {
  switch (status) {
    case "todo":
      return "待派发";
    case "running":
      return "执行中";
    case "waiting_approval":
      return "待审批";
    case "done":
      return "已完成";
    case "failed":
      return "失败";
  }
}

export function pendingApprovals(
  approvals: readonly LanHiveApprovalItem[],
): readonly LanHiveApprovalItem[] {
  return approvals.filter((item) => item.status === "pending");
}
