// Zero-config same-account LAN discovery using Node built-in `dgram` UDP sockets.
// Broadcasts only a salted SHA-256 accountHash — never plaintext accountId or tokens.

import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";
import type { LanMeshDevicePlatform } from "../../shared/contracts/lan-mesh.js";
import { isPrivateLanAddress, isTailscaleOverlayAddress } from "./pairing.js";

export const DEFAULT_LAN_DISCOVERY_PORT = 43819;
const DEFAULT_BROADCAST_INTERVAL_MS = 3_000;
const DEFAULT_PEER_TTL_MS = 12_000;

export interface LanDiscoveredPeer {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly host: string;
  readonly port: number;
  readonly accountHash: string;
  readonly lastSeenAt: number;
}

interface LanDiscoveryBeacon {
  readonly v: 1;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly gatewayPort: number;
  readonly accountHash: string;
  readonly ts: number;
}

export interface LanMeshDiscoveryOptions {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly getAccountHash: () => string | undefined;
  readonly getGatewayPort: () => number | undefined;
  readonly discoveryPort?: number;
  readonly broadcastIntervalMs?: number;
  readonly peerTtlMs?: number;
  /** Optional explicit unicast targets (used by loopback integration tests). */
  readonly loopbackTargets?: readonly { readonly host: string; readonly port: number }[];
  readonly onPeerSeen?: (peer: LanDiscoveredPeer) => void;
}

function privateBroadcastAddresses(): string[] {
  const targets = new Set<string>(["255.255.255.255"]);
  const interfaces = networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (!isPrivateLanAddress(entry.address)) continue;
      if (isTailscaleOverlayAddress(entry.address)) continue;
      const ipParts = entry.address.split(".").map(Number);
      const maskParts = entry.netmask.split(".").map(Number);
      if (ipParts.length === 4 && maskParts.length === 4) {
        const bcast = ipParts.map((octet, idx) => (octet | (~maskParts[idx]! & 255)));
        targets.add(bcast.join("."));
      }
    }
  }
  return [...targets];
}

export function selectLocalTailscaleAddress(): string | undefined {
  const interfaces = networkInterfaces();
  let ipv6Fallback: string | undefined;
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.internal) continue;
      if (!isTailscaleOverlayAddress(entry.address)) continue;
      if (entry.family === "IPv4") return entry.address;
      if (entry.family === "IPv6" && !ipv6Fallback) {
        ipv6Fallback = entry.address;
      }
    }
  }
  return ipv6Fallback;
}

export function selectLocalLanAddress(): string {
  const interfaces = networkInterfaces();
  let tailscaleFallback: string | undefined;
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) continue;
      if (!isPrivateLanAddress(entry.address)) continue;
      if (isTailscaleOverlayAddress(entry.address)) {
        tailscaleFallback ??= entry.address;
        continue;
      }
      return entry.address;
    }
  }
  return tailscaleFallback ?? "127.0.0.1";
}

function isValidPlatform(value: unknown): value is LanMeshDevicePlatform {
  return (
    value === "windows" ||
    value === "macos" ||
    value === "linux" ||
    value === "unknown"
  );
}

export class LanMeshDiscovery {
  private socket: Socket | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly peers = new Map<string, LanDiscoveredPeer>();
  private boundPort: number | undefined;
  private readonly discoveryPort: number;
  private readonly broadcastIntervalMs: number;
  private readonly peerTtlMs: number;

  constructor(private readonly options: LanMeshDiscoveryOptions) {
    this.discoveryPort = options.discoveryPort ?? DEFAULT_LAN_DISCOVERY_PORT;
    this.broadcastIntervalMs =
      options.broadcastIntervalMs ?? DEFAULT_BROADCAST_INTERVAL_MS;
    this.peerTtlMs = options.peerTtlMs ?? DEFAULT_PEER_TTL_MS;
  }

  get isRunning(): boolean {
    return this.socket !== undefined;
  }

  get port(): number {
    return this.boundPort ?? this.discoveryPort;
  }

  async start(): Promise<void> {
    if (this.socket) return;
    const sock = createSocket({ type: "udp4", reuseAddr: true });
    sock.on("message", (msg, rinfo) => this.handleMessage(msg, rinfo.address));
    sock.on("error", () => {
      // Discovery errors must never crash the host process.
    });
    await new Promise<void>((resolve, reject) => {
      sock.once("error", reject);
      sock.bind(this.discoveryPort, "0.0.0.0", () => {
        sock.off("error", reject);
        try {
          sock.setBroadcast(true);
        } catch {
          // Ignore on restricted loopback interfaces.
        }
        const address = sock.address();
        this.boundPort = typeof address === "object" ? address.port : this.discoveryPort;
        resolve();
      });
    });
    this.socket = sock;
    this.sendBeacon();
    this.timer = setInterval(() => {
      this.pruneStale();
      this.sendBeacon();
    }, this.broadcastIntervalMs);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    if (this.timer !== undefined) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    const sock = this.socket;
    this.socket = undefined;
    this.boundPort = undefined;
    this.peers.clear();
    if (!sock) return;
    await new Promise<void>((resolve) => {
      try {
        sock.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  listPeers(nowMs: number = Date.now()): readonly LanDiscoveredPeer[] {
    this.pruneStale(nowMs);
    return [...this.peers.values()];
  }

  sendBeaconNow(): void {
    this.sendBeacon();
  }

  private pruneStale(nowMs: number = Date.now()): void {
    for (const [deviceId, peer] of this.peers) {
      if (nowMs - peer.lastSeenAt > this.peerTtlMs) {
        this.peers.delete(deviceId);
      }
    }
  }

  private sendBeacon(): void {
    const sock = this.socket;
    if (!sock) return;
    const accountHash = this.options.getAccountHash();
    const gatewayPort = this.options.getGatewayPort();
    if (!accountHash || !gatewayPort) return;
    const beacon: LanDiscoveryBeacon = {
      v: 1,
      deviceId: this.options.deviceId,
      deviceName: this.options.deviceName,
      platform: this.options.platform,
      gatewayPort,
      accountHash,
      ts: Date.now(),
    };
    const payload = Buffer.from(JSON.stringify(beacon), "utf8");
    const explicit = this.options.loopbackTargets;
    if (explicit && explicit.length > 0) {
      for (const target of explicit) {
        if (!isPrivateLanAddress(target.host)) continue;
        try {
          sock.send(payload, target.port, target.host);
        } catch {
          // Ignore send failures on transient interfaces.
        }
      }
      return;
    }
    const port = this.boundPort ?? this.discoveryPort;
    for (const addr of privateBroadcastAddresses()) {
      try {
        sock.send(payload, port, addr);
      } catch {
        // Ignore broadcast failures on isolated networks.
      }
    }
  }

  private handleMessage(msg: Buffer, remoteAddress: string): void {
    if (!isPrivateLanAddress(remoteAddress)) return;
    const localHash = this.options.getAccountHash();
    if (!localHash) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(msg.toString("utf8"));
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
    const rec = parsed as Record<string, unknown>;
    if (
      rec.v !== 1 ||
      typeof rec.deviceId !== "string" ||
      typeof rec.deviceName !== "string" ||
      !isValidPlatform(rec.platform) ||
      typeof rec.gatewayPort !== "number" ||
      !Number.isInteger(rec.gatewayPort) ||
      rec.gatewayPort <= 0 ||
      rec.gatewayPort > 65535 ||
      typeof rec.accountHash !== "string"
    ) {
      return;
    }
    if (rec.deviceId === this.options.deviceId) return;
    if (rec.accountHash !== localHash) return;
    const peer: LanDiscoveredPeer = {
      deviceId: rec.deviceId,
      deviceName: rec.deviceName,
      platform: rec.platform,
      host: remoteAddress.toLowerCase().startsWith("::ffff:")
        ? remoteAddress.slice(7)
        : remoteAddress,
      port: rec.gatewayPort,
      accountHash: rec.accountHash,
      lastSeenAt: Date.now(),
    };
    this.peers.set(peer.deviceId, peer);
    this.options.onPeerSeen?.(peer);
  }
}
