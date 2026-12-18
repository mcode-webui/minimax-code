// Sessions capability port.
//
// The session's own lifecycle: list, tree, create, archive, delete, update, fork
// and the per-session usage read, with the loader/creator types those members
// take. The session records themselves are this file's, and the message half is
// `transcript/session-read-port.ts`.
//
// Every method stays optional — `undefined` means "the operation is not wired".

import type { WebuiClientProject, WebuiClientSessionPage, WebuiClientSessionTreePage } from "./session-view.js";
import type { WebuiForkSessionRequest, WebuiForkSessionResult, WebuiGetSessionForkOptionsRequest, WebuiGetSessionForkOptionsResult, WebuiUpdateSessionRequest, WebuiUpdateSessionResult, WebuiSessionLookupResult, WebuiSidebarState, WebuiSidebarPinRequest, WebuiSidebarPinResult, WebuiSidebarSectionUpdateRequest, WebuiSidebarSectionUpdateResult, WebuiSidebarSectionCreateRequest, WebuiSidebarSectionCreateResult, WebuiSidebarSectionDeleteRequest, WebuiSidebarSectionDeleteResult, WebuiSidebarItemMoveRequest, WebuiSidebarItemMoveResult, WebuiSidebarBlockOrderRequest, WebuiSidebarBlockOrderResult, WebuiSidebarSessionOrderRequest, WebuiSidebarSessionOrderResult, WebuiSidebarPinnedOrderRequest, WebuiSidebarPinnedOrderResult, WebuiProjectRenameRequest, WebuiProjectRenameResult } from "../../../../shared/contracts/session.js";

export interface SessionPort {
  readonly loadProjects?: () => Promise<readonly WebuiClientProject[]>;
  /** Runtime pins plus sidebar-sections state; absent on hosts without it. */
  readonly getSidebarState?: () => Promise<WebuiSidebarState>;
  readonly pinSidebarItem?: (
    request: WebuiSidebarPinRequest,
  ) => Promise<WebuiSidebarPinResult>;
  readonly updateSidebarSection?: (
    request: WebuiSidebarSectionUpdateRequest,
  ) => Promise<WebuiSidebarSectionUpdateResult>;
  readonly createSidebarSection?: (
    request: WebuiSidebarSectionCreateRequest,
  ) => Promise<WebuiSidebarSectionCreateResult>;
  readonly deleteSidebarSection?: (
    request: WebuiSidebarSectionDeleteRequest,
  ) => Promise<WebuiSidebarSectionDeleteResult>;
  readonly moveSidebarItem?: (
    request: WebuiSidebarItemMoveRequest,
  ) => Promise<WebuiSidebarItemMoveResult>;
  readonly setSidebarBlockOrder?: (
    request: WebuiSidebarBlockOrderRequest,
  ) => Promise<WebuiSidebarBlockOrderResult>;
  readonly setSidebarSessionOrder?: (
    request: WebuiSidebarSessionOrderRequest,
  ) => Promise<WebuiSidebarSessionOrderResult>;
  readonly setSidebarPinnedOrder?: (
    request: WebuiSidebarPinnedOrderRequest,
  ) => Promise<WebuiSidebarPinnedOrderResult>;
  readonly renameProject?: (
    request: WebuiProjectRenameRequest,
  ) => Promise<WebuiProjectRenameResult>;
  readonly listArchivedSessions?: () => Promise<WebuiClientSessionPage>;
  readonly loadSessions?: WebuiClientSessionLoader;
  readonly loadSessionTree?: WebuiClientSessionTreeLoader;
  readonly getSession?: (request: { readonly id: string }) => Promise<WebuiSessionLookupResult>;
  readonly createSession?: WebuiClientSessionCreator;
  readonly archiveSession?: (request: {
    readonly id: string;
    readonly archived?: boolean;
  }) => Promise<{ readonly success?: boolean }>;
  readonly deleteSession?: (request: {
    readonly id: string;
  }) => Promise<{ readonly success?: boolean }>;
  readonly updateSession?: (
    request: WebuiUpdateSessionRequest,
  ) => Promise<WebuiUpdateSessionResult>;
  readonly getSessionForkOptions?: (
    request: WebuiGetSessionForkOptionsRequest,
  ) => Promise<WebuiGetSessionForkOptionsResult>;
  readonly forkSession?: (
    request: WebuiForkSessionRequest,
  ) => Promise<WebuiForkSessionResult>;
  readonly getSessionUsage?: (request: {
    readonly id: string;
  }) => Promise<Record<string, unknown>>;
}

export type WebuiClientSessionTreeLoader = (
  cursor?: string,
) => Promise<WebuiClientSessionTreePage>;

export type WebuiClientSessionLoader = (
  cursor?: string,
) => Promise<WebuiClientSessionPage>;

export interface WebuiClientCreateSessionRequest {
  readonly name: string;
  /** Optional: absent means "use the default workspace" (harness resolves it). */
  readonly workspaceDir?: string;
  readonly teamModeOff?: boolean;
  /** Initial draft model selection, including its payment source. */
  readonly model?: import("../../../../shared/contracts/models.js").WebuiModelSelection;
  /** What the session runs as; see `WebuiCreateSessionRequest.appMode`. */
  readonly appMode?: "coding" | "work";
}

export interface WebuiClientCreateSessionResult {
  readonly sessionId?: string;
  readonly session?: {
    readonly sessionId?: string;
    readonly workspaceDir?: string;
  };
}

export type WebuiClientSessionCreator = (
  request: WebuiClientCreateSessionRequest,
) => Promise<WebuiClientCreateSessionResult>;

/**
 * The created session's id, or `undefined` when the response carried none.
 *
 * The response carries the id in one of two places depending on the host's
 * generation — `sessionId` at the top level, or nested under `session` — and
 * every creation flow has to settle on the created destination before it can
 * adopt anything onto it. It is published here rather than declared per caller
 * because the response type is this module's.
 */
export function createdWebuiSessionId(
  result: WebuiClientCreateSessionResult,
): string | undefined {
  return result.sessionId?.trim() || result.session?.sessionId?.trim() || undefined;
}
