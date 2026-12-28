// Browser-side capability port for LAN mesh discovery/pairing and virtual desktop.
// Every method stays optional so unwired hosts report "unavailable" cleanly.

import type {
  WebuiLanMeshDeviceList,
  WebuiLanMeshOperationResult,
  WebuiLanMeshPairingQr,
  WebuiLanMeshRequestPairInput,
  WebuiLanMeshRespondPairInput,
  WebuiLanMeshSetSettingsRequest,
  WebuiLanMeshSettings,
  WebuiLanMeshUnpairInput,
} from "../../../../shared/contracts/lan-mesh.js";
import type {
  LanDesktopBrakeStatus,
  LanDesktopFrame,
  LanDesktopUiTreeSnapshot,
  WebuiLanDesktopGetStatusRequest,
  WebuiLanDesktopGetUiTreeRequest,
  WebuiLanDesktopInvokeToolRequest,
  WebuiLanDesktopInvokeToolResult,
  WebuiLanDesktopSendInputRequest,
  WebuiLanDesktopSendInputResult,
  WebuiLanDesktopSetBrakeRequest,
  WebuiLanDesktopWatchFramesRequest,
} from "../../../../shared/contracts/lan-desktop.js";

export interface LanDesktopPort {
  readonly lanMeshGetSettings?: () => Promise<WebuiLanMeshSettings>;
  readonly lanMeshSetSettings?: (
    body: WebuiLanMeshSetSettingsRequest,
  ) => Promise<WebuiLanMeshSettings>;
  readonly lanMeshListDevices?: () => Promise<WebuiLanMeshDeviceList>;
  readonly lanMeshGetPairingQr?: () => Promise<WebuiLanMeshPairingQr>;
  readonly lanMeshRequestPair?: (
    body: WebuiLanMeshRequestPairInput,
  ) => Promise<WebuiLanMeshOperationResult>;
  readonly lanMeshRespondPair?: (
    body: WebuiLanMeshRespondPairInput,
  ) => Promise<WebuiLanMeshOperationResult>;
  readonly lanMeshUnpair?: (
    body: WebuiLanMeshUnpairInput,
  ) => Promise<WebuiLanMeshOperationResult>;
  readonly lanDesktopGetStatus?: (
    body?: WebuiLanDesktopGetStatusRequest,
  ) => Promise<LanDesktopBrakeStatus>;
  readonly lanDesktopSetBrake?: (
    body: WebuiLanDesktopSetBrakeRequest,
  ) => Promise<LanDesktopBrakeStatus>;
  readonly lanDesktopSendInput?: (
    body: WebuiLanDesktopSendInputRequest,
  ) => Promise<WebuiLanDesktopSendInputResult>;
  readonly lanDesktopWatchFrames?: (
    body: WebuiLanDesktopWatchFramesRequest,
    onFrame: (frame: LanDesktopFrame) => void,
    onFailure?: (error: Error) => void,
  ) => () => void;
  readonly lanDesktopGetUiTree?: (
    body?: WebuiLanDesktopGetUiTreeRequest,
  ) => Promise<LanDesktopUiTreeSnapshot>;
  readonly lanDesktopInvokeTool?: (
    body: WebuiLanDesktopInvokeToolRequest,
  ) => Promise<WebuiLanDesktopInvokeToolResult>;
}
