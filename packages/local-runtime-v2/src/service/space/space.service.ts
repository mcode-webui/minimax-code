import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve as resolvePath } from "node:path";

import {
  DesktopSpaceDriveBackend,
  type DesktopSpaceGateway,
} from "@mavis/agent-tools/desktop/space-drive-backend";
import {
  SpaceDeleteConfirmations,
  SpaceError,
  deleteSpace,
  favoriteSpace,
  formatNode,
  getNodeById,
  inferMimeType,
  isFolderNode,
  isLegacyNodeId,
  isLinkNode,
  listSpace,
  mkdirSpace,
  moveSpace,
  nodeFsSpaceLocalFileAccess,
  quotaSpace,
  renameSpace,
  searchSpace,
  toSpaceError,
  uploadSpace,
  type SpaceDriveBackend,
  type SpaceNode,
  type SpaceOperationContext,
} from "@mavis/agent-tools/space";
import {
  LocalMatrixClient,
  type LocalMatrixClientOptions,
} from "@mavis/local-runtime";

import type {
  SpaceServiceAffected,
  SpaceServiceNode,
  SpaceServiceQuota,
  SpaceServiceRequest,
  SpaceServiceResponse,
} from "./contracts.js";

/** One file uploaded through the WebUI page. Mirrors the Space page's 20 MiB guidance. */
export const SPACE_SERVICE_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
/** Bound on a single proxied preview/download read; larger files use the browser's download path. */
export const SPACE_SERVICE_MAX_CONTENT_BYTES = 25 * 1024 * 1024;
export const SPACE_SERVICE_MAX_NAME_BYTES = 255;

export interface CreateSpaceServiceOptions {
  readonly authContextGetter?: LocalMatrixClientOptions["authContextGetter"];
  readonly authContextInvalidator?: LocalMatrixClientOptions["authContextInvalidator"];
  readonly routingContextGetter?: LocalMatrixClientOptions["routingContextGetter"];
  readonly fetchImpl?: LocalMatrixClientOptions["fetchImpl"];
  /** Test seam: a backend that does not talk to the managed gateway. */
  readonly drive?: SpaceDriveBackend;
}

export class SpaceService {
  private readonly drive: SpaceDriveBackend;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly confirmations = new SpaceDeleteConfirmations();

  constructor(options: CreateSpaceServiceOptions = {}) {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.fetchImpl = fetchImpl;
    const gateway: DesktopSpaceGateway =
      options.drive
        ? { requestGatewayJson: async () => ({}) }
        : new LocalMatrixClient({
            ...(options.authContextGetter
              ? { authContextGetter: options.authContextGetter }
              : {}),
            ...(options.authContextInvalidator
              ? { authContextInvalidator: options.authContextInvalidator }
              : {}),
            ...(options.routingContextGetter
              ? { routingContextGetter: options.routingContextGetter }
              : {}),
            fetchImpl,
          });
    this.drive = options.drive ?? new DesktopSpaceDriveBackend(gateway);
  }

  async request(request: SpaceServiceRequest): Promise<SpaceServiceResponse> {
    try {
      return await this.execute(request);
    } catch (error) {
      throw toSpaceError(error);
    }
  }

  private context(): SpaceOperationContext {
    return {
      drive: this.drive,
      sessionId: "webui-space",
      fetchImpl: this.fetchImpl,
      resolveLocalPath: async (input) => resolvePath(input),
      localFiles: nodeFsSpaceLocalFileAccess,
      confirmations: this.confirmations,
      now: () => Date.now(),
      randomToken: () => randomBytes(6).toString("hex"),
    };
  }

  private async execute(request: SpaceServiceRequest): Promise<SpaceServiceResponse> {
    const ctx = this.context();
    switch (request.action) {
      case "list": {
        if (request.favoriteOnly === true) {
          if (request.nodeId !== undefined || request.spacePath !== undefined) {
            throw new SpaceError(
              "INVALID_ARGS",
              "favoriteOnly lists favorites across every folder; do not give a folder.",
            );
          }
          const result = await listSpace(ctx, {
            favorite_only: true,
            ...(request.offset === undefined ? {} : { offset: request.offset }),
            ...(request.limit === undefined ? {} : { limit: request.limit }),
          });
          return {
            action: "list",
            dir: null,
            items: result.items.map(toNode),
            hasMore: result.has_more,
            nextOffset: result.next_offset,
          };
        }
        const result = await listSpace(ctx, {
          ...(request.nodeId !== undefined ? { node_id: request.nodeId } : {}),
          ...(request.spacePath !== undefined ? { space_path: request.spacePath } : {}),
          ...(request.nodeId === undefined && request.spacePath === undefined
            ? { space_path: "/" }
            : {}),
          ...(request.offset === undefined ? {} : { offset: request.offset }),
          ...(request.limit === undefined ? {} : { limit: request.limit }),
        });
        return {
          action: "list",
          dir: result.dir,
          items: result.items.map(toNode),
          hasMore: result.has_more,
          nextOffset: result.next_offset,
        };
      }
      case "search": {
        const result = await searchSpace(ctx, {
          keyword: request.keyword,
          ...(request.limit === undefined ? {} : { limit: request.limit }),
        });
        return {
          action: "search",
          keyword: request.keyword.trim(),
          items: result.items.map(toNode),
          hasMore: result.has_more,
        };
      }
      case "quota": {
        const quota = await quotaSpace(ctx);
        return {
          action: "quota",
          quota: {
            usedBytes: quota.used_bytes ?? 0,
            quotaBytes: quota.quota_bytes ?? 0,
            availableBytes: quota.available_bytes ?? 0,
            maxFileBytes: quota.max_file_bytes ?? 0,
          },
        };
      }
      case "stat": {
        const result = await getNodeById(ctx.drive, requireNodeId(request.nodeId), undefined);
        return { action: "stat", node: toNode(formatNode(result.node, result.path)) };
      }
      case "mkdir": {
        const spacePath = requireSpacePath(request.spacePath);
        const result = await mkdirSpace(ctx, { space_path: spacePath });
        return { action: "mkdir", node: toNode(result.node) };
      }
      case "rename": {
        const result = await renameSpace(ctx, {
          node_id: requireNodeId(request.nodeId),
          new_name: request.newName,
        });
        return { action: "rename", node: toNode(result.node) };
      }
      case "move": {
        const result = await moveSpace(ctx, {
          node_id: requireNodeId(request.nodeId),
          to_folder: request.toFolder,
          ...(request.onConflict === undefined ? {} : { on_conflict: request.onConflict }),
        });
        return { action: "move", node: toNode(result.node) };
      }
      case "favorite": {
        const nodeId = requireNodeId(request.nodeId);
        const result = await favoriteSpace(ctx, {
          node_ids: [nodeId],
          favorited: request.favorited,
        });
        const failed = Array.isArray(result.failed) ? result.failed : [];
        if (failed.length > 0) {
          const failure = failed[0] as { code?: unknown; message?: unknown };
          throw new SpaceError(
            typeof failure.code === "string"
              ? (failure.code as SpaceError["code"])
              : "UPSTREAM",
            typeof failure.message === "string"
              ? failure.message
              : "Space favorite update failed.",
          );
        }
        return {
          action: "favorite",
          nodeId,
          favorited: request.favorited,
          updatedCount: typeof result.updated_count === "number" ? result.updated_count : 1,
        };
      }
      case "deletePreview": {
        const nodeId = requireNodeId(request.nodeId);
        const result = await deleteSpace(ctx, { node_id: nodeId });
        return {
          action: "deletePreview",
          node: toNode(result.node as SpaceNode),
          confirmToken: String(result.confirm_token ?? ""),
          expiresAt: Number(result.expires_at ?? 0),
          ...affectedOf(result),
        };
      }
      case "deleteConfirm": {
        const result = await deleteSpace(ctx, {
          node_id: requireNodeId(request.nodeId),
          confirm_token: request.confirmToken,
        });
        return {
          action: "deleteConfirm",
          node: toNode(result.node as SpaceNode),
          ...affectedOf(result),
        };
      }
      case "uploadBytes":
        return this.uploadBytes(request);
      case "readContent":
        return this.readContent(request.nodeId);
    }
  }

  private async uploadBytes(
    request: Extract<SpaceServiceRequest, { readonly action: "uploadBytes" }>,
  ): Promise<SpaceServiceResponse> {
    const name = requireFileName(request.name);
    const size = request.bytes.byteLength;
    if (size === 0) {
      throw new SpaceError("INVALID_ARGS", "Space does not accept empty files.");
    }
    if (size > SPACE_SERVICE_MAX_UPLOAD_BYTES) {
      throw new SpaceError(
        "TOO_LARGE",
        `File exceeds the ${SPACE_SERVICE_MAX_UPLOAD_BYTES}-byte upload limit.`,
      );
    }
    let parentPath = request.parentPath;
    if (request.nodeId === undefined && parentPath === undefined && request.parentId !== undefined) {
      if (request.parentId === "" || request.parentId === "root") {
        parentPath = "/";
      } else {
        const folder = await getNodeById(this.drive, request.parentId, undefined);
        if (!isFolderNode(folder.node)) {
          throw new SpaceError("INVALID_ARGS", `${request.parentId} is a file, not a folder.`);
        }
        parentPath = folder.path ?? "/";
      }
    }
    const directory = await mkdtemp(join(tmpdir(), "mavis-space-upload-"));
    const tempPath = join(directory, `upload${extensionOf(name)}`);
    try {
      await writeFile(tempPath, request.bytes, { flag: "wx" });
      const result = await uploadSpace(this.context(), {
        local_path: tempPath,
        ...(request.nodeId !== undefined
          ? {
              node_id: requireNodeId(request.nodeId),
              ...(request.expectUpdatedAt === undefined
                ? {}
                : { expect_updated_at: request.expectUpdatedAt }),
            }
          : {
              to_folder: parentPath ?? "/",
              name,
              ...(request.onConflict === undefined
                ? {}
                : { on_conflict: request.onConflict }),
            }),
      });
      return {
        action: "upload",
        node: toNode(result.node),
        overwritten: result.overwritten,
      };
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async readContent(nodeIdInput: string): Promise<SpaceServiceResponse> {
    const nodeId = requireNodeId(nodeIdInput);
    if (isLegacyNodeId(nodeId)) {
      throw new SpaceError("NOT_ALLOWED", `${nodeId} is a legacy item and cannot be read.`);
    }
    const resolved = await getNodeById(this.drive, nodeId, undefined);
    const node = resolved.node;
    if (isFolderNode(node)) {
      throw new SpaceError("INVALID_ARGS", `${node.name} is a folder, not a file.`);
    }
    if (isLinkNode(node)) {
      throw new SpaceError("NOT_ALLOWED", `${node.name} is a link and has no file content.`);
    }
    const url = await this.drive.getDownloadUrl(nodeId, undefined);
    let response: Response;
    try {
      response = await this.fetchImpl(url);
    } catch {
      throw new SpaceError("UPSTREAM", "Space content download failed.", true);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new SpaceError("UPSTREAM", `Space content download failed: HTTP ${response.status}.`, true);
    }
    const declared = Number(response.headers.get("content-length") ?? Number.NaN);
    if (Number.isFinite(declared) && declared > SPACE_SERVICE_MAX_CONTENT_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new SpaceError("TOO_LARGE", "Space file is too large to preview.");
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > SPACE_SERVICE_MAX_CONTENT_BYTES) {
      throw new SpaceError("TOO_LARGE", "Space file is too large to preview.");
    }
    const mimeType = node.mime_type?.trim() || inferMimeType(node.name);
    return {
      action: "content",
      node: toNode(formatNode(node, resolved.path)),
      mimeType,
      fileName: node.name,
      sizeBytes: bytes.byteLength,
      bytes,
    };
  }
}

export function createSpaceService(
  options: CreateSpaceServiceOptions = {},
): SpaceService {
  return new SpaceService(options);
}

function toNode(node: SpaceNode): SpaceServiceNode {
  return {
    nodeId: node.node_id,
    path: node.path,
    name: node.name,
    type: node.type,
    ...(node.size_bytes === undefined ? {} : { sizeBytes: node.size_bytes }),
    ...(node.mime_type === undefined ? {} : { mimeType: node.mime_type }),
    updatedAt: node.updated_at,
    readonly: node.readonly,
    ...(node.is_favorited === undefined ? {} : { favorited: node.is_favorited }),
    ...(node.website === true ? { website: true } : {}),
    ...(node.link === undefined ? {} : { link: node.link }),
  };
}

function affectedOf(result: Record<string, unknown>): {
  readonly affected?: SpaceServiceAffected;
} {
  const raw = result.affected as
    | { readonly file_count?: unknown; readonly size_bytes?: unknown }
    | undefined;
  if (
    raw === undefined ||
    typeof raw.file_count !== "number" ||
    typeof raw.size_bytes !== "number"
  ) {
    return {};
  }
  return {
    affected: {
      fileCount: raw.file_count,
      sizeBytes: raw.size_bytes,
    },
  };
}

function requireNodeId(value: string): string {
  const nodeId = value.trim();
  if (!nodeId) throw new SpaceError("INVALID_ARGS", "nodeId must not be empty.");
  return nodeId;
}

function requireSpacePath(value: string): string {
  const path = value.trim();
  if (!path) throw new SpaceError("INVALID_ARGS", "spacePath must not be empty.");
  return path;
}

function requireFileName(value: string): string {
  const name = value.trim();
  if (!name || name === "." || name === ".." || /[\\/\0]/u.test(name)) {
    throw new SpaceError("INVALID_ARGS", "File name is invalid.");
  }
  if (Buffer.byteLength(name, "utf8") > SPACE_SERVICE_MAX_NAME_BYTES) {
    throw new SpaceError("INVALID_ARGS", "File name is too long.");
  }
  return name;
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  const extension = name.slice(dot);
  return /^[.][A-Za-z0-9]{1,16}$/u.test(extension) ? extension : "";
}
