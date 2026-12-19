import { describe, expect, it, vi } from "vitest";

import {
  createWebuiSpaceOwner,
  webuiSpaceErrorText,
  type WebuiSpaceUploadInput,
} from "../../src/client/features/space/application/space-owner.js";
import {
  formatWebuiSpaceBytes,
  visibleSpaceItems,
  webuiSpaceBreadcrumbs,
  webuiSpacePreviewKind,
} from "../../src/client/features/space/projection/space-format.js";
import type { SpacePort } from "../../src/client/features/space/contracts/space-port.js";
import type {
  WebuiSpaceNode,
  WebuiSpaceRequest,
  WebuiSpaceResponse,
} from "../../src/shared/contracts/space.js";

const folder: WebuiSpaceNode = {
  nodeId: "folder-1",
  path: "/Docs/",
  name: "Docs",
  type: "folder",
  updatedAt: 1_700_000_000_000,
  readonly: false,
  favorited: false,
};

const textFile: WebuiSpaceNode = {
  nodeId: "file-1",
  path: "/notes.txt",
  name: "notes.txt",
  type: "file",
  sizeBytes: 11,
  mimeType: "text/plain",
  updatedAt: 1_700_000_000_100,
  readonly: false,
  favorited: false,
};

const imageFile: WebuiSpaceNode = {
  ...textFile,
  nodeId: "image-1",
  name: "photo.png",
  mimeType: "image/png",
  sizeBytes: 40,
};

function scriptedPort(overrides: Partial<Record<string, (request: WebuiSpaceRequest) => WebuiSpaceResponse | Promise<WebuiSpaceResponse>>> = {}) {
  const requests: WebuiSpaceRequest[] = [];
  const port: SpacePort = {
    async space(request) {
      requests.push(request);
      const handler = overrides[request.action];
      if (handler) return await handler(request);
      if (request.action === "list") {
        return {
          action: "list",
          dir: request.favoriteOnly ? null : "/",
          items: request.favoriteOnly ? [] : [folder, textFile],
          hasMore: false,
          nextOffset: 2,
        };
      }
      if (request.action === "quota") {
        return {
          action: "quota",
          quota: { usedBytes: 11, quotaBytes: 1000, availableBytes: 989, maxFileBytes: 500 },
        };
      }
      if (request.action === "search") {
        return { action: "search", keyword: request.keyword, items: [textFile], hasMore: false };
      }
      if (request.action === "mkdir" || request.action === "rename" || request.action === "move") {
        return { action: request.action, node: request.action === "mkdir" ? { ...folder, nodeId: "folder-2", name: "New" } : { ...textFile, name: request.action === "rename" ? request.newName : textFile.name } };
      }
      if (request.action === "favorite") {
        return { action: "favorite", nodeId: request.nodeId, favorited: request.favorited, updatedCount: 1 };
      }
      if (request.action === "deletePreview") {
        return {
          action: "deletePreview",
          node: textFile,
          confirmToken: "abc123abc123",
          expiresAt: 1_700_000_100_000,
          affected: { fileCount: 1, sizeBytes: 11 },
        };
      }
      if (request.action === "deleteConfirm") {
        return { action: "deleteConfirm", node: textFile, affected: { fileCount: 1, sizeBytes: 11 } };
      }
      throw { code: "INVALID_ARGS", message: "unexpected action" };
    },
    spaceContentUrl: (nodeId, options) =>
      `http://127.0.0.1:4179/space-content?token=t&nodeId=${nodeId}${options?.download ? `&download=${options.download}` : ""}`,
    spaceUploadUrl: (input) =>
      `http://127.0.0.1:4179/space-upload?token=t&name=${encodeURIComponent(input.name)}&parentPath=${encodeURIComponent(input.parentPath ?? "/")}&onConflict=${input.onConflict ?? "fail"}`,
  };
  return { port, requests };
}

describe("Space page projection", () => {
  it("filters and sorts the loaded page without changing the owner's paging order", () => {
    const video = { ...textFile, mimeType: "video/mp4", name: "video.mp4", updatedAt: 1 };
    const items = [folder, imageFile, textFile, video];
    expect(visibleSpaceItems(items, "all", "updated")).toEqual([imageFile, textFile, folder, video]);
    expect(visibleSpaceItems(items, "favorites", "size")).toEqual([imageFile, textFile, video, folder]);
    expect(visibleSpaceItems(items, "media", "name")).toEqual([video]);
    expect(visibleSpaceItems(items, "document", "name")).toEqual([textFile]);
    expect(visibleSpaceItems(items, "folder", "name")).toEqual([folder]);
    expect(visibleSpaceItems(items, "image", "name")).toEqual([imageFile]);
    expect(items).toEqual([folder, imageFile, textFile, video]);
  });

  it("formats bytes, breadcrumbs and preview kinds", () => {
    expect(formatWebuiSpaceBytes(undefined)).toBe("—");
    expect(formatWebuiSpaceBytes(512)).toBe("512 B");
    expect(formatWebuiSpaceBytes(1536)).toBe("1.5 KB");
    expect(formatWebuiSpaceBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(webuiSpaceBreadcrumbs("/")).toEqual([{ name: "全部文件", path: "/" }]);
    expect(webuiSpaceBreadcrumbs("/Docs/Reports/")).toEqual([
      { name: "全部文件", path: "/" },
      { name: "Docs", path: "/Docs/" },
      { name: "Reports", path: "/Docs/Reports/" },
    ]);
    expect(webuiSpacePreviewKind(textFile)).toBe("text");
    expect(webuiSpacePreviewKind(imageFile)).toBe("image");
    expect(webuiSpacePreviewKind({ ...textFile, mimeType: "application/pdf", name: "a.pdf" })).toBe("pdf");
    expect(webuiSpacePreviewKind({ ...textFile, link: "https://example.com" })).toBe("link");
    expect(webuiSpacePreviewKind({ ...textFile, mimeType: "application/octet-stream", name: "a.bin" })).toBe("unsupported");
  });

  it("maps permission and auth failures to user-facing text", () => {
    expect(webuiSpaceErrorText("UNAUTHORIZED")).toContain("未登录");
    expect(webuiSpaceErrorText("FORBIDDEN")).toContain("权限");
    expect(webuiSpaceErrorText("QUOTA_EXCEEDED")).toContain("已满");
    expect(webuiSpaceErrorText("NOT_FOUND")).toContain("不存在");
    expect(webuiSpaceErrorText("capability_unavailable")).toContain("未连接");
    expect(webuiSpaceErrorText("UNKNOWN_CODE", "custom")).toBe("custom");
  });
});

describe("Space owner", () => {
  it("walks nested pages once and retries failed folders without changing the grid", async () => {
    let fail = true;
    const { port } = scriptedPort({
      list(request) {
        if (request.action !== "list") throw new Error("unexpected request");
        if (request.nodeId && fail) {
          fail = false;
          throw new Error("offline");
        }
        const items = !request.nodeId ? [folder, textFile] : request.offset ? [imageFile] : [folder, textFile];
        return { action: "list", dir: "/", items, hasMore: !!request.nodeId && !request.offset, nextOffset: 2 };
      },
    });
    const owner = createWebuiSpaceOwner({ port });
    await owner.load();
    await owner.loadGallery();
    expect(owner.getSnapshot().gallery).toMatchObject({ failed: true, files: [textFile] });
    await owner.loadGallery();
    expect(owner.getSnapshot().gallery).toMatchObject({ failed: false, pending: [], files: [textFile, imageFile] });
    expect(owner.getSnapshot().items).toEqual([folder, textFile]);
  });

  it("uses the inline content route only for bounded media thumbnails", () => {
    const { port } = scriptedPort();
    const owner = createWebuiSpaceOwner({ port });
    expect(owner.thumbnailUrl(imageFile)).toBe(port.spaceContentUrl?.(imageFile.nodeId));
    expect(owner.thumbnailUrl({ ...imageFile, sizeBytes: 9 * 1024 * 1024 })).toBeUndefined();
    expect(owner.thumbnailUrl({ ...imageFile, link: "https://example.com" })).toBeUndefined();
    expect(owner.thumbnailUrl(textFile)).toBeUndefined();
    expect(owner.thumbnailUrl(folder)).toBeUndefined();
  });

  it("loads the list and quota, then searches, opens folders and toggles favorites", async () => {
    const { port, requests } = scriptedPort();
    const owner = createWebuiSpaceOwner({ port });
    expect(owner.getSnapshot().status).toBe("idle");

    await expect(owner.load()).resolves.toEqual({ ok: true });
    expect(owner.getSnapshot()).toMatchObject({
      status: "ready",
      mode: "folder",
      currentPath: "/",
      items: [folder, textFile],
      quota: { usedBytes: 11, quotaBytes: 1000 },
    });
    expect(requests[0]).toEqual({ action: "list", spacePath: "/" });

    await owner.search("notes");
    expect(owner.getSnapshot()).toMatchObject({
      mode: "search",
      searchKeyword: "notes",
      items: [textFile],
    });
    expect(requests.some((request) => request.action === "search")).toBe(true);

    await owner.search("");
    expect(owner.getSnapshot().mode).toBe("folder");
    expect(owner.getSnapshot().items).toEqual([folder, textFile]);

    await owner.openFolder(folder);
    expect(owner.getSnapshot().currentFolderId).toBe("folder-1");

    await owner.toggleFavorite(textFile);
    expect(owner.getSnapshot().items.find((item) => item.nodeId === "file-1")?.favorited).toBe(true);
  });

  it("surfaces UNAUTHORIZED as an error state with a retryable localized message", async () => {
    const { port } = scriptedPort({
      list: () => {
        throw Object.assign(new Error("Not signed in"), { code: "UNAUTHORIZED" });
      },
    });
    const owner = createWebuiSpaceOwner({ port });
    await expect(owner.load()).resolves.toMatchObject({
      ok: false,
      code: "UNAUTHORIZED",
      message: webuiSpaceErrorText("UNAUTHORIZED"),
    });
    expect(owner.getSnapshot()).toMatchObject({
      status: "error",
      error: { code: "UNAUTHORIZED", message: webuiSpaceErrorText("UNAUTHORIZED") },
    });
  });

  it("creates folders, renames, previews and deletes with the confirmation token", async () => {
    const { port, requests } = scriptedPort();
    const owner = createWebuiSpaceOwner({ port });
    await owner.load();

    await expect(owner.createFolder("New")).resolves.toEqual({ ok: true });
    expect(requests).toContainEqual({ action: "mkdir", spacePath: "/New" });

    await expect(owner.rename(textFile, "renamed.txt")).resolves.toEqual({ ok: true });
    expect(requests).toContainEqual({ action: "rename", nodeId: "file-1", newName: "renamed.txt" });

    await expect(owner.requestDelete(textFile)).resolves.toEqual({ ok: true });
    expect(owner.getSnapshot().deleteTarget).toMatchObject({
      item: textFile,
      confirmToken: "abc123abc123",
      affected: { fileCount: 1, sizeBytes: 11 },
    });
    await expect(owner.confirmDelete()).resolves.toEqual({ ok: true });
    expect(requests).toContainEqual({
      action: "deleteConfirm",
      nodeId: "file-1",
      confirmToken: "abc123abc123",
    });
    expect(owner.getSnapshot().deleteTarget).toBeUndefined();
  });

  it("previews text with a bounded range and handles image, link and unsupported previews", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response("hello", {
        status: 206,
        headers: { "content-range": "bytes 0-4/1000000" },
      }),
    ) as unknown as typeof fetch;
    const { port } = scriptedPort();
    const owner = createWebuiSpaceOwner({ port, fetchImpl });
    await owner.load();

    await owner.openPreview(textFile);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining("nodeId=file-1"),
      { headers: { Range: `bytes=0-${256 * 1024 - 1}` } },
    );
    expect(owner.getSnapshot().preview).toMatchObject({
      kind: "text",
      text: "hello",
      truncated: true,
    });

    await owner.openPreview(imageFile);
    expect(owner.getSnapshot().preview).toMatchObject({
      kind: "image",
      src: expect.stringContaining("nodeId=image-1"),
    });

    await owner.openPreview({ ...textFile, link: "https://example.com/file" });
    expect(owner.getSnapshot().preview).toMatchObject({
      kind: "link",
      src: "https://example.com/file",
    });

    await owner.openPreview({ ...textFile, name: "archive.zip", mimeType: "application/zip" });
    expect(owner.getSnapshot().preview).toMatchObject({ kind: "unsupported" });
    owner.closePreview();
    expect(owner.getSnapshot().preview).toBeUndefined();
  });

  it("uploads bytes, reports conflict, retries with rename, and rejects oversized files", async () => {
    const { port } = scriptedPort();
    let conflict = true;
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
      if (conflict && String(url).includes("onConflict=fail")) {
        return new Response(JSON.stringify({ code: "NAME_CONFLICT", message: "exists" }), { status: 409 });
      }
      return Response.json({ action: "upload", overwritten: false, node: textFile });
    }) as unknown as typeof fetch;
    const owner = createWebuiSpaceOwner({ port, fetchImpl });
    await owner.load();

    const file: WebuiSpaceUploadInput = {
      name: "notes.txt",
      body: new Uint8Array([1, 2, 3]),
      sizeBytes: 3,
    };
    const first = await owner.uploadFiles([file]);
    expect(first).toMatchObject({ ok: false, code: "NAME_CONFLICT", message: webuiSpaceErrorText("NAME_CONFLICT") });
    const entry = owner.getSnapshot().uploads[0];
    expect(entry).toMatchObject({ name: "notes.txt", status: "error", canRetryRename: true });
    expect(owner.getSnapshot().actionError?.code).toBe("NAME_CONFLICT");

    conflict = false;
    await expect(owner.retryUploadAsRename(entry!.id)).resolves.toEqual({ ok: true });
    expect(owner.getSnapshot().uploads[0]?.status).toBe("done");
    expect(fetchImpl).toHaveBeenLastCalledWith(
      expect.stringContaining("onConflict=rename"),
      expect.objectContaining({ method: "POST" }),
    );

    const oversized = await owner.uploadFiles([
      { name: "big.bin", body: new Uint8Array([1]), sizeBytes: 20 * 1024 * 1024 + 1 },
    ]);
    expect(oversized).toMatchObject({ ok: false, code: "TOO_LARGE" });
  });
});
