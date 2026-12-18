// Browser notification capability on the WebUI host's own origin.
//
// The client application layer must not read browser globals directly. The
// bindings that host a Mini App pass these functions into the notification
// broker, which keeps every permission decision pure and testable.

import type {
  WebuiMiniAppBrowserNotificationPermission,
  WebuiMiniAppNotificationPermission,
  WebuiMiniAppNotificationShowInput,
} from "../../shared/contracts/miniapp-notifications.js";

export type WebuiHostNotificationPermission = WebuiMiniAppBrowserNotificationPermission;

export interface WebuiHostNotificationCallbacks {
  readonly show: () => void;
  readonly click: () => void;
  readonly close: () => void;
  readonly error: () => void;
}

export interface WebuiHostNotificationHandle {
  close(): void;
}

interface HostNotificationLike {
  close(): void;
  onshow: (() => void) | null;
  onclick: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

interface HostNotificationConstructor {
  new (
    title: string,
    options?: { body?: string; icon?: string; tag?: string; silent?: boolean },
  ): HostNotificationLike;
  readonly permission?: string;
  requestPermission?: () => Promise<string>;
}

function hostNotificationConstructor(): HostNotificationConstructor | undefined {
  const candidate = (globalThis as { Notification?: unknown }).Notification;
  return typeof candidate === "function"
    ? (candidate as HostNotificationConstructor)
    : undefined;
}

function normalizePermission(value: unknown): WebuiMiniAppNotificationPermission {
  return value === "granted" || value === "denied" || value === "default" ? value : "denied";
}

/** Reads the host origin's browser notification permission; absent support is explicit. */
export function readHostNotificationPermission(): WebuiHostNotificationPermission {
  const ctor = hostNotificationConstructor();
  if (!ctor || typeof ctor.permission !== "string") return "unsupported";
  return normalizePermission(ctor.permission);
}

/** Requests the host origin's browser notification permission. */
export function requestHostNotificationPermission(): Promise<WebuiHostNotificationPermission> {
  const ctor = hostNotificationConstructor();
  if (!ctor || typeof ctor.requestPermission !== "function") {
    return Promise.resolve("unsupported");
  }
  try {
    return Promise.resolve(ctor.requestPermission()).then(
      (permission) => normalizePermission(permission),
      () => "denied" as const,
    );
  } catch {
    return Promise.resolve("denied");
  }
}

/**
 * Asks for the permission while a switch click is still a user gesture.
 *
 * A browser that refuses the prompt leaves the host permission unchanged; the
 * runtime switch still records the declaration, and delivery reports denial.
 */
export function requestHostNotificationPermissionFromGesture(): void {
  if (readHostNotificationPermission() !== "default") return;
  void requestHostNotificationPermission();
}

/** Creates a browser Notification on the host origin and relays its events. */
export function createHostNotification(
  input: WebuiMiniAppNotificationShowInput,
  callbacks: WebuiHostNotificationCallbacks,
): WebuiHostNotificationHandle {
  const ctor = hostNotificationConstructor();
  if (!ctor) throw new Error("not_supported");
  const options: { body?: string; icon?: string; tag?: string; silent?: boolean } = {};
  if (input.body !== undefined) options.body = input.body;
  if (input.icon !== undefined) options.icon = input.icon;
  if (input.tag !== undefined) options.tag = input.tag;
  if (input.silent !== undefined) options.silent = input.silent;
  const notification = new ctor(input.title, options);
  try {
    notification.onshow = callbacks.show;
    notification.onclick = callbacks.click;
    notification.onclose = callbacks.close;
    notification.onerror = callbacks.error;
  } catch {
    // A notification that cannot carry handlers still closes by its handle.
  }
  return {
    close: () => {
      try {
        notification.close();
      } catch {
        // Already closed or gone with its document.
      }
    },
  };
}
