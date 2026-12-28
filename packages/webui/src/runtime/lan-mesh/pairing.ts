// LAN mesh cryptographic pairing, RFC1918/Tailscale private network guard, and atomic persistence.
// Clean-room MIT implementation using only Node built-in crypto/fs/path modules.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  randomUUID,
  createPrivateKey,
  createPublicKey,
  timingSafeEqual,
} from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, join } from "node:path";
import type {
  LanMeshDevicePlatform,
  WebuiLanMeshPendingPairRequest,
} from "../../shared/contracts/lan-mesh.js";

const ACCOUNT_HASH_SALT = "mcode-lan-mesh-v1:";
const PAIRING_CODE_TTL_MS = 5 * 60_000;
const PAIR_REQUEST_TTL_MS = 5 * 60_000;
const REPLAY_WINDOW_MS = 60_000;
export const LAN_NONCE_TTL_MS = 5 * 60_000;
const MAX_NONCE_CACHE = 4096;

export function pruneSeenNonces(
  seenNonces: Map<string, number>,
  nowMs: number = Date.now(),
): void {
  for (const [key, expiresAt] of seenNonces) {
    if (expiresAt <= nowMs) {
      seenNonces.delete(key);
    }
  }
}

export const LAN_SETTINGS_FILE = "lan-hive-settings.json";
export const LAN_PAIRED_DEVICES_FILE = "lan-paired-devices.json";

export interface LanEncryptedEnvelope {
  readonly v: 1;
  readonly iv: string;
  readonly tag: string;
  readonly ct: string;
  readonly ts: number;
  readonly nonce: string;
}

export interface LanStoredPairedDevice {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly host: string;
  readonly port: number;
  readonly sharedKeyBase64: string;
  readonly accountHash: string;
  readonly pairedAt: number;
}

export interface LanSettingsRecord {
  readonly enabled: boolean;
  readonly deviceId: string;
}

export interface LanKeyPair {
  readonly publicKeyPem: string;
  readonly privateKeyPem: string;
}

export interface LanActivePairingCode {
  readonly code: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface LanIncomingPairEntry extends WebuiLanMeshPendingPairRequest {
  readonly accountHash: string;
  readonly remotePublicKeyPem: string;
  readonly status: "pending" | "paired" | "rejected";
  readonly serverPublicKeyPem?: string;
}

export function detectLanPlatform(): LanMeshDevicePlatform {
  switch (process.platform) {
    case "win32":
      return "windows";
    case "darwin":
      return "macos";
    case "linux":
      return "linux";
    default:
      return "unknown";
  }
}

/**
 * Computes a salted SHA-256 hash of the signed-in account ID.
 * Raw account IDs, emails, and OAuth tokens are never broadcast or sent to peers.
 */
export function computeLanAccountHash(accountId: string): string {
  const normalized = accountId.trim();
  if (!normalized) {
    throw new Error("LAN mesh account ID must not be empty");
  }
  return createHash("sha256")
    .update(`${ACCOUNT_HASH_SALT}${normalized}`, "utf8")
    .digest("hex");
}

function normalizeIpLiteral(rawIp: string | undefined): string {
  if (!rawIp) return "";
  let ip = rawIp.trim();
  if (!ip) return "";
  // Strip optional surrounding IPv6 brackets (e.g. [fd7a:115c:a1e0::1])
  if (ip.startsWith("[") && ip.endsWith("]")) {
    ip = ip.slice(1, -1);
  }
  // Strip IPv6 zone suffix (e.g. %eth0)
  const zoneIndex = ip.indexOf("%");
  if (zoneIndex !== -1) ip = ip.slice(0, zoneIndex);
  // Strip IPv4-mapped IPv6 prefix ::ffff:
  if (ip.toLowerCase().startsWith("::ffff:")) {
    ip = ip.slice(7);
  }
  return ip;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | undefined {
  const parts = ip.split(".");
  if (parts.length !== 4) return undefined;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return undefined;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return undefined;
    octets.push(value);
  }
  return octets as [number, number, number, number];
}

/**
 * Recognizes Tailscale / RFC 6598 CGNAT overlay addresses:
 * - IPv4 100.64.0.0/10 (100.64.0.0 – 100.127.255.255)
 * - Tailscale IPv6 ULA fd7a:115c:a1e0::/48
 */
export function isTailscaleOverlayAddress(rawIp: string | undefined): boolean {
  const ip = normalizeIpLiteral(rawIp);
  if (!ip) return false;
  if (ip.toLowerCase().startsWith("fd7a:115c:a1e0:")) {
    return isIP(ip) === 6;
  }
  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b] = octets;
  return a === 100 && b >= 64 && b <= 127;
}

/**
 * Private LAN + overlay network address guard.
 * Accepts:
 * - Loopback: 127.0.0.1/32, ::1
 * - RFC1918: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
 * - Tailscale / RFC 6598 CGNAT overlay: 100.64.0.0/10, fd7a:115c:a1e0::/48
 * Rejects: 0.0.0.0, 169.254.x.x, public IPs, and malformed strings.
 */
export function isPrivateLanAddress(rawIp: string | undefined): boolean {
  const ip = normalizeIpLiteral(rawIp);
  if (!ip) return false;
  if (ip === "::1") return true;
  if (ip === "127.0.0.1") return true;
  if (isTailscaleOverlayAddress(ip)) return true;

  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function generateLanKeyPair(): LanKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("x25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publicKeyPem: publicKey, privateKeyPem: privateKey };
}

export function deriveLanSharedKey(
  localPrivateKeyPem: string,
  remotePublicKeyPem: string,
  salt: string,
): Buffer {
  const privateKey = createPrivateKey(localPrivateKeyPem);
  const publicKey = createPublicKey(remotePublicKeyPem);
  const secret = diffieHellman({ privateKey, publicKey });
  const derived = hkdfSync(
    "sha256",
    secret,
    Buffer.from(salt, "utf8"),
    Buffer.from("mcode-lan-mesh-aes256gcm-v1", "utf8"),
    32,
  );
  return Buffer.from(derived);
}

export function encryptLanEnvelope(
  key: Buffer,
  aad: string,
  payload: unknown,
  nowMs: number = Date.now(),
): LanEncryptedEnvelope {
  if (key.length !== 32) {
    throw new Error("AES-256-GCM key must be 32 bytes");
  }
  const iv = randomBytes(12);
  const nonce = randomBytes(16).toString("hex");
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`${aad}|${nowMs}|${nonce}`, "utf8"));
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ct: ciphertext.toString("base64"),
    ts: nowMs,
    nonce,
  };
}

export function decryptLanEnvelope<T = unknown>(
  key: Buffer,
  aad: string,
  envelope: unknown,
  options?: {
    readonly nowMs?: number;
    readonly seenNonces?: Map<string, number>;
    readonly nonceTtlMs?: number;
    readonly skipReplayCheck?: boolean;
  },
): T {
  if (key.length !== 32) {
    throw new Error("AES-256-GCM key must be 32 bytes");
  }
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) {
    throw new Error("Invalid encrypted envelope");
  }
  const rec = envelope as Record<string, unknown>;
  if (
    rec.v !== 1 ||
    typeof rec.iv !== "string" ||
    typeof rec.tag !== "string" ||
    typeof rec.ct !== "string" ||
    typeof rec.ts !== "number" ||
    typeof rec.nonce !== "string"
  ) {
    throw new Error("Malformed encrypted envelope fields");
  }
  if (!options?.skipReplayCheck) {
    const nowMs = options?.nowMs ?? Date.now();
    if (Math.abs(nowMs - rec.ts) > REPLAY_WINDOW_MS) {
      throw new Error("Encrypted envelope timestamp outside replay window");
    }
    const cacheKey = `${aad}:${rec.nonce}`;
    if (options?.seenNonces) {
      pruneSeenNonces(options.seenNonces, nowMs);
      if (options.seenNonces.has(cacheKey)) {
        throw new Error("Encrypted envelope nonce replay detected");
      }
      while (options.seenNonces.size >= MAX_NONCE_CACHE) {
        const oldest = options.seenNonces.keys().next().value;
        if (oldest === undefined) break;
        options.seenNonces.delete(oldest);
      }
      options.seenNonces.set(cacheKey, nowMs + (options.nonceTtlMs ?? LAN_NONCE_TTL_MS));
    }
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(rec.iv, "base64"),
  );
  decipher.setAAD(Buffer.from(`${aad}|${rec.ts}|${rec.nonce}`, "utf8"));
  decipher.setAuthTag(Buffer.from(rec.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(rec.ct, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString("utf8")) as T;
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  renameSync(tmpPath, filePath);
}

function readJsonFile<T>(filePath: string): T | undefined {
  try {
    const raw = readFileSync(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function loadLanSettings(dataDir: string): LanSettingsRecord {
  const filePath = join(dataDir, LAN_SETTINGS_FILE);
  const existing = readJsonFile<Partial<LanSettingsRecord>>(filePath);
  if (
    existing &&
    typeof existing.deviceId === "string" &&
    existing.deviceId.trim().length > 0
  ) {
    return {
      enabled: existing.enabled === true,
      deviceId: existing.deviceId.trim(),
    };
  }
  const created: LanSettingsRecord = {
    enabled: false,
    deviceId: `lan-${randomUUID()}`,
  };
  return created;
}

export function saveLanSettings(
  dataDir: string,
  record: LanSettingsRecord,
): void {
  writeJsonAtomic(join(dataDir, LAN_SETTINGS_FILE), record);
}

export function generatePairingCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(6);
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i]! % alphabet.length];
  }
  return code;
}

export class LanPairedDeviceStore {
  private readonly filePath: string;
  private readonly devices = new Map<string, LanStoredPairedDevice>();
  private readonly pairingCodes = new Map<string, LanActivePairingCode>();
  private readonly incomingRequests = new Map<string, LanIncomingPairEntry>();

  constructor(dataDir: string) {
    this.filePath = join(dataDir, LAN_PAIRED_DEVICES_FILE);
    this.reload();
  }

  reload(): void {
    this.devices.clear();
    const raw = readJsonFile<{ readonly devices?: readonly LanStoredPairedDevice[] }>(
      this.filePath,
    );
    if (!raw?.devices || !Array.isArray(raw.devices)) return;
    for (const item of raw.devices) {
      if (
        item &&
        typeof item.deviceId === "string" &&
        typeof item.sharedKeyBase64 === "string" &&
        typeof item.accountHash === "string"
      ) {
        this.devices.set(item.deviceId, item);
      }
    }
  }

  private persist(): void {
    writeJsonAtomic(this.filePath, {
      version: 1,
      devices: [...this.devices.values()],
    });
  }

  list(): readonly LanStoredPairedDevice[] {
    return [...this.devices.values()];
  }

  get(deviceId: string): LanStoredPairedDevice | undefined {
    return this.devices.get(deviceId);
  }

  upsert(device: LanStoredPairedDevice): void {
    this.devices.set(device.deviceId, device);
    this.persist();
  }

  updateEndpoint(deviceId: string, host: string, port: number, deviceName?: string): void {
    const existing = this.devices.get(deviceId);
    if (!existing) return;
    if (
      existing.host === host &&
      existing.port === port &&
      (!deviceName || existing.deviceName === deviceName)
    ) {
      return;
    }
    this.devices.set(deviceId, {
      ...existing,
      host,
      port,
      ...(deviceName ? { deviceName } : {}),
    });
    this.persist();
  }

  remove(deviceId: string): boolean {
    const removed = this.devices.delete(deviceId);
    if (removed) this.persist();
    return removed;
  }

  issuePairingCode(nowMs: number = Date.now()): LanActivePairingCode {
    this.pruneExpired(nowMs);
    const code = generatePairingCode();
    const entry: LanActivePairingCode = {
      code,
      createdAt: nowMs,
      expiresAt: nowMs + PAIRING_CODE_TTL_MS,
    };
    this.pairingCodes.set(code, entry);
    return entry;
  }

  consumePairingCode(code: string, nowMs: number = Date.now()): boolean {
    this.pruneExpired(nowMs);
    const normalized = code.trim().toUpperCase();
    const entry = this.pairingCodes.get(normalized);
    if (!entry || entry.expiresAt < nowMs) return false;
    this.pairingCodes.delete(normalized);
    return true;
  }

  addIncomingRequest(
    input: Omit<LanIncomingPairEntry, "requestId" | "createdAt" | "expiresAt" | "status">,
    nowMs: number = Date.now(),
  ): LanIncomingPairEntry {
    this.pruneExpired(nowMs);
    // Replace any existing pending request from the same device.
    for (const [id, req] of this.incomingRequests) {
      if (req.fromDeviceId === input.fromDeviceId && req.status === "pending") {
        this.incomingRequests.delete(id);
      }
    }
    const entry: LanIncomingPairEntry = {
      ...input,
      requestId: `pair-${randomUUID()}`,
      createdAt: nowMs,
      expiresAt: nowMs + PAIR_REQUEST_TTL_MS,
      status: "pending",
    };
    this.incomingRequests.set(entry.requestId, entry);
    return entry;
  }

  getIncomingRequest(requestId: string): LanIncomingPairEntry | undefined {
    this.pruneExpired();
    return this.incomingRequests.get(requestId);
  }

  updateIncomingRequestStatus(
    requestId: string,
    status: "paired" | "rejected",
    serverPublicKeyPem?: string,
  ): LanIncomingPairEntry | undefined {
    const existing = this.incomingRequests.get(requestId);
    if (!existing) return undefined;
    const updated: LanIncomingPairEntry = {
      ...existing,
      status,
      ...(serverPublicKeyPem ? { serverPublicKeyPem } : {}),
    };
    this.incomingRequests.set(requestId, updated);
    return updated;
  }

  listPendingRequests(nowMs: number = Date.now()): readonly WebuiLanMeshPendingPairRequest[] {
    this.pruneExpired(nowMs);
    const result: WebuiLanMeshPendingPairRequest[] = [];
    for (const entry of this.incomingRequests.values()) {
      if (entry.status !== "pending") continue;
      result.push({
        requestId: entry.requestId,
        fromDeviceId: entry.fromDeviceId,
        fromDeviceName: entry.fromDeviceName,
        fromPlatform: entry.fromPlatform,
        fromHost: entry.fromHost,
        fromPort: entry.fromPort,
        createdAt: entry.createdAt,
        expiresAt: entry.expiresAt,
      });
    }
    return result;
  }

  pruneExpired(nowMs: number = Date.now()): void {
    for (const [code, entry] of this.pairingCodes) {
      if (entry.expiresAt < nowMs) this.pairingCodes.delete(code);
    }
    for (const [id, entry] of this.incomingRequests) {
      if (entry.expiresAt < nowMs) this.incomingRequests.delete(id);
    }
  }
}

export function buildPairQrPayload(input: {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly host: string;
  readonly port: number;
  readonly pairingCode: string;
  readonly expiresAt: number;
}): string {
  return JSON.stringify({
    v: 1,
    kind: "mcode-lan-pair",
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    host: input.host,
    port: input.port,
    code: input.pairingCode,
    exp: input.expiresAt,
  });
}

export function parsePairQrPayload(
  raw: string,
): { readonly deviceId?: string; readonly host: string; readonly port: number; readonly pairingCode: string } | undefined {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      parsed.kind !== "mcode-lan-pair" ||
      typeof parsed.host !== "string" ||
      typeof parsed.port !== "number" ||
      typeof parsed.code !== "string"
    ) {
      return undefined;
    }
    if (!isPrivateLanAddress(parsed.host)) return undefined;
    if (!Number.isInteger(parsed.port) || parsed.port <= 0 || parsed.port > 65535) {
      return undefined;
    }
    return {
      ...(typeof parsed.deviceId === "string" ? { deviceId: parsed.deviceId } : {}),
      host: parsed.host,
      port: parsed.port,
      pairingCode: parsed.code,
    };
  } catch {
    return undefined;
  }
}
