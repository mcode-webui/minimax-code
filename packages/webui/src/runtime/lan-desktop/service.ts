// High-level LAN Desktop service: routes local and encrypted remote peer
// requests for status, auto-brake control, JPEG frame streaming, input,
// UI Automation tree snapshots, and the 6 sensitive-guarded GUI tools.

import type {
  LanDesktopBrakeStatus,
  LanDesktopFrame,
  LanDesktopSensitiveHit,
  LanDesktopUiTreeSnapshot,
  WebuiLanDesktopGetStatusRequest,
  WebuiLanDesktopGetUiTreeRequest,
  WebuiLanDesktopInvokeToolRequest,
  WebuiLanDesktopInvokeToolResult,
  WebuiLanDesktopSendInputRequest,
  WebuiLanDesktopSendInputResult,
  WebuiLanDesktopSetBrakeRequest,
  WebuiLanDesktopWatchFramesRequest,
  WebuiLanDesktopWatchFramesResult,
} from "../../shared/contracts/lan-desktop.js";
import type { LanMeshService } from "../lan-mesh/service.js";
import {
  LanDesktopBrakeConflictError,
  LanDesktopBrakeGuard,
} from "./brake-guard.js";
import { LanDesktopCaptureBroadcaster } from "./capture.js";
import { executeDesktopInput } from "./input.js";
import { executeLocalLanDesktopTool } from "./tools.js";
import { captureUiTreeSnapshot } from "./ui-tree.js";
import {
  createWin32DesktopBackend,
  type LanDesktopNativeBackend,
} from "./win32-bridge.js";

export type LanDesktopSensitiveInterceptHandler = (
  hit: LanDesktopSensitiveHit,
  context: {
    readonly deviceId: string;
    readonly deviceName: string;
    readonly tool: WebuiLanDesktopInvokeToolRequest["tool"];
    readonly args?: Record<string, unknown>;
  },
) => Promise<string | undefined> | string | undefined;

export interface LanDesktopServiceOptions {
  readonly mesh: LanMeshService;
  readonly backend?: LanDesktopNativeBackend;
  readonly brakePollIntervalMs?: number;
  readonly displacementThresholdPx?: number;
}

export interface LanDesktopService {
  readonly backend: LanDesktopNativeBackend;
  readonly brakeGuard: LanDesktopBrakeGuard;
  readonly getStatus: (
    request?: WebuiLanDesktopGetStatusRequest,
  ) => Promise<LanDesktopBrakeStatus>;
  readonly setBrake: (
    request: WebuiLanDesktopSetBrakeRequest,
  ) => Promise<LanDesktopBrakeStatus>;
  readonly sendInput: (
    request: WebuiLanDesktopSendInputRequest,
  ) => Promise<WebuiLanDesktopSendInputResult>;
  readonly watchFrames: (
    request: WebuiLanDesktopWatchFramesRequest,
    signal: AbortSignal,
  ) => Promise<WebuiLanDesktopWatchFramesResult>;
  readonly captureOnce: (quality?: number) => Promise<LanDesktopFrame>;
  readonly getUiTree: (
    request?: WebuiLanDesktopGetUiTreeRequest,
  ) => Promise<LanDesktopUiTreeSnapshot>;
  readonly invokeTool: (
    request: WebuiLanDesktopInvokeToolRequest,
  ) => Promise<WebuiLanDesktopInvokeToolResult>;
  readonly setSensitiveInterceptHandler: (
    handler: LanDesktopSensitiveInterceptHandler | undefined,
  ) => void;
  readonly dispose: () => Promise<void>;
}

export function createLanDesktopService(
  options: LanDesktopServiceOptions,
): LanDesktopService {
  const { mesh } = options;
  const backend = options.backend ?? createWin32DesktopBackend();
  const identity = mesh.getLocalIdentity();
  let sensitiveInterceptHandler: LanDesktopSensitiveInterceptHandler | undefined;

  const brakeGuard = new LanDesktopBrakeGuard({
    getCursorPos: () => backend.getCursorPos(),
    pollIntervalMs: options.brakePollIntervalMs,
    displacementThresholdPx: options.displacementThresholdPx,
  });

  const broadcaster = new LanDesktopCaptureBroadcaster({
    deviceId: identity.deviceId,
    backend,
    getBrakeState: () => brakeGuard.getSnapshot().state,
  });

  const isLocalTarget = (deviceId?: string): boolean =>
    !deviceId || deviceId === identity.deviceId;

  const localStatus = async (): Promise<LanDesktopBrakeStatus> => {
    const snap = brakeGuard.getSnapshot();
    const sz = backend.supported
      ? await backend.getScreenSize().catch(() => ({ width: 0, height: 0 }))
      : { width: 0, height: 0 };
    return {
      deviceId: identity.deviceId,
      deviceName: identity.deviceName,
      platform: identity.platform,
      state: snap.state,
      ...(snap.reason ? { reason: snap.reason } : {}),
      updatedAt: snap.updatedAt,
      screenWidth: sz.width,
      screenHeight: sz.height,
      fps: broadcaster.activeFps(),
      subscribers: broadcaster.subscriberCount(),
      supported: backend.supported,
      ...(backend.unsupportedReason ? { unsupportedReason: backend.unsupportedReason } : {}),
    };
  };

  const localSetBrake = async (
    request: WebuiLanDesktopSetBrakeRequest,
  ): Promise<LanDesktopBrakeStatus> => {
    if (request.action === "pause") {
      brakeGuard.pauseByHuman(request.reason);
    } else if (request.action === "resume") {
      brakeGuard.resumeAi();
    } else if (request.action === "engage_ai") {
      await brakeGuard.beginAiSession(request.reason);
    }
    return localStatus();
  };

  const localSendInput = async (
    request: WebuiLanDesktopSendInputRequest,
  ): Promise<WebuiLanDesktopSendInputResult> => {
    try {
      await executeDesktopInput(backend, brakeGuard, request.event, request.actor);
      return {
        ok: true,
        brakeState: brakeGuard.getSnapshot().state,
      };
    } catch (error) {
      if (error instanceof LanDesktopBrakeConflictError) {
        return {
          ok: false,
          brakeState: brakeGuard.getSnapshot().state,
          code: error.code,
          message: error.message,
        };
      }
      const err = error as { readonly code?: string; readonly message?: string };
      return {
        ok: false,
        brakeState: brakeGuard.getSnapshot().state,
        code: err.code ?? "DESKTOP_INPUT_ERROR",
        message: err.message ?? String(error),
      };
    }
  };

  const service: LanDesktopService = {
    backend,
    brakeGuard,
    getStatus: async (request = {}) => {
      if (isLocalTarget(request.deviceId)) return localStatus();
      return mesh.callPeerRpc<LanDesktopBrakeStatus>(
        request.deviceId!,
        "desktop.getStatus",
        {},
      );
    },
    setBrake: async (request) => {
      if (isLocalTarget(request.deviceId)) return localSetBrake(request);
      return mesh.callPeerRpc<LanDesktopBrakeStatus>(
        request.deviceId!,
        "desktop.setBrake",
        request,
      );
    },
    sendInput: async (request) => {
      if (isLocalTarget(request.deviceId)) return localSendInput(request);
      return mesh.callPeerRpc<WebuiLanDesktopSendInputResult>(
        request.deviceId!,
        "desktop.sendInput",
        request,
      );
    },
    watchFrames: async (request, signal) => {
      if (isLocalTarget(request.deviceId)) {
        if (!backend.supported) {
          return {
            ok: false,
            status: 501,
            body: {
              key: "DESKTOP_PLATFORM_UNSUPPORTED",
              message:
                backend.unsupportedReason ?? "Native desktop capture unsupported",
            },
          };
        }
        return {
          ok: true,
          source: broadcaster.subscribe(
            { fps: request.fps, quality: request.quality },
            signal,
          ),
        };
      }
      if (!mesh.getPairedPeer(request.deviceId!)) {
        return {
          ok: false,
          status: 404,
          body: {
            key: "PEER_NOT_PAIRED",
            message: `设备 ${request.deviceId} 尚未配对`,
          },
        };
      }
      return {
        ok: true,
        source: mesh.openPeerStream<LanDesktopFrame>(
          request.deviceId!,
          "desktop.watchFrames",
          request,
          signal,
        ),
      };
    },
    captureOnce: (quality) => broadcaster.captureOnce(quality),
    getUiTree: async (request = {}) => {
      if (isLocalTarget(request.deviceId)) {
        return captureUiTreeSnapshot(backend, identity.deviceId, request.maxControls);
      }
      return mesh.callPeerRpc<LanDesktopUiTreeSnapshot>(
        request.deviceId!,
        "desktop.getUiTree",
        request,
      );
    },
    invokeTool: async (request) => {
      if (isLocalTarget(request.deviceId)) {
        return executeLocalLanDesktopTool({
          service,
          deviceId: identity.deviceId,
          tool: request.tool,
          args: request.args,
          approvedOverride: request.approvedOverride,
          onSensitiveIntercept: (hit) =>
            sensitiveInterceptHandler?.(hit, {
              deviceId: identity.deviceId,
              deviceName: identity.deviceName,
              tool: request.tool,
              args: request.args,
            }),
        });
      }
      const res = await mesh.callPeerRpc<WebuiLanDesktopInvokeToolResult>(
        request.deviceId!,
        "desktop.invokeTool",
        request,
      );
      if (!res.ok && res.code === "SENSITIVE_ACTION_INTERCEPTED" && res.sensitiveHit) {
        const peer = mesh.getPairedPeer(request.deviceId!);
        const approvalId = await sensitiveInterceptHandler?.(res.sensitiveHit, {
          deviceId: request.deviceId!,
          deviceName: peer?.deviceName ?? request.deviceId!,
          tool: request.tool,
          args: request.args,
        });
        if (approvalId) {
          return {
            ...res,
            sensitiveHit: { ...res.sensitiveHit, approvalId },
          };
        }
      }
      return res;
    },
    setSensitiveInterceptHandler: (handler) => {
      sensitiveInterceptHandler = handler;
    },
    dispose: async () => {
      broadcaster.dispose();
      brakeGuard.dispose();
      await backend.dispose();
    },
  };

  // Register encrypted peer RPC and stream handlers on the mesh.
  mesh.registerRpcHandler("desktop.getStatus", async () => localStatus());
  mesh.registerRpcHandler("desktop.setBrake", async (params) =>
    localSetBrake(params as WebuiLanDesktopSetBrakeRequest),
  );
  mesh.registerRpcHandler("desktop.sendInput", async (params) =>
    localSendInput(params as WebuiLanDesktopSendInputRequest),
  );
  mesh.registerRpcHandler("desktop.captureFrame", async (params) => {
    const rec = (params && typeof params === "object" ? params : {}) as {
      readonly quality?: number;
    };
    return broadcaster.captureOnce(rec.quality);
  });
  mesh.registerRpcHandler("desktop.getUiTree", async (params) => {
    const rec = (params && typeof params === "object" ? params : {}) as WebuiLanDesktopGetUiTreeRequest;
    return captureUiTreeSnapshot(backend, identity.deviceId, rec.maxControls);
  });
  mesh.registerRpcHandler("desktop.invokeTool", async (params) => {
    const rec = params as WebuiLanDesktopInvokeToolRequest;
    return executeLocalLanDesktopTool({
      service,
      deviceId: identity.deviceId,
      tool: rec.tool,
      args: rec.args,
      approvedOverride: rec.approvedOverride,
      onSensitiveIntercept: (hit) =>
        sensitiveInterceptHandler?.(hit, {
          deviceId: identity.deviceId,
          deviceName: identity.deviceName,
          tool: rec.tool,
          args: rec.args,
        }),
    });
  });
  mesh.registerStreamHandler("desktop.watchFrames", (params, signal) => {
    const rec = (params && typeof params === "object" ? params : {}) as WebuiLanDesktopWatchFramesRequest;
    return broadcaster.subscribe({ fps: rec.fps, quality: rec.quality }, signal);
  });

  return service;
}
