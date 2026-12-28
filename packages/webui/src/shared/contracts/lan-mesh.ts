// Wire contracts for same-account zero-config LAN mesh discovery and pairing.
// Clean-room MIT implementation. No plaintext accountId or access token ever crosses the wire.

export type LanMeshDevicePlatform = "windows" | "macos" | "linux" | "unknown";

export type LanMeshPairStatus =
  | "discovered"
  | "pending_outgoing"
  | "pending_incoming"
  | "paired";

export type LanMeshTailscaleBackendState =
  | "not_installed"
  | "stopped"
  | "needs_login"
  | "running"
  | "unknown";

export interface WebuiLanMeshTailscaleStatus {
  readonly installed: boolean;
  readonly running: boolean;
  readonly state: LanMeshTailscaleBackendState;
  readonly selfIp?: string;
  readonly hostName?: string;
  readonly tailnetName?: string;
  readonly onlinePeerCount: number;
  readonly authUrl?: string;
  readonly installSupported: boolean;
  readonly installCommandHint: string;
  readonly downloadUrl: string;
  readonly detail?: string;
}

export interface WebuiLanMeshTailscaleActionRequest {
  readonly kind: "install" | "login";
  readonly authKey?: string;
  readonly hostname?: string;
}

export interface WebuiLanMeshTailscaleSetupResult {
  readonly ok: boolean;
  readonly kind: "install" | "login";
  readonly authUrl?: string;
  readonly message: string;
}

export interface WebuiLanMeshSettings {
  readonly enabled: boolean;
  readonly envForced: boolean;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly accountSignedIn: boolean;
  readonly accountHashPrefix?: string;
  readonly gatewayPort?: number;
  readonly discoveryPort: number;
  readonly tailscale?: WebuiLanMeshTailscaleStatus;
  readonly tailscaleSetup?: WebuiLanMeshTailscaleSetupResult;
}

export interface WebuiLanMeshSetSettingsRequest {
  readonly enabled: boolean;
  readonly tailscaleAction?: WebuiLanMeshTailscaleActionRequest;
}

export interface WebuiLanMeshDevice {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly host: string;
  readonly port: number;
  readonly accountHashPrefix: string;
  readonly online: boolean;
  readonly paired: boolean;
  readonly pairStatus: LanMeshPairStatus;
  readonly lastSeenAt: number;
  readonly pairedAt?: number;
  readonly pendingRequestId?: string;
  readonly isLocal?: boolean;
}

export interface WebuiLanMeshPendingPairRequest {
  readonly requestId: string;
  readonly fromDeviceId: string;
  readonly fromDeviceName: string;
  readonly fromPlatform: LanMeshDevicePlatform;
  readonly fromHost: string;
  readonly fromPort: number;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface WebuiLanMeshDeviceList {
  readonly enabled: boolean;
  readonly localDevice: WebuiLanMeshDevice;
  readonly devices: readonly WebuiLanMeshDevice[];
  readonly pendingRequests: readonly WebuiLanMeshPendingPairRequest[];
}

export interface WebuiLanMeshPairingQr {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly host: string;
  readonly port: number;
  readonly pairingCode: string;
  readonly expiresAt: number;
  readonly payload: string;
}

export interface WebuiLanMeshRequestPairInput {
  readonly targetDeviceId?: string;
  readonly host?: string;
  readonly port?: number;
  readonly pairingCode?: string;
  readonly qrPayload?: string;
}

export interface WebuiLanMeshRespondPairInput {
  readonly requestId: string;
  readonly approve: boolean;
}

export interface WebuiLanMeshUnpairInput {
  readonly deviceId: string;
}

export interface WebuiLanMeshOperationResult {
  readonly ok: boolean;
  readonly deviceId?: string;
  readonly status?: LanMeshPairStatus;
  readonly requestId?: string;
  readonly message?: string;
}
