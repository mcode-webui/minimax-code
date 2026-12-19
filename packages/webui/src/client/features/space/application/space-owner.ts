// Framework-free owner for the Space (资料空间) page.
//
// The page lists and mutates drive nodes through the WebUI `space` operation,
// while preview text and upload bodies cross the loopback HTTP routes. Keeping
// the state machine here means every failure branch (signed out, forbidden,
// too large, conflict, stale delete preview) is testable without a DOM.
import type {
  WebuiSpaceAffected,
  WebuiSpaceNode,
  WebuiSpaceQuota,
  WebuiSpaceResponse,
} from "../../../../shared/contracts/space.js";
import { WEBUI_SPACE_MAX_UPLOAD_BYTES } from "../../../../shared/contracts/space.js";
import type { SpacePort } from "../contracts/space-port.js";
import {
  webuiSpacePreviewKind,
  webuiSpacePreviewTextLimit,
} from "../projection/space-format.js";

export type WebuiSpaceStatus = "idle" | "loading" | "ready" | "error";
export type WebuiSpaceMode = "folder" | "search" | "favorites";

export interface WebuiSpaceFailure {
  readonly code: string;
  readonly message: string;
}

export interface WebuiSpaceMutation {
  readonly ok: boolean;
  readonly code?: string;
  readonly message?: string;
}

export interface WebuiSpaceUploadEntry {
  readonly id: string;
  readonly name: string;
  readonly status: "uploading" | "done" | "error";
  readonly error?: string;
  readonly code?: string;
  readonly canRetryRename?: boolean;
}

export interface WebuiSpaceUploadInput {
  readonly name: string;
  readonly body: Blob | Uint8Array;
  readonly sizeBytes?: number;
}

export interface WebuiSpacePreviewState {
  readonly item: WebuiSpaceNode;
  readonly kind:
    | "loading"
    | "text"
    | "image"
    | "pdf"
    | "audio"
    | "video"
    | "link"
    | "unsupported"
    | "error";
  readonly src?: string;
  readonly text?: string;
  readonly truncated?: boolean;
  readonly failure?: WebuiSpaceFailure;
}

export interface WebuiSpaceDeleteState {
  readonly item: WebuiSpaceNode;
  readonly confirmToken: string;
  readonly affected?: WebuiSpaceAffected;
}

interface GalleryPage {
  readonly nodeId?: string;
  readonly spacePath?: string;
  readonly offset?: number;
}

interface FileGallery {
  readonly files: readonly WebuiSpaceNode[];
  readonly pending: readonly GalleryPage[];
  readonly visited: ReadonlySet<string>;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly paused?: boolean;
}

export interface WebuiSpaceSnapshot {
  readonly gallery?: FileGallery | undefined;
  readonly status: WebuiSpaceStatus;
  readonly mode: WebuiSpaceMode;
  readonly searchKeyword: string;
  readonly currentFolderId?: string;
  readonly currentPath: string;
  readonly items: readonly WebuiSpaceNode[];
  readonly hasMore: boolean;
  readonly nextOffset: number;
  readonly quota?: WebuiSpaceQuota;
  readonly error?: WebuiSpaceFailure;
  readonly actionError?: WebuiSpaceFailure;
  readonly uploads: readonly WebuiSpaceUploadEntry[];
  readonly preview?: WebuiSpacePreviewState;
  readonly deleteTarget?: WebuiSpaceDeleteState;
}

export interface WebuiSpaceOwner {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WebuiSpaceSnapshot;
  readonly load: (input?: {
    readonly nodeId?: string;
    readonly spacePath?: string;
    readonly favoriteOnly?: boolean;
  }) => Promise<WebuiSpaceMutation>;
  readonly refresh: () => Promise<WebuiSpaceMutation>;
  readonly pauseGallery: () => void;
  readonly loadGallery: () => Promise<void>;
  readonly loadMore: () => Promise<WebuiSpaceMutation>;
  readonly search: (keyword: string) => Promise<WebuiSpaceMutation>;
  readonly openFolder: (item: WebuiSpaceNode) => Promise<WebuiSpaceMutation>;
  readonly goToPath: (spacePath: string) => Promise<WebuiSpaceMutation>;
  readonly setFavoriteOnly: (favoriteOnly: boolean) => Promise<WebuiSpaceMutation>;
  readonly toggleFavorite: (item: WebuiSpaceNode) => Promise<WebuiSpaceMutation>;
  readonly createFolder: (name: string) => Promise<WebuiSpaceMutation>;
  readonly rename: (
    item: WebuiSpaceNode,
    newName: string,
  ) => Promise<WebuiSpaceMutation>;
  readonly requestDelete: (item: WebuiSpaceNode) => Promise<WebuiSpaceMutation>;
  readonly confirmDelete: () => Promise<WebuiSpaceMutation>;
  readonly cancelDelete: () => void;
  readonly uploadFiles: (
    files: readonly WebuiSpaceUploadInput[],
  ) => Promise<WebuiSpaceMutation>;
  readonly retryUploadAsRename: (id: string) => Promise<WebuiSpaceMutation>;
  readonly dismissUploads: () => void;
  readonly openPreview: (item: WebuiSpaceNode) => Promise<void>;
  readonly closePreview: () => void;
  readonly thumbnailUrl: (item: WebuiSpaceNode) => string | undefined;
  readonly previewDownloadUrl: (
    item: WebuiSpaceNode,
  ) => string | undefined;
  readonly dismissError: () => void;
}

export interface CreateWebuiSpaceOwnerOptions {
  readonly port: SpacePort;
  readonly fetchImpl?: typeof fetch;
}

const INITIAL: WebuiSpaceSnapshot = {
  status: "idle",
  mode: "folder",
  searchKeyword: "",
  currentPath: "/",
  items: [],
  hasMore: false,
  nextOffset: 0,
  uploads: [],
};

export function webuiSpaceErrorText(
  code: string,
  fallback?: string,
): string {
  switch (code) {
    case "UNAUTHORIZED":
      return "未登录 MiniMax Code，请先登录后重试。";
    case "FORBIDDEN":
      return "当前账号没有权限执行这个操作。";
    case "NOT_FOUND":
      return "文件或文件夹不存在，可能已被删除。";
    case "NAME_CONFLICT":
      return "同名文件或文件夹已存在。";
    case "NOT_ALLOWED":
      return "该条目不支持此操作。";
    case "TOO_LARGE":
      return "文件超过大小限制。";
    case "QUOTA_EXCEEDED":
      return "存储空间已满，请删除文件后重试。";
    case "DEPTH_EXCEEDED":
      return "文件夹层级超过限制。";
    case "CONTENT_VIOLATION":
      return "内容不符合安全策略。";
    case "RATE_LIMITED":
      return "操作过于频繁，请稍后重试。";
    case "INVALID_ARGS":
      return "名称或参数无效，请检查后重试。";
    case "CONFIRM_INVALID":
      return "删除确认已失效，请重新操作。";
    case "CHANGED":
      return "条目已发生变化，请刷新后重试。";
    case "LOCAL_EXISTS":
      return "本地文件已存在。";
    case "capability_unavailable":
      return "当前 WebUI 宿主未连接资料空间。";
    case "UPSTREAM":
      return "资料空间操作失败，请稍后重试。";
    default:
      return fallback?.trim() || "资料空间操作失败，请稍后重试。";
  }
}

function failureFrom(
  error: unknown,
  fallbackCode = "UPSTREAM",
): WebuiSpaceFailure {
  const value = error as {
    readonly code?: unknown;
    readonly message?: unknown;
  };
  const code =
    typeof value?.code === "string" && value.code
      ? value.code
      : fallbackCode;
  const rawMessage =
    typeof value?.message === "string" ? value.message : undefined;
  return { code, message: webuiSpaceErrorText(code, rawMessage) };
}

export function createWebuiSpaceOwner(
  options: CreateWebuiSpaceOwnerOptions,
): WebuiSpaceOwner {
  const { port } = options;
  const fetchImpl = options.fetchImpl;
  let snapshot: WebuiSpaceSnapshot = INITIAL;
  const listeners = new Set<() => void>();
  const uploadBodies = new Map<string, WebuiSpaceUploadInput>();
  let uploadSeq = 0;

  const emit = (next: WebuiSpaceSnapshot): void => {
    snapshot = next;
    for (const listener of listeners) listener();
  };
  const patch = (next: Partial<WebuiSpaceSnapshot>): void => {
    emit({ ...snapshot, ...next });
  };

  const call = async (
    request:
      | Parameters<NonNullable<SpacePort["space"]>>[0]
      | { readonly action: "quota" },
  ): Promise<WebuiSpaceResponse> => {
    const space = port.space;
    if (typeof space !== "function") {
      throw { code: "capability_unavailable", message: "current host has no Space service" };
    }
    return await space(request);
  };

  const loadQuota = async (): Promise<void> => {
    try {
      const result = await call({ action: "quota" });
      if (result.action === "quota") patch({ quota: result.quota });
    } catch {
      // Quota is supplementary; a failed read must not hide a working list.
    }
  };

  const loadList = async (
    input: {
      readonly nodeId?: string;
      readonly spacePath?: string;
      readonly favoriteOnly?: boolean;
    },
    mode: WebuiSpaceMode,
    keyword = "",
  ): Promise<WebuiSpaceMutation> => {
    const firstLoad = snapshot.status !== "ready";
    patch({
      status: firstLoad ? "loading" : snapshot.status,
      error: undefined,
      actionError: undefined,
    });
    try {
      const result = mode === "search"
        ? await call({ action: "search", keyword })
        : await call({
            action: "list",
            ...(input.favoriteOnly === true
              ? { favoriteOnly: true }
              : {}),
            ...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
            ...(input.spacePath === undefined ? {} : { spacePath: input.spacePath }),
          });
      if (result.action === "list") {
        patch({
          status: "ready",
          gallery: undefined,
          mode,
          searchKeyword: "",
          currentFolderId: input.favoriteOnly === true ? undefined : input.nodeId,
          currentPath: result.dir ?? "/",
          items: result.items,
          hasMore: result.hasMore,
          nextOffset: result.nextOffset,
          preview: undefined,
          deleteTarget: undefined,
        });
      } else if (result.action === "search") {
        patch({
          status: "ready",
          gallery: undefined,
          mode: "search",
          searchKeyword: keyword,
          items: result.items,
          hasMore: result.hasMore,
          nextOffset: result.items.length,
          preview: undefined,
          deleteTarget: undefined,
        });
      }
      await loadQuota();
      return { ok: true };
    } catch (error) {
      const failure = failureFrom(error);
      if (firstLoad) {
        patch({ status: "error", error: failure });
      } else {
        patch({ actionError: failure });
      }
      return { ok: false, code: failure.code, message: failure.message };
    }
  };

  const refreshCurrent = async (): Promise<WebuiSpaceMutation> => {
    if (snapshot.mode === "search") {
      return await loadList({}, "search", snapshot.searchKeyword);
    }
    if (snapshot.mode === "favorites") {
      return await loadList({ favoriteOnly: true }, "favorites");
    }
    return await loadList(
      {
        ...(snapshot.currentFolderId === undefined
          ? {}
          : { nodeId: snapshot.currentFolderId }),
        ...(snapshot.currentFolderId === undefined
          ? { spacePath: snapshot.currentPath }
          : {}),
      },
      "folder",
    );
  };

  const mutationError = (error: unknown): WebuiSpaceMutation => {
    const failure = failureFrom(error);
    patch({ actionError: failure });
    return { ok: false, code: failure.code, message: failure.message };
  };

  const owner: WebuiSpaceOwner = {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return snapshot;
    },
    async load(input = {}) {
      const target =
        input.favoriteOnly === true ||
        input.nodeId !== undefined ||
        input.spacePath !== undefined
          ? input
          : { ...input, spacePath: "/" };
      return await loadList(
        target,
        target.favoriteOnly === true ? "favorites" : "folder",
      );
    },
    async refresh() {
      return await refreshCurrent();
    },
    pauseGallery() {
      const gallery = snapshot.gallery;
      if (gallery?.loading) patch({ gallery: { ...gallery, loading: false, paused: true } });
    },
    // A separate breadth-first cursor keeps the folder view and its offset intact.
    // Fetch metadata in small batches so large drives can show useful results early.
    async loadGallery() {
      if (snapshot.mode !== "folder" || snapshot.status !== "ready" || snapshot.gallery?.loading) return;
      const previous = snapshot.gallery;
      let visited = new Set(previous?.visited);
      const pending = [...(previous?.pending ?? [])];
      let files = [...(previous?.files ?? [])];
      const collect = (entries: readonly WebuiSpaceNode[]) => {
        for (const entry of entries) {
          if (visited.has(entry.nodeId)) continue;
          visited.add(entry.nodeId);
          if (entry.type === "folder") pending.push({ nodeId: entry.nodeId });
          else files.push(entry);
        }
      };
      if (!previous) {
        if (snapshot.currentFolderId) visited.add(snapshot.currentFolderId);
        collect(snapshot.items);
        if (snapshot.hasMore) pending.push({
          ...(snapshot.currentFolderId ? { nodeId: snapshot.currentFolderId } : { spacePath: snapshot.currentPath }),
          offset: snapshot.nextOffset,
        });
      }
      const retry: GalleryPage[] = [];
      const start = files.length;
      for (let batch = 0; batch < 8 && pending.length && files.length - start < 60; batch++) {
        const pages = pending.slice(0, 3);
        patch({ gallery: { files, visited, pending: [...pending, ...retry], loading: true, failed: false } });
        const results = await Promise.allSettled(pages.map(page => call({ action: "list", ...page })));
        // A refresh or navigation replaces the cursor and invalidates late responses.
        const current = owner.getSnapshot().gallery;
        if (!current?.loading || current.visited !== visited) return;
        visited = new Set(visited);
        files = [...current.files];
        pending.splice(0, pages.length);
        for (const [index, result] of results.entries()) {
          const page = pages[index];
          if (!page) continue;
          if (result.status === "rejected" || result.value.action !== "list") {
            retry.push(page);
            continue;
          }
          const { items, hasMore, nextOffset } = result.value;
          collect(items);
          if (hasMore && nextOffset > (page.offset ?? 0)) pending.push({ ...page, offset: nextOffset });
          else if (hasMore) retry.push(page);
        }
      }
      patch({ gallery: { files, visited, pending: [...pending, ...retry], loading: false, failed: retry.length > 0 } });
    },
    async loadMore() {
      if (snapshot.mode === "search" || !snapshot.hasMore) return { ok: true };
      const offset = snapshot.nextOffset;
      try {
        const result = await call(
          snapshot.mode === "favorites"
            ? { action: "list", favoriteOnly: true, offset }
            : {
                action: "list",
                ...(snapshot.currentFolderId === undefined
                  ? { spacePath: snapshot.currentPath }
                  : { nodeId: snapshot.currentFolderId }),
                offset,
              },
        );
        if (result.action !== "list") throw { code: "UPSTREAM" };
        patch({
          gallery: undefined,
          items: [...snapshot.items, ...result.items],
          hasMore: result.hasMore,
          nextOffset: result.nextOffset,
        });
        return { ok: true };
      } catch (error) {
        return mutationError(error);
      }
    },
    async search(keyword) {
      const trimmed = keyword.trim();
      if (!trimmed) {
        if (snapshot.mode === "search") {
          return await loadList(
            snapshot.currentFolderId === undefined
              ? { spacePath: snapshot.currentPath }
              : { nodeId: snapshot.currentFolderId },
            "folder",
          );
        }
        return { ok: true };
      }
      return await loadList({}, "search", trimmed);
    },
    async openFolder(item) {
      return await loadList({ nodeId: item.nodeId }, "folder");
    },
    async goToPath(spacePath) {
      return await loadList({ spacePath }, "folder");
    },
    async setFavoriteOnly(favoriteOnly) {
      if (favoriteOnly) return await loadList({ favoriteOnly: true }, "favorites");
      return await loadList(
        {
          ...(snapshot.currentFolderId === undefined
            ? {}
            : { nodeId: snapshot.currentFolderId }),
          ...(snapshot.currentFolderId === undefined
            ? { spacePath: snapshot.currentPath }
            : {}),
        },
        "folder",
      );
    },
    async toggleFavorite(item) {
      try {
        const result = await call({
          action: "favorite",
          nodeId: item.nodeId,
          favorited: item.favorited !== true,
        });
        if (result.action !== "favorite") throw { code: "UPSTREAM" };
        if (snapshot.mode === "favorites") {
          return await refreshCurrent();
        }
        const update = (entry: WebuiSpaceNode) => entry.nodeId === item.nodeId
          ? { ...entry, favorited: result.favorited }
          : entry;
        patch({
          items: snapshot.items.map(update),
          gallery: snapshot.gallery && { ...snapshot.gallery, files: snapshot.gallery.files.map(update) },
          preview:
            snapshot.preview?.item.nodeId === item.nodeId
              ? {
                  ...snapshot.preview,
                  item: { ...snapshot.preview.item, favorited: result.favorited },
                }
              : snapshot.preview,
        });
        return { ok: true };
      } catch (error) {
        return mutationError(error);
      }
    },
    async createFolder(name) {
      const trimmed = name.trim();
      if (!trimmed || /[\\/\u0000]/u.test(trimmed)) {
        const failure = { code: "INVALID_ARGS", message: webuiSpaceErrorText("INVALID_ARGS") };
        patch({ actionError: failure });
        return { ok: false, ...failure };
      }
      const base = snapshot.currentPath === "/"
        ? "/"
        : snapshot.currentPath.replace(/\/+$/u, "/");
      try {
        const result = await call({
          action: "mkdir",
          spacePath: `${base}${trimmed}`,
        });
        if (result.action !== "mkdir") throw { code: "UPSTREAM" };
        const refreshed = await refreshCurrent();
        return refreshed.ok ? { ok: true } : refreshed;
      } catch (error) {
        return mutationError(error);
      }
    },
    async rename(item, newName) {
      const trimmed = newName.trim();
      if (!trimmed || /[\\/\u0000]/u.test(trimmed)) {
        const failure = { code: "INVALID_ARGS", message: webuiSpaceErrorText("INVALID_ARGS") };
        patch({ actionError: failure });
        return { ok: false, ...failure };
      }
      try {
        const result = await call({
          action: "rename",
          nodeId: item.nodeId,
          newName: trimmed,
        });
        if (result.action !== "rename") throw { code: "UPSTREAM" };
        const refreshed = await refreshCurrent();
        return refreshed.ok ? { ok: true } : refreshed;
      } catch (error) {
        return mutationError(error);
      }
    },
    async requestDelete(item) {
      try {
        const result = await call({
          action: "deletePreview",
          nodeId: item.nodeId,
        });
        if (result.action !== "deletePreview") throw { code: "UPSTREAM" };
        patch({
          actionError: undefined,
          deleteTarget: {
            item,
            confirmToken: result.confirmToken,
            ...(result.affected === undefined ? {} : { affected: result.affected }),
          },
        });
        return { ok: true };
      } catch (error) {
        return mutationError(error);
      }
    },
    async confirmDelete() {
      const target = snapshot.deleteTarget;
      if (!target) return { ok: false, code: "INVALID_ARGS", message: "没有待确认的删除。" };
      try {
        const result = await call({
          action: "deleteConfirm",
          nodeId: target.item.nodeId,
          confirmToken: target.confirmToken,
        });
        if (result.action !== "deleteConfirm") throw { code: "UPSTREAM" };
        patch({
          deleteTarget: undefined,
          preview:
            snapshot.preview?.item.nodeId === target.item.nodeId
              ? undefined
              : snapshot.preview,
        });
        const refreshed = await refreshCurrent();
        return refreshed.ok ? { ok: true } : refreshed;
      } catch (error) {
        return mutationError(error);
      }
    },
    cancelDelete() {
      patch({ deleteTarget: undefined });
    },
    async uploadFiles(files) {
      if (files.length === 0) return { ok: true };
      const patchUploadError = (
        id: string,
        code: string,
        message: string,
        canRetryRename = false,
      ): void => {
        patch({
          uploads: snapshot.uploads.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  status: "error",
                  error: message,
                  code,
                  ...(canRetryRename ? { canRetryRename: true } : {}),
                }
              : entry,
          ),
          actionError: { code, message },
        });
      };
      const uploadOne = async (
        id: string,
        file: WebuiSpaceUploadInput,
        mode: "fail" | "rename",
      ): Promise<WebuiSpaceMutation> => {
        const size = file.sizeBytes ?? (
          file.body instanceof Uint8Array
            ? file.body.byteLength
            : file.body.size
        );
        if (size === 0) {
          const message = "文件为空，无法上传。";
          patchUploadError(id, "INVALID_ARGS", message);
          return { ok: false, code: "INVALID_ARGS", message };
        }
        if (size > WEBUI_SPACE_MAX_UPLOAD_BYTES) {
          const message = webuiSpaceErrorText("TOO_LARGE");
          patchUploadError(id, "TOO_LARGE", message);
          return { ok: false, code: "TOO_LARGE", message };
        }
        const uploadUrl = port.spaceUploadUrl;
        if (typeof uploadUrl !== "function") {
          const message = webuiSpaceErrorText("capability_unavailable");
          patchUploadError(id, "capability_unavailable", message);
          return { ok: false, code: "capability_unavailable", message };
        }
        try {
          const url = uploadUrl({
            name: file.name,
            parentPath: snapshot.currentPath,
            onConflict: mode,
          });
          if (!fetchImpl) {
            const message = webuiSpaceErrorText("UPSTREAM");
            patchUploadError(id, "UPSTREAM", message);
            return { ok: false, code: "UPSTREAM", message };
          }
          const response = await fetchImpl(url, {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: file.body as BodyInit,
          });
          const payload = await response.json().catch(() => undefined) as
            | { readonly action?: unknown; readonly code?: unknown; readonly message?: unknown }
            | undefined;
          if (!response.ok || payload?.action !== "upload") {
            const failure = failureFrom(
              {
                code: typeof payload?.code === "string" ? payload.code : "UPSTREAM",
                message: typeof payload?.message === "string" ? payload.message : undefined,
              },
            );
            patchUploadError(
              id,
              failure.code,
              failure.message,
              failure.code === "NAME_CONFLICT" && mode === "fail",
            );
            return { ok: false, code: failure.code, message: failure.message };
          }
          patch({
            uploads: snapshot.uploads.map((entry) =>
              entry.id === id ? { ...entry, status: "done", error: undefined } : entry,
            ),
          });
          return { ok: true };
        } catch (error) {
          const failure = failureFrom(error);
          patchUploadError(id, failure.code, failure.message);
          return { ok: false, code: failure.code, message: failure.message };
        }
      };
      const entries: WebuiSpaceUploadEntry[] = [];
      const started: Array<{ id: string; file: WebuiSpaceUploadInput }> = [];
      for (const file of files) {
        const id = `space-upload-${++uploadSeq}`;
        uploadBodies.set(id, file);
        entries.push({ id, name: file.name, status: "uploading" });
        started.push({ id, file });
      }
      patch({ uploads: [...snapshot.uploads, ...entries], actionError: undefined });
      let lastFailure: WebuiSpaceMutation = { ok: true };
      for (const entry of started) {
        const result = await uploadOne(entry.id, entry.file, "fail");
        if (!result.ok) lastFailure = result;
      }
      if (lastFailure.ok) {
        const refreshed = await refreshCurrent();
        return refreshed;
      }
      const refreshed = await refreshCurrent();
      if (!refreshed.ok) return refreshed;
      if (lastFailure.code && lastFailure.message) {
        patch({
          actionError: { code: lastFailure.code, message: lastFailure.message },
        });
      }
      return lastFailure;
    },
    async retryUploadAsRename(id) {
      const file = uploadBodies.get(id);
      if (!file) return { ok: false, code: "INVALID_ARGS", message: "上传记录已失效。" };
      patch({
        uploads: snapshot.uploads.map((entry) =>
          entry.id === id
            ? { ...entry, status: "uploading", error: undefined, code: undefined, canRetryRename: undefined }
            : entry,
        ),
        actionError: undefined,
      });
      const uploadUrl = port.spaceUploadUrl;
      if (typeof uploadUrl !== "function") {
        const message = webuiSpaceErrorText("capability_unavailable");
        patch({
          uploads: snapshot.uploads.map((entry) =>
            entry.id === id ? { ...entry, status: "error", error: message } : entry,
          ),
          actionError: { code: "capability_unavailable", message },
        });
        return { ok: false, code: "capability_unavailable", message };
      }
      try {
        if (!fetchImpl) {
          const failure = { code: "UPSTREAM", message: webuiSpaceErrorText("UPSTREAM") };
          patch({
            uploads: snapshot.uploads.map((entry) =>
              entry.id === id
                ? { ...entry, status: "error", error: failure.message, code: failure.code }
                : entry,
            ),
            actionError: failure,
          });
          return { ok: false, code: failure.code, message: failure.message };
        }
        const response = await fetchImpl(
          uploadUrl({
            name: file.name,
            parentPath: snapshot.currentPath,
            onConflict: "rename",
          }),
          {
            method: "POST",
            headers: { "Content-Type": "application/octet-stream" },
            body: file.body as BodyInit,
          },
        );
        const payload = await response.json().catch(() => undefined) as
          | { readonly action?: unknown; readonly code?: unknown; readonly message?: unknown }
          | undefined;
        if (!response.ok || payload?.action !== "upload") {
          const failure = failureFrom({
            code: typeof payload?.code === "string" ? payload.code : "UPSTREAM",
            message: typeof payload?.message === "string" ? payload.message : undefined,
          });
          patch({
            uploads: snapshot.uploads.map((entry) =>
              entry.id === id
                ? { ...entry, status: "error", error: failure.message, code: failure.code }
                : entry,
            ),
            actionError: failure,
          });
          return { ok: false, code: failure.code, message: failure.message };
        }
        patch({
          uploads: snapshot.uploads.map((entry) =>
            entry.id === id
              ? { ...entry, status: "done", error: undefined, code: undefined, canRetryRename: undefined }
              : entry,
          ),
        });
        return await refreshCurrent();
      } catch (error) {
        const failure = failureFrom(error);
        patch({
          uploads: snapshot.uploads.map((entry) =>
            entry.id === id
              ? { ...entry, status: "error", error: failure.message, code: failure.code }
              : entry,
          ),
          actionError: failure,
        });
        return { ok: false, code: failure.code, message: failure.message };
      }
    },
    dismissUploads() {
      for (const entry of snapshot.uploads) uploadBodies.delete(entry.id);
      patch({ uploads: [] });
    },
    async openPreview(item) {
      if (item.type === "folder") return;
      const contentUrl = port.spaceContentUrl;
      if (typeof contentUrl !== "function") {
        const failure = {
          code: "capability_unavailable",
          message: webuiSpaceErrorText("capability_unavailable"),
        };
        patch({ preview: { item, kind: "error", failure } });
        return;
      }
      const kind = webuiSpacePreviewKind(item);
      if (kind === "link") {
        patch({ preview: { item, kind: "link", src: item.link ?? "" } });
        return;
      }
      if (kind === "image" || kind === "pdf" || kind === "audio" || kind === "video") {
        patch({ preview: { item, kind, src: contentUrl(item.nodeId) } });
        return;
      }
      if (kind === "unsupported") {
        patch({ preview: { item, kind: "unsupported" } });
        return;
      }
      // Text-like files use a bounded range fetch; the HTTP route returns the
      // requested slice and reports the complete size in Content-Range.
      patch({ preview: { item, kind: "loading" } });
      try {
        if (!fetchImpl) {
          patch({
            preview: {
              item,
              kind: "error",
              failure: { code: "UPSTREAM", message: webuiSpaceErrorText("UPSTREAM") },
            },
          });
          return;
        }
        const limit = webuiSpacePreviewTextLimit;
        const response = await fetchImpl(contentUrl(item.nodeId), {
          headers: { Range: `bytes=0-${limit - 1}` },
        });
        if (!response.ok) {
          const payload = await response.json().catch(() => undefined) as
            | { readonly code?: unknown; readonly message?: unknown }
            | undefined;
          const failure = failureFrom({
            code: typeof payload?.code === "string" ? payload.code : "UPSTREAM",
            message: typeof payload?.message === "string" ? payload.message : undefined,
          });
          patch({ preview: { item, kind: "error", failure } });
          return;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        const text = new TextDecoder().decode(bytes);
        const contentRange = response.headers.get("content-range");
        const total = contentRange
          ? Number(contentRange.split("/").at(-1))
          : bytes.byteLength;
        patch({
          preview: {
            item,
            kind: "text",
            text,
            truncated: Number.isFinite(total) && total > bytes.byteLength,
          },
        });
      } catch (error) {
        const failure = failureFrom(error);
        patch({ preview: { item, kind: "error", failure } });
      }
    },
    closePreview() {
      patch({ preview: undefined });
    },
    thumbnailUrl(item) {
      // Every range request reads the entire upstream object. Do not fetch large
      // originals or start multiple video streams just to paint a gallery.
      if (!item.sizeBytes || item.sizeBytes > 8 * 1024 * 1024) return undefined;
      const kind = webuiSpacePreviewKind(item);
      if (kind !== "image" && kind !== "video") return undefined;
      return port.spaceContentUrl?.(item.nodeId);
    },
    previewDownloadUrl(item) {
      const contentUrl = port.spaceContentUrl;
      if (typeof contentUrl !== "function") return undefined;
      return contentUrl(item.nodeId, { download: item.name });
    },
    dismissError() {
      patch({ actionError: undefined });
    },
  };

  return owner;
}
