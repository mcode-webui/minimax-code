// Wire contract for the page-side Files bridge (`window.miniapp.files.subscribe`).
//
// The host holds queued file opens per Mini App presentation and replays them
// once the page document subscribes. A document end or run change discards the
// queue; each replacement document announces its own generation.

import {
  MINIAPP_FILE_EXTENSION,
  isMiniAppFileOpen,
  miniAppFileExtension,
  type MiniAppFileHandler,
  type MiniAppFileOpen,
} from "@mavis/shared/miniapp-surface";

export const WEBUI_MINIAPP_BRIDGE_FILES_REQUEST = "mcode:miniapp:files-request" as const;
export const WEBUI_MINIAPP_BRIDGE_FILES_RESULT = "mcode:miniapp:files-result" as const;
export const WEBUI_MINIAPP_BRIDGE_FILES_EVENT = "mcode:miniapp:files-event" as const;

export type WebuiMiniAppFilesRequest =
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_FILES_REQUEST; readonly method: "document-start"; readonly documentId: string }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_FILES_REQUEST; readonly requestId: string; readonly method: "subscribe"; readonly subscriptionId: string }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_FILES_REQUEST; readonly requestId: string; readonly method: "unsubscribe"; readonly subscriptionId: string };

export type WebuiMiniAppFilesReplyResult =
  | { readonly success: true }
  | { readonly success: false; readonly code: string };

export interface WebuiMiniAppFilesReply {
  readonly type: typeof WEBUI_MINIAPP_BRIDGE_FILES_RESULT;
  readonly requestId: string;
  readonly result: WebuiMiniAppFilesReplyResult;
}

export interface WebuiMiniAppFilesEvent {
  readonly type: typeof WEBUI_MINIAPP_BRIDGE_FILES_EVENT;
  readonly open: MiniAppFileOpen;
}

export function webuiMiniAppFilesRequest(data: unknown): WebuiMiniAppFilesRequest | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  const record = data as Record<string, unknown>;
  if (record.type !== WEBUI_MINIAPP_BRIDGE_FILES_REQUEST) return undefined;
  if (record.method === "document-start") {
    return typeof record.documentId === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(record.documentId)
      ? { type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST, method: "document-start", documentId: record.documentId }
      : undefined;
  }
  const requestId = record.requestId;
  const subscriptionId = record.subscriptionId;
  if (typeof requestId !== "string" || !requestId) return undefined;
  if (typeof subscriptionId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(subscriptionId)) {
    return undefined;
  }
  if (record.method === "subscribe" || record.method === "unsubscribe") {
    return {
      type: WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
      requestId,
      method: record.method,
      subscriptionId,
    };
  }
  return undefined;
}

export { isMiniAppFileOpen, miniAppFileExtension, MINIAPP_FILE_EXTENSION };
export type { MiniAppFileHandler, MiniAppFileOpen };

function isAbsoluteFilePath(value: string): boolean {
  return value.startsWith("/") || /^(?:[a-zA-Z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/u.test(value);
}

function cleanRelativeSegments(value: string): readonly string[] | null {
  if (
    !value ||
    value.length > 4096 ||
    value.startsWith("/") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    return null;
  }
  const segments = value.split("/").filter((segment) => segment.length > 0);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
    return null;
  }
  return segments;
}

/**
 * Resolves a workspace file selected in the WebUI to the file open a declared
 * `fileHandlers` entry receives. Paths must stay inside the workspace and carry
 * an extension the handler declares; anything else is refused rather than repaired.
 */
export function webuiMiniAppResolveWorkspaceFileOpen(input: {
  readonly workspaceDir: string;
  readonly path: string;
  readonly resolvedPath?: string;
  readonly handler: MiniAppFileHandler;
}): MiniAppFileOpen | null {
  const { workspaceDir, path, resolvedPath, handler } = input;
  if (!handler.id || !handler.path) return null;
  if (!isAbsoluteFilePath(workspaceDir)) return null;
  if (workspaceDir.includes("\\") || /[\u0000-\u001f\u007f]/u.test(workspaceDir)) return null;
  const segments = cleanRelativeSegments(path);
  if (!segments) return null;
  const base = workspaceDir.replace(/\/+$/u, "");
  if (!base) return null;
  const joined = `${base}/${segments.join("/")}`;
  let absolute = joined;
  if (resolvedPath !== undefined) {
    if (
      !isAbsoluteFilePath(resolvedPath) ||
      resolvedPath.includes("\\") ||
      /[\u0000-\u001f\u007f]/u.test(resolvedPath)
    ) return null;
    if (resolvedPath !== base && !resolvedPath.startsWith(`${base}/`)) return null;
    if (!resolvedPath.startsWith(`${base}/`)) return null;
    if (
      resolvedPath
        .slice(base.length + 1)
        .split("/")
        .some((segment) => segment === "." || segment === ".." || segment.length === 0)
    ) {
      return null;
    }
    absolute = resolvedPath;
  }
  const name = segments[segments.length - 1]!;
  const extension = miniAppFileExtension(name);
  if (!extension || !handler.extensions.includes(extension)) return null;
  const resolvedName = absolute.split("/").pop() ?? name;
  const resolvedExtension = miniAppFileExtension(resolvedName);
  if (!resolvedExtension || !handler.extensions.includes(resolvedExtension)) return null;
  return {
    handlerId: handler.id,
    files: [{ path: absolute, name: resolvedName, extension: resolvedExtension }],
  };
}
