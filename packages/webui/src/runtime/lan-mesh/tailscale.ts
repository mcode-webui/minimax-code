// Tailscale CLI integration for cross-network peer discovery and 1-click setup.
// Uses execFile with explicit argv arrays (never shell interpolation) and
// degrades gracefully when Tailscale is not installed or not signed in.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { promisify } from "node:util";
import type {
  LanMeshTailscaleBackendState,
  WebuiLanMeshTailscaleActionRequest,
  WebuiLanMeshTailscaleSetupResult,
  WebuiLanMeshTailscaleStatus,
} from "../../shared/contracts/lan-mesh.js";
import { isTailscaleOverlayAddress } from "./pairing.js";

const execFileAsync = promisify(execFile);

export interface TailscalePeerCandidate {
  readonly hostName: string;
  readonly ip: string;
  readonly port?: number;
  readonly os?: string;
}

interface RawTailscalePeer {
  readonly HostName?: unknown;
  readonly DNSName?: unknown;
  readonly Online?: unknown;
  readonly TailscaleIPs?: unknown;
  readonly OS?: unknown;
}

interface RawTailscaleStatus {
  readonly BackendState?: unknown;
  readonly AuthURL?: unknown;
  readonly CurrentTailnet?: { readonly Name?: unknown };
  readonly Self?: {
    readonly ID?: unknown;
    readonly HostName?: unknown;
    readonly DNSName?: unknown;
    readonly TailscaleIPs?: unknown;
  };
  readonly Peer?: Record<string, RawTailscalePeer>;
}

const WINDOWS_FALLBACK_TAILSCALE_PATHS = [
  "tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
  "C:\\Program Files (x86)\\Tailscale\\tailscale.exe",
];

const MACOS_FALLBACK_TAILSCALE_PATHS = [
  "tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
];

const LINUX_FALLBACK_TAILSCALE_PATHS = [
  "tailscale",
  "/usr/bin/tailscale",
  "/usr/local/bin/tailscale",
];

function candidateTailscalePaths(platform: NodeJS.Platform = process.platform): readonly string[] {
  if (platform === "win32") return WINDOWS_FALLBACK_TAILSCALE_PATHS;
  if (platform === "darwin") return MACOS_FALLBACK_TAILSCALE_PATHS;
  return LINUX_FALLBACK_TAILSCALE_PATHS;
}

function isCandidateRunnable(bin: string): boolean {
  if (bin.includes("\\") || bin.includes("/")) {
    return existsSync(bin);
  }
  return true;
}

function sanitizeHttpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || /[\s\u0000-\u001f\u007f]/u.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

function redactTailscaleSecrets(text: string, authKey?: string): string {
  let out = text
    .replace(/--authkey=\S+/gu, "--authkey=***")
    .replace(/tskey-[A-Za-z0-9._-]+/gu, "tskey-***");
  if (authKey) {
    out = out.split(authKey).join("***");
  }
  return out;
}

export function tailscaleInstallInfo(platform: NodeJS.Platform = process.platform): {
  readonly installSupported: boolean;
  readonly installCommandHint: string;
  readonly downloadUrl: string;
} {
  if (platform === "win32") {
    return {
      installSupported: true,
      installCommandHint: "winget install --id Tailscale.Tailscale --exact",
      downloadUrl: "https://tailscale.com/download/windows",
    };
  }
  if (platform === "darwin") {
    return {
      installSupported: true,
      installCommandHint: "brew install --cask tailscale",
      downloadUrl: "https://tailscale.com/download/mac",
    };
  }
  return {
    installSupported: false,
    installCommandHint: "curl -fsSL https://tailscale.com/install.sh | sh",
    downloadUrl: "https://tailscale.com/download/linux",
  };
}

export function isValidTailscaleAuthKey(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256 || trimmed.startsWith("-")) return false;
  return /^[A-Za-z0-9._-]+$/u.test(trimmed);
}

export function sanitizeTailscaleHostname(raw: string): string | undefined {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 63);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function extractTailscaleAuthUrl(output: string): string | undefined {
  const match = output.match(/https:\/\/login\.tailscale\.com\/[^\s"'<>]+/u);
  if (!match) return undefined;
  const cleaned = match[0].replace(/[.,;)]+$/u, "");
  return sanitizeHttpsUrl(cleaned);
}

function pickPreferredOverlayIp(ips: unknown): string | undefined {
  if (!Array.isArray(ips)) return undefined;
  const validIps = ips.filter(
    (value): value is string =>
      typeof value === "string" && isTailscaleOverlayAddress(value),
  );
  if (validIps.length === 0) return undefined;
  return validIps.find((ip) => !ip.includes(":")) ?? validIps[0];
}

function mapBackendState(rawState: unknown): LanMeshTailscaleBackendState {
  if (typeof rawState !== "string") return "unknown";
  switch (rawState) {
    case "Running":
      return "running";
    case "NeedsLogin":
    case "NeedsMachineAuth":
      return "needs_login";
    case "Stopped":
    case "NoState":
    case "Starting":
      return "stopped";
    default:
      return "unknown";
  }
}

function extractOnlinePeersFromParsed(
  parsed: RawTailscaleStatus,
): readonly TailscalePeerCandidate[] {
  if (!parsed || typeof parsed !== "object") return [];
  if (
    typeof parsed.BackendState === "string" &&
    parsed.BackendState !== "Running"
  ) {
    return [];
  }
  const peersObj = parsed.Peer;
  if (!peersObj || typeof peersObj !== "object") return [];

  const selfId =
    parsed.Self && typeof parsed.Self.ID === "string" ? parsed.Self.ID : undefined;
  const results: TailscalePeerCandidate[] = [];
  const seenIps = new Set<string>();

  for (const [peerId, raw] of Object.entries(peersObj)) {
    if (selfId && peerId === selfId) continue;
    if (!raw || typeof raw !== "object") continue;
    if (raw.Online !== true) continue;

    const preferredIp = pickPreferredOverlayIp(raw.TailscaleIPs);
    if (!preferredIp || seenIps.has(preferredIp)) continue;
    seenIps.add(preferredIp);

    const hostName =
      typeof raw.HostName === "string" && raw.HostName.trim().length > 0
        ? raw.HostName.trim()
        : typeof raw.DNSName === "string" && raw.DNSName.trim().length > 0
          ? raw.DNSName.trim().replace(/\.$/u, "")
          : preferredIp;

    results.push({
      hostName,
      ip: preferredIp,
      ...(typeof raw.OS === "string" && raw.OS.trim().length > 0
        ? { os: raw.OS.trim() }
        : {}),
    });
  }

  return results;
}

/**
 * Parses `tailscale status --json` output into online overlay peer candidates.
 * Prefers IPv4 100.64.0.0/10 over Tailscale IPv6 ULA when both are present.
 */
export function parseTailscaleStatusJson(rawJson: string): readonly TailscalePeerCandidate[] {
  let parsed: RawTailscaleStatus;
  try {
    parsed = JSON.parse(rawJson) as RawTailscaleStatus;
  } catch {
    return [];
  }
  return extractOnlinePeersFromParsed(parsed);
}

/**
 * Parses `tailscale status --json` into a full local status overview for the UI.
 */
export function parseTailscaleStatusOverview(
  rawJson: string,
  platform: NodeJS.Platform = process.platform,
): WebuiLanMeshTailscaleStatus {
  const install = tailscaleInstallInfo(platform);
  let parsed: RawTailscaleStatus;
  try {
    parsed = JSON.parse(rawJson) as RawTailscaleStatus;
  } catch {
    return {
      installed: true,
      running: false,
      state: "unknown",
      onlinePeerCount: 0,
      ...install,
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return {
      installed: true,
      running: false,
      state: "unknown",
      onlinePeerCount: 0,
      ...install,
    };
  }
  const state = mapBackendState(parsed.BackendState);
  const running = state === "running";
  const selfIp = pickPreferredOverlayIp(parsed.Self?.TailscaleIPs);
  const hostName =
    typeof parsed.Self?.HostName === "string" && parsed.Self.HostName.trim().length > 0
      ? parsed.Self.HostName.trim()
      : undefined;
  const tailnetName =
    typeof parsed.CurrentTailnet?.Name === "string" &&
    parsed.CurrentTailnet.Name.trim().length > 0
      ? parsed.CurrentTailnet.Name.trim()
      : undefined;
  const authUrl = sanitizeHttpsUrl(parsed.AuthURL);
  const onlinePeerCount = running ? extractOnlinePeersFromParsed(parsed).length : 0;

  return {
    installed: true,
    running,
    state,
    ...(selfIp ? { selfIp } : {}),
    ...(hostName ? { hostName } : {}),
    ...(tailnetName ? { tailnetName } : {}),
    onlinePeerCount,
    ...(authUrl ? { authUrl } : {}),
    ...install,
  };
}

async function resolveTailscaleBinary(
  timeoutMs: number = 2_000,
): Promise<string | undefined> {
  for (const bin of candidateTailscalePaths()) {
    if (!isCandidateRunnable(bin)) continue;
    try {
      await execFileAsync(bin, ["version"], {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 256 * 1024,
      });
      return bin;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === "ENOENT") continue;
      // Binary exists even if `version` exited non-zero.
      return bin;
    }
  }
  return undefined;
}

export async function listTailscaleOnlinePeers(
  timeoutMs: number = 2_500,
): Promise<readonly TailscalePeerCandidate[]> {
  for (const bin of candidateTailscalePaths()) {
    if (!isCandidateRunnable(bin)) continue;
    try {
      const { stdout } = await execFileAsync(bin, ["status", "--json"], {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      });
      if (typeof stdout === "string" && stdout.trim().length > 0) {
        return parseTailscaleStatusJson(stdout);
      }
      return [];
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === "ENOENT") continue;
      return [];
    }
  }
  return [];
}

export async function getTailscaleStatus(
  timeoutMs: number = 2_500,
): Promise<WebuiLanMeshTailscaleStatus> {
  const install = tailscaleInstallInfo();
  for (const bin of candidateTailscalePaths()) {
    if (!isCandidateRunnable(bin)) continue;
    try {
      const { stdout } = await execFileAsync(bin, ["status", "--json"], {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      });
      if (typeof stdout === "string" && stdout.trim().length > 0) {
        return parseTailscaleStatusOverview(stdout);
      }
      return {
        installed: true,
        running: false,
        state: "stopped",
        onlinePeerCount: 0,
        ...install,
      };
    } catch (error) {
      const err = error as NodeJS.ErrnoException & {
        readonly stdout?: string;
        readonly stderr?: string;
      };
      if (err?.code === "ENOENT") continue;
      if (typeof err?.stdout === "string" && err.stdout.trim().startsWith("{")) {
        return parseTailscaleStatusOverview(err.stdout);
      }
      const stderrText = typeof err?.stderr === "string" ? err.stderr.trim() : "";
      const authUrl = extractTailscaleAuthUrl(stderrText);
      const state: LanMeshTailscaleBackendState =
        authUrl || /logged out|needs\s*login/iu.test(stderrText)
          ? "needs_login"
          : "stopped";
      return {
        installed: true,
        running: false,
        state,
        onlinePeerCount: 0,
        ...(authUrl ? { authUrl } : {}),
        ...(stderrText ? { detail: stderrText.slice(0, 240) } : {}),
        ...install,
      };
    }
  }
  return {
    installed: false,
    running: false,
    state: "not_installed",
    onlinePeerCount: 0,
    ...install,
  };
}

export async function runTailscaleSetup(
  action: WebuiLanMeshTailscaleActionRequest,
  options?: { readonly defaultHostname?: string },
): Promise<{
  readonly result: WebuiLanMeshTailscaleSetupResult;
  readonly status: WebuiLanMeshTailscaleStatus;
}> {
  if (action.kind === "install") {
    const before = await getTailscaleStatus();
    if (before.installed) {
      return {
        result: {
          ok: true,
          kind: "install",
          message: before.running
            ? `Tailscale 已安装并在线 (${before.selfIp ?? "100.x"})`
            : "已检测到本机 Tailscale 客户端，可以直接登录",
        },
        status: before,
      };
    }

    if (process.platform === "win32") {
      try {
        await execFileAsync(
          "winget",
          [
            "install",
            "--id",
            "Tailscale.Tailscale",
            "--exact",
            "--accept-package-agreements",
            "--accept-source-agreements",
          ],
          { timeout: 120_000, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
        );
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        const afterErr = await getTailscaleStatus();
        if (!afterErr.installed) {
          const msg =
            err?.code === "ENOENT"
              ? "未找到 winget，请点击下方官网链接下载安装 Tailscale"
              : "自动安装未完成（可能需要确认 Windows UAC 弹窗），也可通过官网链接手动安装";
          return {
            result: { ok: false, kind: "install", message: msg },
            status: afterErr,
          };
        }
      }
      const after = await getTailscaleStatus();
      return {
        result: {
          ok: after.installed,
          kind: "install",
          message: after.installed
            ? "Tailscale 安装完成，请点击「一键登录」加入跨网组网"
            : "安装命令已执行，若刚完成安装请点「刷新」重新检测",
        },
        status: after,
      };
    }

    if (process.platform === "darwin") {
      try {
        await execFileAsync("brew", ["install", "--cask", "tailscale"], {
          timeout: 120_000,
          maxBuffer: 2 * 1024 * 1024,
        });
      } catch (error) {
        const err = error as NodeJS.ErrnoException;
        const afterErr = await getTailscaleStatus();
        if (!afterErr.installed) {
          const msg =
            err?.code === "ENOENT"
              ? "未找到 Homebrew，请点击下方官网链接下载安装 Tailscale"
              : "Homebrew 安装 Tailscale 失败，请改用官网安装包";
          return {
            result: { ok: false, kind: "install", message: msg },
            status: afterErr,
          };
        }
      }
      const after = await getTailscaleStatus();
      return {
        result: {
          ok: after.installed,
          kind: "install",
          message: after.installed
            ? "Tailscale 安装完成，请启动应用并点击「一键登录」"
            : "安装完成，请先从应用程序打开 Tailscale 后再点「刷新」",
        },
        status: after,
      };
    }

    return {
      result: {
        ok: false,
        kind: "install",
        message: `当前系统暂不支持静默安装，请在终端运行：${before.installCommandHint}`,
      },
      status: before,
    };
  }

  // action.kind === "login"
  const before = await getTailscaleStatus();
  if (before.running) {
    return {
      result: {
        ok: true,
        kind: "login",
        message: `已接入 Tailscale 跨网组网 (${before.selfIp ?? "在线"})`,
      },
      status: before,
    };
  }

  const bin = await resolveTailscaleBinary();
  if (!bin) {
    const status = await getTailscaleStatus();
    return {
      result: {
        ok: false,
        kind: "login",
        message: "未检测到 Tailscale 客户端，请先点击「一键安装」",
      },
      status,
    };
  }

  const trimmedKey = action.authKey?.trim();
  if (trimmedKey && !isValidTailscaleAuthKey(trimmedKey)) {
    const status = await getTailscaleStatus();
    return {
      result: {
        ok: false,
        kind: "login",
        message: "Auth Key 格式无效（示例：tskey-auth-...）",
      },
      status,
    };
  }

  const args: string[] = ["up"];
  if (trimmedKey) {
    args.push(`--authkey=${trimmedKey}`);
  } else {
    args.push("--timeout=8s");
  }
  if (action.hostname?.trim()) {
    const safeHost = sanitizeTailscaleHostname(action.hostname);
    if (safeHost) {
      args.push(`--hostname=${safeHost}`);
    }
  }

  let combinedOutput = "";
  let cliErrorDetail = "";
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: trimmedKey ? 25_000 : 12_000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    combinedOutput = `${stdout ?? ""}\n${stderr ?? ""}`;
  } catch (error) {
    const err = error as NodeJS.ErrnoException & {
      readonly stdout?: string;
      readonly stderr?: string;
    };
    combinedOutput = `${err?.stdout ?? ""}\n${err?.stderr ?? ""}`;
    // Never leak authKey into error detail.
    cliErrorDetail = redactTailscaleSecrets(err?.stderr || err?.message || "", trimmedKey)
      .trim()
      .slice(0, 180);
  }

  const status = await getTailscaleStatus();
  const authUrl = extractTailscaleAuthUrl(combinedOutput) ?? status.authUrl;

  if (status.running) {
    return {
      result: {
        ok: true,
        kind: "login",
        message: `已接入 Tailscale 跨网组网 (${status.selfIp ?? "在线"})`,
      },
      status,
    };
  }
  if (authUrl) {
    return {
      result: {
        ok: true,
        kind: "login",
        authUrl,
        message: "已生成 Tailscale 登录链接，请在浏览器完成授权后点击刷新",
      },
      status: { ...status, authUrl },
    };
  }
  return {
    result: {
      ok: false,
      kind: "login",
      message: cliErrorDetail
        ? `Tailscale 登录未完成：${cliErrorDetail}`
        : "Tailscale 登录未完成，请确认 Tailscale 服务已启动后重试",
    },
    status,
  };
}
