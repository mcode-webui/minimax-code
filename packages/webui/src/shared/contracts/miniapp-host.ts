// Wire contract for the page-side Host bridge (`window.miniapp.host.*`).
//
// The page script keeps the table of methods and shapes below, and the client
// host broker answers. Identity never travels from the page: the view supplies
// the plugin and session it framed, and the host derives UI and navigation state
// from the shell it is drawing.

import type {
  MiniAppHostErrorCode,
  MiniAppHostNavigationState,
  MiniAppHostUIState,
} from "@mavis/shared/miniapp-host";
import type { WebuiMiniAppComposerResult } from "./miniapp.js";

export const WEBUI_MINIAPP_BRIDGE_HOST_REQUEST = "mcode:miniapp:host-request" as const;
export const WEBUI_MINIAPP_BRIDGE_HOST_RESULT = "mcode:miniapp:host-result" as const;
export const WEBUI_MINIAPP_BRIDGE_HOST_EVENT = "mcode:miniapp:host-event" as const;

export type WebuiMiniAppHostRequest =
  | {
      readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST;
      readonly requestId: string;
      readonly method: "composer.append";
      readonly text: string;
    }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST; readonly requestId: string; readonly method: "ui.getState" }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST; readonly requestId: string; readonly method: "ui.unsubscribe"; readonly subscriptionId: string }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST; readonly requestId: string; readonly method: "ui.subscribe"; readonly subscriptionId: string }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST; readonly requestId: string; readonly method: "navigation.getState" }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST; readonly requestId: string; readonly method: "navigation.unsubscribe"; readonly subscriptionId: string }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST; readonly requestId: string; readonly method: "navigation.subscribe"; readonly subscriptionId: string }
  | { readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_REQUEST; readonly requestId: string; readonly method: "navigation.open"; readonly target: unknown };

export type WebuiMiniAppHostReplyResult =
  | { readonly success: true; readonly state: MiniAppHostUIState | MiniAppHostNavigationState }
  | { readonly success: true; readonly paused: true }
  | { readonly success: true; readonly result: { readonly status: "opened" } | { readonly status: "cancelled"; readonly reason: "user_cancelled" | "superseded" } }
  | { readonly success: true }
  | { readonly success: false; readonly code: string }
  | WebuiMiniAppComposerResult;

export interface WebuiMiniAppHostReply {
  readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_RESULT;
  readonly requestId: string;
  readonly result: WebuiMiniAppHostReplyResult;
}

export interface WebuiMiniAppHostStateEvent {
  readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_EVENT;
  readonly subscriptionId: string;
  readonly revision: number;
  readonly state: MiniAppHostUIState | MiniAppHostNavigationState;
}

export interface WebuiMiniAppHostErrorEvent {
  readonly type: typeof WEBUI_MINIAPP_BRIDGE_HOST_EVENT;
  readonly subscriptionId: string;
  readonly error: { readonly code: MiniAppHostErrorCode | string };
}

export type WebuiMiniAppHostEvent = WebuiMiniAppHostStateEvent | WebuiMiniAppHostErrorEvent;

const SUBSCRIPTION_ID = /^[A-Za-z0-9_-]{1,128}$/u;

export function isWebuiMiniAppHostSubscriptionId(value: unknown): value is string {
  return typeof value === "string" && SUBSCRIPTION_ID.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Reads one Host request from a message's data, or nothing when malformed. */
export function webuiMiniAppHostRequest(data: unknown): WebuiMiniAppHostRequest | undefined {
  if (!isRecord(data) || data.type !== WEBUI_MINIAPP_BRIDGE_HOST_REQUEST) return undefined;
  const requestId = data.requestId;
  if (typeof requestId !== "string" || requestId.length === 0) return undefined;
  switch (data.method) {
    case "composer.append":
      if (typeof data.text !== "string") return undefined;
      return {
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId,
        method: "composer.append",
        text: data.text,
      };
    case "ui.getState":
      return { type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST, requestId, method: "ui.getState" };
    case "ui.subscribe":
      if (!isWebuiMiniAppHostSubscriptionId(data.subscriptionId)) return undefined;
      return {
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId,
        method: "ui.subscribe",
        subscriptionId: data.subscriptionId,
      };
    case "ui.unsubscribe":
      if (!isWebuiMiniAppHostSubscriptionId(data.subscriptionId)) return undefined;
      return {
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId,
        method: "ui.unsubscribe",
        subscriptionId: data.subscriptionId,
      };
    case "navigation.getState":
      return { type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST, requestId, method: "navigation.getState" };
    case "navigation.subscribe":
      if (!isWebuiMiniAppHostSubscriptionId(data.subscriptionId)) return undefined;
      return {
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId,
        method: "navigation.subscribe",
        subscriptionId: data.subscriptionId,
      };
    case "navigation.unsubscribe":
      if (!isWebuiMiniAppHostSubscriptionId(data.subscriptionId)) return undefined;
      return {
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId,
        method: "navigation.unsubscribe",
        subscriptionId: data.subscriptionId,
      };
    case "navigation.open":
      return {
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId,
        method: "navigation.open",
        target: data.target,
      };
    default:
      return undefined;
  }
}
