import { describe, expect, it, vi } from "vitest";

import {
  SpaceError,
  type BatchDeleteParams,
  type BatchMoveParams,
  type DriveDeletePreview,
  type DriveNode,
  type DriveNodeList,
  type DriveNodeWithPath,
  type DriveQuota,
  type ListChildrenParams,
  type PrepareUploadParams,
  type PreparedDriveUpload,
  type SearchFilesParams,
  type SpaceDriveBackend,
  type UpdateFavoriteParams,
} from "@mavis/agent-tools/space";

import { SpaceService } from "./space.service.js";

function node(
  overrides: Partial<DriveNode> & Pick<DriveNode, "node_id" | "name">,
): DriveNode {
  return {
    node_type: 2,
    parent_id: "",
    size_bytes: 12,
    updated_at: 1_700_000_000_000,
    ...overrides,
  };
}

class FakeDrive implements SpaceDriveBackend {
  nodes = new Map<string, DriveNode>();
  folders: Array<{ name: string; parentPath?: string }> = [];
  deleted: string[] = [];
  favoriteCalls: UpdateFavoriteParams[] = [];
  failWith?: Error;
  downloads = new Map<string, Uint8Array>();

  constructor() {
    const folder = node({
      node_id: "folder-1",
      name: "Docs",
      node_type: 1,
      updated_at: 1_700_000_000_100,
    });
    this.nodes.set(folder.node_id, folder);
    this.nodes.set(
      "file-1",
      node({
        node_id: "file-1",
        name: "notes.txt",
        parent_id: "folder-1",
        mime_type: "text/plain",
        is_favorited: false,
      }),
    );
  }

  private fail(): void {
    if (this.failWith) throw this.failWith;
  }

  private async resolve(nodeId: string): Promise<DriveNodeWithPath> {
    const found = this.nodes.get(nodeId);
    if (!found) throw new SpaceError("NOT_FOUND", `missing ${nodeId}`);
    return { node: { ...found }, path: `/Docs/${found.name}` };
  }

  async listChildren(params: ListChildrenParams): Promise<DriveNodeList> {
    this.fail();
    const nodes = params.favoriteOnly
      ? [...this.nodes.values()].filter((entry) => entry.is_favorited === true)
      : [...this.nodes.values()].filter((entry) => entry.node_id !== "folder-1");
    return { nodes: nodes.map((entry) => ({ ...entry })), has_more: false };
  }

  async getFile(nodeId: string): Promise<DriveNodeWithPath> {
    this.fail();
    return await this.resolve(nodeId);
  }

  async getFileByPath(): Promise<DriveNodeWithPath> {
    this.fail();
    return await this.resolve("folder-1");
  }

  async searchFiles(params: SearchFilesParams): Promise<DriveNodeList> {
    this.fail();
    const nodes = [...this.nodes.values()].filter((entry) =>
      entry.name.toLowerCase().includes(params.keyword.toLowerCase()),
    );
    return { nodes: nodes.map((entry) => ({ ...entry })), has_more: false };
  }

  async getDownloadUrl(nodeId: string): Promise<string> {
    this.fail();
    return `https://oss.example.test/download/${nodeId}?signature=secret`;
  }

  async prepareUpload(params: PrepareUploadParams): Promise<PreparedDriveUpload> {
    this.fail();
    return {
      node_id: "uploaded-1",
      upload_id: "upload-1",
      upload_instruction: {
        method: "POST",
        url: "https://oss.example.test/upload",
        form_fields: { key: "uploads/uploaded-1" },
      },
      name: params.file_name,
    };
  }

  async commitUpload(params: { node_id: string; upload_id: string; size_bytes: number }): Promise<DriveNode | undefined> {
    this.fail();
    const uploaded = node({
      node_id: params.node_id,
      name: "report.pdf",
      size_bytes: params.size_bytes,
      mime_type: "application/pdf",
    });
    this.nodes.set(uploaded.node_id, uploaded);
    return { ...uploaded };
  }

  async createFolder(params: { name: string; conflict_policy: number; parent_id?: string; parent_path?: string }): Promise<DriveNode> {
    this.fail();
    const created = node({
      node_id: `folder-${this.folders.length + 2}`,
      name: params.name,
      node_type: 1,
    });
    this.nodes.set(created.node_id, created);
    this.folders.push({ name: params.name, parentPath: params.parent_path });
    return { ...created };
  }

  async moveNode(nodeId: string): Promise<void> {
    this.fail();
    this.nodes.delete(nodeId);
  }

  async renameNode(nodeId: string, newName: string): Promise<void> {
    this.fail();
    const found = this.nodes.get(nodeId);
    if (!found) throw new SpaceError("NOT_FOUND", `missing ${nodeId}`);
    this.nodes.set(nodeId, { ...found, name: newName });
  }

  async previewDelete(nodeId: string): Promise<DriveDeletePreview> {
    this.fail();
    const found = this.nodes.get(nodeId);
    if (!found) throw new SpaceError("NOT_FOUND", `missing ${nodeId}`);
    return { affected_websites: [], affected_file_count: 1, affected_size_bytes: found.size_bytes };
  }

  async deleteNode(nodeId: string): Promise<void> {
    this.fail();
    this.nodes.delete(nodeId);
    this.deleted.push(nodeId);
  }

  async getQuota(): Promise<DriveQuota> {
    this.fail();
    return { used_bytes: 10, quota_bytes: 1000, available_bytes: 990, max_file_bytes: 500 };
  }

  async updateFavorite(params: UpdateFavoriteParams) {
    this.fail();
    this.favoriteCalls.push(params);
    return params.node_ids.map((node_id) => ({ node_id, status_code: 0 }));
  }

  async batchMove(params: BatchMoveParams) {
    this.fail();
    return params.node_ids.map((node_id) => ({ node_id, status_code: 0 }));
  }

  async batchDelete(params: BatchDeleteParams) {
    this.fail();
    return { results: params.node_ids.map((node_id) => ({ node_id, status_code: 0 })), affected_websites: [] };
  }
}

function fakeFetch(bytes: Uint8Array = new TextEncoder().encode("hello space")) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("https://oss.example.test/download/")) {
      return new Response(bytes, {
        status: 200,
        headers: { "content-type": "text/plain", "content-length": String(bytes.byteLength) },
      });
    }
    return new Response("", { status: 200 });
  }) as unknown as typeof fetch;
}

function service(drive: FakeDrive, fetchImpl = fakeFetch()) {
  return new SpaceService({ drive, fetchImpl });
}

describe("SpaceService", () => {
  it("lists root, favorites and search results with the Space page node shape", async () => {
    const drive = new FakeDrive();
    const space = service(drive);

    await expect(space.request({ action: "list", spacePath: "/" })).resolves.toMatchObject({
      action: "list",
      dir: "/",
      items: [
        {
          nodeId: "file-1",
          name: "notes.txt",
          type: "file",
          mimeType: "text/plain",
          favorited: false,
          readonly: false,
        },
      ],
    });

    await expect(space.request({ action: "list", favoriteOnly: true })).resolves.toMatchObject({
      action: "list",
      dir: null,
      items: [],
    });

    await expect(space.request({ action: "search", keyword: "notes" })).resolves.toMatchObject({
      action: "search",
      keyword: "notes",
      items: [{ nodeId: "file-1", name: "notes.txt" }],
    });

    await expect(space.request({ action: "quota" })).resolves.toEqual({
      action: "quota",
      quota: { usedBytes: 10, quotaBytes: 1000, availableBytes: 990, maxFileBytes: 500 },
    });
  });

  it("writes folders, renames, favorites and deletes through the Space confirmation flow", async () => {
    const drive = new FakeDrive();
    const space = service(drive);

    await expect(space.request({ action: "mkdir", spacePath: "/Docs/Reports" })).resolves.toMatchObject({
      action: "mkdir",
      node: { name: "Reports", type: "folder" },
    });
    expect(drive.folders).toEqual([{ name: "Reports", parentPath: "Docs" }]);

    await expect(space.request({ action: "rename", nodeId: "file-1", newName: "notes-2.txt" })).resolves.toMatchObject({
      action: "rename",
      node: { name: "notes-2.txt" },
    });

    await expect(space.request({ action: "favorite", nodeId: "file-1", favorited: true })).resolves.toMatchObject({
      action: "favorite",
      favorited: true,
      updatedCount: 1,
    });
    expect(drive.favoriteCalls).toEqual([{ node_ids: ["file-1"], favorited: true }]);

    const preview = await space.request({ action: "deletePreview", nodeId: "file-1" });
    expect(preview).toMatchObject({
      action: "deletePreview",
      node: { nodeId: "file-1" },
      affected: { fileCount: 1, sizeBytes: 12 },
    });
    if (preview.action !== "deletePreview") throw new Error("unexpected preview");
    expect(preview.confirmToken).toMatch(/^[0-9a-f]{12}$/u);
    expect(drive.deleted).toEqual([]);

    await expect(
      space.request({
        action: "deleteConfirm",
        nodeId: "file-1",
        confirmToken: preview.confirmToken,
      }),
    ).resolves.toMatchObject({ action: "deleteConfirm", node: { nodeId: "file-1" } });
    expect(drive.deleted).toEqual(["file-1"]);
  });

  it("uploads bytes through the shared prepare/object/commit path and reads preview bytes", async () => {
    const drive = new FakeDrive();
    const fetchImpl = fakeFetch();
    const space = service(drive, fetchImpl);

    await expect(
      space.request({
        action: "uploadBytes",
        name: "report.pdf",
        parentPath: "/",
        bytes: new Uint8Array([1, 2, 3, 4]),
      }),
    ).resolves.toMatchObject({
      action: "upload",
      node: { nodeId: "uploaded-1", name: "report.pdf", mimeType: "application/pdf" },
      overwritten: false,
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://oss.example.test/upload",
      expect.objectContaining({ method: "POST" }),
    );

    const content = await space.request({ action: "readContent", nodeId: "file-1" });
    expect(content).toMatchObject({
      action: "content",
      mimeType: "text/plain",
      fileName: "notes.txt",
      sizeBytes: 11,
    });
    if (content.action !== "content") throw new Error("unexpected content");
    expect(new TextDecoder().decode(content.bytes)).toBe("hello space");

    await expect(
      space.request({ action: "uploadBytes", name: "empty.txt", parentPath: "/", bytes: new Uint8Array() }),
    ).rejects.toMatchObject({ code: "INVALID_ARGS" });
    await expect(
      space.request({ action: "uploadBytes", name: "../escape.txt", parentPath: "/", bytes: new Uint8Array([1]) }),
    ).rejects.toMatchObject({ code: "INVALID_ARGS" });
  });

  it("preserves permission and auth error codes for the page to explain", async () => {
    const drive = new FakeDrive();
    drive.failWith = new SpaceError("UNAUTHORIZED", "Not signed in to MiniMax Code.");
    const space = service(drive);
    await expect(space.request({ action: "list", spacePath: "/" })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    drive.failWith = new SpaceError("FORBIDDEN", "Forbidden");
    await expect(space.request({ action: "quota" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
