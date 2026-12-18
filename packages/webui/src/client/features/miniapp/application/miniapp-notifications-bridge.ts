// The Host side of a framed Mini App's notification channel.
//
// Desktop grants a Mini App page Chromium's Notification API through the
// session permission gate: a request or `new Notification()` is allowed only
// while the runtime's `device:notifications` switch is on, and a switch turned
// off denies the next request. This module adds the same gate for a WebUI
// browser surface, where the cross-origin page cannot hold the host origin's
// browser Notification permission itself.
//
// The Host asks the browser for that permission on its own origin and creates
// the browser Notification there. Every page request is checked against the
// current runtime switch first; turning the switch off closes the notifications
// this Host created for the page and tells the page its permission is now
// denied. A missing or failed permission read is fail-closed.

import { miniAppPermissionVerdict } from "@mavis/shared/miniapp-permissions";

import {
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT,
  webuiMiniAppNotificationRequest,
  type WebuiMiniAppBrowserNotificationPermission,
  type WebuiMiniAppNotificationErrorCode,
  type WebuiMiniAppNotificationEvent,
  type WebuiMiniAppNotificationPermission,
  type WebuiMiniAppNotificationReply,
  type WebuiMiniAppNotificationRequest,
  type WebuiMiniAppNotificationResult,
  type WebuiMiniAppNotificationShowInput,
} from "../../../../shared/contracts/miniapp-notifications.js";
import type { WebuiMiniAppHostPermissionItem } from "./miniapp-host-bridge.js";

const NOTIFICATIONS_PERMISSION = "device:notifications";
const DEFAULT_MAX_ACTIVE = 32;

type BrowserPermission = WebuiMiniAppBrowserNotificationPermission;

export interface WebuiMiniAppNotificationCallbacks {
  readonly show: () => void;
  readonly click: () => void;
  readonly close: () => void;
  readonly error: () => void;
}

export interface WebuiMiniAppNotificationHandle {
  close(): void;
}

export type WebuiMiniAppCreateNotification = (
  input: WebuiMiniAppNotificationShowInput,
  callbacks: WebuiMiniAppNotificationCallbacks,
) => WebuiMiniAppNotificationHandle;

export interface WebuiMiniAppNotificationsBridgeOptions {
  /** The declared permissions with their stored switches; undefined means unreadable. */
  readonly readPermissions: () => readonly WebuiMiniAppHostPermissionItem[] | undefined;
  readonly send: (message: WebuiMiniAppNotificationReply | WebuiMiniAppNotificationEvent) => void;
  /** Reads the host origin's browser Notification permission. */
  readonly readBrowserPermission: () => BrowserPermission;
  /** Requests the host origin's browser Notification permission. */
  readonly requestBrowserPermission: () => Promise<BrowserPermission> | BrowserPermission;
  readonly createNotification: WebuiMiniAppCreateNotification;
  readonly maxActive?: number;
}

export interface WebuiMiniAppNotificationsBridge {
  readonly handleRequest: (request: WebuiMiniAppNotificationRequest) => void;
  /** Runtime permission switches changed; revoke or refresh the page's view. */
  readonly permissionsChanged: () => void;
  /** Re-announce the current effective permission, e.g. after the frame loads. */
  readonly syncPermission: () => void;
  readonly dispose: () => void;
}

type GateResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: WebuiMiniAppNotificationErrorCode };

interface ActiveNotification {
  readonly handle: WebuiMiniAppNotificationHandle;
}

export function createWebuiMiniAppNotificationsBridge(
  options: WebuiMiniAppNotificationsBridgeOptions,
): WebuiMiniAppNotificationsBridge {
  const readBrowserPermission = options.readBrowserPermission;
  const requestBrowserPermission = options.requestBrowserPermission;
  const createNotification = options.createNotification;
  const maxActive = options.maxActive ?? DEFAULT_MAX_ACTIVE;
  const active = new Map<string, ActiveNotification>();
  let disposed = false;
  let sequence = 0;
  let lastAnnouncedPermission: WebuiMiniAppNotificationPermission | undefined;

  const send = (message: WebuiMiniAppNotificationReply | WebuiMiniAppNotificationEvent): void => {
    if (disposed) return;
    try {
      options.send(message);
    } catch {
      // The frame is gone; there is nobody left to answer.
    }
  };

  const reply = (requestId: string, result: WebuiMiniAppNotificationResult): void => {
    send({ type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT, requestId, result });
  };

  const emitEvent = (event: WebuiMiniAppNotificationEvent): void => {
    send(event);
  };

  /** The runtime switch verdict: undeclared, off, or unreadable all refuse. */
  const gate = (): GateResult => {
    const items = options.readPermissions();
    if (items === undefined) return { ok: false, code: "host_unavailable" };
    const grant = items.find((item) => item.id === NOTIFICATIONS_PERMISSION);
    const verdict = miniAppPermissionVerdict({
      declared: grant !== undefined,
      enabled: grant?.enabled === true,
    });
    if (verdict === "NOT_PERMITTED") return { ok: false, code: "not_permitted" };
    if (verdict === "PERMISSION_DENIED") return { ok: false, code: "permission_denied" };
    return { ok: true };
  };

  const effectivePermission = (): WebuiMiniAppNotificationPermission => {
    if (!gate().ok) return "denied";
    const browser = readBrowserPermission();
    if (browser === "unsupported") return "denied";
    return browser;
  };

  const announcePermission = (force: boolean): void => {
    const permission = effectivePermission();
    if (!force && permission === lastAnnouncedPermission) return;
    lastAnnouncedPermission = permission;
    emitEvent({
      type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
      event: "permission",
      permission,
    });
  };

  const closeEntry = (id: string, notifyPage: boolean): void => {
    const entry = active.get(id);
    if (!entry) return;
    active.delete(id);
    try {
      entry.handle.close();
    } catch {
      // A notification that was already dismissed still counts as closed.
    }
    if (notifyPage) {
      emitEvent({
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
        event: "close",
        notificationId: id,
      });
    }
  };

  const closeAll = (notifyPage: boolean): void => {
    for (const id of [...active.keys()]) closeEntry(id, notifyPage);
  };

  const enforceEffectivePermission = (forceAnnounce: boolean): void => {
    if (effectivePermission() !== "granted") closeAll(true);
    announcePermission(forceAnnounce);
  };

  return {
    handleRequest(request) {
      if (disposed) return;
      switch (request.method) {
        case "permission": {
          reply(request.requestId, { success: true, permission: effectivePermission() });
          return;
        }
        case "requestPermission": {
          const verdict = gate();
          if (!verdict.ok) {
            reply(request.requestId, { success: false, code: verdict.code });
            return;
          }
          const current = readBrowserPermission();
          if (current === "unsupported") {
            reply(request.requestId, { success: false, code: "not_supported" });
            return;
          }
          if (current !== "default") {
            announcePermission(false);
            reply(request.requestId, { success: true, permission: current });
            return;
          }
          let pending: Promise<BrowserPermission> | BrowserPermission;
          try {
            pending = requestBrowserPermission();
          } catch {
            pending = "denied";
          }
          void Promise.resolve(pending)
            .then(
              (permission) => {
                if (permission === "unsupported") {
                  reply(request.requestId, { success: false, code: "not_supported" });
                  return;
                }
                // The browser prompt resolves asynchronously; the runtime switch
                // may have been turned off while it waited. Reply with the
                // effective permission as it stands now rather than the raw
                // browser answer, so the page is never told "granted" and then
                // corrected by a later event.
                enforceEffectivePermission(false);
                const effective = effectivePermission();
                if (effective === "denied") {
                  reply(request.requestId, { success: true, permission: "denied" });
                  return;
                }
                reply(request.requestId, { success: true, permission: effective });
              },
              () => {
                announcePermission(false);
                reply(request.requestId, { success: false, code: "result_unknown" });
              },
            );
          return;
        }
        case "show": {
          const verdict = gate();
          if (!verdict.ok) {
            reply(request.requestId, { success: false, code: verdict.code });
            return;
          }
          const browser = readBrowserPermission();
          if (browser === "unsupported") {
            reply(request.requestId, { success: false, code: "not_supported" });
            return;
          }
          if (browser !== "granted") {
            reply(request.requestId, { success: false, code: "browser_permission_denied" });
            return;
          }
          if (active.size >= maxActive) {
            const oldest = active.keys().next().value;
            if (oldest !== undefined) closeEntry(oldest, true);
          }
          sequence += 1;
          const id = `notif-${sequence}`;
          let entry: ActiveNotification | undefined;
          const deliver = (event: "show" | "click" | "close" | "error"): void => {
            if (!entry || active.get(id) !== entry) return;
            if (event === "close" || event === "error") active.delete(id);
            emitEvent({
              type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
              event,
              notificationId: id,
            });
          };
          let handle: WebuiMiniAppNotificationHandle;
          try {
            handle = createNotification(
              {
                title: request.title,
                ...(request.body !== undefined ? { body: request.body } : {}),
                ...(request.icon !== undefined ? { icon: request.icon } : {}),
                ...(request.tag !== undefined ? { tag: request.tag } : {}),
                ...(request.silent !== undefined ? { silent: request.silent } : {}),
              },
              {
                show: () => deliver("show"),
                click: () => deliver("click"),
                close: () => deliver("close"),
                error: () => deliver("error"),
              },
            );
          } catch (error) {
            reply(request.requestId, {
              success: false,
              code: error instanceof Error && error.message === "not_supported"
                ? "not_supported"
                : "result_unknown",
            });
            return;
          }
          entry = { handle };
          active.set(id, entry);
          reply(request.requestId, { success: true, notificationId: id });
          return;
        }
        case "close": {
          closeEntry(request.notificationId, true);
          reply(request.requestId, { success: true });
          return;
        }
      }
    },
    permissionsChanged() {
      if (disposed) return;
      enforceEffectivePermission(false);
    },
    syncPermission() {
      if (disposed) return;
      enforceEffectivePermission(true);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      closeAll(false);
    },
  };
}

/** Re-export the parser so the client tests and broker share one validator. */
export { webuiMiniAppNotificationRequest };
