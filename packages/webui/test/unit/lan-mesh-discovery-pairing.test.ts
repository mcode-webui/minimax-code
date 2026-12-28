// Unit tests for M1 LAN mesh discovery, RFC1918/Tailscale guard, accountHash privacy,
// X25519 + AES-256-GCM encrypted pairing, persistence, and default-off guarantee.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LAN_GATEWAY_PORT } from "../../src/runtime/lan-mesh/gateway-client.js";
import {
  computeLanAccountHash,
  decryptLanEnvelope,
  deriveLanSharedKey,
  encryptLanEnvelope,
  generateLanKeyPair,
  isPrivateLanAddress,
  isTailscaleOverlayAddress,
  LAN_NONCE_TTL_MS,
  LAN_PAIRED_DEVICES_FILE,
  pruneSeenNonces,
} from "../../src/runtime/lan-mesh/pairing.js";
import { createLanMeshService } from "../../src/runtime/lan-mesh/service.js";
import {
  extractTailscaleAuthUrl,
  isValidTailscaleAuthKey,
  parseTailscaleStatusJson,
  parseTailscaleStatusOverview,
  sanitizeTailscaleHostname,
} from "../../src/runtime/lan-mesh/tailscale.js";
import { lanMeshSetSettingsOperation } from "../../src/server/operation/lan-mesh.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mcode-lan-mesh-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("LAN Mesh RFC1918 & Tailscale private network guard", () => {
  it("accepts loopback, RFC1918, and Tailscale overlay addresses", () => {
    expect(isPrivateLanAddress("127.0.0.1")).toBe(true);
    expect(isPrivateLanAddress("::1")).toBe(true);
    expect(isPrivateLanAddress("::ffff:192.168.1.42")).toBe(true);
    expect(isPrivateLanAddress("10.0.0.5")).toBe(true);
    expect(isPrivateLanAddress("172.16.0.1")).toBe(true);
    expect(isPrivateLanAddress("172.31.255.254")).toBe(true);
    expect(isPrivateLanAddress("192.168.255.1")).toBe(true);
    // Tailscale / RFC 6598 CGNAT 100.64.0.0/10 & Tailscale IPv6 ULA
    expect(isPrivateLanAddress("100.64.0.1")).toBe(true);
    expect(isPrivateLanAddress("100.100.100.100")).toBe(true);
    expect(isPrivateLanAddress("100.127.255.254")).toBe(true);
    expect(isPrivateLanAddress("::ffff:100.64.12.34")).toBe(true);
    expect(isPrivateLanAddress("fd7a:115c:a1e0::1")).toBe(true);
    expect(isTailscaleOverlayAddress("100.64.0.1")).toBe(true);
    expect(isTailscaleOverlayAddress("fd7a:115c:a1e0::ab12")).toBe(true);
    expect(isTailscaleOverlayAddress("192.168.1.10")).toBe(false);
  });

  it("rejects public, out-of-range CGNAT, link-local, wildcard, and malformed addresses", () => {
    expect(isPrivateLanAddress("8.8.8.8")).toBe(false);
    expect(isPrivateLanAddress("1.1.1.1")).toBe(false);
    expect(isPrivateLanAddress("100.63.255.255")).toBe(false);
    expect(isPrivateLanAddress("100.128.0.0")).toBe(false);
    expect(isPrivateLanAddress("172.15.255.255")).toBe(false);
    expect(isPrivateLanAddress("172.32.0.1")).toBe(false);
    expect(isPrivateLanAddress("169.254.1.10")).toBe(false);
    expect(isPrivateLanAddress("0.0.0.0")).toBe(false);
    expect(isPrivateLanAddress("not-an-ip")).toBe(false);
    expect(isPrivateLanAddress("")).toBe(false);
  });

  it("parses tailscale status --json into online IPv4-preferred peer candidates", () => {
    const raw = JSON.stringify({
      BackendState: "Running",
      Self: { ID: "self-id" },
      Peer: {
        "self-id": {
          HostName: "my-pc",
          Online: true,
          TailscaleIPs: ["100.64.0.1"],
        },
        "peer-online": {
          HostName: "office-win",
          Online: true,
          TailscaleIPs: ["fd7a:115c:a1e0::2", "100.88.12.34"],
          OS: "windows",
        },
        "peer-offline": {
          HostName: "sleep-laptop",
          Online: false,
          TailscaleIPs: ["100.88.12.99"],
        },
        "peer-invalid": {
          HostName: "bad-peer",
          Online: true,
          TailscaleIPs: ["8.8.8.8"],
        },
      },
    });
    expect(parseTailscaleStatusJson(raw)).toEqual([
      { hostName: "office-win", ip: "100.88.12.34", os: "windows" },
    ]);
  });

  it("parses tailscale status overview, auth URLs, and validates auth keys/hostnames", () => {
    const runningOverview = parseTailscaleStatusOverview(
      JSON.stringify({
        BackendState: "Running",
        CurrentTailnet: { Name: "user@example.com" },
        Self: {
          ID: "self-id",
          HostName: "home-desktop",
          TailscaleIPs: ["fd7a:115c:a1e0::1", "100.77.88.99"],
        },
        Peer: {
          "peer-1": {
            HostName: "office-mac",
            Online: true,
            TailscaleIPs: ["100.77.88.100"],
          },
        },
      }),
      "win32",
    );
    expect(runningOverview.installed).toBe(true);
    expect(runningOverview.running).toBe(true);
    expect(runningOverview.state).toBe("running");
    expect(runningOverview.selfIp).toBe("100.77.88.99");
    expect(runningOverview.tailnetName).toBe("user@example.com");
    expect(runningOverview.onlinePeerCount).toBe(1);
    expect(runningOverview.installSupported).toBe(true);

    const loginOverview = parseTailscaleStatusOverview(
      JSON.stringify({
        BackendState: "NeedsLogin",
        AuthURL: "https://login.tailscale.com/a/abc123",
      }),
      "darwin",
    );
    expect(loginOverview.running).toBe(false);
    expect(loginOverview.state).toBe("needs_login");
    expect(loginOverview.authUrl).toBe("https://login.tailscale.com/a/abc123");

    expect(
      extractTailscaleAuthUrl("To authenticate, visit:\n\thttps://login.tailscale.com/a/xyz789\n"),
    ).toBe("https://login.tailscale.com/a/xyz789");
    expect(isValidTailscaleAuthKey("tskey-auth-k12345CNTRL-abcdef")).toBe(true);
    expect(isValidTailscaleAuthKey("--evil-flag")).toBe(false);
    expect(isValidTailscaleAuthKey("tskey; rm -rf /")).toBe(false);
    expect(sanitizeTailscaleHostname("My Office PC #1!")).toBe("my-office-pc-1");

    expect(
      lanMeshSetSettingsOperation.validate({
        enabled: true,
        tailscaleAction: { kind: "login", authKey: "tskey-auth-abc123" },
      }).ok,
    ).toBe(true);
    expect(
      lanMeshSetSettingsOperation.validate({
        enabled: true,
        tailscaleAction: { kind: "login", authKey: "--bad" },
      }).ok,
    ).toBe(false);
    expect(
      lanMeshSetSettingsOperation.validate({
        enabled: true,
        tailscaleAction: { kind: "uninstall" },
      }).ok,
    ).toBe(false);
  });
});

describe("LAN Mesh accountHash and AES-256-GCM crypto", () => {
  it("hashes account ID without leaking plaintext", () => {
    const rawId = "user-secret-123456";
    const hash = computeLanAccountHash(rawId);
    expect(hash).toMatch(/^[a-f0-9]{64}$/u);
    expect(hash).not.toContain(rawId);
    expect(computeLanAccountHash(rawId)).toBe(hash);
    expect(computeLanAccountHash("other-user")).not.toBe(hash);
  });

  it("derives identical X25519 keys and detects tampered/replayed envelopes", () => {
    const alice = generateLanKeyPair();
    const bob = generateLanKeyPair();
    const salt = computeLanAccountHash("same-account");
    const k1 = deriveLanSharedKey(alice.privateKeyPem, bob.publicKeyPem, salt);
    const k2 = deriveLanSharedKey(bob.privateKeyPem, alice.publicKeyPem, salt);
    expect(k1.equals(k2)).toBe(true);

    const seen = new Map<string, number>();
    const env = encryptLanEnvelope(k1, "rpc:alice", { hello: "蜂巢" });
    expect(decryptLanEnvelope(k2, "rpc:alice", env, { seenNonces: seen })).toEqual({
      hello: "蜂巢",
    });
    // Replay rejected within 5-minute TTL
    expect(() =>
      decryptLanEnvelope(k2, "rpc:alice", env, { seenNonces: seen }),
    ).toThrow(/replay/i);
    // Wrong AAD rejected
    expect(() =>
      decryptLanEnvelope(k2, "rpc:mallory", env, { skipReplayCheck: true }),
    ).toThrow();
  });

  it("prunes seenNonces after 5-minute TTL and evicts oldest FIFO entries at capacity", () => {
    const alice = generateLanKeyPair();
    const bob = generateLanKeyPair();
    const salt = computeLanAccountHash("same-account");
    const k1 = deriveLanSharedKey(alice.privateKeyPem, bob.publicKeyPem, salt);
    const k2 = deriveLanSharedKey(bob.privateKeyPem, alice.publicKeyPem, salt);

    const t0 = 1_700_000_000_000;
    const seen = new Map<string, number>();
    const env = encryptLanEnvelope(k1, "rpc:alice", { step: 1 }, t0);
    expect(
      decryptLanEnvelope(k2, "rpc:alice", env, { nowMs: t0, seenNonces: seen }),
    ).toEqual({ step: 1 });
    expect(seen.size).toBe(1);

    // Still retained just before 5-minute TTL expiry.
    pruneSeenNonces(seen, t0 + LAN_NONCE_TTL_MS - 1);
    expect(seen.size).toBe(1);

    // Purged once 5-minute TTL has elapsed.
    pruneSeenNonces(seen, t0 + LAN_NONCE_TTL_MS);
    expect(seen.size).toBe(0);

    // Capacity eviction removes oldest entries without wiping fresh nonces.
    for (let i = 0; i < 4096; i++) {
      seen.set(`old:${i}`, t0 + LAN_NONCE_TTL_MS);
    }
    const fresh = encryptLanEnvelope(k1, "rpc:alice", { step: 2 }, t0);
    decryptLanEnvelope(k2, "rpc:alice", fresh, { nowMs: t0, seenNonces: seen });
    expect(seen.size).toBe(4096);
    expect(seen.has("old:0")).toBe(false);
    expect(seen.has("old:4095")).toBe(true);
    expect(seen.has(`rpc:alice:${fresh.nonce}`)).toBe(true);
  });
});

describe("LAN Mesh service default-off, discovery, and encrypted pairing", () => {
  it("opens zero sockets and returns empty list when disabled by default", async () => {
    const dir = makeTempDir();
    const svc = createLanMeshService({
      dataDir: dir,
      getAccountId: () => "acct-1",
      gatewayHost: "127.0.0.1",
      ignoreEnvFlag: true,
    });
    try {
      const settings = await svc.getSettings();
      expect(settings.enabled).toBe(false);
      expect(settings.gatewayPort).toBeUndefined();
      const list = await svc.listDevices();
      expect(list.enabled).toBe(false);
      expect(list.devices).toEqual([]);
    } finally {
      await svc.dispose();
    }
  });

  it("discovers same-account peer, rejects different-account peer, pairs via QR, and persists", async () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    const dirC = makeTempDir();
    const discPortA = 44811;
    const discPortB = 44812;
    const discPortC = 44813;

    const nodeA = createLanMeshService({
      dataDir: dirA,
      deviceName: "NodeA-Windows",
      getAccountId: () => "acct-same",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: discPortA,
      loopbackTargets: [
        { host: "127.0.0.1", port: discPortB },
        { host: "127.0.0.1", port: discPortC },
      ],
      broadcastIntervalMs: 100,
      ignoreEnvFlag: true,
    });
    const nodeB = createLanMeshService({
      dataDir: dirB,
      deviceName: "NodeB-Windows",
      getAccountId: () => "acct-same",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: discPortB,
      loopbackTargets: [{ host: "127.0.0.1", port: discPortA }],
      broadcastIntervalMs: 100,
      ignoreEnvFlag: true,
    });
    const nodeC = createLanMeshService({
      dataDir: dirC,
      deviceName: "NodeC-Stranger",
      getAccountId: () => "acct-other",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: discPortC,
      loopbackTargets: [{ host: "127.0.0.1", port: discPortA }],
      broadcastIntervalMs: 100,
      ignoreEnvFlag: true,
    });

    try {
      await Promise.all([
        nodeA.setSettings(true),
        nodeB.setSettings(true),
        nodeC.setSettings(true),
      ]);
      nodeA.triggerDiscoveryBeacon();
      nodeB.triggerDiscoveryBeacon();
      nodeC.triggerDiscoveryBeacon();

      await new Promise((r) => setTimeout(r, 200));

      const listA = await nodeA.listDevices();
      expect(listA.devices.map((d) => d.deviceName)).toContain("NodeB-Windows");
      expect(listA.devices.map((d) => d.deviceName)).not.toContain("NodeC-Stranger");

      // Different-account pair attempt must be rejected
      const settingsC = await nodeC.getSettings();
      const rejectRes = await nodeA.requestPair({
        host: "127.0.0.1",
        port: settingsC.gatewayPort!,
      });
      expect(rejectRes.ok).toBe(false);

      // QR pairing between A and B succeeds and persists to lan-paired-devices.json
      const qrB = await nodeB.getPairingQr();
      const pairRes = await nodeA.requestPair({ qrPayload: qrB.payload });
      expect(pairRes.ok).toBe(true);
      expect(pairRes.status).toBe("paired");

      const persistedA = JSON.parse(
        readFileSync(join(dirA, LAN_PAIRED_DEVICES_FILE), "utf8"),
      ) as { devices: Array<{ deviceName: string }> };
      expect(persistedA.devices.some((d) => d.deviceName === "NodeB-Windows")).toBe(true);

      // Encrypted RPC works after pairing
      const ping = await nodeA.callPeerRpc<{ deviceName: string }>(
        pairRes.deviceId!,
        "mesh.ping",
        {},
      );
      expect(ping.deviceName).toBe("NodeB-Windows");
    } finally {
      await Promise.all([nodeA.dispose(), nodeB.dispose(), nodeC.dispose()]);
    }
  });

  it("completes non-QR pairing via /lan/pair/poll once remote peer approves", async () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    const discPortA = 44821;
    const discPortB = 44822;

    const nodeA = createLanMeshService({
      dataDir: dirA,
      deviceName: "NodeA-Initiator",
      getAccountId: () => "acct-poll",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: discPortA,
      loopbackTargets: [{ host: "127.0.0.1", port: discPortB }],
      broadcastIntervalMs: 100,
      ignoreEnvFlag: true,
    });
    const nodeB = createLanMeshService({
      dataDir: dirB,
      deviceName: "NodeB-Responder",
      getAccountId: () => "acct-poll",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: discPortB,
      loopbackTargets: [{ host: "127.0.0.1", port: discPortA }],
      broadcastIntervalMs: 100,
      ignoreEnvFlag: true,
    });

    try {
      await Promise.all([nodeA.setSettings(true), nodeB.setSettings(true)]);
      const settingsB = await nodeB.getSettings();

      const req = await nodeA.requestPair({
        host: "127.0.0.1",
        port: settingsB.gatewayPort!,
      });
      expect(req.ok).toBe(true);
      expect(req.status).toBe("pending_outgoing");
      expect(req.requestId).toBeTruthy();

      const approve = await nodeB.respondPair({
        requestId: req.requestId!,
        approve: true,
      });
      expect(approve.ok).toBe(true);
      expect(approve.status).toBe("paired");

      // Listing devices polls /lan/pair/poll and completes initiator-side key derivation.
      const listA = await nodeA.listDevices();
      const pairedB = listA.devices.find((d) => d.deviceName === "NodeB-Responder");
      expect(pairedB?.paired).toBe(true);
      expect(pairedB?.pairStatus).toBe("paired");

      const ping = await nodeA.callPeerRpc<{ deviceName: string }>(
        pairedB!.deviceId,
        "mesh.ping",
        {},
      );
      expect(ping.deviceName).toBe("NodeB-Responder");
    } finally {
      await Promise.all([nodeA.dispose(), nodeB.dispose()]);
    }
  });

  it("auto-discovers same-account Tailscale peers via /lan/discover/probe without UDP beacons and supports 1-click pairing", async () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    const dirC = makeTempDir();

    const nodeB = createLanMeshService({
      dataDir: dirB,
      deviceName: "NodeB-Tailscale",
      getAccountId: () => "acct-tailscale",
      gatewayHost: "127.0.0.1",
      discoveryPort: 44832,
      loopbackTargets: [{ host: "127.0.0.1", port: 44839 }],
      broadcastIntervalMs: 60_000,
      ignoreEnvFlag: true,
    });
    const nodeC = createLanMeshService({
      dataDir: dirC,
      deviceName: "NodeC-OtherAccount",
      getAccountId: () => "acct-stranger",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 44833,
      loopbackTargets: [{ host: "127.0.0.1", port: 44839 }],
      broadcastIntervalMs: 60_000,
      ignoreEnvFlag: true,
    });

    let portB = 0;
    let portC = 0;
    const nodeA = createLanMeshService({
      dataDir: dirA,
      deviceName: "NodeA-Tailscale",
      getAccountId: () => "acct-tailscale",
      gatewayHost: "127.0.0.1",
      discoveryPort: 44831,
      loopbackTargets: [{ host: "127.0.0.1", port: 44839 }],
      broadcastIntervalMs: 60_000,
      ignoreEnvFlag: true,
      listTailscalePeers: async () => [
        { hostName: "node-b", ip: "127.0.0.1", port: portB },
        { hostName: "node-c", ip: "127.0.0.1", port: portC },
      ],
    });

    try {
      const [settingsA, settingsB, settingsC] = await Promise.all([
        nodeA.setSettings(true),
        nodeB.setSettings(true),
        nodeC.setSettings(true),
      ]);
      portB = settingsB.gatewayPort!;
      portC = settingsC.gatewayPort!;
      expect(settingsA.gatewayPort).toBeGreaterThan(0);
      expect(portB).toBeGreaterThan(0);
      expect(settingsA.gatewayPort).not.toBe(portB);
      expect(DEFAULT_LAN_GATEWAY_PORT).toBe(43820);

      // Zero UDP beacons exchanged; Tailscale probe discovers same-account NodeB and filters out NodeC.
      const discoveredList = await nodeA.listDevices();
      const foundB = discoveredList.devices.find((d) => d.deviceName === "NodeB-Tailscale");
      expect(foundB).toBeDefined();
      expect(foundB?.online).toBe(true);
      expect(foundB?.paired).toBe(false);
      expect(discoveredList.devices.some((d) => d.deviceName === "NodeC-OtherAccount")).toBe(
        false,
      );

      // One-click pairing using only targetDeviceId (no QR, no manual IP).
      const req = await nodeA.requestPair({ targetDeviceId: foundB!.deviceId });
      expect(req.ok).toBe(true);
      expect(req.status).toBe("pending_outgoing");

      const approved = await nodeB.respondPair({
        requestId: req.requestId!,
        approve: true,
      });
      expect(approved.ok).toBe(true);

      const finalList = await nodeA.listDevices();
      const pairedB = finalList.devices.find((d) => d.deviceId === foundB!.deviceId);
      expect(pairedB?.paired).toBe(true);
      expect(pairedB?.online).toBe(true);
    } finally {
      await Promise.all([nodeA.dispose(), nodeB.dispose(), nodeC.dispose()]);
    }
  });

  it("exposes Tailscale status and delegates install/login actions via setSettings", async () => {
    const dir = makeTempDir();
    let seenAction: string | undefined;
    const svc = createLanMeshService({
      dataDir: dir,
      deviceName: "Node-Setup",
      getAccountId: () => "acct-ts-setup",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 44841,
      broadcastIntervalMs: 60_000,
      ignoreEnvFlag: true,
      getTailscaleStatus: async () => ({
        installed: true,
        running: false,
        state: "needs_login",
        onlinePeerCount: 0,
        installSupported: true,
        installCommandHint: "winget install --id Tailscale.Tailscale --exact",
        downloadUrl: "https://tailscale.com/download/windows",
      }),
      setupTailscale: async (action) => {
        seenAction = `${action.kind}:${action.authKey ?? ""}`;
        return {
          result: {
            ok: true,
            kind: action.kind,
            message: "已接入 Tailscale 跨网组网 (100.88.1.2)",
          },
          status: {
            installed: true,
            running: true,
            state: "running",
            selfIp: "100.88.1.2",
            onlinePeerCount: 2,
            installSupported: true,
            installCommandHint: "winget install --id Tailscale.Tailscale --exact",
            downloadUrl: "https://tailscale.com/download/windows",
          },
        };
      },
    });
    try {
      const initial = await svc.getSettings();
      expect(initial.tailscale?.state).toBe("needs_login");

      const updated = await svc.setSettings({
        enabled: true,
        tailscaleAction: { kind: "login", authKey: "tskey-auth-demo123" },
      });
      expect(seenAction).toBe("login:tskey-auth-demo123");
      expect(updated.tailscale?.running).toBe(true);
      expect(updated.tailscale?.selfIp).toBe("100.88.1.2");
      expect(updated.tailscaleSetup?.ok).toBe(true);
    } finally {
      await svc.dispose();
    }
  });

  it("rejects malformed Tailscale IPv6 literals, accepts bracketed IPv6, strips trailing URL punctuation, and rejects non-HTTPS AuthURL", () => {
    expect(isPrivateLanAddress("fd7a:115c:a1e0::::")).toBe(false);
    expect(isPrivateLanAddress("fd7a:115c:a1e0:12345")).toBe(false);
    expect(isTailscaleOverlayAddress("[fd7a:115c:a1e0::1]")).toBe(true);
    expect(isPrivateLanAddress("[fd7a:115c:a1e0::1]")).toBe(true);

    expect(
      extractTailscaleAuthUrl("Visit https://login.tailscale.com/a/xyz789."),
    ).toBe("https://login.tailscale.com/a/xyz789");

    const badAuthOverview = parseTailscaleStatusOverview(
      JSON.stringify({
        BackendState: "NeedsLogin",
        AuthURL: "javascript:alert(1)",
      }),
      "linux",
    );
    expect(badAuthOverview.authUrl).toBeUndefined();
  });

  it("preserves direct UDP endpoint over Tailscale probe and clears stale tailscaleDiscovered entries", async () => {
    const dirA = makeTempDir();
    const dirB = makeTempDir();
    const dirTsOnly = makeTempDir();
    const originalPrefer = process.env.WEBUI_LAN_HIVE_PREFER_TAILSCALE;
    delete process.env.WEBUI_LAN_HIVE_PREFER_TAILSCALE;

    const nodeTsOnly = createLanMeshService({
      dataDir: dirTsOnly,
      deviceName: "NodeTS-Only",
      getAccountId: () => "acct-dualpath",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 44913,
      loopbackTargets: [{ host: "127.0.0.1", port: 44919 }],
      broadcastIntervalMs: 60_000,
      ignoreEnvFlag: true,
    });
    const nodeB = createLanMeshService({
      dataDir: dirB,
      deviceName: "NodeB-DualPath",
      getAccountId: () => "acct-dualpath",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 44912,
      loopbackTargets: [{ host: "127.0.0.1", port: 44911 }],
      broadcastIntervalMs: 60_000,
      ignoreEnvFlag: true,
    });

    let portB = 0;
    let portTsOnly = 0;
    let tailscaleCandidates: Array<{ hostName: string; ip: string; port: number }> = [];
    const nodeA = createLanMeshService({
      dataDir: dirA,
      deviceName: "NodeA-DualPath",
      getAccountId: () => "acct-dualpath",
      gatewayHost: "127.0.0.1",
      gatewayPort: 0,
      discoveryPort: 44911,
      loopbackTargets: [{ host: "127.0.0.1", port: 44912 }],
      broadcastIntervalMs: 60_000,
      ignoreEnvFlag: true,
      listTailscalePeers: async () => tailscaleCandidates,
    });

    try {
      const [, settingsB, settingsTsOnly] = await Promise.all([
        nodeA.setSettings(true),
        nodeB.setSettings(true),
        nodeTsOnly.setSettings(true),
      ]);
      portB = settingsB.gatewayPort!;
      portTsOnly = settingsTsOnly.gatewayPort!;

      // First discover NodeTS-Only via Tailscale probe only (no UDP beacon), so requestPair works.
      tailscaleCandidates = [{ hostName: "node-ts", ip: "::ffff:127.0.0.1", port: portTsOnly }];
      const firstList = await nodeA.listDevices();
      const discoveredTs = firstList.devices.find((d) => d.deviceName === "NodeTS-Only");
      expect(discoveredTs).toBeDefined();

      // Now Tailscale returns empty -> stale tailscaleDiscovered entry must be cleared.
      tailscaleCandidates = [];
      await nodeA.listDevices();
      const staleAttempt = await nodeA.requestPair({ targetDeviceId: discoveredTs!.deviceId });
      expect(staleAttempt.ok).toBe(false);

      // Pair with dual-path NodeB and verify UDP LAN endpoint wins over Tailscale probe.
      nodeB.triggerDiscoveryBeacon();
      await new Promise((resolve) => setTimeout(resolve, 150));
      const udpList = await nodeA.listDevices();
      const discoveredB = udpList.devices.find((d) => d.deviceName === "NodeB-DualPath");
      expect(discoveredB).toBeDefined();

      const req = await nodeA.requestPair({ targetDeviceId: discoveredB!.deviceId });
      expect(req.ok).toBe(true);
      await nodeB.respondPair({ requestId: req.requestId!, approve: true });
      await nodeA.listDevices();
      expect(nodeA.getPairedPeer(discoveredB!.deviceId)?.host).toBe("127.0.0.1");

      // Keep NodeB alive via UDP while Tailscale reports a different address; UDP must win.
      nodeB.triggerDiscoveryBeacon();
      await new Promise((resolve) => setTimeout(resolve, 150));
      tailscaleCandidates = [{ hostName: "node-b", ip: "::1", port: portB }];
      const dualList = await nodeA.listDevices();
      const dualB = dualList.devices.find((d) => d.deviceId === discoveredB!.deviceId);
      expect(dualB?.host).toBe("127.0.0.1");
      expect(nodeA.getPairedPeer(discoveredB!.deviceId)?.host).toBe("127.0.0.1");
    } finally {
      if (originalPrefer === undefined) {
        delete process.env.WEBUI_LAN_HIVE_PREFER_TAILSCALE;
      } else {
        process.env.WEBUI_LAN_HIVE_PREFER_TAILSCALE = originalPrefer;
      }
      await Promise.all([nodeA.dispose(), nodeB.dispose(), nodeTsOnly.dispose()]);
    }
  });

  it("does not query tailscale status when disabled by default", async () => {
    const dir = makeTempDir();
    const svc = createLanMeshService({
      dataDir: dir,
      getAccountId: () => "acct-default-off",
      ignoreEnvFlag: true,
    });
    try {
      const settings = await svc.getSettings();
      expect(settings.enabled).toBe(false);
      expect(settings.tailscale).toBeUndefined();
    } finally {
      await svc.dispose();
    }
  });
});
