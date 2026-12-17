// The Host channel's host-side broker: authorization, snapshots, subscriptions
// and user-activated opens. These tests exercise the state machine directly, so
// a permission/visibility/gesture rule that regresses fails here before any
// browser run.

import { describe, expect, it, vi } from "vitest";

import {
  createWebuiMiniAppHostBridge,
  type WebuiMiniAppHostPermissionItem,
} from "../../src/client/features/miniapp/application/miniapp-host-bridge.js";
import {
  WEBUI_MINIAPP_BRIDGE_HOST_EVENT,
  WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
  WEBUI_MINIAPP_BRIDGE_HOST_RESULT,
  type WebuiMiniAppHostEvent,
  type WebuiMiniAppHostReply,
} from "../../src/shared/contracts/miniapp-host.js";
import { webuiMiniAppHostNavigation } from "../../src/client/shell/miniapp-host-navigation.js";
import type { WebuiMiniAppComposerResult } from "../../src/shared/contracts/miniapp.js";
import type {
  MiniAppHostOpenResponse,
  MiniAppHostOpenTarget,
  MiniAppHostPublishedState,
} from "@mavis/shared/miniapp-surface";

const request = (
  requestId: string,
  method: string,
  extra: Record<string, unknown> = {},
): unknown => ({
  type: WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
  requestId,
  method,
  ...extra,
});

function harness(overrides: {
  readonly state?: () => MiniAppHostPublishedState | null;
  readonly visible?: () => boolean;
  readonly permissions?: () => readonly WebuiMiniAppHostPermissionItem[] | undefined;
  readonly userActivated?: () => boolean;
  readonly open?: (target: MiniAppHostOpenTarget) => Promise<MiniAppHostOpenResponse> | MiniAppHostOpenResponse;
  readonly appendDraft?: (text: string) => WebuiMiniAppComposerResult | Promise<WebuiMiniAppComposerResult>;
} = {}) {
  let state: MiniAppHostPublishedState | null = {
    ui: { theme: "light", language: "en" },
    navigation: { context: "home", view: "home", overlay: null },
  };
  let visible = true;
  let activated = true;
  let permissions: readonly WebuiMiniAppHostPermissionItem[] | undefined = [
    { id: "host:navigation.read", enabled: true },
  ];
  const sent: Array<WebuiMiniAppHostReply | WebuiMiniAppHostEvent> = [];
  let ids = 0;
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const bridge = createWebuiMiniAppHostBridge({
    pluginId: "fixture.miniapp",
    readState: overrides.state ?? (() => state),
    readVisible: overrides.visible ?? (() => visible),
    readPermissions: overrides.permissions ?? (() => permissions),
    isUserActivated: overrides.userActivated ?? (() => activated),
    appendDraft: overrides.appendDraft ?? (() => ({ success: true })),
    open: overrides.open ?? (() => ({ success: true, result: { status: "opened" } })),
    send: (message) => {
      sent.push(message);
    },
    randomId: () => `key-${++ids}`,
    setTimeout: (handler) => {
      nextTimer += 1;
      timers.set(nextTimer, handler);
      return nextTimer;
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number);
    },
  });
  return {
    bridge,
    sent,
    setState(next: MiniAppHostPublishedState | null) {
      state = next;
    },
    setVisible(next: boolean) {
      visible = next;
    },
    setPermissions(next: readonly WebuiMiniAppHostPermissionItem[] | undefined) {
      permissions = next;
    },
    setActivated(next: boolean) {
      activated = next;
    },
    fireTimers() {
      for (const [id, handler] of [...timers]) {
        timers.delete(id);
        handler();
      }
    },
    replies() {
      return sent.filter(
        (message): message is WebuiMiniAppHostReply => message.type === WEBUI_MINIAPP_BRIDGE_HOST_RESULT,
      );
    },
    events() {
      return sent.filter(
        (message): message is WebuiMiniAppHostEvent => message.type === WEBUI_MINIAPP_BRIDGE_HOST_EVENT,
      );
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("the Host UI channel", () => {
  it("returns only theme and language and pushes one event per change", async () => {
    const h = harness();
    h.bridge.handleRequest(request("r1", "ui.getState") as never);
    expect(h.replies()[0]?.result).toEqual({
      success: true,
      state: { theme: "light", language: "en" },
    });

    h.bridge.handleRequest(request("r2", "ui.subscribe", { subscriptionId: "ui-1" }) as never);
    const reply = h.replies().at(-1);
    expect(reply?.result).toEqual({ success: true });
    expect(h.events()[0]).toMatchObject({
      subscriptionId: "ui-1",
      revision: 1,
      state: { theme: "light", language: "en" },
    });

    // Unchanged state does not emit another revision.
    h.bridge.hostStateChanged();
    expect(h.events()).toHaveLength(1);

    h.setState({
      ui: { theme: "dark", language: "zh-CN" },
      navigation: { context: "home", view: "home", overlay: null },
    });
    h.bridge.hostStateChanged();
    expect(h.events()).toHaveLength(2);
    expect(h.events()[1]).toMatchObject({
      subscriptionId: "ui-1",
      revision: 2,
      state: { theme: "dark", language: "zh-CN" },
    });

    h.bridge.handleRequest(request("r3", "ui.unsubscribe", { subscriptionId: "ui-1" }) as never);
    h.setState({
      ui: { theme: "dark", language: "fr" },
      navigation: { context: "home", view: "home", overlay: null },
    });
    h.bridge.hostStateChanged();
    expect(h.events()).toHaveLength(2);
  });

  it("rejects malformed subscriptions and duplicate ids", () => {
    const h = harness();
    h.bridge.handleRequest(request("r1", "ui.subscribe", { subscriptionId: "bad id" }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "invalid_request" });
    h.bridge.handleRequest(request("r2", "ui.subscribe", { subscriptionId: "ui-1" }) as never);
    h.bridge.handleRequest(request("r3", "ui.subscribe", { subscriptionId: "ui-1" }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "invalid_request" });
  });
});

describe("Host navigation authorization", () => {
  it("distinguishes undeclared, disabled and unavailable permissions", () => {
    const h = harness();
    h.setPermissions([{ id: "host:navigation.read", enabled: false }]);
    h.bridge.handleRequest(request("r1", "navigation.getState") as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "permission_denied" });

    h.setPermissions([{ id: "tool:call", enabled: true }]);
    h.bridge.handleRequest(request("r2", "navigation.getState") as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "not_permitted" });

    h.setPermissions(undefined);
    h.bridge.handleRequest(request("r3", "navigation.getState") as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "host_unavailable" });
  });

  it("subscribes with a per-state key and replaces it when navigation changes", () => {
    const h = harness();
    h.bridge.handleRequest(request("r1", "navigation.subscribe", { subscriptionId: "nav-1" }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: true });
    const first = h.events().at(-1);
    expect(first).toMatchObject({
      subscriptionId: "nav-1",
      revision: 1,
      state: { key: "key-1", view: "home", overlay: null },
    });

    h.setState({
      ui: { theme: "light", language: "en" },
      navigation: { context: "session:s1", view: "conversation", overlay: null },
    });
    h.bridge.hostStateChanged();
    expect(h.events().at(-1)).toMatchObject({
      revision: 2,
      state: { key: "key-2", view: "conversation", overlay: null },
    });

    h.setState({
      ui: { theme: "light", language: "en" },
      navigation: { context: "session:s1", view: "conversation", overlay: { type: "settings" } },
    });
    h.bridge.hostStateChanged();
    expect(h.events().at(-1)).toMatchObject({
      revision: 3,
      state: { key: "key-3", view: "conversation", overlay: { type: "settings" } },
    });
  });

  it("pauses while hidden and denies getState without ending the subscription", () => {
    const h = harness();
    h.setVisible(false);
    h.bridge.handleRequest(request("r1", "navigation.getState") as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "not_permitted" });
    h.bridge.handleRequest(request("r2", "navigation.subscribe", { subscriptionId: "nav-1" }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: true, paused: true });
    expect(h.events()).toHaveLength(0);

    h.setState({
      ui: { theme: "light", language: "en" },
      navigation: { context: "plugins", view: "plugins", overlay: null },
    });
    h.bridge.hostStateChanged();
    expect(h.events()).toHaveLength(0);

    h.setVisible(true);
    h.bridge.visibilityChanged();
    expect(h.events().at(-1)).toMatchObject({
      subscriptionId: "nav-1",
      revision: 1,
      state: { view: "plugins", overlay: null },
    });
  });

  it("ends live navigation subscriptions when the permission is revoked", () => {
    const h = harness();
    h.bridge.handleRequest(request("r1", "navigation.subscribe", { subscriptionId: "nav-1" }) as never);
    h.bridge.handleRequest(request("r2", "ui.subscribe", { subscriptionId: "ui-1" }) as never);
    const before = h.events().length;
    h.setPermissions([{ id: "host:navigation.read", enabled: false }]);
    h.bridge.permissionsChanged();
    const events = h.events().slice(before);
    expect(events).toEqual([
      { type: WEBUI_MINIAPP_BRIDGE_HOST_EVENT, subscriptionId: "nav-1", error: { code: "permission_denied" } },
    ]);
    // The UI channel is independent of navigation observation.
    h.setState({
      ui: { theme: "dark", language: "en" },
      navigation: { context: "home", view: "home", overlay: null },
    });
    h.bridge.hostStateChanged();
    expect(h.events().at(-1)).toMatchObject({ subscriptionId: "ui-1", state: { theme: "dark" } });

    // An undeclared grant ends with not_permitted; re-enabling allows a fresh subscribe.
    h.setPermissions([{ id: "tool:call", enabled: true }]);
    h.bridge.handleRequest(request("r3", "navigation.subscribe", { subscriptionId: "nav-2" }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "not_permitted" });
    h.setPermissions([{ id: "host:navigation.read", enabled: true }]);
    h.bridge.handleRequest(request("r4", "navigation.subscribe", { subscriptionId: "nav-3" }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: true });
  });
});

describe("Host navigation opens", () => {
  it("requires a user gesture, validates targets, and reports the result", async () => {
    const h = harness();
    h.setActivated(false);
    h.bridge.handleRequest(request("r1", "navigation.open", { target: { id: "home" } }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "not_permitted" });

    h.setActivated(true);
    h.bridge.handleRequest(request("r2", "navigation.open", { target: { id: "home", extra: 1 } }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "invalid_request" });
    h.bridge.handleRequest(request("r3", "navigation.open", { target: { id: "session", sessionId: "s1", source: "cloud" } }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "unsupported_source" });
    h.bridge.handleRequest(request("r4", "navigation.open", { target: { id: "nowhere" } }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "unsupported_target" });

    h.bridge.handleRequest(request("r5", "navigation.open", { target: { id: "settings", section: "appearance" } }) as never);
    await flush();
    expect(h.replies().at(-1)?.result).toEqual({
      success: true,
      result: { status: "opened" },
    });
  });

  it("supersedes an earlier pending open and times out a lost answer", async () => {
    let resolveFirst!: (value: MiniAppHostOpenResponse) => void;
    let calls = 0;
    const h = harness({
      open: () => {
        calls += 1;
        if (calls === 1) {
          return new Promise((resolve) => {
            resolveFirst = resolve;
          });
        }
        return { success: false, code: "target_unavailable" };
      },
    });
    h.bridge.handleRequest(request("r1", "navigation.open", { target: { id: "home" } }) as never);
    h.bridge.handleRequest(request("r2", "navigation.open", { target: { id: "schedule" } }) as never);
    await flush();
    const replies = h.replies();
    expect(replies.find((reply) => reply.requestId === "r1")?.result).toEqual({
      success: true,
      result: { status: "cancelled", reason: "superseded" },
    });
    expect(replies.find((reply) => reply.requestId === "r2")?.result).toEqual({
      success: false,
      code: "target_unavailable",
    });
    resolveFirst({ success: true, result: { status: "opened" } });
    await flush();
    // The superseded request was already settled; no second reply is sent.
    expect(h.replies().filter((reply) => reply.requestId === "r1")).toHaveLength(1);

    const timeout = harness({
      open: () => new Promise(() => undefined),
    });
    timeout.bridge.handleRequest(request("r3", "navigation.open", { target: { id: "home" } }) as never);
    timeout.fireTimers();
    expect(timeout.replies().at(-1)?.result).toEqual({ success: false, code: "result_unknown" });
  });

  it("fails with host_unavailable when the shell publishes no state", () => {
    const h = harness({ state: () => null });
    h.bridge.handleRequest(request("r1", "navigation.open", { target: { id: "home" } }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "host_unavailable" });
  });
});

describe("Host composer append", () => {
  it("forwards confirmed appends and rejects oversize or failed writes", async () => {
    const append = vi.fn(() => ({ success: true as const }));
    const h = harness({ appendDraft: append });
    h.bridge.handleRequest(request("r1", "composer.append", { text: "hello" }) as never);
    await flush();
    expect(append).toHaveBeenCalledWith("hello");
    expect(h.replies().at(-1)?.result).toEqual({ success: true });

    h.bridge.handleRequest(request("r2", "composer.append", { text: 7 }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "invalid_request" });
    h.bridge.handleRequest(request("r3", "composer.append", { text: "x".repeat(100_001) }) as never);
    expect(h.replies().at(-1)?.result).toEqual({ success: false, code: "text_too_large" });

    const refused = harness({ appendDraft: () => ({ success: false, code: "user_cancelled" }) });
    refused.bridge.handleRequest(request("r4", "composer.append", { text: "hello" }) as never);
    await flush();
    expect(refused.replies().at(-1)?.result).toEqual({ success: false, code: "user_cancelled" });
  });
});


describe("the shell's Host navigation mapping", () => {
  it("maps the shell surface, selected session and settings overlay onto the allowlist", () => {
    expect(
      webuiMiniAppHostNavigation({
        surface: { kind: "conversation" },
        settingsOpen: false,
      }),
    ).toEqual({ context: "home", view: "home", overlay: null });
    expect(
      webuiMiniAppHostNavigation({
        surface: { kind: "conversation" },
        selectedSessionId: "session-1",
        settingsOpen: false,
      }),
    ).toEqual({ context: "session:session-1", view: "conversation", overlay: null });
    expect(
      webuiMiniAppHostNavigation({
        surface: { kind: "plugin-management", area: "plugins" },
        settingsOpen: true,
      }),
    ).toEqual({ context: "plugins:plugins", view: "plugins", overlay: { type: "settings" } });
    expect(
      webuiMiniAppHostNavigation({ surface: { kind: "scheduling" }, settingsOpen: false }),
    ).toEqual({ context: "schedule", view: "schedule", overlay: null });
    expect(
      webuiMiniAppHostNavigation({ surface: { kind: "launchpad" }, settingsOpen: false }),
    ).toMatchObject({ view: "other", overlay: null });
    expect(
      webuiMiniAppHostNavigation({ surface: { kind: "remote" }, settingsOpen: false }),
    ).toMatchObject({ view: "other", overlay: null });
  });
});
