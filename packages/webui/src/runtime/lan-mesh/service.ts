// High-level LAN Mesh service: combines default-off gating, zero-config UDP
// discovery, Tailscale status peer discovery & 1-click setup, encrypted
// X25519/AES-256-GCM pairing, and peer RPC/stream routing.

import { homedir } from "node:os";
import { join } from "node:path";
import type {
  LanMeshDevicePlatform,
  LanMeshPairStatus,
  WebuiLanMeshDevice,
  WebuiLanMeshDeviceList,
  WebuiLanMeshOperationResult,
  WebuiLanMeshPairingQr,
  WebuiLanMeshRequestPairInput,
  WebuiLanMeshRespondPairInput,
  WebuiLanMeshSetSettingsRequest,
  WebuiLanMeshSettings,
  WebuiLanMeshTailscaleActionRequest,
  WebuiLanMeshTailscaleSetupResult,
  WebuiLanMeshTailscaleStatus,
  WebuiLanMeshUnpairInput,
} from "../../shared/contracts/lan-mesh.js";
import { remoteControlDeviceName } from "../remote-control/device-name.js";
import {
  DEFAULT_LAN_DISCOVERY_PORT,
  LanMeshDiscovery,
  selectLocalLanAddress,
  selectLocalTailscaleAddress,
  type LanDiscoveredPeer,
} from "./discovery.js";
import {
  callLanPeerRpc,
  openLanPeerStream,
  pollPairStatusFromPeer,
  probeLanPeerDiscovery,
  resolveDefaultGatewayPort,
  sendPairRequestToPeer,
  startLanPeerGateway,
  type LanPeerGatewayHandle,
  type LanPeerRpcHandler,
  type LanPeerStreamHandler,
} from "./gateway-client.js";
import {
  buildPairQrPayload,
  computeLanAccountHash,
  deriveLanSharedKey,
  detectLanPlatform,
  generateLanKeyPair,
  isPrivateLanAddress,
  LanPairedDeviceStore,
  loadLanSettings,
  parsePairQrPayload,
  saveLanSettings,
  type LanStoredPairedDevice,
} from "./pairing.js";
import {
  getTailscaleStatus,
  listTailscaleOnlinePeers,
  runTailscaleSetup,
  type TailscalePeerCandidate,
} from "./tailscale.js";

const PENDING_PAIR_POLL_INTERVAL_MS = 1_500;
const PENDING_PAIR_TTL_MS = 5 * 60_000;
const PEER_PING_TIMEOUT_MS = 1_500;

interface PendingOutgoingPair {
  readonly requestId: string;
  readonly host: string;
  readonly port: number;
  readonly accountHash: string;
  readonly fallbackName: string;
  readonly createdAt: number;
}

export interface LanMeshServiceOptions {
  readonly dataDir?: string;
  readonly getAccountId?: () => Promise<string | undefined> | string | undefined;
  readonly deviceName?: string;
  readonly discoveryPort?: number;
  readonly gatewayPort?: number;
  readonly gatewayHost?: string;
  readonly broadcastIntervalMs?: number;
  readonly peerTtlMs?: number;
  readonly loopbackTargets?: readonly { readonly host: string; readonly port: number }[];
  readonly ignoreEnvFlag?: boolean;
  /** Optional Tailscale peer lister override (defaults to `tailscale status --json`). */
  readonly listTailscalePeers?: () => Promise<readonly TailscalePeerCandidate[]>;
  /** Optional Tailscale status reader override for tests. */
  readonly getTailscaleStatus?: () => Promise<WebuiLanMeshTailscaleStatus>;
  /** Optional Tailscale install/login runner override for tests. */
  readonly setupTailscale?: (
    action: WebuiLanMeshTailscaleActionRequest,
    options?: { readonly defaultHostname?: string },
  ) => Promise<{
    readonly result: WebuiLanMeshTailscaleSetupResult;
    readonly status: WebuiLanMeshTailscaleStatus;
  }>;
}

export interface LanMeshLocalIdentity {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: ReturnType<typeof detectLanPlatform>;
  readonly host: string;
  readonly port: number;
}

export interface LanMeshService {
  readonly isEnabled: () => boolean;
  readonly getLocalIdentity: () => LanMeshLocalIdentity;
  readonly getSettings: () => Promise<WebuiLanMeshSettings>;
  readonly setSettings: (
    input: boolean | WebuiLanMeshSetSettingsRequest,
  ) => Promise<WebuiLanMeshSettings>;
  readonly listDevices: () => Promise<WebuiLanMeshDeviceList>;
  readonly getPairingQr: () => Promise<WebuiLanMeshPairingQr>;
  readonly requestPair: (
    input: WebuiLanMeshRequestPairInput,
  ) => Promise<WebuiLanMeshOperationResult>;
  readonly respondPair: (
    input: WebuiLanMeshRespondPairInput,
  ) => Promise<WebuiLanMeshOperationResult>;
  readonly unpair: (
    input: WebuiLanMeshUnpairInput,
  ) => Promise<WebuiLanMeshOperationResult>;
  readonly registerRpcHandler: (method: string, handler: LanPeerRpcHandler) => void;
  readonly registerStreamHandler: (method: string, handler: LanPeerStreamHandler) => void;
  readonly getPairedPeer: (deviceId: string) => LanStoredPairedDevice | undefined;
  readonly callPeerRpc: <T = unknown>(
    deviceId: string,
    method: string,
    params: unknown,
    options?: { readonly timeoutMs?: number },
  ) => Promise<T>;
  readonly openPeerStream: <T = unknown>(
    deviceId: string,
    method: string,
    params: unknown,
    signal?: AbortSignal,
  ) => AsyncIterable<T>;
  readonly triggerDiscoveryBeacon: () => void;
  readonly dispose: () => Promise<void>;
}

export function createLanMeshService(
  options: LanMeshServiceOptions = {},
): LanMeshService {
  const dataDir = options.dataDir ?? join(homedir(), ".minimax");
  const platform = detectLanPlatform();
  const deviceName = options.deviceName ?? remoteControlDeviceName();
  const persisted = loadLanSettings(dataDir);
  const envForced = !options.ignoreEnvFlag && process.env.WEBUI_ENABLE_LAN_HIVE === "1";
  let enabled = envForced || persisted.enabled;
  const deviceId = persisted.deviceId;
  const keyPair = generateLanKeyPair();
  const store = new LanPairedDeviceStore(dataDir);
  const rpcHandlers = new Map<string, LanPeerRpcHandler>();
  const streamHandlers = new Map<string, LanPeerStreamHandler>();
  const pendingOutgoing = new Map<string, PendingOutgoingPair>();
  const tailscaleDiscovered = new Map<string, LanDiscoveredPeer>();

  let cachedAccountHash: string | undefined;
  let gateway: LanPeerGatewayHandle | undefined;
  let discovery: LanMeshDiscovery | undefined;
  let startPromise: Promise<void> | undefined;
  let pairPollTimer: ReturnType<typeof setInterval> | undefined;
  let pairPollInFlight: Promise<void> | undefined;
  let tailscaleActionInFlight:
    | Promise<{
        readonly result: WebuiLanMeshTailscaleSetupResult;
        readonly status: WebuiLanMeshTailscaleStatus;
      }>
    | undefined;
  let tailscaleProbeInFlight: Promise<readonly LanDiscoveredPeer[]> | undefined;

  const stopPairPolling = (): void => {
    if (pairPollTimer !== undefined) {
      clearInterval(pairPollTimer);
      pairPollTimer = undefined;
    }
  };

  const pollPendingOutgoingPairs = async (): Promise<void> => {
    if (pendingOutgoing.size === 0) {
      stopPairPolling();
      return;
    }
    if (pairPollInFlight) return pairPollInFlight;
    pairPollInFlight = (async () => {
      const entries = [...pendingOutgoing.entries()];
      await Promise.all(
        entries.map(async ([peerKey, entry]) => {
          if (Date.now() - entry.createdAt > PENDING_PAIR_TTL_MS) {
            pendingOutgoing.delete(peerKey);
            return;
          }
          try {
            const res = await pollPairStatusFromPeer({
              host: entry.host,
              port: entry.port,
              requestId: entry.requestId,
            });
            if (res.status === "paired" && res.serverPublicKeyPem && res.remoteDeviceId) {
              const sharedKey = deriveLanSharedKey(
                keyPair.privateKeyPem,
                res.serverPublicKeyPem,
                entry.accountHash,
              );
              store.upsert({
                deviceId: res.remoteDeviceId,
                deviceName: res.remoteDeviceName || entry.fallbackName,
                platform: res.remotePlatform ?? "unknown",
                host: entry.host,
                port: entry.port,
                sharedKeyBase64: sharedKey.toString("base64"),
                accountHash: entry.accountHash,
                pairedAt: Date.now(),
              });
              pendingOutgoing.delete(peerKey);
              pendingOutgoing.delete(res.remoteDeviceId);
            } else if (res.status === "rejected" || res.status === "expired") {
              pendingOutgoing.delete(peerKey);
            }
          } catch {
            // Keep pending until peer responds or request expires.
          }
        }),
      );
      if (pendingOutgoing.size === 0) {
        stopPairPolling();
      }
    })().finally(() => {
      pairPollInFlight = undefined;
    });
    return pairPollInFlight;
  };

  const ensurePairPolling = (): void => {
    if (pairPollTimer !== undefined || pendingOutgoing.size === 0) return;
    pairPollTimer = setInterval(() => {
      void pollPendingOutgoingPairs();
    }, PENDING_PAIR_POLL_INTERVAL_MS);
    pairPollTimer.unref?.();
  };

  const refreshAccountHash = async (): Promise<string | undefined> => {
    const raw =
      (await options.getAccountId?.()) ??
      process.env.WEBUI_LAN_HIVE_ACCOUNT_ID?.trim();
    if (!raw || !raw.trim()) {
      cachedAccountHash = undefined;
      return undefined;
    }
    cachedAccountHash = computeLanAccountHash(raw);
    return cachedAccountHash;
  };

  // Built-in health ping handler
  rpcHandlers.set("mesh.ping", async () => ({
    deviceId,
    deviceName,
    platform,
    ts: Date.now(),
  }));

  const ensureStarted = async (): Promise<void> => {
    if (!enabled) return;
    if (gateway && discovery?.isRunning) return;
    if (startPromise) return startPromise;
    startPromise = (async () => {
      await refreshAccountHash();
      if (!gateway) {
        gateway = await startLanPeerGateway({
          host: options.gatewayHost,
          port: options.gatewayPort,
          deviceId,
          deviceName,
          platform,
          keyPair,
          store,
          getAccountHash: () => cachedAccountHash,
          dispatchRpc: async (method, params, fromDeviceId) => {
            const handler = rpcHandlers.get(method);
            if (!handler) {
              throw Object.assign(new Error(`Unknown LAN RPC method: ${method}`), {
                status: 404,
                code: "UNKNOWN_RPC_METHOD",
              });
            }
            return handler(params, { fromDeviceId });
          },
          openStream: (method, params, signal, fromDeviceId) => {
            const handler = streamHandlers.get(method);
            if (!handler) {
              throw new Error(`Unknown LAN stream method: ${method}`);
            }
            return handler(params, signal, { fromDeviceId });
          },
        });
      }
      if (!discovery) {
        discovery = new LanMeshDiscovery({
          deviceId,
          deviceName,
          platform,
          getAccountHash: () => cachedAccountHash,
          getGatewayPort: () => gateway?.port,
          discoveryPort: options.discoveryPort ?? DEFAULT_LAN_DISCOVERY_PORT,
          broadcastIntervalMs: options.broadcastIntervalMs,
          peerTtlMs: options.peerTtlMs,
          loopbackTargets: options.loopbackTargets,
          onPeerSeen: (peer) => {
            store.updateEndpoint(peer.deviceId, peer.host, peer.port, peer.deviceName);
          },
        });
      }
      await discovery.start();
    })().finally(() => {
      startPromise = undefined;
    });
    return startPromise;
  };

  const stopRuntime = async (): Promise<void> => {
    stopPairPolling();
    const d = discovery;
    discovery = undefined;
    const g = gateway;
    gateway = undefined;
    await d?.stop();
    await g?.close();
    pendingOutgoing.clear();
    tailscaleDiscovered.clear();
  };

  // Start immediately if env flag or persisted setting enabled it.
  if (enabled) {
    void ensureStarted();
  }

  const getLocalHost = (): string => {
    if (options.gatewayHost === "127.0.0.1") return "127.0.0.1";
    const advertised = process.env.WEBUI_LAN_HIVE_ADVERTISE_HOST?.trim();
    if (advertised && isPrivateLanAddress(advertised)) {
      return advertised;
    }
    if (process.env.WEBUI_LAN_HIVE_PREFER_TAILSCALE === "1") {
      const ts = selectLocalTailscaleAddress();
      if (ts) return ts;
    }
    return selectLocalLanAddress();
  };

  const buildLocalDevice = (): WebuiLanMeshDevice => ({
    deviceId,
    deviceName,
    platform,
    host: getLocalHost(),
    port: gateway?.port ?? 0,
    accountHashPrefix: cachedAccountHash ? cachedAccountHash.slice(0, 12) : "",
    online: true,
    paired: true,
    pairStatus: "paired",
    lastSeenAt: Date.now(),
    isLocal: true,
  });

  const readTailscaleStatus = async (): Promise<WebuiLanMeshTailscaleStatus | undefined> => {
    if (!enabled && !options.getTailscaleStatus) {
      return undefined;
    }
    if (options.gatewayHost === "127.0.0.1" && !options.getTailscaleStatus) {
      return undefined;
    }
    const reader = options.getTailscaleStatus ?? getTailscaleStatus;
    try {
      return await reader();
    } catch {
      return undefined;
    }
  };

  const getSettingsInternal = async (
    tailscaleOverride?: WebuiLanMeshTailscaleStatus,
  ): Promise<WebuiLanMeshSettings> => {
    if (enabled) {
      await ensureStarted().catch(() => undefined);
    }
    const [accountHash, tailscale] = await Promise.all([
      refreshAccountHash(),
      tailscaleOverride !== undefined
        ? Promise.resolve(tailscaleOverride)
        : readTailscaleStatus(),
    ]);
    return {
      enabled,
      envForced,
      deviceId,
      deviceName,
      platform,
      accountSignedIn: accountHash !== undefined,
      ...(accountHash ? { accountHashPrefix: accountHash.slice(0, 12) } : {}),
      ...(gateway ? { gatewayPort: gateway.port } : {}),
      discoveryPort: discovery?.port ?? options.discoveryPort ?? DEFAULT_LAN_DISCOVERY_PORT,
      ...(tailscale ? { tailscale } : {}),
    };
  };

  const setSettings = async (
    input: boolean | WebuiLanMeshSetSettingsRequest,
  ): Promise<WebuiLanMeshSettings> => {
    const req: WebuiLanMeshSetSettingsRequest =
      typeof input === "boolean" ? { enabled: input } : input;
    if (!envForced) {
      enabled = req.enabled;
      saveLanSettings(dataDir, { enabled: req.enabled, deviceId });
    }
    if (enabled) {
      await ensureStarted();
    } else {
      await stopRuntime();
    }
    let tailscaleOverride: WebuiLanMeshTailscaleStatus | undefined;
    let tailscaleSetup: WebuiLanMeshTailscaleSetupResult | undefined;
    if (req.tailscaleAction) {
      if (!tailscaleActionInFlight) {
        const runner = options.setupTailscale ?? runTailscaleSetup;
        tailscaleActionInFlight = runner(req.tailscaleAction, {
          defaultHostname: deviceName,
        }).finally(() => {
          tailscaleActionInFlight = undefined;
        });
      }
      const outcome = await tailscaleActionInFlight;
      tailscaleOverride = outcome.status;
      tailscaleSetup = outcome.result;
    }
    const base = await getSettingsInternal(tailscaleOverride);
    return {
      ...base,
      ...(tailscaleSetup ? { tailscaleSetup } : {}),
    };
  };

  const probePairedPeerLiveness = async (
    peer: LanStoredPairedDevice,
  ): Promise<
    | {
        readonly deviceName?: string;
        readonly platform?: LanMeshDevicePlatform;
        readonly lastSeenAt: number;
      }
    | undefined
  > => {
    if (!peer.host || peer.port <= 0 || !isPrivateLanAddress(peer.host)) {
      return undefined;
    }
    try {
      const pong = await callLanPeerRpc<{
        readonly deviceName?: string;
        readonly platform?: LanMeshDevicePlatform;
      }>(peer, deviceId, "mesh.ping", {}, PEER_PING_TIMEOUT_MS);
      return {
        ...(typeof pong?.deviceName === "string" ? { deviceName: pong.deviceName } : {}),
        ...(pong?.platform ? { platform: pong.platform } : {}),
        lastSeenAt: Date.now(),
      };
    } catch {
      return undefined;
    }
  };

  const discoverTailscalePeers = async (
    accountHash: string | undefined,
    udpDiscoveredIds: ReadonlySet<string>,
  ): Promise<readonly LanDiscoveredPeer[]> => {
    if (!accountHash) {
      tailscaleDiscovered.clear();
      return [];
    }
    // Skip shelling out to `tailscale` in loopback-only tests unless explicitly injected.
    if (options.gatewayHost === "127.0.0.1" && !options.listTailscalePeers) {
      tailscaleDiscovered.clear();
      return [];
    }
    if (tailscaleProbeInFlight) return tailscaleProbeInFlight;

    tailscaleProbeInFlight = (async (): Promise<readonly LanDiscoveredPeer[]> => {
      const lister = options.listTailscalePeers ?? listTailscaleOnlinePeers;
      let candidates: readonly TailscalePeerCandidate[];
      try {
        candidates = await lister();
      } catch {
        tailscaleDiscovered.clear();
        return [];
      }
      if (candidates.length === 0) {
        tailscaleDiscovered.clear();
        return [];
      }

      const defaultPort = resolveDefaultGatewayPort();
      const probed: Array<LanDiscoveredPeer | undefined> = new Array(candidates.length);
      const maxConcurrency = Math.min(8, candidates.length);
      let nextIndex = 0;
      const workers = Array.from({ length: maxConcurrency }, async () => {
        while (nextIndex < candidates.length) {
          const idx = nextIndex++;
          const candidate = candidates[idx]!;
          probed[idx] = await probeLanPeerDiscovery({
            host: candidate.ip,
            port: candidate.port ?? defaultPort,
            accountHash,
            timeoutMs: 1_200,
          });
        }
      });
      await Promise.all(workers);

      const preferTailscale = process.env.WEBUI_LAN_HIVE_PREFER_TAILSCALE === "1";
      const found: LanDiscoveredPeer[] = [];
      tailscaleDiscovered.clear();
      for (const peer of probed) {
        if (!peer || peer.deviceId === deviceId) continue;
        tailscaleDiscovered.set(peer.deviceId, peer);
        if (preferTailscale || !udpDiscoveredIds.has(peer.deviceId)) {
          store.updateEndpoint(peer.deviceId, peer.host, peer.port, peer.deviceName);
        }
        found.push(peer);
      }
      return found;
    })().finally(() => {
      tailscaleProbeInFlight = undefined;
    });

    return tailscaleProbeInFlight;
  };

  const listDevices = async (): Promise<WebuiLanMeshDeviceList> => {
    if (!enabled) {
      return {
        enabled: false,
        localDevice: buildLocalDevice(),
        devices: [],
        pendingRequests: [],
      };
    }
    await ensureStarted();
    const accountHash = await refreshAccountHash();
    if (pendingOutgoing.size > 0) {
      await pollPendingOutgoingPairs();
    }
    const udpDiscovered = discovery?.listPeers() ?? [];
    const udpDiscoveredIds = new Set(udpDiscovered.map((p) => p.deviceId));
    const tsDiscovered = await discoverTailscalePeers(accountHash, udpDiscoveredIds);
    const preferTailscale = process.env.WEBUI_LAN_HIVE_PREFER_TAILSCALE === "1";
    const discoveredMap = new Map<string, LanDiscoveredPeer>();
    if (preferTailscale) {
      for (const peer of udpDiscovered) {
        discoveredMap.set(peer.deviceId, peer);
      }
      for (const peer of tsDiscovered) {
        discoveredMap.set(peer.deviceId, peer);
      }
    } else {
      for (const peer of tsDiscovered) {
        discoveredMap.set(peer.deviceId, peer);
      }
      for (const peer of udpDiscovered) {
        discoveredMap.set(peer.deviceId, peer);
      }
    }
    const discovered = [...discoveredMap.values()];

    const pairedList = store.list();
    const pendingRequests = store.listPendingRequests();
    const pendingIncomingByDevice = new Map(
      pendingRequests.map((req) => [req.fromDeviceId, req.requestId]),
    );

    // Probe paired peers not seen via UDP broadcast or Tailscale probe
    // so cross-subnet peers accurately report online status.
    const pingResults = new Map<
      string,
      Awaited<ReturnType<typeof probePairedPeerLiveness>>
    >();
    const unbroadcastPeers = pairedList.filter((peer) => !discoveredMap.has(peer.deviceId));
    if (unbroadcastPeers.length > 0) {
      await Promise.all(
        unbroadcastPeers.map(async (peer) => {
          const pong = await probePairedPeerLiveness(peer);
          if (pong) {
            pingResults.set(peer.deviceId, pong);
          }
        }),
      );
    }

    const merged = new Map<string, WebuiLanMeshDevice>();

    for (const peer of pairedList) {
      const live = discoveredMap.get(peer.deviceId);
      const ping = pingResults.get(peer.deviceId);
      merged.set(peer.deviceId, {
        deviceId: peer.deviceId,
        deviceName: live?.deviceName ?? ping?.deviceName ?? peer.deviceName,
        platform: live?.platform ?? ping?.platform ?? peer.platform,
        host: live?.host ?? peer.host,
        port: live?.port ?? peer.port,
        accountHashPrefix: peer.accountHash.slice(0, 12),
        online: live !== undefined || ping !== undefined,
        paired: true,
        pairStatus: "paired",
        lastSeenAt: live?.lastSeenAt ?? ping?.lastSeenAt ?? peer.pairedAt,
        pairedAt: peer.pairedAt,
      });
    }

    for (const live of discovered) {
      if (merged.has(live.deviceId)) continue;
      const incomingId = pendingIncomingByDevice.get(live.deviceId);
      let pairStatus: LanMeshPairStatus = "discovered";
      if (incomingId) pairStatus = "pending_incoming";
      else if (pendingOutgoing.has(live.deviceId)) pairStatus = "pending_outgoing";
      merged.set(live.deviceId, {
        deviceId: live.deviceId,
        deviceName: live.deviceName,
        platform: live.platform,
        host: live.host,
        port: live.port,
        accountHashPrefix: live.accountHash.slice(0, 12),
        online: true,
        paired: false,
        pairStatus,
        lastSeenAt: live.lastSeenAt,
        ...(incomingId ? { pendingRequestId: incomingId } : {}),
      });
    }

    return {
      enabled: true,
      localDevice: buildLocalDevice(),
      devices: [...merged.values()],
      pendingRequests,
    };
  };

  const getPairingQr = async (): Promise<WebuiLanMeshPairingQr> => {
    if (!enabled) {
      throw new Error("局域网蜂巢功能未开启");
    }
    await ensureStarted();
    await refreshAccountHash();
    const code = store.issuePairingCode();
    const host = getLocalHost();
    const port = gateway?.port ?? 0;
    const payload = buildPairQrPayload({
      deviceId,
      deviceName,
      host,
      port,
      pairingCode: code.code,
      expiresAt: code.expiresAt,
    });
    return {
      deviceId,
      deviceName,
      host,
      port,
      pairingCode: code.code,
      expiresAt: code.expiresAt,
      payload,
    };
  };

  const requestPair = async (
    input: WebuiLanMeshRequestPairInput,
  ): Promise<WebuiLanMeshOperationResult> => {
    if (!enabled) {
      return { ok: false, message: "局域网蜂巢功能未开启" };
    }
    await ensureStarted();
    const accountHash = await refreshAccountHash();
    if (!accountHash) {
      return { ok: false, message: "请先登录 MiniMax 账号后再配对局域网设备" };
    }
    let host = input.host;
    let port = input.port;
    let pairingCode = input.pairingCode;
    let targetDeviceId = input.targetDeviceId;

    if (input.qrPayload) {
      const parsed = parsePairQrPayload(input.qrPayload);
      if (!parsed) {
        return { ok: false, message: "无效或非私网/Tailscale 的配对二维码内容" };
      }
      host = parsed.host;
      port = parsed.port;
      pairingCode = parsed.pairingCode;
      targetDeviceId = targetDeviceId ?? parsed.deviceId;
    }

    if ((!host || !port) && targetDeviceId) {
      const live =
        discovery?.listPeers().find((p) => p.deviceId === targetDeviceId) ??
        tailscaleDiscovered.get(targetDeviceId);
      if (live) {
        host = live.host;
        port = live.port;
      }
    }

    if (!host || !port) {
      return { ok: false, message: "未找到目标局域网设备地址" };
    }
    if (!isPrivateLanAddress(host)) {
      return {
        ok: false,
        message: "仅允许连接 RFC1918/Tailscale(100.64.0.0/10)/Loopback 私网地址",
      };
    }

    const res = await sendPairRequestToPeer({
      host,
      port,
      deviceId,
      deviceName,
      platform,
      localPort: gateway?.port ?? 0,
      accountHash,
      publicKeyPem: keyPair.publicKeyPem,
      pairingCode,
    });

    if (res.ok && res.status === "paired" && res.serverPublicKeyPem && res.remoteDeviceId) {
      const sharedKey = deriveLanSharedKey(
        keyPair.privateKeyPem,
        res.serverPublicKeyPem,
        accountHash,
      );
      store.upsert({
        deviceId: res.remoteDeviceId,
        deviceName: res.remoteDeviceName ?? host,
        platform: res.remotePlatform ?? "unknown",
        host,
        port,
        sharedKeyBase64: sharedKey.toString("base64"),
        accountHash,
        pairedAt: Date.now(),
      });
      pendingOutgoing.delete(res.remoteDeviceId);
      return {
        ok: true,
        deviceId: res.remoteDeviceId,
        status: "paired",
        message: "配对成功",
      };
    }

    if (res.ok && res.status === "pending" && res.requestId) {
      const peerId = res.remoteDeviceId ?? targetDeviceId ?? `${host}:${port}`;
      pendingOutgoing.set(peerId, {
        requestId: res.requestId,
        host,
        port,
        accountHash,
        fallbackName: res.remoteDeviceName ?? host,
        createdAt: Date.now(),
      });
      ensurePairPolling();
      return {
        ok: true,
        deviceId: peerId,
        requestId: res.requestId,
        status: "pending_outgoing",
        message: "已发送配对请求，等待对方确认",
      };
    }

    return {
      ok: false,
      message: res.message ?? "配对失败",
    };
  };

  const respondPair = async (
    input: WebuiLanMeshRespondPairInput,
  ): Promise<WebuiLanMeshOperationResult> => {
    const entry = store.getIncomingRequest(input.requestId);
    if (!entry) {
      return { ok: false, message: "配对请求不存在或已过期" };
    }
    if (!input.approve) {
      store.updateIncomingRequestStatus(input.requestId, "rejected");
      return { ok: true, deviceId: entry.fromDeviceId, message: "已拒绝配对请求" };
    }
    const accountHash = await refreshAccountHash();
    if (!accountHash || accountHash !== entry.accountHash) {
      store.updateIncomingRequestStatus(input.requestId, "rejected");
      return { ok: false, message: "账号不一致，已拒绝配对" };
    }
    const sharedKey = deriveLanSharedKey(
      keyPair.privateKeyPem,
      entry.remotePublicKeyPem,
      accountHash,
    );
    store.upsert({
      deviceId: entry.fromDeviceId,
      deviceName: entry.fromDeviceName,
      platform: entry.fromPlatform,
      host: entry.fromHost,
      port: entry.fromPort,
      sharedKeyBase64: sharedKey.toString("base64"),
      accountHash,
      pairedAt: Date.now(),
    });
    store.updateIncomingRequestStatus(input.requestId, "paired", keyPair.publicKeyPem);
    return {
      ok: true,
      deviceId: entry.fromDeviceId,
      status: "paired",
      message: "已同意配对",
    };
  };

  const unpair = async (
    input: WebuiLanMeshUnpairInput,
  ): Promise<WebuiLanMeshOperationResult> => {
    const removed = store.remove(input.deviceId);
    pendingOutgoing.delete(input.deviceId);
    if (pendingOutgoing.size === 0) {
      stopPairPolling();
    }
    return {
      ok: removed,
      deviceId: input.deviceId,
      message: removed ? "已取消配对" : "未找到该配对设备",
    };
  };

  return {
    isEnabled: () => enabled,
    getLocalIdentity: () => ({
      deviceId,
      deviceName,
      platform,
      host: getLocalHost(),
      port: gateway?.port ?? 0,
    }),
    getSettings: () => getSettingsInternal(),
    setSettings,
    listDevices,
    getPairingQr,
    requestPair,
    respondPair,
    unpair,
    registerRpcHandler: (method, handler) => {
      rpcHandlers.set(method, handler);
    },
    registerStreamHandler: (method, handler) => {
      streamHandlers.set(method, handler);
    },
    getPairedPeer: (id) => store.get(id),
    callPeerRpc: async <T = unknown>(
      targetDeviceId: string,
      method: string,
      params: unknown,
      rpcOptions?: { readonly timeoutMs?: number },
    ) => {
      await ensureStarted();
      const peer = store.get(targetDeviceId);
      if (!peer) {
        throw Object.assign(new Error(`Peer ${targetDeviceId} is not paired`), {
          status: 404,
          code: "PEER_NOT_PAIRED",
        });
      }
      return callLanPeerRpc<T>(peer, deviceId, method, params, rpcOptions?.timeoutMs);
    },
    openPeerStream: <T = unknown>(
      targetDeviceId: string,
      method: string,
      params: unknown,
      signal?: AbortSignal,
    ) => {
      const peer = store.get(targetDeviceId);
      if (!peer) {
        throw new Error(`Peer ${targetDeviceId} is not paired`);
      }
      return openLanPeerStream<T>(
        peer,
        deviceId,
        method,
        params,
        signal,
        method === "desktop.watchFrames" ? { maxQueueSize: 2 } : undefined,
      );
    },
    triggerDiscoveryBeacon: () => {
      discovery?.sendBeaconNow();
    },
    dispose: async () => {
      await stopRuntime();
    },
  };
}
