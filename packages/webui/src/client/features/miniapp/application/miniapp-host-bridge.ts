// The page bridge's Host channel, host side.
//
// A Mini App page observes Host UI preferences and navigation state and may open
// a small allowlist of destinations after a user gesture. The Host derives every
// state from the client shell; the page never supplies identity or values.
//
// Authorization is read on every request and every delivery, because a switch
// can turn off while a subscription is live. Turning `host:navigation.read` off
// ends navigation subscriptions immediately with `permission_denied`; UI
// preferences and user-activated opens need no observation grant.

import {
  miniAppPermissionVerdict,
  parseMiniAppHostOpenResult,
  parseMiniAppHostPublishedState,
  readMiniAppHostOpenTarget,
  type MiniAppHostErrorCode,
  type MiniAppHostNavigationState,
  type MiniAppHostOpenResponse,
  type MiniAppHostOpenTarget,
  type MiniAppHostPublishedState,
  type MiniAppHostUIState,
} from "@mavis/shared/miniapp-surface";

import {
  WEBUI_MINIAPP_BRIDGE_HOST_EVENT,
  WEBUI_MINIAPP_BRIDGE_HOST_RESULT,
  isWebuiMiniAppHostSubscriptionId,
  type WebuiMiniAppHostEvent,
  type WebuiMiniAppHostReply,
  type WebuiMiniAppHostReplyResult,
  type WebuiMiniAppHostReplyResult as MiniAppHostReplyResult,
  type WebuiMiniAppHostRequest,
} from "../../../../shared/contracts/miniapp-host.js";
import {
  WEBUI_MINIAPP_COMPOSER_MAX_TEXT_LENGTH,
  type WebuiMiniAppComposerResult,
} from "../../../../shared/contracts/miniapp.js";

const MAX_PAGE_SUBSCRIPTIONS = 64;
const DEFAULT_OPEN_TIMEOUT_MS = 60_000;
const NAVIGATION_PERMISSION = "host:navigation.read";

export interface WebuiMiniAppHostPermissionItem {
  readonly id: string;
  readonly enabled: boolean;
}

export interface WebuiMiniAppHostBridgeOptions {
  readonly pluginId: string;
  /** The shell state this view publishes; null when the host has no state to give. */
  readonly readState: () => MiniAppHostPublishedState | null;
  readonly readVisible: () => boolean;
  /** Undefined means the host could not answer the permission read. */
  readonly readPermissions: () => readonly WebuiMiniAppHostPermissionItem[] | undefined;
  readonly isUserActivated: () => boolean;
  readonly appendDraft: (text: string) => WebuiMiniAppComposerResult | Promise<WebuiMiniAppComposerResult>;
  readonly open: (
    target: MiniAppHostOpenTarget,
  ) => MiniAppHostOpenResponse | Promise<MiniAppHostOpenResponse>;
  readonly send: (message: WebuiMiniAppHostReply | WebuiMiniAppHostEvent) => void;
  readonly randomId?: () => string;
  readonly setTimeout?: (handler: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
  readonly openTimeoutMs?: number;
}

interface PageSubscription {
  readonly id: string;
  readonly module: "ui" | "navigation";
  revision: number;
  delivered: string | null;
}

interface PendingOpen {
  readonly settle: (result: WebuiMiniAppHostReplyResult) => void;
}

export interface WebuiMiniAppHostBridge {
  /** Handles one validated request from the framed page. */
  readonly handleRequest: (request: WebuiMiniAppHostRequest) => void;
  /** The shell state or document visibility changed: push matching snapshots. */
  readonly hostStateChanged: () => void;
  readonly visibilityChanged: () => void;
  /** Permission reads changed; a revoked navigation grant ends live subscriptions. */
  readonly permissionsChanged: () => void;
  /** The page document was replaced; old subscriptions and pending opens belong to it. */
  readonly documentReplaced: () => void;
  readonly dispose: () => void;
}

interface HostFailure {
  readonly success: false;
  readonly code: string;
}

type HostStateReply =
  | { readonly success: true; readonly state: MiniAppHostUIState | MiniAppHostNavigationState }
  | HostFailure;

function failure(code: string): HostFailure {
  return { success: false, code };
}

function pageCodeForVerdict(verdict: "NOT_PERMITTED" | "PERMISSION_DENIED"): MiniAppHostErrorCode {
  return verdict === "NOT_PERMITTED" ? "not_permitted" : "permission_denied";
}

function isUiState(value: unknown): value is MiniAppHostUIState {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    (record.theme === "light" || record.theme === "dark") &&
    typeof record.language === "string" &&
    record.language.length > 0
  );
}

/**
 * Builds the Host broker for one framed Mini App document.
 *
 * The caller owns sender validation and hands only requests from the frame this
 * view created; this object owns the per-page subscription bookkeeping and the
 * permission/visibility/gesture rules.
 */
export function createWebuiMiniAppHostBridge(
  options: WebuiMiniAppHostBridgeOptions,
): WebuiMiniAppHostBridge {
  let closed = false;
  let pageKey = "";
  let navigationRevision = 0;
  let lastNavigation: string | undefined;
  const subscriptions = new Map<string, PageSubscription>();
  const pendingOpens = new Map<string, PendingOpen>();
  const openTimers = new Map<PendingOpen, unknown>();
  const schedule = options.setTimeout ?? ((handler: () => void, ms: number) => setTimeout(handler, ms));
  const cancel = options.clearTimeout ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  const send = (message: WebuiMiniAppHostReply | WebuiMiniAppHostEvent): void => {
    if (closed) return;
    try {
      options.send(message);
    } catch {
      // The frame is gone; there is nobody left to answer.
    }
  };

  const reply = (requestId: string, result: WebuiMiniAppHostReplyResult): void => {
    send({ type: WEBUI_MINIAPP_BRIDGE_HOST_RESULT, requestId, result });
  };

  interface Owner {
    readonly state: MiniAppHostPublishedState;
  }

  const refreshOwner = (): Owner | null => {
    const raw = options.readState();
    if (raw === null) {
      lastNavigation = "null";
      return null;
    }
    const state = parseMiniAppHostPublishedState(raw);
    if (!state) return null;
    const navigationJson = JSON.stringify(state.navigation);
    if (lastNavigation !== navigationJson) {
      lastNavigation = navigationJson;
      navigationRevision += 1;
    }
    return { state };
  };

  const navigationPermission = (): MiniAppHostErrorCode | null => {
    const items = options.readPermissions();
    if (items === undefined) return "host_unavailable";
    const grant = items.find((item) => item.id === NAVIGATION_PERMISSION);
    const verdict = miniAppPermissionVerdict({
      declared: grant !== undefined,
      enabled: grant?.enabled === true,
    });
    return verdict ? pageCodeForVerdict(verdict) : null;
  };

  const navigationSnapshot = (
    owner: Owner,
    visible: boolean,
  ): MiniAppHostNavigationState | MiniAppHostErrorCode => {
    if (!owner.state.navigation) return "host_unavailable";
    if (!visible) return "not_permitted";
    if (pageKey === "" || navigationRevision !== pageSnapshotRevision) {
      pageKey = (options.randomId ?? (() => `host-${Math.random().toString(36).slice(2, 10)}`))();
      pageSnapshotRevision = navigationRevision;
    }
    return {
      key: pageKey,
      view: owner.state.navigation.view,
      overlay: owner.state.navigation.overlay,
    };
  };
  let pageSnapshotRevision = -1;

  const snapshot = (
    owner: Owner,
    module: "ui" | "navigation",
  ): HostStateReply => {
    if (module === "ui") {
      const state = owner.state.ui;
      if (!isUiState(state)) return failure("result_unknown");
      return { success: true, state: { theme: state.theme, language: state.language } };
    }
    const nav = navigationSnapshot(owner, options.readVisible());
    if (typeof nav === "string") return failure(nav);
    return { success: true, state: nav };
  };

  const sendState = (subscription: PageSubscription, state: MiniAppHostUIState | MiniAppHostNavigationState): void => {
    if (closed || subscriptions.get(subscription.id) !== subscription) return;
    const json = JSON.stringify(state);
    if (json === subscription.delivered) return;
    subscription.delivered = json;
    subscription.revision += 1;
    send({
      type: WEBUI_MINIAPP_BRIDGE_HOST_EVENT,
      subscriptionId: subscription.id,
      revision: subscription.revision,
      state,
    });
  };

  const endSubscription = (subscription: PageSubscription, code: string): void => {
    if (subscriptions.get(subscription.id) !== subscription) return;
    subscriptions.delete(subscription.id);
    send({
      type: WEBUI_MINIAPP_BRIDGE_HOST_EVENT,
      subscriptionId: subscription.id,
      error: { code },
    });
  };

  const deliver = (subscription: PageSubscription, owner: Owner): void => {
    if (subscriptions.get(subscription.id) !== subscription) return;
    const visible = options.readVisible();
    if (subscription.module === "navigation") {
      // Hidden navigation observers stay registered but receive no hidden history.
      if (!visible) return;
      const permission = navigationPermission();
      if (permission === "not_permitted" && !visible) return;
      if (permission) {
        endSubscription(subscription, permission);
        return;
      }
      // A route/presentation transition invalidates only navigation, not the UI stream.
      if (!owner.state.navigation) return;
    }
    const next = snapshot(owner, subscription.module);
    if (!next.success) {
      endSubscription(subscription, next.code);
      return;
    }
    sendState(subscription, next.state);
  };

  const deliverAll = (owner: Owner): void => {
    for (const subscription of [...subscriptions.values()]) deliver(subscription, owner);
  };

  const handle = (request: WebuiMiniAppHostRequest): void => {
    if (closed) return;
    const owner = refreshOwner();
    switch (request.method) {
      case "composer.append": {
        if (typeof request.text !== "string") {
          reply(request.requestId, failure("invalid_request"));
          return;
        }
        if (request.text.length > WEBUI_MINIAPP_COMPOSER_MAX_TEXT_LENGTH) {
          reply(request.requestId, failure("text_too_large"));
          return;
        }
        void Promise.resolve()
          .then(() => options.appendDraft(request.text))
          .then(
            (result) => reply(request.requestId, result),
            () => reply(request.requestId, failure("result_unknown")),
          );
        return;
      }
      case "media.authorize": {
        const items = options.readPermissions();
        if (items === undefined) return reply(request.requestId, failure("host_unavailable"));
        for (const item of request.items) {
          const grant = items.find((permission) => permission.id === `device:${item}`);
          const verdict = miniAppPermissionVerdict({
            declared: grant !== undefined,
            enabled: grant?.enabled === true,
          });
          if (verdict) return reply(request.requestId, failure(pageCodeForVerdict(verdict)));
        }
        reply(request.requestId, { success: true });
        return;
      }
      case "ui.getState": {
        if (!owner) return reply(request.requestId, failure("host_unavailable"));
        reply(request.requestId, snapshot(owner, "ui"));
        return;
      }
      case "navigation.getState": {
        if (!owner) return reply(request.requestId, failure("host_unavailable"));
        const permission = navigationPermission();
        if (permission) return reply(request.requestId, failure(permission));
        reply(request.requestId, snapshot(owner, "navigation"));
        return;
      }
      case "ui.subscribe":
      case "navigation.subscribe": {
        const module = request.method === "ui.subscribe" ? "ui" : "navigation";
        if (!isWebuiMiniAppHostSubscriptionId(request.subscriptionId)) {
          return reply(request.requestId, failure("invalid_request"));
        }
        if (subscriptions.has(request.subscriptionId)) {
          return reply(request.requestId, failure("invalid_request"));
        }
        if (subscriptions.size >= MAX_PAGE_SUBSCRIPTIONS) {
          return reply(request.requestId, failure("not_permitted"));
        }
        if (!owner) return reply(request.requestId, failure("host_unavailable"));
        const subscription: PageSubscription = {
          id: request.subscriptionId,
          module,
          revision: 0,
          delivered: null,
        };
        if (module === "navigation") {
          const permission = navigationPermission();
          if (permission) return reply(request.requestId, failure(permission));
          const visible = options.readVisible();
          if (!visible || !owner.state.navigation) {
            subscriptions.set(subscription.id, subscription);
            return reply(request.requestId, { success: true, paused: true });
          }
        }
        const initial = snapshot(owner, module);
        if (!initial.success) return reply(request.requestId, initial);
        subscriptions.set(subscription.id, subscription);
        reply(request.requestId, { success: true });
        sendState(subscription, initial.state);
        return;
      }
      case "ui.unsubscribe":
      case "navigation.unsubscribe": {
        if (!isWebuiMiniAppHostSubscriptionId(request.subscriptionId)) {
          return reply(request.requestId, failure("invalid_request"));
        }
        subscriptions.delete(request.subscriptionId);
        reply(request.requestId, { success: true });
        return;
      }
      case "navigation.open": {
        const userActivated = options.isUserActivated();
        if (!userActivated) return reply(request.requestId, failure("not_permitted"));
        if (!owner) return reply(request.requestId, failure("host_unavailable"));
        const target = readMiniAppHostOpenTarget(request.target);
        if (!target.success) return reply(request.requestId, failure(target.code));
        if (pendingOpens.has(request.requestId)) {
          return reply(request.requestId, failure("invalid_request"));
        }
        // A newer request from this owner always wins, including another target.
        for (const pending of [...pendingOpens.values()]) {
          pending.settle({
            success: true,
            result: { status: "cancelled", reason: "superseded" },
          });
        }
        const settle = (result: WebuiMiniAppHostReplyResult): void => {
          const pending = pendingOpens.get(request.requestId);
          if (!pending) return;
          pendingOpens.delete(request.requestId);
          const timer = openTimers.get(pending);
          if (timer !== undefined) {
            cancel(timer);
            openTimers.delete(pending);
          }
          reply(request.requestId, result);
        };
        const pending: PendingOpen = { settle };
        pendingOpens.set(request.requestId, pending);
        const timer = schedule(() => {
          if (pendingOpens.get(request.requestId) !== pending) return;
          settle(failure("result_unknown"));
        }, options.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS);
        openTimers.set(pending, timer);
        void Promise.resolve()
          .then(() => options.open(target.target))
          .then((response) => {
            if (pendingOpens.get(request.requestId) !== pending) return;
            if (!response) return settle(failure("result_unknown"));
            if (response.success) {
              const parsed = parseMiniAppHostOpenResult(response.result);
              settle(
                parsed
                  ? { success: true, result: parsed }
                  : failure("result_unknown"),
              );
            } else {
              settle(failure(response.code));
            }
          })
          .catch(() => settle(failure("result_unknown")));
        return;
      }
    }
  };

  return {
    handleRequest(request) {
      handle(request);
    },
    hostStateChanged() {
      if (closed) return;
      const owner = refreshOwner();
      if (owner) deliverAll(owner);
    },
    visibilityChanged() {
      if (closed) return;
      const owner = refreshOwner();
      if (!owner) return;
      const visible = options.readVisible();
      if (!visible) return;
      deliverAll(owner);
    },
    permissionsChanged() {
      if (closed) return;
      const items = options.readPermissions();
      if (items === undefined) return;
      const grant = items.find((item) => item.id === NAVIGATION_PERMISSION);
      const verdict = miniAppPermissionVerdict({
        declared: grant !== undefined,
        enabled: grant?.enabled === true,
      });
      if (!verdict) return;
      const code = pageCodeForVerdict(verdict);
      pageSnapshotRevision = -1;
      for (const subscription of [...subscriptions.values()]) {
        if (subscription.module === "navigation") endSubscription(subscription, code);
      }
    },
    documentReplaced() {
      if (closed) return;
      subscriptions.clear();
      for (const pending of [...pendingOpens.values()]) {
        pending.settle(failure("result_unknown"));
      }
      pendingOpens.clear();
      pageSnapshotRevision = -1;
    },
    dispose() {
      if (closed) return;
      closed = true;
      for (const timer of openTimers.values()) cancel(timer);
      openTimers.clear();
      pendingOpens.clear();
      subscriptions.clear();
    },
  };
}
