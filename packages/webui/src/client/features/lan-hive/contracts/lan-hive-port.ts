// Browser-side capability port for Agent Hive multi-machine rooms & approvals.

import type {
  LanHiveApprovalItem,
  LanHiveRoom,
  WebuiLanHiveCreateRoomRequest,
  WebuiLanHiveCreateTaskRequest,
  WebuiLanHiveDeleteRoomRequest,
  WebuiLanHiveDeleteRoomResult,
  WebuiLanHiveDispatchRoomRequest,
  WebuiLanHiveResolveApprovalRequest,
  WebuiLanHiveResolveApprovalResult,
  WebuiLanHiveSetSeatPermissionRequest,
  WebuiLanHiveSnapshot,
  WebuiLanHiveSubmitApprovalRequest,
  WebuiLanHiveUpdateTaskRequest,
} from "../../../../shared/contracts/lan-hive.js";

export interface LanHivePort {
  readonly lanHiveGetSnapshot?: () => Promise<WebuiLanHiveSnapshot>;
  readonly lanHiveCreateRoom?: (
    body: WebuiLanHiveCreateRoomRequest,
  ) => Promise<LanHiveRoom>;
  readonly lanHiveDeleteRoom?: (
    body: WebuiLanHiveDeleteRoomRequest,
  ) => Promise<WebuiLanHiveDeleteRoomResult>;
  readonly lanHiveSetSeatPermission?: (
    body: WebuiLanHiveSetSeatPermissionRequest,
  ) => Promise<LanHiveRoom>;
  readonly lanHiveCreateTask?: (
    body: WebuiLanHiveCreateTaskRequest,
  ) => Promise<LanHiveRoom>;
  readonly lanHiveUpdateTask?: (
    body: WebuiLanHiveUpdateTaskRequest,
  ) => Promise<LanHiveRoom>;
  readonly lanHiveDispatchRoom?: (
    body: WebuiLanHiveDispatchRoomRequest,
  ) => Promise<LanHiveRoom>;
  readonly lanHiveSubmitApproval?: (
    body: WebuiLanHiveSubmitApprovalRequest,
  ) => Promise<LanHiveApprovalItem>;
  readonly lanHiveResolveApproval?: (
    body: WebuiLanHiveResolveApprovalRequest,
  ) => Promise<WebuiLanHiveResolveApprovalResult>;
  readonly lanHiveWatchState?: (
    onFrame: (snapshot: WebuiLanHiveSnapshot) => void,
    onFailure?: (error: Error) => void,
  ) => () => void;
}
