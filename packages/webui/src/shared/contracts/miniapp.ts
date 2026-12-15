// Wire contract record: every exported declaration below records its wire
// purpose, its producer and its consumers, verified against the tree.
// Documentation only.
//
// | Declaration | Wire purpose | Producer | Consumers |
// | --- | --- | --- | --- |
// | `WebuiMiniAppRuntimeStatus` | The states a Mini App row can be in, as the runtime reports them. | Runtime `MiniAppSurfaceSummary.runtime.status` (`@mavis/shared/miniapp-surface`), copied field by field in `runtime/harness/miniapp.ts`. | `WebuiMiniAppSummary`; the row a picker renders. |
// | `WebuiMiniAppSummary` | One catalogue row: identity, display copy and the runtime state, which is what tells a stopped Mini App from a running one. | `listMiniApps` and the `miniApp` half of `openMiniApp` (`runtime/harness/miniapp.ts`; CliService). | `shared/operation-names.ts`; `runtime/port.ts`; `server/operation/handlers/miniapp.ts`. |
// | `WebuiMiniAppList` | The envelope `listMiniApps` answers with, as the runtime answers it: rows and nothing else, because the runtime has no view of presentation. | `runtime/harness/miniapp.ts` (`listMiniApps`; CliService). | `runtime/port.ts`; `server/operation/handlers/miniapp.ts`. |
// | `WebuiMiniAppPresentation` | Whether a standalone presentation is live for a plugin, and how many times one has been acquired. | `server/operation/handlers/miniapp.ts` from `server/miniapp/presentation-lease.ts` — never a constant. | `WebuiMiniAppCatalogueRow`; `client/features/miniapp/projection/miniapp-view.ts`. |
// | `WebuiMiniAppCatalogueRow` | One catalogue row as the service answers it: the runtime's row plus the live presentation. | `server/operation/handlers/miniapp.ts`. | `client/features/miniapp/projection/miniapp-view.ts`; `client/features/miniapp/ui/MiniAppView.public.tsx`. |
// | `WebuiMiniAppCatalogue` | The body `listMiniApps` answers with, presentation facts included. | `server/operation/handlers/miniapp.ts`. | `shared/operation-names.ts`; `client/features/miniapp/contracts/miniapp-port.ts`. |
// | `WebuiMiniAppPresentationState` | One frame of `watchMiniAppPresentation`: the lease a standalone document took, and whether the session its deep link names is still present. | `server/operation/handlers/miniapp.ts` (the stream's first and only frame). | `client/features/miniapp/application/miniapp-workflows.ts`; `client/features/miniapp/ui/MiniAppStandalone.public.tsx`. |
// | `WebuiMiniAppView` | Where the client frames a started Mini App: the loopback proxy's URL, with the plugin it belongs to. It never carries the Mini App's own origin, surface path or launch credential. | `openMiniApp` (`server/operation/handlers/miniapp.ts`, from `server/miniapp/proxy.ts` `viewUrl`). | `shared/operation-names.ts`; unverified — no importer yet; the panel that frames `viewUrl` is a later slice of the same work. |
// | `WebuiMiniAppSurfaceReport` | One document's visible/hidden Mini App tabs, reported for Host memory protection. | `client/features/miniapp/application/miniapp-workflows.ts` (`reportSurfaces`). | `server/operation/miniapp.ts`; `server/operation/handlers/miniapp.ts`. |

import type {
  MiniAppFileHandler,
  MiniAppSurfaceReport,
  MiniAppVisibleSurface,
} from "@mavis/shared/miniapp-surface";

/**
 * A Mini App's runtime state, as the runtime names it.
 *
 * Kept a closed union rather than a string: the picker decides whether to offer
 * "open" or "stop" from this field, and an unrecognised value would silently
 * become one of those two decisions.
 */
export type WebuiMiniAppRuntimeStatus =
  | "stopped"
  | "starting"
  | "running"
  | "stopping"
  | "failed"
  /** Asleep after capacity or pressure reclaim; opening it starts it again. */
  | "sleeping";

/**
 * One catalogue row.
 *
 * `runtime.kind` is present because a Mini App's runtime is a process here and
 * the panel reads the kind before the status; a second kind would be a different
 * surface, not another status.
 */
export interface WebuiMiniAppSummary {
  readonly pluginId: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly iconUrl?: string;
  /**
   * Whether the runtime may start this package.
   *
   * Absent means "the runtime lists only startable packages", which is what the
   * older read answered. `false` marks a row from the installed listing — a Mini
   * App the person disabled, which the catalogue offers to enable rather than to
   * open.
   */
  readonly enabled?: boolean;
  /**
   * Where the package came from.
   *
   * A local package and an official one are not changed by the same path: the
   * official one through the marketplace account, the local one on disk. The
   * row's own buttons need the source to choose, so the runtime publishes it
   * rather than leaving the surface to guess.
   */
  readonly source?: "official" | "local";
  /**
   * The marketplace carries a newer package than this client accepted.
   *
   * Copied field by field from the runtime's summary: absent means "nothing to
   * update", which is the same answer as "current". The row's update action is
   * offered only when the runtime says there is somewhere to go.
   */
  readonly updateAvailable?: boolean;
  /** File handlers the serving package declares; absent when it declares none. */
  readonly fileHandlers?: readonly MiniAppFileHandler[];
  readonly runtime: {
    readonly kind: "process";
    readonly status: WebuiMiniAppRuntimeStatus;
    readonly errorCode?: string;
    readonly ownership?: "other-client";
    readonly ownerClient?: string;
  };
}

/** The catalogue `listMiniApps` answers with, as the runtime answers it. */
export interface WebuiMiniAppList {
  readonly miniApps: readonly WebuiMiniAppSummary[];
}

/**
 * The live presentation of one Mini App, as the service records it.
 *
 * ADR 0020's lease: the standalone document declares its plugin, session and
 * presentation when it connects, and the service keeps the record until that
 * document's socket closes. So `detached` is "a standalone lease exists for this
 * plugin right now" and `presentationRevision` counts the acquisitions so far —
 * a fast detach and release that a poll would otherwise miss still moves the
 * number.
 *
 * Produced only from that record (`server/miniapp/presentation-lease.ts`). The
 * runtime has no view of presentation, which is why these fields are not on
 * `WebuiMiniAppSummary`: an adapter filling them in would have to invent a
 * constant.
 */
export interface WebuiMiniAppPresentation {
  readonly detached: boolean;
  /** Monotonic per plugin, and unchanged by a release. `0` means never acquired. */
  readonly presentationRevision: number;
}

/** One catalogue row as the service answers it: the runtime's row and its presentation. */
export interface WebuiMiniAppCatalogueRow
  extends WebuiMiniAppSummary,
    WebuiMiniAppPresentation {}

/** The body `listMiniApps` answers with. */
export interface WebuiMiniAppCatalogue {
  readonly miniApps: readonly WebuiMiniAppCatalogueRow[];
}

/**
 * One frame of `watchMiniAppPresentation`: the lease this standalone document
 * took, and what its deep link names.
 *
 * `presentationRevision` is the lease's own revision, not the plugin's whole
 * history: a separate tab that opened and closed before this one is somebody
 * else's presentation. There is no `detached` field because this document *is* the
 * standalone presentation — the fact is the connection.
 *
 * `session` is `"none"` for a home-page launch without a session. It is `"ended"`
 * only when the runtime confirmed there is no such session;
 * `"unresolved"` means lookup failed for another reason. Either way the answer is
 * reported rather than enforced: the Mini App is plugin-scoped, so a page outlives
 * the session it was opened from (ADR 0020).
 */
export interface WebuiMiniAppPresentationState {
  readonly pluginId: string;
  readonly sessionId?: string;
  readonly presentationRevision: number;
  readonly session: "live" | "ended" | "unresolved" | "none";
}

/**
 * One WebUI document's complete Mini App surface snapshot.
 *
 * The Host uses it to protect what a person can see from being slept. The
 * client id is only the service's key for replacing that document's previous
 * snapshot; the runtime never sees it.
 */
export type WebuiMiniAppSurfaceReport = MiniAppSurfaceReport;
/** One visible/hidden Mini App tab in a surface report. */
export type WebuiMiniAppSurfaceTab = MiniAppVisibleSurface;

/** A server-owned request for the client to show or close an agent-started app. */
export type WebuiMiniAppPresentationIntent =
  | {
      /** Changes whenever the host service process that owns the presenter changes. */
      readonly epoch: string;
      readonly revision: number;
      readonly action: "open";
      readonly sessionId: string;
      readonly pluginId: string;
      /**
       * The origin-relative page the Agent asked for, when it asked for one.
       *
       * The Agent's `open` action may name a path inside the Mini App; the host
       * resolves it against the Mini App's own origin. Absent means the Mini App's
       * declared surface, which is what the Agent gets when it names no path.
       */
      readonly path?: string;
    }
  | {
      /** Changes whenever the host service process that owns the presenter changes. */
      readonly epoch: string;
      readonly revision: number;
      readonly action: "close";
      readonly pluginId: string;
      readonly sessionId: string;
    };

/**
 * The longest origin-relative path a Mini App open may carry.
 *
 * The shipped runtime's own bound, copied rather than re-derived: the runtime
 * refuses a longer path before the surface ever sees it, so a client-side bound
 * that disagreed would refuse paths the product accepts.
 */
export const WEBUI_MINIAPP_OPEN_PATH_MAX_LENGTH = 4096;

/**
 * Whether a value is a legal origin-relative path for a Mini App open.
 *
 * The shipped runtime's surface rules, copied exactly: the path starts with
 * `/`, is not `//`, carries no control character, space, backslash or `#`, and
 * every `%` starts a two-hex-digit escape. The path is resolved against the
 * Mini App's own origin, so one that could leave that origin — or that carries a
 * fragment the page would never receive — is refused rather than normalised.
 *
 * Kept here because the client and the server both have to agree on it: the
 * server builds the URL the page is framed at, and the client names the path the
 * Agent asked for.
 */
export function isWebuiMiniAppOpenPath(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.length > WEBUI_MINIAPP_OPEN_PATH_MAX_LENGTH) return false;
  if (!value.startsWith("/")) return false;
  if (value.startsWith("//")) return false;
  if (/[\\\u0000-\u0020\u007f#]/u.test(value)) return false;
  if (/%(?![0-9a-f]{2})/iu.test(value)) return false;
  return true;
}

/**
 * What `openMiniApp` hands the client: the proxy's own loopback URL.
 *
 * `viewUrl` points at the WebUI's proxy, so the document the client frames is
 * same-machine and the credential the Mini App's guard demands is injected on
 * the way out. Neither that credential nor the Mini App's real origin has any
 * place in this record.
 */
export interface WebuiMiniAppView {
  readonly pluginId: string;
  readonly viewUrl: string;
  /**
   * The presentation-and-connection generation this service issued for this start.
   *
   * The client echoes it on every page-bridge call so a request, a response, an
   * event or a cancellation produced for a replaced frame cannot land in the
   * replacement. It is this service's counter, not the runtime's: the runtime's
   * process generation stays server-side with the rest of the launch coordinates.
   *
   * Absent means the host issues no generation, and the bridge then treats the
   * view as unaddressable — no page call may act as a presentation the service
   * cannot name. That is why the field is optional and why the client defaults it
   * to `0`, the value no registered generation ever has.
   */
  readonly connection?: number;
}

/**
 * The answer to a restart or update.
 *
 * The mutation is the product fact: once the runtime committed the replacement,
 * the app is updated even if this service could not re-open its proxy. A failed
 * re-open therefore does not become a failed update — the runtime is serving the
 * new package, and Desktop leaves the page to the person to start. `view` is
 * present exactly when the replacement could be framed again.
 */
export interface WebuiMiniAppRestartResult {
  readonly success: true;
  readonly view?: WebuiMiniAppView;
  /** True when the update applied but the new generation's page could not be served. */
  readonly reopenFailed?: true;
}

// ---------------------------------------------------------------------------
// The page bridge: the composer half, over `postMessage`.
//
// ADR 0020 lists "how a page's request identifier survives the `postMessage`
// boundary" as the one open implementation question, so the answer is written
// down here rather than left to the page and the host to guess at separately:
// the page mints the request id, the host echoes it in the reply, and a reply
// that names no live request is dropped.
//
// The shapes are the shipped contract's (`@mavis/shared/miniapp-surface`): the
// failure codes and the text bound are copied rather than imported because this
// module is a wire contract the browser bundle may hold, and the shipped module
// is the runtime's. A change there is a change here, and the two constants are
// pinned together by the bridge test.
// ---------------------------------------------------------------------------

/**
 * Absolute path on the Mini App's proxy origin that serves that Mini App's bridge script.
 *
 * The bridge is served per Mini App: it carries that Mini App's name, because
 * the routes it stamps and the storage it namespaces are that Mini App's own.
 */
export function webuiMiniAppBridgePath(pluginId: string): string {
  return `/__miniapp/${encodeURIComponent(pluginId)}/bridge.js`;
}

/** The page's append request, page → host. */
export const WEBUI_MINIAPP_BRIDGE_APPEND_REQUEST = "mcode:miniapp:message-append" as const;

/** The host's answer, host → page. */
export const WEBUI_MINIAPP_BRIDGE_APPEND_REPLY = "mcode:miniapp:message-append-result" as const;

/** The shipped contract's bound (`MINIAPP_COMPOSER_MAX_TEXT_LENGTH`). */
export const WEBUI_MINIAPP_COMPOSER_MAX_TEXT_LENGTH = 100_000;

/** The shipped contract's composer failure codes, in its order. */
export type WebuiMiniAppComposerFailureCode =
  | "user_cancelled"
  | "invalid_request"
  | "text_too_large"
  | "not_allowed"
  | "target_unavailable"
  | "result_unknown";

/**
 * What the page is told about one append.
 *
 * Success acknowledges a draft append — never a sent message and never a disk
 * commit. `user_cancelled` is the person declining the confirmation, and it is a
 * refusal like any other: the page cannot tell a decline from a policy refusal
 * apart from the code, and it must not retry either.
 */
export type WebuiMiniAppComposerResult =
  | { readonly success: true }
  | { readonly success: false; readonly code: WebuiMiniAppComposerFailureCode };

/** One append request, as the page sent it. */
export interface WebuiMiniAppBridgeAppendRequest {
  readonly requestId: string;
  readonly text: string;
}

/** The host's reply for one request. */
export interface WebuiMiniAppBridgeAppendReply {
  readonly type: typeof WEBUI_MINIAPP_BRIDGE_APPEND_REPLY;
  readonly requestId: string;
  readonly result: WebuiMiniAppComposerResult;
}

/**
 * One declared Mini App permission and whether it is on.
 *
 * `id` is the runtime's `domain:item` string, published unchanged: it is the value a
 * client sends back, so translating it here would create a second spelling of the
 * same decision.
 */
export interface WebuiMiniAppPermissionItem {
  readonly id: string;
  readonly enabled: boolean;
}

/**
 * One package's declared permissions, with the switches as stored.
 *
 * `source` says which half of the Plugin inventory answered — an official package
 * and a local one can serve the same id, and the stored decision follows the
 * package it was made for.
 */
export interface WebuiMiniAppPermissionList {
  readonly pluginId: string;
  readonly source: "local" | "official";
  readonly items: readonly WebuiMiniAppPermissionItem[];
}
