/**
 * Wire contract for the Space (资料空间) page.
 *
 * The page lists the same archon-biz drive nodes the `space_*` Agent tools
 * operate on. Names are the node's metadata only; file bytes travel over the
 * loopback `/space-content` and `/space-upload` routes, never inside a
 * WebSocket frame.
 */

export interface WebuiSpaceNode {
  readonly nodeId: string;
  readonly path: string | null;
  readonly name: string;
  readonly type: "file" | "folder";
  readonly sizeBytes?: number;
  readonly mimeType?: string;
  readonly updatedAt: number;
  readonly readonly: boolean;
  readonly favorited?: boolean;
  readonly website?: boolean;
  readonly link?: string;
}

export interface WebuiSpaceQuota {
  readonly usedBytes: number;
  readonly quotaBytes: number;
  readonly availableBytes: number;
  readonly maxFileBytes: number;
}

export interface WebuiSpaceAffected {
  readonly fileCount: number;
  readonly sizeBytes: number;
}

export interface WebuiSpaceListRequest {
  readonly action: "list";
  readonly nodeId?: string;
  readonly spacePath?: string;
  readonly favoriteOnly?: boolean;
  readonly offset?: number;
  readonly limit?: number;
}

export interface WebuiSpaceSearchRequest {
  readonly action: "search";
  readonly keyword: string;
  readonly limit?: number;
}

export interface WebuiSpaceQuotaRequest {
  readonly action: "quota";
}

export interface WebuiSpaceStatRequest {
  readonly action: "stat";
  readonly nodeId: string;
}

export interface WebuiSpaceMkdirRequest {
  readonly action: "mkdir";
  readonly spacePath: string;
}

export interface WebuiSpaceRenameRequest {
  readonly action: "rename";
  readonly nodeId: string;
  readonly newName: string;
}

export interface WebuiSpaceMoveRequest {
  readonly action: "move";
  readonly nodeId: string;
  readonly toFolder: string;
  readonly onConflict?: "fail" | "rename" | "overwrite";
}

export interface WebuiSpaceFavoriteRequest {
  readonly action: "favorite";
  readonly nodeId: string;
  readonly favorited: boolean;
}

export interface WebuiSpaceDeletePreviewRequest {
  readonly action: "deletePreview";
  readonly nodeId: string;
}

export interface WebuiSpaceDeleteConfirmRequest {
  readonly action: "deleteConfirm";
  readonly nodeId: string;
  readonly confirmToken: string;
}

export type WebuiSpaceRequest =
  | WebuiSpaceListRequest
  | WebuiSpaceSearchRequest
  | WebuiSpaceQuotaRequest
  | WebuiSpaceStatRequest
  | WebuiSpaceMkdirRequest
  | WebuiSpaceRenameRequest
  | WebuiSpaceMoveRequest
  | WebuiSpaceFavoriteRequest
  | WebuiSpaceDeletePreviewRequest
  | WebuiSpaceDeleteConfirmRequest;

export type WebuiSpaceResponse =
  | {
      readonly action: "list";
      readonly dir: string | null;
      readonly items: readonly WebuiSpaceNode[];
      readonly hasMore: boolean;
      readonly nextOffset: number;
    }
  | {
      readonly action: "search";
      readonly keyword: string;
      readonly items: readonly WebuiSpaceNode[];
      readonly hasMore: boolean;
    }
  | { readonly action: "quota"; readonly quota: WebuiSpaceQuota }
  | { readonly action: "stat"; readonly node: WebuiSpaceNode }
  | {
      readonly action: "mkdir" | "rename" | "move";
      readonly node: WebuiSpaceNode;
    }
  | {
      readonly action: "favorite";
      readonly nodeId: string;
      readonly favorited: boolean;
      readonly updatedCount: number;
    }
  | {
      readonly action: "deletePreview";
      readonly node: WebuiSpaceNode;
      readonly confirmToken: string;
      readonly expiresAt: number;
      readonly affected?: WebuiSpaceAffected;
    }
  | {
      readonly action: "deleteConfirm";
      readonly node: WebuiSpaceNode;
      readonly affected?: WebuiSpaceAffected;
    }
  | {
      readonly action: "upload";
      readonly node: WebuiSpaceNode;
      readonly overwritten: boolean;
    };

/** One file's bytes for preview or download; served by the HTTP route. */
export interface WebuiSpaceContent {
  readonly node: WebuiSpaceNode;
  readonly mimeType: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly bytes: Uint8Array;
}

export interface WebuiSpaceUploadRequest {
  readonly name: string;
  readonly parentPath?: string;
  readonly parentId?: string;
  readonly onConflict?: "fail" | "rename";
  readonly nodeId?: string;
  readonly expectUpdatedAt?: number;
  readonly bytes: Uint8Array;
}

export type WebuiSpaceUploadResult = Extract<
  WebuiSpaceResponse,
  { readonly action: "upload" }
>;

/** The 20 MiB single-file limit the Desktop import flow advertises. */
export const WEBUI_SPACE_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
