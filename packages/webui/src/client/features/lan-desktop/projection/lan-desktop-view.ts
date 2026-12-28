// Pure view models and labels for LAN mesh devices and virtual desktop status.

import type {
  LanMeshDevicePlatform,
  LanMeshPairStatus,
  LanMeshTailscaleBackendState,
  WebuiLanMeshDevice,
  WebuiLanMeshPairingQr,
  WebuiLanMeshPendingPairRequest,
  WebuiLanMeshSettings,
} from "../../../../shared/contracts/lan-mesh.js";

export type WebuiLanDesktopOwnerStatus =
  | "idle"
  | "loading"
  | "ready"
  | "unavailable"
  | "error";

export interface WebuiLanDesktopSnapshot {
  readonly status: WebuiLanDesktopOwnerStatus;
  readonly settings?: WebuiLanMeshSettings;
  readonly localDevice?: WebuiLanMeshDevice;
  readonly devices: readonly WebuiLanMeshDevice[];
  readonly pendingRequests: readonly WebuiLanMeshPendingPairRequest[];
  readonly pairingQr?: WebuiLanMeshPairingQr;
  readonly busy?: boolean;
  readonly tailscaleBusy?: boolean;
  readonly error?: string;
}

export function lanPlatformLabel(platform: LanMeshDevicePlatform): string {
  switch (platform) {
    case "windows":
      return "Windows";
    case "macos":
      return "macOS";
    case "linux":
      return "Linux";
    default:
      return "设备";
  }
}

export function lanPairStatusLabel(status: LanMeshPairStatus): string {
  switch (status) {
    case "paired":
      return "已配对";
    case "pending_outgoing":
      return "等待确认";
    case "pending_incoming":
      return "待你同意";
    case "discovered":
    default:
      return "同账号发现";
  }
}

export function lanTailscaleStateLabel(state: LanMeshTailscaleBackendState): string {
  switch (state) {
    case "running":
      return "已连接";
    case "needs_login":
      return "待登录";
    case "stopped":
      return "已停止";
    case "not_installed":
      return "未安装";
    case "unknown":
    default:
      return "状态未知";
  }
}
