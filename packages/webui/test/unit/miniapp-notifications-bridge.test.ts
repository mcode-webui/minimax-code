// Host notification broker and media-request gate: runtime switches decide
// every delivery, revocation closes active notifications, and a missing read
// fails closed before the browser API is touched.

import { describe, expect, it } from "vitest";

import {
  createWebuiMiniAppNotificationsBridge,
  type WebuiMiniAppNotificationsBridge,
} from "../../src/client/features/miniapp/application/miniapp-notifications-bridge.js";
import {
  createWebuiMiniAppHostBridge,
  type WebuiMiniAppHostPermissionItem,
} from "../../src/client/features/miniapp/application/miniapp-host-bridge.js";
import {
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
  WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT,
  webuiMiniAppNotificationRequest,
  type WebuiMiniAppNotificationEvent,
  type WebuiMiniAppNotificationReply,
  type WebuiMiniAppNotificationRequest,
  type WebuiMiniAppNotificationResult,
} from "../../src/shared/contracts/miniapp-notifications.js";
import {
  WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
  WEBUI_MINIAPP_BRIDGE_HOST_RESULT,
  webuiMiniAppHostRequest,
  type WebuiMiniAppHostReply,
} from "../../src/shared/contracts/miniapp-host.js";

const NOTIFICATIONS_ON: readonly WebuiMiniAppHostPermissionItem[] = [
  { id: "device:notifications", enabled: true },
];

interface CreatedNotification {
  readonly title: string;
  readonly options: Record<string, unknown>;
  readonly callbacks: {
    show(): void;
    click(): void;
    close(): void;
    error(): void;
  };
  closed: boolean;
}

function notificationRequest(
  requestId: string,
  method: string,
  extra: Record<string, unknown> = {},
): WebuiMiniAppNotificationRequest {
  return {
    type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
    requestId,
    method,
    ...extra,
  } as WebuiMiniAppNotificationRequest;
}

function harness(options: {
  readonly permissions?: readonly WebuiMiniAppHostPermissionItem[] | undefined;
  readonly browser?: "default" | "granted" | "denied" | "unsupported";
  readonly requestBrowser?: () => Promise<"default" | "granted" | "denied" | "unsupported"> | "default" | "granted" | "denied" | "unsupported";
} = {}) {
  let permissions: readonly WebuiMiniAppHostPermissionItem[] | undefined =
    "permissions" in options ? options.permissions : NOTIFICATIONS_ON;
  let browser = options.browser ?? "granted";
  const sent: Array<WebuiMiniAppNotificationReply | WebuiMiniAppNotificationEvent> = [];
  const created: CreatedNotification[] = [];
  let requestBrowserCalls = 0;
  const requestBrowser = options.requestBrowser ?? (() => "granted" as const);
  const bridge: WebuiMiniAppNotificationsBridge = createWebuiMiniAppNotificationsBridge({
    readPermissions: () => permissions,
    readBrowserPermission: () => browser,
    requestBrowserPermission: () => {
      requestBrowserCalls += 1;
      const result = requestBrowser();
      if (typeof result === "string") {
        if (result !== "unsupported") browser = result;
        return result;
      }
      return result.then((value) => {
        if (value !== "unsupported") browser = value;
        return value;
      });
    },
    createNotification: (input, callbacks) => {
      const record: CreatedNotification = {
        title: input.title,
        options: { ...input },
        callbacks,
        closed: false,
      };
      created.push(record);
      return {
        close: () => {
          record.closed = true;
        },
      };
    },
    send: (message) => {
      sent.push(message);
    },
  });
  return {
    bridge,
    sent,
    created,
    requestBrowserCalls: () => requestBrowserCalls,
    replies(): WebuiMiniAppNotificationReply[] {
      return sent.filter(
        (message): message is WebuiMiniAppNotificationReply =>
          message.type === WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT,
      );
    },
    events(): WebuiMiniAppNotificationEvent[] {
      return sent.filter(
        (message): message is WebuiMiniAppNotificationEvent =>
          message.type === WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
      );
    },
    replyFor(requestId: string): WebuiMiniAppNotificationResult | undefined {
      return sent.find(
        (message): message is WebuiMiniAppNotificationReply =>
          message.type === WEBUI_MINIAPP_BRIDGE_NOTIFICATION_RESULT &&
          message.requestId === requestId,
      )?.result;
    },
    setPermissions(next: readonly WebuiMiniAppHostPermissionItem[] | undefined) {
      permissions = next;
    },
    setBrowser(next: "default" | "granted" | "denied" | "unsupported") {
      browser = next;
    },
  };
}

describe("the notification request parser", () => {
  it("accepts bounded methods and rejects malformed or unbounded fields", () => {
    expect(
      webuiMiniAppNotificationRequest({
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId: "r-1",
        method: "permission",
      }),
    ).toEqual({
      type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
      requestId: "r-1",
      method: "permission",
    });
    expect(
      webuiMiniAppNotificationRequest({
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId: "r-2",
        method: "show",
        title: "done",
        body: "body",
        silent: true,
      }),
    ).toMatchObject({ method: "show", title: "done", body: "body", silent: true });
    expect(
      webuiMiniAppNotificationRequest({
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId: "r-3",
        method: "show",
        title: 7,
      }),
    ).toBeUndefined();
    expect(
      webuiMiniAppNotificationRequest({
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId: "r-4",
        method: "show",
        title: "x".repeat(257),
      }),
    ).toBeUndefined();
    expect(
      webuiMiniAppNotificationRequest({
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId: "r-5",
        method: "close",
        notificationId: "../other",
      }),
    ).toBeUndefined();
    expect(
      webuiMiniAppNotificationRequest({
        type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_REQUEST,
        requestId: "r-6",
        method: "unknown",
      }),
    ).toBeUndefined();
  });
});

describe("the host notification broker", () => {
  it("refuses undeclared, disabled and unreadable switches before creating a notification", () => {
    const undeclared = harness({ permissions: [] });
    undeclared.bridge.handleRequest(notificationRequest("r-1", "show", { title: "hello" }));
    expect(undeclared.replyFor("r-1")).toEqual({ success: false, code: "not_permitted" });
    expect(undeclared.created).toHaveLength(0);

    const disabled = harness({ permissions: [{ id: "device:notifications", enabled: false }] });
    disabled.bridge.handleRequest(notificationRequest("r-2", "show", { title: "hello" }));
    expect(disabled.replyFor("r-2")).toEqual({ success: false, code: "permission_denied" });
    expect(disabled.created).toHaveLength(0);

    const unreadable = harness({ permissions: undefined });
    unreadable.bridge.handleRequest(notificationRequest("r-3", "show", { title: "hello" }));
    expect(unreadable.replyFor("r-3")).toEqual({ success: false, code: "host_unavailable" });
    unreadable.bridge.handleRequest(notificationRequest("r-4", "permission"));
    expect(unreadable.replyFor("r-4")).toEqual({ success: true, permission: "denied" });
  });

  it("delivers allowed notifications through the host and relays their events", () => {
    const state = harness();
    state.bridge.handleRequest(
      notificationRequest("r-1", "show", { title: "turn done", body: "ready", silent: true }),
    );
    expect(state.replyFor("r-1")).toEqual({ success: true, notificationId: "notif-1" });
    expect(state.created).toHaveLength(1);
    expect(state.created[0]?.title).toBe("turn done");
    expect(state.created[0]?.options).toMatchObject({
      title: "turn done",
      body: "ready",
      silent: true,
    });
    const created = state.created[0]!;
    created.callbacks.show();
    created.callbacks.click();
    expect(state.events()).toEqual(
      expect.arrayContaining([
        {
          type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
          event: "show",
          notificationId: "notif-1",
        },
        {
          type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
          event: "click",
          notificationId: "notif-1",
        },
      ]),
    );
  });

  it("revokes active notifications and denies new ones when the runtime switch turns off", () => {
    const state = harness();
    state.bridge.handleRequest(notificationRequest("r-1", "show", { title: "first" }));
    expect(state.replyFor("r-1")).toEqual({ success: true, notificationId: "notif-1" });

    state.setPermissions([{ id: "device:notifications", enabled: false }]);
    state.bridge.permissionsChanged();
    expect(state.created[0]?.closed).toBe(true);
    expect(state.events().at(-2)).toEqual({
      type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
      event: "close",
      notificationId: "notif-1",
    });
    expect(state.events().at(-1)).toEqual({
      type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
      event: "permission",
      permission: "denied",
    });

    state.bridge.handleRequest(notificationRequest("r-2", "show", { title: "second" }));
    expect(state.replyFor("r-2")).toEqual({ success: false, code: "permission_denied" });
    expect(state.created).toHaveLength(1);

    state.setPermissions(NOTIFICATIONS_ON);
    state.bridge.permissionsChanged();
    expect(state.events().at(-1)).toEqual({
      type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT,
      event: "permission",
      permission: "granted",
    });
    state.bridge.handleRequest(notificationRequest("r-3", "show", { title: "third" }));
    expect(state.replyFor("r-3")).toEqual({ success: true, notificationId: "notif-2" });
  });

  it("asks the host browser permission only while the runtime switch allows it", async () => {
    const state = harness({ browser: "default" });
    state.bridge.handleRequest(notificationRequest("r-1", "requestPermission"));
    expect(state.requestBrowserCalls()).toBe(1);
    await Promise.resolve();
    await Promise.resolve();
    expect(state.replyFor("r-1")).toEqual({ success: true, permission: "granted" });

    const blocked = harness({
      permissions: [{ id: "device:notifications", enabled: false }],
      browser: "default",
    });
    blocked.bridge.handleRequest(notificationRequest("r-2", "requestPermission"));
    expect(blocked.requestBrowserCalls()).toBe(0);
    expect(blocked.replyFor("r-2")).toEqual({ success: false, code: "permission_denied" });
  });

  it("replies denied when the switch turns off while the browser prompt is pending", async () => {
    let resolveBrowser!: (permission: "granted") => void;
    const state = harness({
      browser: "default",
      requestBrowser: () =>
        new Promise<"granted">((resolve) => {
          resolveBrowser = resolve;
        }),
    });
    state.bridge.handleRequest(notificationRequest("r-1", "requestPermission"));
    expect(state.requestBrowserCalls()).toBe(1);
    expect(state.replyFor("r-1")).toBeUndefined();

    // The user revokes device:notifications before the browser prompt settles.
    state.setPermissions([{ id: "device:notifications", enabled: false }]);
    state.bridge.permissionsChanged();
    resolveBrowser("granted");
    await Promise.resolve();
    await Promise.resolve();

    // The reply itself is denied: no "granted" followed by a corrective event.
    expect(state.replyFor("r-1")).toEqual({ success: true, permission: "denied" });
    expect(state.events().filter((message) => message.event === "permission")).toEqual([
      { type: WEBUI_MINIAPP_BRIDGE_NOTIFICATION_EVENT, event: "permission", permission: "denied" },
    ]);
  });

  it("refuses delivery when the browser permission is not granted or unavailable", () => {
    const notGranted = harness({ browser: "default" });
    notGranted.bridge.handleRequest(notificationRequest("r-1", "show", { title: "hello" }));
    expect(notGranted.replyFor("r-1")).toEqual({
      success: false,
      code: "browser_permission_denied",
    });
    expect(notGranted.created).toHaveLength(0);

    const unsupported = harness({ browser: "unsupported" });
    unsupported.bridge.handleRequest(notificationRequest("r-2", "show", { title: "hello" }));
    expect(unsupported.replyFor("r-2")).toEqual({ success: false, code: "not_supported" });
    unsupported.bridge.handleRequest(notificationRequest("r-3", "permission"));
    expect(unsupported.replyFor("r-3")).toEqual({ success: true, permission: "denied" });
  });
});

describe("the host media authorization gate", () => {
  function mediaHarness(permissions: readonly WebuiMiniAppHostPermissionItem[] | undefined) {
    const sent: Array<WebuiMiniAppHostReply> = [];
    const host = createWebuiMiniAppHostBridge({
      pluginId: "fixture.media",
      readState: () => null,
      readVisible: () => true,
      readPermissions: () => permissions,
      isUserActivated: () => true,
      appendDraft: () => ({ success: true }),
      open: () => ({ success: false, code: "host_unavailable" }),
      send: (message) => {
        if (message.type === WEBUI_MINIAPP_BRIDGE_HOST_RESULT) {
          sent.push(message as WebuiMiniAppHostReply);
        }
      },
    });
    return {
      host,
      replyFor(requestId: string) {
        return sent.find((message) => message.requestId === requestId)?.result;
      },
    };
  }

  it("accepts microphone and camera only while their own switches are on", () => {
    expect(
      webuiMiniAppHostRequest({
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId: "r-1",
        method: "media.authorize",
        items: ["microphone", "camera"],
      }),
    ).toEqual({
      type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
      requestId: "r-1",
      method: "media.authorize",
      items: ["microphone", "camera"],
    });
    expect(
      webuiMiniAppHostRequest({
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId: "r-2",
        method: "media.authorize",
        items: ["microphone", "microphone"],
      }),
    ).toBeUndefined();

    const state = mediaHarness([
      { id: "device:microphone", enabled: true },
      { id: "device:camera", enabled: false },
    ]);
    state.host.handleRequest(
      webuiMiniAppHostRequest({
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId: "a-1",
        method: "media.authorize",
        items: ["microphone"],
      })!,
    );
    expect(state.replyFor("a-1")).toEqual({ success: true });
    state.host.handleRequest(
      webuiMiniAppHostRequest({
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId: "a-2",
        method: "media.authorize",
        items: ["microphone", "camera"],
      })!,
    );
    expect(state.replyFor("a-2")).toEqual({ success: false, code: "permission_denied" });
    state.host.handleRequest(
      webuiMiniAppHostRequest({
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId: "a-3",
        method: "media.authorize",
        items: ["camera"],
      })!,
    );
    const undeclared = mediaHarness([]);
    undeclared.host.handleRequest(
      webuiMiniAppHostRequest({
        type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
        requestId: "a-4",
        method: "media.authorize",
        items: ["microphone"],
      })!,
    );
    expect(undeclared.replyFor("a-4")).toEqual({ success: false, code: "not_permitted" });
  });
});
