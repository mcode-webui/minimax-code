// Wire contract for the host notification channel of a framed Mini App page.
//
// A cross-origin Mini App document cannot obtain the browser's Notification
// permission on its own origin. The WebUI Host requests and holds that
// permission on its own origin and delivers what the page asks for, only while
// the runtime's `device:notifications` switch is declared and enabled. The
// page-side bridge exposes both `window.miniapp.host.notifications.*` and a
// `window.Notification` adapter over this channel, so a page follows the same
// API shape it uses in the Desktop client.

export const WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST = "mcode:miniapp:notification-request" as const;
export const WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT = "mcode:miniapp:notification-result" as const;
export const WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT = "mcode:miniapp:notification-event" as const;

export const WEBUI_MINIAPP_NOTIFICATION_TITLE_MAX = 256;
export const WEBUI_MINIAPP_NOTIFICATION_BODY_MAX = 4096;
export const WEBUI_MINIAPP_NOTIFICATION_ICON_MAX = 2048;
export const WEBUI_MINIAPP_NOTIFICATION_TAG_MAX = 128;
export const WEBUI_MINIAPP_NOTIFICATION_ID_MAX = 128;

/**
 * The honest WebUI explanation for the `device:notifications` permission.
 *
 * The switch delegates to the Host's browser-notification channel: the page's
 * cross-origin frame cannot request that permission itself, and the result is a
 * browser notification rather than a Desktop-native OS notification. Kept here
 * once so the Mini App permission panel and the plugin detail cannot drift.
 */
export const WEBUI_MINIAPP_NOTIFICATIONS_PERMISSION_NOTE =
  "由 WebUI 宿主通过浏览器通知通道投递，需要浏览器允许通知权限；Mini App 页面不能直接申请该权限。通知的显示与点击由浏览器管理，不是桌面系统原生通知。";

export type WebuiMiniAppNotificationPermission = "default" | "granted" | "denied";

/** The host browser's answer, including a browser without the Notification API. */
export type WebuiMiniAppBrowserNotificationPermission =
  | WebuiMiniAppNotificationPermission
  | "unsupported";

export type WebuiMiniAppNotificationErrorCode =
  | "invalid_request"
  | "not_permitted"
  | "permission_denied"
  | "browser_permission_denied"
  | "not_supported"
  | "host_unavailable"
  | "result_unknown";

export interface WebuiMiniAppNotificationShowInput {
  readonly title: string;
  readonly body?: string;
  readonly icon?: string;
  readonly tag?: string;
  readonly silent?: boolean;
}

export type WebuiMiniAppNotificationRequest =
  | {
      readonly type: typeof WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST;
      readonly requestId: string;
      readonly method: "permission";
    }
  | {
      readonly type: typeof WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST;
      readonly requestId: string;
      readonly method: "requestPermission";
    }
  | {
      readonly type: typeof WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST;
      readonly requestId: string;
      readonly method: "show";
      readonly title: string;
      readonly body?: string;
      readonly icon?: string;
      readonly tag?: string;
      readonly silent?: boolean;
    }
  | {
      readonly type: typeof WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST;
      readonly requestId: string;
      readonly method: "close";
      readonly notificationId: string;
    };

export type WebuiMiniAppNotificationResult =
  | {
      readonly success: true;
      readonly permission?: WebuiMiniAppNotificationPermission;
      readonly notificationId?: string;
    }
  | { readonly success: false; readonly code: WebuiMiniAppNotificationErrorCode };

export interface WebuiMiniAppNotificationReply {
  readonly type: typeof WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT;
  readonly requestId: string;
  readonly result: WebuiMiniAppNotificationResult;
}

export type WebuiMiniAppNotificationEvent =
  | {
      readonly type: typeof WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT;
      readonly event: "permission";
      readonly permission: WebuiMiniAppNotificationPermission;
    }
  | {
      readonly type: typeof WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT;
      readonly event: "show" | "click" | "close" | "error";
      readonly notificationId: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readBoundedString(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length <= max ? value : undefined;
}

function readNotificationId(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= WEBUI_MINIAPP_NOTIFICATION_ID_MAX &&
    /^[A-Za-z0-9_-]+$/u.test(value)
    ? value
    : undefined;
}

export function isWebuiMiniAppNotificationPermission(
  value: unknown,
): value is WebuiMiniAppNotificationPermission {
  return value === "default" || value === "granted" || value === "denied";
}

/** Reads one page notification request; malformed messages are ignored. */
export function webuiMiniAppNotificationRequest(
  data: unknown,
): WebuiMiniAppNotificationRequest | undefined {
  if (!isRecord(data) || data.type !== WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST) return undefined;
  const requestId = readBoundedString(data.requestId, 128);
  if (!requestId) return undefined;
  switch (data.method) {
    case "permission":
      return { type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST, requestId, method: "permission" };
    case "requestPermission":
      return {
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId,
        method: "requestPermission",
      };
    case "show": {
      const title = readBoundedString(data.title, WEBUI_MINIAPP_NOTIFICATION_TITLE_MAX);
      if (title === undefined) return undefined;
      const body = data.body === undefined
        ? undefined
        : readBoundedString(data.body, WEBUI_MINIAPP_NOTIFICATION_BODY_MAX);
      if (data.body !== undefined && body === undefined) return undefined;
      const icon = data.icon === undefined
        ? undefined
        : readBoundedString(data.icon, WEBUI_MINIAPP_NOTIFICATION_ICON_MAX);
      if (data.icon !== undefined && icon === undefined) return undefined;
      const tag = data.tag === undefined
        ? undefined
        : readBoundedString(data.tag, WEBUI_MINIAPP_NOTIFICATION_TAG_MAX);
      if (data.tag !== undefined && tag === undefined) return undefined;
      if (data.silent !== undefined && typeof data.silent !== "boolean") return undefined;
      return {
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId,
        method: "show",
        title,
        ...(body !== undefined ? { body } : {}),
        ...(icon !== undefined ? { icon } : {}),
        ...(tag !== undefined ? { tag } : {}),
        ...(data.silent !== undefined ? { silent: data.silent } : {}),
      };
    }
    case "close": {
      const notificationId = readNotificationId(data.notificationId);
      if (!notificationId) return undefined;
      return {
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId,
        method: "close",
        notificationId,
      };
    }
    default:
      return undefined;
  }
}

/** Reads a host result; used by the page script contract tests and host callers. */
export function webuiMiniAppNotificationResult(value: unknown): WebuiMiniAppNotificationResult | null {
  if (!isRecord(value)) return null;
  if (value.success === true) {
    if (value.permission !== undefined && !isWebuiMiniAppNotificationPermission(value.permission)) {
      return null;
    }
    const notificationId = value.notificationId === undefined
      ? undefined
      : readNotificationId(value.notificationId);
    if (value.notificationId !== undefined && notificationId === undefined) return null;
    return {
      success: true,
      ...(value.permission !== undefined ? { permission: value.permission } : {}),
      ...(notificationId !== undefined ? { notificationId } : {}),
    };
  }
  if (value.success === false && typeof value.code === "string" && value.code.length > 0) {
    return { success: false, code: value.code as WebuiMiniAppNotificationErrorCode };
  }
  return null;
}
