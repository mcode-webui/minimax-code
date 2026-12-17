// OS external opening for workspace files.
//
// The browser preview stays the default (and the fallback): this module only
// hands one regular file that is really inside the workspace root to the OS
// default application. Attempts are audited as dispatched, refused or fallen
// back; process startup never proves that an application opened the file.
//
// Security boundary:
//   * `workspaceDir` must be an absolute, existing directory;
//   * the requested path (absolute or relative) must resolve lexically inside
//     it, and its realpath must also resolve inside the workspace realpath, so
//     `..` traversal and symlinks pointing outside are both refused;
//   * only an existing regular file is opened; directories, devices and
//     missing paths are refused with their own code.
import { spawn } from "node:child_process";
import { appendFile, mkdir, realpath, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

import type {
  WebuiOpenExternalResult,
} from "../shared/contracts/workspace.js";

export interface OpenExternalAuditEntry {
  readonly at: string;
  readonly workspaceDir: string;
  readonly requestedPath: string;
  readonly resolvedPath?: string;
  readonly outcome: "dispatch_pending" | "dispatched" | "browser_fallback" | "denied" | "failed";
  readonly code?: string;
  readonly reason?: string;
}

export type OpenExternalAuditSink = (
  entry: OpenExternalAuditEntry,
) => void | Promise<void>;

export interface WorkspaceFileOpenOptions {
  readonly workspaceDir: string;
  readonly path: string;
  readonly opener?: (target: string) => Promise<void>;
  readonly canOpenExternally?: () => boolean;
  readonly audit: OpenExternalAuditSink;
  readonly platform?: NodeJS.Platform;
  readonly now?: () => Date;
}

function isInside(root: string, target: string): boolean {
  return target === root || target.startsWith(root.endsWith(sep) ? root : root + sep);
}

function isMissingOpenerError(error: unknown): boolean {
  const code =
    error && typeof error === "object"
      ? (error as { readonly code?: unknown }).code
      : undefined;
  return code === "ENOENT" || code === "EACCES" || code === "ENOTDIR";
}

/**
 * Whether this host has a desktop session that can accept an OS open request.
 * A headless Linux server, or an operator who explicitly disabled the OS seam,
 * receives the browser fallback answer instead.
 */
export function defaultCanOpenExternally(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (env.WEBUI_DISABLE_OS_OPEN === "1") return false;
  if (platform === "darwin" || platform === "win32") return true;
  if (platform === "linux") {
    return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
  }
  return false;
}

export function openPathWithSystem(
  target: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  const [command, args]: [string, string[]] =
    platform === "darwin"
      ? ["open", [target]]
      : platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", target]]
        : ["xdg-open", [target]];
  return new Promise((resolveOpen, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolveOpen();
    });
  });
}

/** Persist audit entries as JSON Lines under `<dataDir>/audit/open-external.jsonl`. */
export function createFileOpenAuditSink(dataDir: string): OpenExternalAuditSink {
  const file = join(dataDir, "audit", "open-external.jsonl");
  return async (entry) => {
    await mkdir(dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(entry)}\n`, "utf8");
  };
}

/**
 * Open one workspace file with the OS default application, honoring the path
 * containment boundary and the browser fallback.
 */
export async function openWorkspaceFileExternally(
  options: WorkspaceFileOpenOptions,
): Promise<WebuiOpenExternalResult> {
  const now = options.now ?? (() => new Date());
  const audit = async (entry: Omit<OpenExternalAuditEntry, "at">): Promise<boolean> => {
    try {
      await options.audit({ at: now().toISOString(), ...entry });
      return true;
    } catch {
      return false;
    }
  };
  const auditFailed = (dispatched: boolean): WebuiOpenExternalResult => ({
    ok: false,
    code: "AUDIT_FAILED",
    message: dispatched
      ? "The opener was started, but its outcome could not be audited."
      : "The request could not be audited; the file was not dispatched.",
    dispatched,
  });
  const refused = async (
    code: Extract<WebuiOpenExternalResult, { ok: false }>["code"],
    message: string,
  ): Promise<WebuiOpenExternalResult> => {
    const audited = await audit({
      workspaceDir: options.workspaceDir,
      requestedPath: options.path,
      outcome: "denied",
      code,
      reason: message,
    });
    return audited ? { ok: false, code, message } : auditFailed(false);
  };

  const workspaceDir = typeof options.workspaceDir === "string" ? options.workspaceDir.trim() : "";
  const requestedPath = typeof options.path === "string" ? options.path.trim() : "";
  if (!workspaceDir || !requestedPath || requestedPath.includes("\u0000")) {
    return await refused("INVALID_PATH", "The workspace folder and file path must be non-empty.");
  }
  if (!isAbsolute(workspaceDir)) {
    return await refused("INVALID_PATH", "The workspace folder must be an absolute path.");
  }
  const root = resolve(workspaceDir);
  const lexicalTarget = isAbsolute(requestedPath)
    ? resolve(requestedPath)
    : resolve(root, requestedPath);
  if (!isInside(root, lexicalTarget)) {
    return await refused(
      "OUT_OF_WORKSPACE",
      "That path is outside this conversation's workspace, so it was not opened.",
    );
  }
  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    return await refused("NOT_FOUND", "The workspace folder no longer exists.");
  }
  let realTarget: string;
  try {
    realTarget = await realpath(lexicalTarget);
  } catch {
    return await refused("NOT_FOUND", "That file no longer exists.");
  }
  if (!isInside(realRoot, realTarget)) {
    return await refused(
      "OUT_OF_WORKSPACE",
      "That path resolves outside this conversation's workspace, so it was not opened.",
    );
  }
  let details;
  try {
    details = await stat(realTarget);
  } catch {
    return await refused("NOT_FOUND", "That file no longer exists.");
  }
  if (!details.isFile()) {
    return await refused("NOT_A_FILE", "Only a regular file can be opened externally.");
  }

  const canOpen = options.canOpenExternally ?? (() => defaultCanOpenExternally());
  if (!canOpen()) {
    const reason = "No OS desktop session is available; using the browser preview instead.";
    if (
      !(await audit({
        workspaceDir,
        requestedPath,
        resolvedPath: realTarget,
        outcome: "browser_fallback",
        reason,
      }))
    ) {
      return auditFailed(false);
    }
    return {
      ok: true,
      status: "browser_fallback",
      fallback: "browser",
      path: requestedPath,
      resolvedPath: realTarget,
      reason,
    };
  }

  const opener =
    options.opener ??
    ((target: string) => openPathWithSystem(target, options.platform ?? process.platform));
  if (
    !(await audit({ workspaceDir, requestedPath, resolvedPath: realTarget, outcome: "dispatch_pending" }))
  ) {
    return auditFailed(false);
  }
  try {
    await opener(realTarget);
  } catch (error) {
    if (isMissingOpenerError(error)) {
      const reason = "The OS opener is not installed; using the browser preview instead.";
      if (
        !(await audit({
          workspaceDir,
          requestedPath,
          resolvedPath: realTarget,
          outcome: "browser_fallback",
          reason,
        }))
      ) {
        return auditFailed(false);
      }
      return {
        ok: true,
        status: "browser_fallback",
        fallback: "browser",
        path: requestedPath,
        resolvedPath: realTarget,
        reason,
      };
    }
    const message =
      error instanceof Error ? error.message : "The OS could not open that file.";
    if (
      !(await audit({
        workspaceDir,
        requestedPath,
        resolvedPath: realTarget,
        outcome: "failed",
        code: "OPEN_FAILED",
        reason: message,
      }))
    ) {
      return auditFailed(false);
    }
    return { ok: false, code: "OPEN_FAILED", message };
  }
  if (
    !(await audit({
      workspaceDir,
      requestedPath,
      resolvedPath: realTarget,
      outcome: "dispatched",
    }))
  ) {
    return auditFailed(true);
  }
  return { ok: true, status: "dispatched", path: requestedPath, resolvedPath: realTarget };
}
