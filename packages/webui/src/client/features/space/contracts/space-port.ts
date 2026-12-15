import type {
  WebuiSpaceRequest,
  WebuiSpaceResponse,
} from "../../../../shared/contracts/space.js";

export interface WebuiSpaceUploadUrlRequest {
  readonly name: string;
  readonly parentPath?: string;
  readonly parentId?: string;
  readonly onConflict?: "fail" | "rename";
  readonly nodeId?: string;
  readonly expectUpdatedAt?: number;
}

/** The Space page's transport seam; every member is optional like the other ports. */
export interface SpacePort {
  readonly space?: (request: WebuiSpaceRequest) => Promise<WebuiSpaceResponse>;
  readonly spaceContentUrl?: (
    nodeId: string,
    options?: { readonly download?: string },
  ) => string;
  readonly spaceUploadUrl?: (request: WebuiSpaceUploadUrlRequest) => string;
}
