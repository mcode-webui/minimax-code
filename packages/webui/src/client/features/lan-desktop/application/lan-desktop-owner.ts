// Framework-free owner for LAN mesh settings, discovery list, and pairing workflows.

import type { LanDesktopInputEvent } from "../../../../shared/contracts/lan-desktop.js";
import type {
  WebuiLanMeshRequestPairInput,
  WebuiLanMeshRespondPairInput,
  WebuiLanMeshTailscaleActionRequest,
} from "../../../../shared/contracts/lan-mesh.js";
import type { LanDesktopPort } from "../contracts/lan-desktop-port.js";
import type { WebuiLanDesktopSnapshot } from "../projection/lan-desktop-view.js";

export interface SerializedDesktopInputQueue {
  readonly enqueue: (event: LanDesktopInputEvent) => void;
  readonly flush: () => Promise<void>;
  readonly clearPending: () => void;
}

/**
 * Serializes desktop input events in strict FIFO order so `mouse_up` can never
 * overtake `mouse_down` over jittery LAN RPCs, while coalescing back-to-back
 * unsent `move` events to avoid drag backlog.
 */
export function createSerializedDesktopInputQueue(
  send: (event: LanDesktopInputEvent) => Promise<void>,
): SerializedDesktopInputQueue {
  const pending: LanDesktopInputEvent[] = [];
  const flushWaiters: Array<() => void> = [];
  let running = false;

  const resolveFlushWaiters = (): void => {
    while (flushWaiters.length > 0) {
      flushWaiters.shift()?.();
    }
  };

  const drain = (): void => {
    if (running) return;
    running = true;
    void (async () => {
      while (pending.length > 0) {
        const next = pending.shift()!;
        try {
          await send(next);
        } catch {
          // Caller handles send errors; never jam subsequent inputs (e.g. mouse_up).
        }
      }
      running = false;
      if (pending.length > 0) {
        drain();
      } else {
        resolveFlushWaiters();
      }
    })();
  };

  return {
    enqueue: (event) => {
      if (
        event.kind === "move" &&
        pending.length > 0 &&
        pending[pending.length - 1]!.kind === "move"
      ) {
        pending[pending.length - 1] = event;
      } else {
        pending.push(event);
      }
      drain();
    },
    flush: () => {
      if (!running && pending.length === 0) {
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        flushWaiters.push(resolve);
      });
    },
    clearPending: () => {
      pending.length = 0;
    },
  };
}

export type WebuiLanDesktopMutation =
  | { readonly ok: true; readonly message?: string }
  | { readonly ok: false; readonly message: string };

export interface WebuiLanDesktopOwner {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WebuiLanDesktopSnapshot;
  readonly load: () => Promise<void>;
  readonly refreshDevices: () => Promise<void>;
  readonly setEnabled: (enabled: boolean) => Promise<WebuiLanDesktopMutation>;
  readonly setupTailscale: (
    action: WebuiLanMeshTailscaleActionRequest,
  ) => Promise<WebuiLanDesktopMutation>;
  readonly generatePairingQr: () => Promise<WebuiLanDesktopMutation>;
  readonly requestPair: (
    input: WebuiLanMeshRequestPairInput,
  ) => Promise<WebuiLanDesktopMutation>;
  readonly respondPair: (
    input: WebuiLanMeshRespondPairInput,
  ) => Promise<WebuiLanDesktopMutation>;
  readonly unpair: (deviceId: string) => Promise<WebuiLanDesktopMutation>;
  readonly dispose: () => void;
}

export interface CreateWebuiLanDesktopOwnerOptions {
  readonly port: LanDesktopPort;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback;
}

export function createWebuiLanDesktopOwner(
  options: CreateWebuiLanDesktopOwnerOptions,
): WebuiLanDesktopOwner {
  const { port } = options;
  const listeners = new Set<() => void>();
  let disposed = false;
  let snapshot: WebuiLanDesktopSnapshot = {
    status: port.lanMeshGetSettings ? "idle" : "unavailable",
    devices: [],
    pendingRequests: [],
  };
  let inFlightLoad: Promise<void> | undefined;

  const publish = (next: WebuiLanDesktopSnapshot): void => {
    if (disposed) return;
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const refreshDevices = async (): Promise<void> => {
    if (!port.lanMeshListDevices || disposed) return;
    try {
      const list = await port.lanMeshListDevices();
      publish({
        ...snapshot,
        status: "ready",
        localDevice: list.localDevice,
        devices: list.devices,
        pendingRequests: list.pendingRequests,
        error: undefined,
      });
    } catch (error) {
      publish({
        ...snapshot,
        status: "error",
        error: errorMessage(error, "读取局域网设备列表失败。"),
      });
    }
  };

  const load = async (): Promise<void> => {
    if (disposed) return;
    if (!port.lanMeshGetSettings) {
      publish({ ...snapshot, status: "unavailable" });
      return;
    }
    if (inFlightLoad) return inFlightLoad;
    if (snapshot.status === "idle") {
      publish({ ...snapshot, status: "loading" });
    }
    inFlightLoad = (async () => {
      try {
        const settings = await port.lanMeshGetSettings!();
        let devices = snapshot.devices;
        let pendingRequests = snapshot.pendingRequests;
        let localDevice = snapshot.localDevice;
        if (settings.enabled && port.lanMeshListDevices) {
          const list = await port.lanMeshListDevices();
          devices = list.devices;
          pendingRequests = list.pendingRequests;
          localDevice = list.localDevice;
        } else if (!settings.enabled) {
          devices = [];
          pendingRequests = [];
        }
        publish({
          ...snapshot,
          status: "ready",
          settings,
          localDevice,
          devices,
          pendingRequests,
          error: undefined,
        });
      } catch (error) {
        publish({
          ...snapshot,
          status: "error",
          error: errorMessage(error, "读取局域网蜂巢设置失败。"),
        });
      } finally {
        inFlightLoad = undefined;
      }
    })();
    return inFlightLoad;
  };

  const setEnabled = async (enabled: boolean): Promise<WebuiLanDesktopMutation> => {
    if (!port.lanMeshSetSettings) {
      return { ok: false, message: "当前宿主未启用局域网蜂巢能力。" };
    }
    publish({ ...snapshot, busy: true });
    try {
      const settings = await port.lanMeshSetSettings({ enabled });
      publish({
        ...snapshot,
        status: "ready",
        settings,
        busy: false,
        devices: enabled ? snapshot.devices : [],
        pendingRequests: enabled ? snapshot.pendingRequests : [],
        pairingQr: enabled ? snapshot.pairingQr : undefined,
        error: undefined,
      });
      if (enabled) await refreshDevices();
      return {
        ok: true,
        message: enabled ? "已开启局域网虚拟桌面与蜂巢协同" : "已关闭局域网虚拟桌面与蜂巢协同",
      };
    } catch (error) {
      const message = errorMessage(error, "切换局域网蜂巢开关失败。");
      publish({ ...snapshot, busy: false, error: message });
      return { ok: false, message };
    }
  };

  const setupTailscale = async (
    action: WebuiLanMeshTailscaleActionRequest,
  ): Promise<WebuiLanDesktopMutation> => {
    if (!port.lanMeshSetSettings) {
      return { ok: false, message: "当前宿主未启用跨网组网能力。" };
    }
    if (snapshot.tailscaleBusy) {
      return { ok: false, message: "Tailscale 操作正在进行中，请稍候。" };
    }
    publish({ ...snapshot, tailscaleBusy: true });
    try {
      const enabled = snapshot.settings?.enabled ?? true;
      const settings = await port.lanMeshSetSettings({
        enabled,
        tailscaleAction: action,
      });
      publish({
        ...snapshot,
        status: "ready",
        settings,
        tailscaleBusy: false,
        error: undefined,
      });
      if (settings.enabled && settings.tailscale?.running) {
        await refreshDevices();
      }
      const setup = settings.tailscaleSetup;
      if (setup) {
        return setup.ok
          ? { ok: true, message: setup.message }
          : { ok: false, message: setup.message };
      }
      return { ok: true, message: "已更新 Tailscale 状态" };
    } catch (error) {
      const message = errorMessage(error, "执行 Tailscale 操作失败。");
      publish({ ...snapshot, tailscaleBusy: false });
      return { ok: false, message };
    }
  };

  const generatePairingQr = async (): Promise<WebuiLanDesktopMutation> => {
    if (!port.lanMeshGetPairingQr) {
      return { ok: false, message: "当前宿主不支持生成配对二维码。" };
    }
    try {
      const qr = await port.lanMeshGetPairingQr();
      publish({ ...snapshot, pairingQr: qr, error: undefined });
      return { ok: true, message: "已生成一次性配对二维码" };
    } catch (error) {
      return { ok: false, message: errorMessage(error, "生成配对二维码失败。") };
    }
  };

  const requestPair = async (
    input: WebuiLanMeshRequestPairInput,
  ): Promise<WebuiLanDesktopMutation> => {
    if (!port.lanMeshRequestPair) {
      return { ok: false, message: "当前宿主不支持局域网配对。" };
    }
    try {
      const result = await port.lanMeshRequestPair(input);
      await refreshDevices();
      return result.ok
        ? { ok: true, message: result.message ?? "配对请求已处理" }
        : { ok: false, message: result.message ?? "配对失败" };
    } catch (error) {
      return { ok: false, message: errorMessage(error, "配对失败。") };
    }
  };

  const respondPair = async (
    input: WebuiLanMeshRespondPairInput,
  ): Promise<WebuiLanDesktopMutation> => {
    if (!port.lanMeshRespondPair) {
      return { ok: false, message: "当前宿主不支持响应配对请求。" };
    }
    try {
      const result = await port.lanMeshRespondPair(input);
      await refreshDevices();
      return result.ok
        ? { ok: true, message: result.message ?? "已处理配对请求" }
        : { ok: false, message: result.message ?? "处理配对请求失败" };
    } catch (error) {
      return { ok: false, message: errorMessage(error, "处理配对请求失败。") };
    }
  };

  const unpair = async (deviceId: string): Promise<WebuiLanDesktopMutation> => {
    if (!port.lanMeshUnpair) {
      return { ok: false, message: "当前宿主不支持取消配对。" };
    }
    try {
      const result = await port.lanMeshUnpair({ deviceId });
      await refreshDevices();
      return result.ok
        ? { ok: true, message: result.message ?? "已取消配对" }
        : { ok: false, message: result.message ?? "取消配对失败" };
    } catch (error) {
      return { ok: false, message: errorMessage(error, "取消配对失败。") };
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
    refreshDevices,
    setEnabled,
    setupTailscale,
    generatePairingQr,
    requestPair,
    respondPair,
    unpair,
    dispose: () => {
      disposed = true;
      listeners.clear();
    },
  };
}
