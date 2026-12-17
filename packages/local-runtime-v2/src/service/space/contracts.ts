/** Process-local Space surface shared by the Desktop-compatible tools and the WebUI page. */

export interface SpaceServiceNode {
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

export interface SpaceServiceQuota {
  readonly usedBytes: number;
  readonly quotaBytes: number;
  readonly availableBytes: number;
  readonly maxFileBytes: number;
}

export interface SpaceServiceAffected {
  readonly fileCount: number;
  readonly sizeBytes: number;
}

export type SpaceServiceRequest =
  | {
      readonly action: "list";
      readonly nodeId?: string;
      readonly spacePath?: string;
      readonly favoriteOnly?: boolean;
      readonly offset?: number;
      readonly limit?: number;
    }
  | {
      readonly action: "search";
      readonly keyword: string;
      readonly limit?: number;
    }
  | { readonly action: "quota" }
  | { readonly action: "stat"; readonly nodeId: string }
  | { readonly action: "mkdir"; readonly spacePath: string }
  | {
      readonly action: "rename";
      readonly nodeId: string;
      readonly newName: string;
    }
  | {
      readonly action: "move";
      readonly nodeId: string;
      readonly toFolder: string;
      readonly onConflict?: "fail" | "rename" | "overwrite";
    }
  | {
      readonly action: "favorite";
      readonly nodeId: string;
      readonly favorited: boolean;
    }
  | { readonly action: "deletePreview"; readonly nodeId: string }
  | {
      readonly action: "deleteConfirm";
      readonly nodeId: string;
      readonly confirmToken: string;
    }
  | {
      readonly action: "uploadBytes";
      readonly name: string;
      readonly parentPath?: string;
      readonly parentId?: string;
      readonly bytes: Uint8Array;
      readonly onConflict?: "fail" | "rename";
      readonly nodeId?: string;
      readonly expectUpdatedAt?: number;
    }
  | { readonly action: "readContent"; readonly nodeId: string };

export type SpaceServiceResponse =
  | {
      readonly action: "list";
      readonly dir: string | null;
      readonly items: readonly SpaceServiceNode[];
      readonly hasMore: boolean;
      readonly nextOffset: number;
    }
  | {
      readonly action: "search";
      readonly keyword: string;
      readonly items: readonly SpaceServiceNode[];
      readonly hasMore: boolean;
    }
  | { readonly action: "quota"; readonly quota: SpaceServiceQuota }
  | { readonly action: "stat"; readonly node: SpaceServiceNode }
  | {
      readonly action: "mkdir" | "rename" | "move";
      readonly node: SpaceServiceNode;
    }
  | {
      readonly action: "favorite";
      readonly nodeId: string;
      readonly favorited: boolean;
      readonly updatedCount: number;
    }
  | {
      readonly action: "deletePreview";
      readonly node: SpaceServiceNode;
      readonly confirmToken: string;
      readonly expiresAt: number;
      readonly affected?: SpaceServiceAffected;
    }
  | {
      readonly action: "deleteConfirm";
      readonly node: SpaceServiceNode;
      readonly affected?: SpaceServiceAffected;
    }
  | {
      readonly action: "upload";
      readonly node: SpaceServiceNode;
      readonly overwritten: boolean;
    }
  | {
      readonly action: "content";
      readonly node: SpaceServiceNode;
      readonly mimeType: string;
      readonly fileName: string;
      readonly sizeBytes: number;
      readonly bytes: Uint8Array;
    };
