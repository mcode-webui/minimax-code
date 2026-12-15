import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

import { EXTENSION_DEV_SESSION_SEGMENT } from "@mavis/permission";

import { diagnostic } from "./extension-errors.js";
import type { ExtensionDiagnostic } from "@mavis/shared/plugin-extension";

export const EXTENSION_PLUGIN_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;
export const EXTENSION_MODULE_SUFFIX = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/u;
export const EXTENSION_TEST_FILE = /(?:^|\/)hooks\/(?:.+\/)?[^/]+\.test\.(?:tsx|ts|jsx|js|mts|mjs|cts|cjs)$/u;
export const EXTENSION_SOURCE_FILE = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/u;

const MAX_PACKAGE_FILES = 256;
const MAX_PACKAGE_FILE_BYTES = 512 * 1024;
const MAX_PACKAGE_TOTAL_BYTES = 4 * 1024 * 1024;
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules", "dist"]);
const EXCLUDED_IMPORT_PREFIXES = [".minimax-plugin/", "node_modules/", "dist/"];

export interface PackageFile {
  readonly path: string;
  readonly size: number;
}

export interface PackageSnapshot {
  readonly root: string;
  readonly digest: string;
  readonly files: readonly PackageFile[];
  readonly contents: ReadonlyMap<string, string>;
}

export interface PackageValidation {
  readonly ok: boolean;
  readonly title: string;
  readonly digest: string;
  readonly entry: string;
  readonly root: string;
  readonly snapshot?: PackageSnapshot;
  readonly errors: readonly ExtensionDiagnostic[];
  readonly warnings: readonly ExtensionDiagnostic[];
  readonly declaredCalls?: readonly ExtensionDeclaredCall[];
}

export interface ExtensionDeclaredCall {
  readonly domain: string;
  readonly method: string;
  readonly server?: string;
  readonly tool?: string;
}

export function assertPluginId(pluginId: string): void {
  if (!EXTENSION_PLUGIN_ID.test(pluginId)) {
    throw Object.assign(
      new Error("pluginId must be a plugin name like sprint-board"),
      { code: "SOURCE_PATH_INVALID" },
    );
  }
}

export function assertSession(sessionId: string): void {
  if (
    !sessionId ||
    !EXTENSION_DEV_SESSION_SEGMENT.test(sessionId) ||
    sessionId === "." ||
    sessionId === ".."
  ) {
    throw Object.assign(new Error("session id must be a plain conversation id"), {
      code: "SOURCE_PATH_INVALID",
    });
  }
}

export function isExcludedImportPath(relativePath: string): boolean {
  const normalized = relativePath.split(path.sep).join("/");
  if (normalized === "tsconfig.json") return true;
  return EXCLUDED_IMPORT_PREFIXES.some(
    (prefix) => normalized === prefix.replace(/\/$/u, "") || normalized.startsWith(prefix),
  );
}

/**
 * Reads a package once into a bounded in-memory snapshot. Symlinks, oversized
 * files and oversized trees are refused instead of followed: an extension
 * package is plain source under one directory.
 */
export async function snapshotExtensionPackage(
  sourceDir: string,
): Promise<
  | { readonly ok: true; readonly snapshot: PackageSnapshot }
  | { readonly ok: false; readonly diagnostic: ExtensionDiagnostic }
> {
  let root: string;
  try {
    const info = await stat(sourceDir);
    if (!info.isDirectory()) {
      return {
        ok: false,
        diagnostic: diagnostic("PACKAGE_NOT_FOUND", `${sourceDir} is not a directory.`),
      };
    }
    root = await realpath(sourceDir);
  } catch {
    return {
      ok: false,
      diagnostic: diagnostic(
        "PACKAGE_NOT_FOUND",
        `${sourceDir} does not exist; run init first.`,
        { file: ".minimax-plugin/plugin.json" },
      ),
    };
  }
  const files: PackageFile[] = [];
  const contents = new Map<string, string>();
  let totalBytes = 0;
  let failure: ExtensionDiagnostic | undefined;

  const visit = async (directory: string, relativeDirectory: string): Promise<void> => {
    if (failure) return;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      failure = diagnostic(
        "EXTENSION_PACKAGE_INVALID",
        `Cannot read package directory: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (failure) return;
      if (SKIPPED_DIRECTORIES.has(entry.name)) continue;
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        failure = diagnostic(
          "EXTENSION_PACKAGE_INVALID",
          `Symlinks are not allowed in extension packages: ${relative}.`,
          { file: relative },
        );
        return;
      }
      if (entry.isDirectory()) {
        await visit(absolute, relative);
        continue;
      }
      if (!entry.isFile()) continue;
      if (files.length >= MAX_PACKAGE_FILES) {
        failure = diagnostic(
          "EXTENSION_PACKAGE_INVALID",
          `Extension packages may contain at most ${MAX_PACKAGE_FILES} files.`,
        );
        return;
      }
      let raw: Buffer;
      try {
        raw = await readFile(absolute);
      } catch (error) {
        failure = diagnostic(
          "EXTENSION_PACKAGE_INVALID",
          `Cannot read ${relative}: ${error instanceof Error ? error.message : String(error)}`,
          { file: relative },
        );
        return;
      }
      if (raw.byteLength > MAX_PACKAGE_FILE_BYTES) {
        failure = diagnostic(
          "EXTENSION_PACKAGE_INVALID",
          `${relative} is larger than ${MAX_PACKAGE_FILE_BYTES} bytes.`,
          { file: relative },
        );
        return;
      }
      totalBytes += raw.byteLength;
      if (totalBytes > MAX_PACKAGE_TOTAL_BYTES) {
        failure = diagnostic(
          "EXTENSION_PACKAGE_INVALID",
          `Extension packages may contain at most ${MAX_PACKAGE_TOTAL_BYTES} bytes of source.`,
        );
        return;
      }
      files.push({ path: relative, size: raw.byteLength });
      if (EXTENSION_SOURCE_FILE.test(relative) || relative.endsWith(".json")) {
        contents.set(relative, raw.toString("utf8"));
      }
    }
  };

  await visit(root, "");
  if (failure) return { ok: false, diagnostic: failure };
  const hash = createHash("sha256");
  for (const file of files) {
    hash.update(file.path);
    hash.update("\0");
    const bytes = await readFile(path.join(root, ...file.path.split("/")));
    hash.update(bytes);
    hash.update("\0");
  }
  return {
    ok: true,
    snapshot: { root, digest: hash.digest("hex"), files, contents },
  };
}

const JSX_PRAGMA = /^\s*(?:\/\/|\/\*+|\*)\s*@(?:jsx|jsxImportSource|jsxRuntime)\b/mu;

export async function validateExtensionPackage(
  pluginId: string,
  sourceDir: string,
): Promise<PackageValidation> {
  const snapshotResult = await snapshotExtensionPackage(sourceDir);
  if (!snapshotResult.ok) {
    return {
      ok: false,
      title: pluginId,
      digest: "",
      entry: "",
      root: sourceDir,
      errors: [snapshotResult.diagnostic],
      warnings: [],
    };
  }
  const snapshot = snapshotResult.snapshot;
  const errors: ExtensionDiagnostic[] = [];
  const warnings: ExtensionDiagnostic[] = [];
  const fail = (): PackageValidation => ({
    ok: false,
    title: pluginId,
    digest: snapshot.digest,
    entry: "",
    root: snapshot.root,
    snapshot,
    errors,
    warnings,
  });
  const manifestPaths = [
    ".minimax-plugin/plugin.json",
    ".claude-plugin/plugin.json",
    ".codex-plugin/plugin.json",
  ] as const;
  const manifestPath = manifestPaths.find((candidate) =>
    snapshot.contents.has(candidate),
  );
  const manifestText = manifestPath
    ? snapshot.contents.get(manifestPath)
    : undefined;
  if (!manifestText || !manifestPath) {
    errors.push(
      diagnostic(
        "EXTENSION_PACKAGE_INVALID",
        "Missing or unreadable .minimax-plugin/plugin.json (or a compatible plugin manifest).",
        { file: ".minimax-plugin/plugin.json" },
      ),
    );
    return fail();
  }
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(manifestText) as Record<string, unknown>;
  } catch {
    errors.push(
      diagnostic(
        "EXTENSION_PACKAGE_INVALID",
        `Missing or unreadable ${manifestPath}.`,
        { file: manifestPath },
      ),
    );
    return fail();
  }
  if (manifest.name !== pluginId) {
    errors.push(
      diagnostic(
        "EXTENSION_NAME_MISMATCH",
        `${manifestPath} name must be ${pluginId}.`,
        { file: manifestPath },
      ),
    );
  }
  const title =
    typeof manifest.title === "string" && manifest.title.trim()
      ? manifest.title.trim()
      : typeof manifest.displayName === "string" && manifest.displayName.trim()
        ? manifest.displayName.trim()
      : pluginId;

  const hooksText = snapshot.contents.get("hooks/hooks.json");
  let modules: unknown;
  let hooksDocument: Record<string, unknown> = {};
  if (!hooksText) {
    errors.push(
      diagnostic("HOOK_MODULES_INVALID", "Missing or unreadable hooks/hooks.json.", {
        file: "hooks/hooks.json",
      }),
    );
    return fail();
  }
  try {
    const parsedHooks = JSON.parse(hooksText) as unknown;
    hooksDocument =
      parsedHooks && typeof parsedHooks === "object" && !Array.isArray(parsedHooks)
        ? (parsedHooks as Record<string, unknown>)
        : {};
    modules = hooksDocument.modules;
  } catch {
    errors.push(
      diagnostic("HOOK_MODULES_INVALID", "Missing or unreadable hooks/hooks.json.", {
        file: "hooks/hooks.json",
      }),
    );
    return fail();
  }
  if (
    !Array.isArray(modules) ||
    modules.length !== 1 ||
    typeof modules[0] !== "string" ||
    !EXTENSION_MODULE_SUFFIX.test(modules[0]) ||
    path.isAbsolute(modules[0]) ||
    modules[0].split(/[\\/]/u).includes("..")
  ) {
    errors.push(
      diagnostic(
        "HOOK_MODULES_INVALID",
        "hooks.json modules must list one relative module path.",
        { file: "hooks/hooks.json" },
      ),
    );
    return fail();
  }
  const normalized = path.posix.normalize(path.posix.join("hooks", modules[0] as string));
  if (!normalized.startsWith("hooks/") || normalized === "hooks/") {
    errors.push(
      diagnostic("HOOK_MODULES_INVALID", "The hook module must stay under hooks/.", {
        file: "hooks/hooks.json",
      }),
    );
    return fail();
  }
  if (!snapshot.contents.has(normalized) && !snapshot.files.some((file) => file.path === normalized)) {
    errors.push(
      diagnostic("HOOK_MODULES_INVALID", `${modules[0] as string} does not exist.`, {
        file: `hooks/${String(modules[0])}`,
      }),
    );
    return fail();
  }
  for (const file of snapshot.files) {
    if (!EXTENSION_SOURCE_FILE.test(file.path)) continue;
    const source = snapshot.contents.get(file.path) ?? "";
    const head = source.slice(0, 4_096);
    if (JSX_PRAGMA.test(head)) {
      errors.push(
        diagnostic(
          "EXTENSION_IMPORT_FORBIDDEN",
          `${file.path} declares a JSX pragma; the host controls the JSX runtime.`,
          {
            file: file.path,
            fix: "Remove @jsx / @jsxImportSource / @jsxRuntime comments; import elements from @minimax/mcode-plugin-extension/ui and use the automatic runtime.",
          },
        ),
      );
    }
  }

  let text: string | undefined;
  try {
    text = await readFile(path.join(snapshot.root, ...normalized.split("/")), "utf8");
  } catch {
    text = snapshot.contents.get(normalized);
  }
  if (text === undefined) {
    errors.push(
      diagnostic("HOOK_MODULES_INVALID", `${modules[0] as string} does not exist.`, {
        file: `hooks/${String(modules[0])}`,
      }),
    );
    return fail();
  }
  const declaredCalls: ExtensionDeclaredCall[] = [];
  for (const candidate of [manifest.calls, hooksDocument.calls]) {
    if (candidate === undefined) continue;
    const parsed = parseDeclaredCalls(candidate);
    if (!parsed) {
      errors.push(
        diagnostic(
          "EXTENSION_CALLS_INVALID",
          "calls must list host calls as 'domain.method', 'domain.method:<server>' or objects { domain, method, server?, tool? }.",
          { file: manifestPath },
        ),
      );
      continue;
    }
    for (const call of parsed) {
      if (
        !declaredCalls.some(
          (existing) =>
            existing.domain === call.domain &&
            existing.method === call.method &&
            existing.server === call.server &&
            existing.tool === call.tool,
        )
      ) {
        declaredCalls.push(call);
      }
    }
  }
  return {
    ok: errors.length === 0,
    title,
    digest: snapshot.digest,
    entry: normalized,
    root: snapshot.root,
    snapshot,
    errors,
    warnings,
    ...((manifest.calls !== undefined || hooksDocument.calls !== undefined)
      ? { declaredCalls }
      : {}),
  };
}

const HOST_CALL_IDENTIFIER = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/u;

function parseDeclaredCalls(value: unknown): ExtensionDeclaredCall[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const calls: ExtensionDeclaredCall[] = [];
  for (const entry of value) {
    if (typeof entry === "string") {
      const [qualified, ...rest] = entry.split(":");
      const serverPart = rest.length > 0 ? rest.join(":") : undefined;
      if (!qualified || !HOST_CALL_IDENTIFIER.test(qualified)) return undefined;
      const dot = qualified.indexOf(".");
      const domain = qualified.slice(0, dot);
      const method = qualified.slice(dot + 1);
      if (serverPart !== undefined && serverPart.trim() === "") return undefined;
      let server: string | undefined;
      let tool: string | undefined;
      if (serverPart !== undefined) {
        const slash = serverPart.indexOf("/");
        if (slash >= 0) {
          server = serverPart.slice(0, slash);
          tool = serverPart.slice(slash + 1);
          if (!server || !tool) return undefined;
        } else {
          server = serverPart;
        }
      }
      calls.push({
        domain,
        method,
        ...(server === undefined ? {} : { server }),
        ...(tool === undefined ? {} : { tool }),
      });
      continue;
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return undefined;
    const record = entry as Record<string, unknown>;
    const domain = typeof record.domain === "string" ? record.domain.trim() : "";
    const method = typeof record.method === "string" ? record.method.trim() : "";
    if (!domain || !method) return undefined;
    if (
      (record.server !== undefined && typeof record.server !== "string") ||
      (record.tool !== undefined && typeof record.tool !== "string")
    ) {
      return undefined;
    }
    calls.push({
      domain,
      method,
      ...(typeof record.server === "string" && record.server
        ? { server: record.server }
        : {}),
      ...(typeof record.tool === "string" && record.tool
        ? { tool: record.tool }
        : {}),
    });
  }
  return calls;
}
