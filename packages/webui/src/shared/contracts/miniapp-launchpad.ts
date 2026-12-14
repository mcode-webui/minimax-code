// The Launchpad read's wire contract.
//
// A creation is an ordinary Session building a Mini App; the Launchpad lists its
// records. This module carries the row a surface renders — identity, bounded
// title and status — not the requirements body or the workspace path, which are
// detail reads of their own.

export type WebuiMiniAppCreationStatus =
  | "building"
  | "waiting"
  | "ready"
  | "failed"
  | "interrupted";

/** One record as the Launchpad lists it. */
export interface WebuiMiniAppCreationSummary {
  readonly id: string;
  readonly pluginId: string;
  /** The person's words, truncated to a list row's length by the runtime. */
  readonly title: string;
  readonly status: WebuiMiniAppCreationStatus;
  readonly createdAt: number;
  readonly sessionId?: string;
  readonly sourceSessionId?: string;
  readonly recommendationId?: string;
}

/** The body `listMiniAppLaunchpad` answers with. */
export interface WebuiMiniAppLaunchpadState {
  readonly creations: readonly WebuiMiniAppCreationSummary[];
}

/** One record in full, for the detail read and the creation that just started. */
export interface WebuiMiniAppCreation {
  readonly id: string;
  readonly pluginId: string;
  readonly requirements: string;
  readonly status: WebuiMiniAppCreationStatus;
  readonly createdAt: number;
  readonly sessionId?: string;
  readonly sourceSessionId?: string;
  readonly recommendationId?: string;
  readonly sourceSummary?: string;
  readonly sourceTitle?: string;
  readonly sourceCapturedAt?: number;
  readonly workspaceDir?: string;
  readonly error?: string;
}

/** The body that names one of the two ways to address a creation. */
export interface WebuiMiniAppCreationLookup {
  readonly creationId?: string;
  readonly sessionId?: string;
}

/** What a stop or remove answers: the mutation happened, nothing else to read. */
export interface WebuiMiniAppCreationMutation {
  readonly success: true;
}
