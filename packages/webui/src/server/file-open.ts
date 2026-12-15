// OS external opening for workspace files.
//
// The browser preview stays the default (and the fallback): this module only
// hands one regular file that is really inside the workspace root to the OS
// default application. Every attempt — opened, refused or fallen back — is
// written through the audit sink so an operator can see what was opened and
// what was refused.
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
  readonly outcome: "opened" | "browser_fallback" | "denied" | "failed";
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
  readonly audit?: OpenExternalAuditSink;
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
    try {
      await mkdir(dirname(file), { recursive: true });
      await appendFile(file, `${JSON.stringify(entry)}\n`, "utf8");
    } catch {
      // An audit write failure must not turn a completed open or a clear
      // refusal into a different answer to the person.
    }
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
  const audit = async (entry: Omit<OpenExternalAuditEntry, "at">): Promise<void> => {
    try {
      await options.audit?.({ at: now().toISOString(), ...entry });
    } catch {
      // See `createFileOpenAuditSink`: auditing never changes the outcome.
    }
  };
  const refused = async (
    code: Extract<WebuiOpenExternalResult, { ok: false }>["code"],
    message: string,
  ): Promise<WebuiOpenExternalResult> => {
    await audit({
      workspaceDir: options.workspaceDir,
      requestedPath: options.path,
      outcome: "denied",
      code,
      reason: message,
    });
    return { ok: false, code, message };
  };

  const workspaceDir = typeof options.workspaceDir === "string" ? options.workspaceDir.trim() : "";
  const requestedPath = typeof options.path === "string" ? options.path.trim() : "";
  if (!workspaceDir || !requestedPath || requestedPath.includes("\u0000")) {
    return refused("INVALID_PATH", "The workspace folder and file path must be non-empty.");
  }
  if (!isAbsolute(workspaceDir)) {
    return refused("INVALID_PATH", "The workspace folder must be an absolute path.");
  }
  const root = resolve(workspaceDir);
  const lexicalTarget = isAbsolute(requestedPath)
    ? resolve(requestedPath)
    : resolve(root, requestedPath);
  if (!isInside(root, lexicalTarget)) {
    return refused(
      "OUT_OF_WORKSPACE",
      "That path is outside this conversation's workspace, so it was not opened.",
    );
  }
  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    return refused("NOT_FOUND", "The workspace folder no longer exists.");
  }
  let realTarget: string;
  try {
    realTarget = await realpath(lexicalTarget);
  } catch {
    return refused("NOT_FOUND", "That file no longer exists.");
  }
  if (!isInside(realRoot, realTarget)) {
    return refused(
      "OUT_OF_WORKSPACE",
      "That path resolves outside this conversation's workspace, so it was not opened.",
    );
  }
  try {
    const details = await stat(realTarget);
    if (!details.isFile()) {
      return refused("NOT_A_FILE", "Only a regular file can be opened externally.");
    }
  } catch {
    return refused("NOT_FOUND", "That file no longer exists.");
  }

  const canOpen = options.canOpenExternally ?? (() => defaultCanOpenExternally());
  if (!canOpen()) {
    const reason = "No OS desktop session is available; using the browser preview instead.";
    await audit({
      workspaceDir,
      requestedPath,
      resolvedPath: realTarget,
      outcome: "browser_fallback",
      reason,
    });
    return {
      ok: true,
      opened: false,
      fallback: "browser",
      path: requestedPath,
      resolvedPath: realTarget,
      reason,
    };
  }

  const opener =
    options.opener ??
    ((target: string) => openPathWithSystem(target, options.platform ?? process.platform));
  try {
    await opener(realTarget);
  } catch (error) {
    if (isMissingOpenerError(error)) {
      const reason = "The OS opener is not installed; using the browser preview instead.";
      await audit({
        workspaceDir,
        requestedPath,
        resolvedPath: realTarget,
        outcome: "browser_fallback",
        reason,
      });
      return {
        ok: true,
        opened: false,
        fallback: "browser",
        path: requestedPath,
        resolvedPath: realTarget,
        reason,
      };
    }
    const message =
      error instanceof Error ? error.message : "The OS could not open that file.";
    await audit({
      workspaceDir,
      requestedPath,
      resolvedPath: realTarget,
      outcome: "failed",
      code: "OPEN_FAILED",
      reason: message,
    });
    return { ok: false, code: "OPEN_FAILED", message };
  }
  await audit({
    workspaceDir,
    requestedPath,
    resolvedPath: realTarget,
    outcome: "opened",
  });
  return { ok: true, opened: true, path: requestedPath, resolvedPath: realTarget };
}
