// RFC1918/Tailscale-guarded encrypted peer gateway (HTTP + WebSocket) and client.
// Uses X25519 key agreement and AES-256-GCM envelopes with replay protection.

import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { LanMeshDevicePlatform } from "../../shared/contracts/lan-mesh.js";
import type { LanDiscoveredPeer } from "./discovery.js";
import {
  decryptLanEnvelope,
  deriveLanSharedKey,
  encryptLanEnvelope,
  isPrivateLanAddress,
  pruneSeenNonces,
  type LanEncryptedEnvelope,
  type LanKeyPair,
  type LanPairedDeviceStore,
  type LanStoredPairedDevice,
} from "./pairing.js";

const MAX_BODY_BYTES = 12 * 1024 * 1024;
const RPC_TIMEOUT_MS = 20_000;
const DEFAULT_STREAM_MAX_QUEUE_SIZE = 64;
export const DEFAULT_LAN_GATEWAY_PORT = 43820;

function equalAccountHash(a: unknown, b: string): boolean {
  if (typeof a !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function stripBrackets(host: string): string {
  const trimmed = host.trim();
  return trimmed.startsWith("[") && trimmed.endsWith("]")
    ? trimmed.slice(1, -1)
    : trimmed;
}

export type LanPeerRpcHandler = (
  params: unknown,
  context: { readonly fromDeviceId: string },
) => Promise<unknown>;

export type LanPeerStreamHandler = (
  params: unknown,
  signal: AbortSignal,
  context: { readonly fromDeviceId: string },
) => AsyncIterable<unknown>;

export interface LanPeerRpcError extends Error {
  readonly status?: number;
  readonly code?: string;
}

export interface LanPeerGatewayOptions {
  readonly host?: string;
  readonly port?: number;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly keyPair: LanKeyPair;
  readonly store: LanPairedDeviceStore;
  readonly getAccountHash: () => string | undefined;
  readonly dispatchRpc: (
    method: string,
    params: unknown,
    fromDeviceId: string,
  ) => Promise<unknown>;
  readonly openStream: (
    method: string,
    params: unknown,
    signal: AbortSignal,
    fromDeviceId: string,
  ) => AsyncIterable<unknown>;
  readonly onPairChanged?: () => void;
}

export interface LanPeerGatewayHandle {
  readonly port: number;
  readonly close: () => Promise<void>;
}

export function resolveDefaultGatewayPort(): number {
  const raw = process.env.WEBUI_LAN_HIVE_GATEWAY_PORT?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
      return parsed;
    }
  }
  return DEFAULT_LAN_GATEWAY_PORT;
}

function listenServer(server: Server, host: string, port: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = (): void => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function normalizeRemoteIp(raw: string | undefined): string {
  if (!raw) return "";
  return raw.toLowerCase().startsWith("::ffff:") ? raw.slice(7) : raw;
}

function httpPostJson(
  host: string,
  port: number,
  path: string,
  body: unknown,
  headers?: Readonly<Record<string, string>>,
  timeoutMs: number = RPC_TIMEOUT_MS,
): Promise<{ readonly status: number; readonly json: unknown }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = httpRequest(
      {
        hostname: stripBrackets(host),
        port,
        path,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(payload),
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try {
            resolve({ status: res.statusCode ?? 500, json: JSON.parse(text) });
          } catch {
            resolve({ status: res.statusCode ?? 500, json: { error: text } });
          }
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error(`LAN peer RPC timeout after ${timeoutMs}ms`));
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

export async function startLanPeerGateway(
  options: LanPeerGatewayOptions,
): Promise<LanPeerGatewayHandle> {
  const seenNonces = new Map<string, number>();
  const noncePruneTimer = setInterval(() => pruneSeenNonces(seenNonces), 60_000);
  noncePruneTimer.unref?.();
  const wss = new WebSocketServer({ noServer: true });
  let boundPort = options.port ?? 0;

  const server: Server = createServer((req, res) => {
    void handleHttp(req, res);
  });

  const handleHttp = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const remoteIp = normalizeRemoteIp(req.socket.remoteAddress);
    if (!isPrivateLanAddress(remoteIp)) {
      sendJson(res, 403, { error: "LAN peer gateway rejects non-private IP" });
      return;
    }
    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }
    const urlPath = (req.url ?? "").split("?")[0];
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, {
        error: error instanceof Error ? error.message : "Bad request",
      });
      return;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      sendJson(res, 400, { error: "Request body must be an object" });
      return;
    }
    const rec = body as Record<string, unknown>;

    if (urlPath === "/lan/discover/probe") {
      const localHash = options.getAccountHash();
      if (!localHash) {
        sendJson(res, 403, { error: "Target device is not signed in" });
        return;
      }
      if (!equalAccountHash(rec.accountHash, localHash)) {
        sendJson(res, 403, { error: "Account mismatch" });
        return;
      }
      sendJson(res, 200, {
        v: 1,
        deviceId: options.deviceId,
        deviceName: options.deviceName,
        platform: options.platform,
        gatewayPort: boundPort,
        accountHash: localHash,
      });
      return;
    }

    if (urlPath === "/lan/pair/request") {
      const localHash = options.getAccountHash();
      if (!localHash) {
        sendJson(res, 403, { error: "Target device is not signed in" });
        return;
      }
      if (!equalAccountHash(rec.accountHash, localHash)) {
        sendJson(res, 403, { error: "Account mismatch" });
        return;
      }
      if (
        typeof rec.deviceId !== "string" ||
        typeof rec.deviceName !== "string" ||
        typeof rec.publicKeyPem !== "string" ||
        typeof rec.port !== "number"
      ) {
        sendJson(res, 400, { error: "Invalid pair request fields" });
        return;
      }
      const fromPlatform = (
        rec.platform === "windows" ||
        rec.platform === "macos" ||
        rec.platform === "linux"
          ? rec.platform
          : "unknown"
      ) as LanMeshDevicePlatform;
      const pairingCode = typeof rec.pairingCode === "string" ? rec.pairingCode : "";
      if (pairingCode && options.store.consumePairingCode(pairingCode)) {
        const sharedKey = deriveLanSharedKey(
          options.keyPair.privateKeyPem,
          rec.publicKeyPem,
          localHash,
        );
        options.store.upsert({
          deviceId: rec.deviceId,
          deviceName: rec.deviceName,
          platform: fromPlatform,
          host: remoteIp,
          port: rec.port,
          sharedKeyBase64: sharedKey.toString("base64"),
          accountHash: localHash,
          pairedAt: Date.now(),
        });
        options.onPairChanged?.();
        sendJson(res, 200, {
          status: "paired",
          deviceId: options.deviceId,
          deviceName: options.deviceName,
          platform: options.platform,
          serverPublicKeyPem: options.keyPair.publicKeyPem,
        });
        return;
      }
      const entry = options.store.addIncomingRequest({
        fromDeviceId: rec.deviceId,
        fromDeviceName: rec.deviceName,
        fromPlatform,
        fromHost: remoteIp,
        fromPort: rec.port,
        accountHash: localHash,
        remotePublicKeyPem: rec.publicKeyPem,
      });
      options.onPairChanged?.();
      sendJson(res, 202, {
        status: "pending",
        requestId: entry.requestId,
        deviceId: options.deviceId,
        deviceName: options.deviceName,
        platform: options.platform,
      });
      return;
    }

    if (urlPath === "/lan/pair/poll") {
      if (typeof rec.requestId !== "string") {
        sendJson(res, 400, { error: "Missing requestId" });
        return;
      }
      const entry = options.store.getIncomingRequest(rec.requestId);
      if (!entry) {
        sendJson(res, 404, { status: "expired" });
        return;
      }
      if (entry.status === "paired" && entry.serverPublicKeyPem) {
        sendJson(res, 200, {
          status: "paired",
          deviceId: options.deviceId,
          deviceName: options.deviceName,
          platform: options.platform,
          serverPublicKeyPem: entry.serverPublicKeyPem,
        });
        return;
      }
      sendJson(res, 200, { status: entry.status });
      return;
    }

    if (urlPath === "/lan/rpc") {
      const fromDeviceId = String(req.headers["x-lan-device-id"] ?? "").trim();
      const peer = options.store.get(fromDeviceId);
      if (!peer) {
        sendJson(res, 401, { error: "Device is not paired" });
        return;
      }
      const key = Buffer.from(peer.sharedKeyBase64, "base64");
      let rpcBody: { readonly method: string; readonly params: unknown };
      try {
        rpcBody = decryptLanEnvelope(key, `rpc:${fromDeviceId}`, body, { seenNonces });
      } catch (error) {
        sendJson(res, 401, {
          error: error instanceof Error ? error.message : "Decryption failed",
        });
        return;
      }
      if (!rpcBody || typeof rpcBody.method !== "string") {
        sendJson(res, 400, { error: "Invalid RPC payload" });
        return;
      }
      try {
        const result = await options.dispatchRpc(
          rpcBody.method,
          rpcBody.params,
          fromDeviceId,
        );
        const envelope = encryptLanEnvelope(key, `rpc-res:${fromDeviceId}`, {
          ok: true,
          result,
        });
        sendJson(res, 200, envelope);
      } catch (error) {
        const err = error as LanPeerRpcError;
        const status =
          typeof err.status === "number" && err.status >= 400 && err.status < 600
            ? err.status
            : 500;
        const envelope = encryptLanEnvelope(key, `rpc-res:${fromDeviceId}`, {
          ok: false,
          code: err.code ?? "RPC_ERROR",
          message: err.message ?? String(error),
          status,
        });
        sendJson(res, status, envelope);
      }
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  };

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const remoteIp = normalizeRemoteIp(req.socket.remoteAddress);
    if (!isPrivateLanAddress(remoteIp)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const urlPath = (req.url ?? "").split("?")[0];
    if (urlPath !== "/lan/stream") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      handleStreamSocket(ws);
    });
  });

  const handleStreamSocket = (ws: WebSocket): void => {
    const controller = new AbortController();
    let authed = false;
    ws.on("close", () => controller.abort());
    ws.on("error", () => controller.abort());
    ws.once("message", (raw) => {
      void (async () => {
        try {
          const authMsg = JSON.parse(String(raw)) as {
            readonly deviceId?: string;
            readonly envelope?: LanEncryptedEnvelope;
          };
          const fromDeviceId = String(authMsg.deviceId ?? "").trim();
          const peer = options.store.get(fromDeviceId);
          if (!peer || !authMsg.envelope) {
            ws.close(1008, "Unauthorized");
            return;
          }
          const key = Buffer.from(peer.sharedKeyBase64, "base64");
          const reqPayload = decryptLanEnvelope<{
            readonly method: string;
            readonly params: unknown;
          }>(key, `stream-req:${fromDeviceId}`, authMsg.envelope, { seenNonces });
          authed = true;
          const iterable = options.openStream(
            reqPayload.method,
            reqPayload.params,
            controller.signal,
            fromDeviceId,
          );
          for await (const frame of iterable) {
            if (controller.signal.aborted || ws.readyState !== WebSocket.OPEN) break;
            const env = encryptLanEnvelope(
              key,
              `stream-frame:${fromDeviceId}`,
              { ok: true, frame },
              Date.now(),
            );
            ws.send(JSON.stringify(env));
          }
          if (ws.readyState === WebSocket.OPEN) ws.close(1000, "done");
        } catch (error) {
          if (!authed && ws.readyState === WebSocket.OPEN) {
            ws.close(1008, "Unauthorized");
          } else if (ws.readyState === WebSocket.OPEN) {
            ws.close(1011, error instanceof Error ? error.message : "Stream error");
          }
        }
      })();
    });
  };

  const listenHost = options.host ?? "0.0.0.0";
  const hasExplicitPort = options.port !== undefined;
  const listenPort = hasExplicitPort ? options.port! : resolveDefaultGatewayPort();
  try {
    try {
      await listenServer(server, listenHost, listenPort);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (!hasExplicitPort && code === "EADDRINUSE") {
        await listenServer(server, listenHost, 0);
      } else {
        throw error;
      }
    }
  } catch (error) {
    clearInterval(noncePruneTimer);
    throw error;
  }
  const addr = server.address();
  boundPort = typeof addr === "object" && addr ? addr.port : listenPort;

  return {
    port: boundPort,
    close: async () => {
      clearInterval(noncePruneTimer);
      seenNonces.clear();
      for (const client of wss.clients) {
        try {
          client.terminate();
        } catch {
          // ignore
        }
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export async function probeLanPeerDiscovery(input: {
  readonly host: string;
  readonly port: number;
  readonly accountHash: string;
  readonly timeoutMs?: number;
}): Promise<LanDiscoveredPeer | undefined> {
  if (!isPrivateLanAddress(input.host) || input.port <= 0 || input.port > 65535) {
    return undefined;
  }
  try {
    const { status, json } = await httpPostJson(
      input.host,
      input.port,
      "/lan/discover/probe",
      { accountHash: input.accountHash },
      undefined,
      input.timeoutMs ?? 1_200,
    );
    if (status !== 200 || !json || typeof json !== "object") return undefined;
    const rec = json as Record<string, unknown>;
    const trimmedDeviceId =
      typeof rec.deviceId === "string" ? rec.deviceId.trim() : "";
    const trimmedDeviceName =
      typeof rec.deviceName === "string" ? rec.deviceName.trim() : "";
    if (
      rec.v !== 1 ||
      !trimmedDeviceId ||
      trimmedDeviceId.length > 256 ||
      !trimmedDeviceName ||
      trimmedDeviceName.length > 256 ||
      !equalAccountHash(rec.accountHash, input.accountHash)
    ) {
      return undefined;
    }
    const platform = (
      rec.platform === "windows" ||
      rec.platform === "macos" ||
      rec.platform === "linux"
        ? rec.platform
        : "unknown"
    ) as LanMeshDevicePlatform;
    const port =
      typeof rec.gatewayPort === "number" &&
      Number.isInteger(rec.gatewayPort) &&
      rec.gatewayPort > 0 &&
      rec.gatewayPort <= 65535
        ? rec.gatewayPort
        : input.port;
    return {
      deviceId: trimmedDeviceId,
      deviceName: trimmedDeviceName,
      platform,
      host: stripBrackets(input.host),
      port,
      accountHash: input.accountHash,
      lastSeenAt: Date.now(),
    };
  } catch {
    return undefined;
  }
}

export async function sendPairRequestToPeer(input: {
  readonly host: string;
  readonly port: number;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly localPort: number;
  readonly accountHash: string;
  readonly publicKeyPem: string;
  readonly pairingCode?: string;
}): Promise<{
  readonly ok: boolean;
  readonly status: "paired" | "pending" | "rejected";
  readonly remoteDeviceId?: string;
  readonly remoteDeviceName?: string;
  readonly remotePlatform?: LanMeshDevicePlatform;
  readonly serverPublicKeyPem?: string;
  readonly requestId?: string;
  readonly message?: string;
}> {
  if (!isPrivateLanAddress(input.host)) {
    return {
      ok: false,
      status: "rejected",
      message: "仅允许连接局域网私网或 Tailscale 地址 (RFC1918/100.64.0.0/10/Loopback)",
    };
  }
  const { status, json } = await httpPostJson(input.host, input.port, "/lan/pair/request", {
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    platform: input.platform,
    port: input.localPort,
    accountHash: input.accountHash,
    publicKeyPem: input.publicKeyPem,
    ...(input.pairingCode ? { pairingCode: input.pairingCode } : {}),
  });
  const rec = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  if (status === 200 && rec.status === "paired" && typeof rec.serverPublicKeyPem === "string") {
    return {
      ok: true,
      status: "paired",
      remoteDeviceId: String(rec.deviceId ?? ""),
      remoteDeviceName: String(rec.deviceName ?? ""),
      remotePlatform: (rec.platform as LanMeshDevicePlatform) ?? "unknown",
      serverPublicKeyPem: rec.serverPublicKeyPem,
    };
  }
  if (status === 202 && rec.status === "pending" && typeof rec.requestId === "string") {
    return {
      ok: true,
      status: "pending",
      requestId: rec.requestId,
      remoteDeviceId: typeof rec.deviceId === "string" ? rec.deviceId : undefined,
      remoteDeviceName: typeof rec.deviceName === "string" ? rec.deviceName : undefined,
      remotePlatform: (rec.platform as LanMeshDevicePlatform) ?? "unknown",
    };
  }
  return {
    ok: false,
    status: "rejected",
    message: typeof rec.error === "string" ? rec.error : `配对被拒绝 (HTTP ${status})`,
  };
}

export async function pollPairStatusFromPeer(input: {
  readonly host: string;
  readonly port: number;
  readonly requestId: string;
}): Promise<{
  readonly status: "pending" | "paired" | "rejected" | "expired";
  readonly remoteDeviceId?: string;
  readonly remoteDeviceName?: string;
  readonly remotePlatform?: LanMeshDevicePlatform;
  readonly serverPublicKeyPem?: string;
}> {
  if (!isPrivateLanAddress(input.host)) {
    return { status: "rejected" };
  }
  const { status, json } = await httpPostJson(
    input.host,
    input.port,
    "/lan/pair/poll",
    { requestId: input.requestId },
    undefined,
    2_500,
  );
  const rec = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  if (status === 200 && rec.status === "paired" && typeof rec.serverPublicKeyPem === "string") {
    return {
      status: "paired",
      remoteDeviceId:
        typeof rec.deviceId === "string" && rec.deviceId.trim()
          ? rec.deviceId.trim()
          : undefined,
      remoteDeviceName:
        typeof rec.deviceName === "string" && rec.deviceName.trim()
          ? rec.deviceName.trim()
          : undefined,
      remotePlatform: (rec.platform as LanMeshDevicePlatform) ?? "unknown",
      serverPublicKeyPem: rec.serverPublicKeyPem,
    };
  }
  if (status === 404 || rec.status === "expired") {
    return { status: "expired" };
  }
  if (rec.status === "rejected") {
    return { status: "rejected" };
  }
  return { status: "pending" };
}

export async function callLanPeerRpc<T = unknown>(
  peer: LanStoredPairedDevice,
  localDeviceId: string,
  method: string,
  params: unknown,
  timeoutMs: number = RPC_TIMEOUT_MS,
): Promise<T> {
  if (!isPrivateLanAddress(peer.host)) {
    throw Object.assign(new Error("Refusing RPC to non-private address"), {
      status: 403,
      code: "NON_PRIVATE_IP",
    });
  }
  const key = Buffer.from(peer.sharedKeyBase64, "base64");
  const envelope = encryptLanEnvelope(key, `rpc:${localDeviceId}`, {
    method,
    params,
  });
  const { status, json } = await httpPostJson(
    peer.host,
    peer.port,
    "/lan/rpc",
    envelope,
    { "x-lan-device-id": localDeviceId },
    timeoutMs,
  );
  let decoded: {
    readonly ok: boolean;
    readonly result?: T;
    readonly code?: string;
    readonly message?: string;
    readonly status?: number;
  };
  try {
    decoded = decryptLanEnvelope(key, `rpc-res:${localDeviceId}`, json);
  } catch {
    const fallback = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
    throw Object.assign(
      new Error(
        typeof fallback.error === "string"
          ? fallback.error
          : `LAN RPC failed (HTTP ${status})`,
      ),
      { status, code: "RPC_ERROR" },
    );
  }
  if (!decoded.ok) {
    throw Object.assign(new Error(decoded.message ?? "LAN RPC rejected"), {
      status: decoded.status ?? status,
      code: decoded.code ?? "RPC_ERROR",
    });
  }
  return decoded.result as T;
}

export async function* openLanPeerStream<T = unknown>(
  peer: LanStoredPairedDevice,
  localDeviceId: string,
  method: string,
  params: unknown,
  signal?: AbortSignal,
  options?: { readonly maxQueueSize?: number },
): AsyncIterable<T> {
  if (!isPrivateLanAddress(peer.host)) {
    throw new Error("Refusing stream to non-private address");
  }
  const maxQueueSize = Math.max(1, options?.maxQueueSize ?? DEFAULT_STREAM_MAX_QUEUE_SIZE);
  const key = Buffer.from(peer.sharedKeyBase64, "base64");
  const bareHost = stripBrackets(peer.host);
  const wsHost = bareHost.includes(":") ? `[${bareHost}]` : bareHost;
  const ws = new WebSocket(`ws://${wsHost}:${peer.port}/lan/stream`);
  const queue: T[] = [];
  let done = false;
  let failure: Error | undefined;
  let wake: (() => void) | undefined;
  const notify = (): void => {
    const fn = wake;
    wake = undefined;
    fn?.();
  };
  const onAbort = (): void => {
    done = true;
    try {
      ws.close();
    } catch {
      // ignore
    }
    notify();
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  ws.on("open", () => {
    const envelope = encryptLanEnvelope(key, `stream-req:${localDeviceId}`, {
      method,
      params,
    });
    ws.send(JSON.stringify({ deviceId: localDeviceId, envelope }));
  });
  ws.on("message", (raw) => {
    try {
      const env = JSON.parse(String(raw)) as LanEncryptedEnvelope;
      const decoded = decryptLanEnvelope<{ readonly ok: boolean; readonly frame?: T }>(
        key,
        `stream-frame:${localDeviceId}`,
        env,
        { skipReplayCheck: true },
      );
      if (decoded.ok && decoded.frame !== undefined) {
        if (queue.length >= maxQueueSize) {
          queue.splice(0, queue.length - maxQueueSize + 1);
        }
        queue.push(decoded.frame);
        notify();
      }
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
      done = true;
      notify();
    }
  });
  ws.on("close", () => {
    done = true;
    notify();
  });
  ws.on("error", (error) => {
    failure = error instanceof Error ? error : new Error(String(error));
    done = true;
    notify();
  });

  try {
    while (!done || queue.length > 0) {
      if (queue.length > 0) {
        yield queue.shift()!;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
    if (failure) throw failure;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }
}
