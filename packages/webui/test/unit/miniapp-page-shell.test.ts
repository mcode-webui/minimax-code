// The page-side shells: `window.miniapp` and its legacy `window.mcode.miniapp`
// compatibility shell, plus the host.* and files.* page channels.
//
// The tests run the real injected script in a VM, answer its postMessage
// envelopes as the host view would, and assert the shapes page code sees.

import { describe, expect, it, vi } from "vitest";
import { runInNewContext } from "node:vm";

import { miniAppPageBridge } from "../../src/server/miniapp/bridge.js";
import {
  WEBUI_MINIAPP_BRIDGE_HOST_EVENT,
  WEBUI_MINIAPP_BRIDGE_HOST_REQUEST,
  WEBUI_MINIAPP_BRIDGE_HOST_RESULT,
} from "../../src/shared/contracts/miniapp-host.js";
import {
  WEBUI_MINIAPP_BRIDGE_FILES_EVENT,
  WEBUI_MINIAPP_BRIDGE_FILES_REQUEST,
  WEBUI_MINIAPP_BRIDGE_FILES_RESULT,
} from "../../src/shared/contracts/miniapp-files.js";

interface PageWindow {
  miniapp: Record<string, any>;
  mcode: { miniapp: Record<string, any> };
  parent: { postMessage: (data: unknown, target?: string) => void };
}

function harness(options: { readonly navigator?: unknown } = {}) {
  const posted: Array<Record<string, any>> = [];
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const window: Record<string, any> = {
    mcode: {},
    parent: {
      postMessage: (data: Record<string, any>) => {
        posted.push(data);
      },
    },
    addEventListener: (name: string, handler: (event: unknown) => void) => {
      const current = listeners.get(name) ?? [];
      current.push(handler);
      listeners.set(name, current);
    },
    removeEventListener: (name: string, handler: (event: unknown) => void) => {
      const current = listeners.get(name) ?? [];
      listeners.set(name, current.filter((candidate) => candidate !== handler));
    },
  };
  const surface = {
    style: {
      getPropertyValue: () => "",
      getPropertyPriority: () => "",
      setProperty: () => undefined,
      removeProperty: () => undefined,
    },
  };
  class MutationObserverStub {
    observe() {}
    disconnect() {}
  }
  const warnings: string[] = [];
  const consoleStub = { warn: (text: string) => warnings.push(text), error: () => undefined };
  runInNewContext(miniAppPageBridge("fixture.miniapp", "fixture-window").script, {
    window,
    ...(options.navigator !== undefined ? { navigator: options.navigator } : {}),
    document: { documentElement: surface, body: surface },
    MutationObserver: MutationObserverStub,
    WeakMap,
    Map,
    Math,
    Date,
    Promise,
    Error,
    JSON,
    console: consoleStub,
    setTimeout: (handler: () => void) => {
      timerId += 1;
      timers.set(timerId, handler);
      return timerId;
    },
    clearTimeout: (handle: number) => {
      timers.delete(handle);
    },
  });
  const fire = (kind: string, data: unknown, source: unknown = window.parent): void => {
    for (const listener of listeners.get(kind) ?? []) listener({ source, data });
  };
  return {
    page: window as unknown as PageWindow,
    posted,
    warnings,
    fireMessage(data: unknown, source: unknown = window.parent) {
      fire("message", data, source);
    },
    firePageHide() {
      fire("pagehide", undefined, undefined);
    },
    answerHost(requestId: string, result: unknown) {
      this.fireMessage({ type: WEBUI_MINIAPP_BRIDGE_HOST_RESULT, requestId, result });
    },
    hostRequest(method: string) {
      return posted.filter((message) => message.type === WEBUI_MINIAPP_BRIDGE_HOST_REQUEST && message.method === method).at(-1);
    },
    hostEvent(subscriptionId: string, payload: Record<string, unknown>) {
      this.fireMessage({ type: WEBUI_MINIAPP_BRIDGE_HOST_EVENT, subscriptionId, ...payload });
    },
    answerFiles(requestId: string, result: unknown) {
      this.fireMessage({ type: WEBUI_MINIAPP_BRIDGE_FILES_RESULT, requestId, result });
    },
    filesEvent(open: unknown) {
      this.fireMessage({ type: WEBUI_MINIAPP_BRIDGE_FILES_EVENT, open });
    },
  };
}

describe("the page media permission status gate", () => {
  it("answers microphone and camera queries through the runtime switch", async () => {
    const nativeQuery = vi.fn((descriptor: { name: string }) =>
      Promise.resolve({ name: descriptor.name, state: "granted" }),
    );
    const permissions = { query: nativeQuery };
    const h = harness({ navigator: { permissions } });

    const deniedPending = permissions.query({ name: "microphone" });
    const deniedRequest = h.hostRequest("media.authorize");
    expect(deniedRequest?.items).toEqual(["microphone"]);
    h.answerHost(deniedRequest?.requestId as string, {
      success: false,
      code: "permission_denied",
    });
    const denied = (await deniedPending) as { state: string };
    expect(denied.state).toBe("denied");
    expect(nativeQuery).not.toHaveBeenCalled();

    const allowedPending = permissions.query({ name: "camera" });
    const allowedRequest = h.hostRequest("media.authorize");
    expect(allowedRequest?.items).toEqual(["camera"]);
    h.answerHost(allowedRequest?.requestId as string, { success: true });
    const allowed = (await allowedPending) as { state: string };
    expect(allowed.state).toBe("granted");
    expect(nativeQuery).toHaveBeenCalledWith({ name: "camera" });

    // Non-media queries keep the browser's own answer without a host round trip.
    const before = h.hostRequest("media.authorize")?.requestId;
    const geolocation = (await permissions.query({ name: "geolocation" })) as { state: string };
    expect(geolocation.state).toBe("granted");
    expect(h.hostRequest("media.authorize")?.requestId).toBe(before);
  });
});

describe("the two page shells", () => {
  it("advertises the Desktop page capability table on window.miniapp and any-surface names on the legacy shell", () => {
    const h = harness();
    const current = h.page.miniapp.capabilities.has;
    const legacy = h.page.mcode.miniapp.capabilities.has;
    for (const name of [
      "host.composer.append",
      "host.ui.getState",
      "host.ui.subscribe",
      "host.navigation.getState",
      "host.navigation.subscribe",
      "host.navigation.open",
      "files.subscribe",
      "tool.request",
      "session.observe",
      "agent.list",
      "window.update",
    ]) {
      expect(current(name)).toBe(true);
    }
    expect(current("connector.list")).toBe(false);
    expect(current("tools.list")).toBe(false);
    expect(legacy("connector.list")).toBe(true);
    expect(legacy("tools.list")).toBe(true);
    expect(current(42)).toBe(false);
  });

  it("keeps a distinct legacy shell that warns once and uses legacy failure shapes", async () => {
    const h = harness();
    expect(h.page.miniapp).not.toBe(h.page.mcode.miniapp);

    // A non-host namespace keeps `Error`, normalizes permission_denied, and warns.
    const currentRefused = h.page.miniapp.agent.run({ text: "hi" });
    const request = h.posted.at(-1) as Record<string, unknown>;
    h.fireMessage({
      type: "mcode:miniapp:agent-result",
      requestId: request.requestId,
      result: { ok: false, code: "permission_denied" },
    });
    await expect(currentRefused).rejects.toEqual({ code: "PERMISSION_DENIED", message: "permission_denied" });

    const legacyRefused = h.page.mcode.miniapp.agent.run({ text: "hi" });
    const legacyRequest = h.posted.at(-1) as Record<string, unknown>;
    h.fireMessage({
      type: "mcode:miniapp:agent-result",
      requestId: legacyRequest.requestId,
      result: { ok: false, code: "permission_denied" },
    });
    const legacyError = await legacyRefused.then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(legacyError).toBeInstanceOf(Error);
    expect((legacyError as Error).message).toBe("not_permitted");

    expect(h.warnings.filter((text) => text.startsWith("[MINIAPP-DEP-006]")).length).toBe(1);
    // The legacy tools namespace is a non-host namespace: Error, not a plain code.
    const tool = h.page.mcode.miniapp.tools.call("x", {});
    const toolRequest = h.posted.at(-1) as Record<string, unknown>;
    h.fireMessage({
      type: "webui.miniapp.tool.result",
      requestId: toolRequest.requestId,
      result: { ok: false, code: "TOOL_NOT_PERMITTED" },
    });
    await expect(tool).rejects.toThrow("TOOL_NOT_PERMITTED");
  });

  it("warns once for each deprecated alias on the current shell", () => {
    const h = harness();
    void h.page.miniapp.message.append("x").catch(() => undefined);
    void h.page.miniapp.message.append("y").catch(() => undefined);
    void h.page.miniapp.agent.agents().catch(() => undefined);
    const dep005 = h.warnings.filter((text) => text.startsWith("[MINIAPP-DEP-005]"));
    const dep001 = h.warnings.filter((text) => text.startsWith("[MINIAPP-DEP-001]"));
    expect(dep005).toHaveLength(1);
    expect(dep005[0]).toContain("host.composer.append");
    expect(dep001).toHaveLength(1);
    expect(dep001[0]).toContain("agent.list");
  });

  it("delivers host.* failures as plain page failures on window.miniapp and plain lower codes on the legacy shell", async () => {
    const h = harness();
    const current = h.page.miniapp.host.ui.getState();
    const currentRequest = h.hostRequest("ui.getState")!;
    h.answerHost(currentRequest.requestId as string, { success: false, code: "permission_denied" });
    await expect(current).rejects.toEqual({ code: "PERMISSION_DENIED", message: "permission_denied" });

    const legacy = h.page.mcode.miniapp.host.ui.getState();
    const legacyRequest = h.hostRequest("ui.getState")!;
    h.answerHost(legacyRequest.requestId as string, { success: false, code: "permission_denied" });
    await expect(legacy).rejects.toEqual({ code: "not_permitted", message: "not_permitted" });
  });
});

describe("the page host channel", () => {
  it("reads state, correlates results, and ignores results from another window", async () => {
    const h = harness();
    const pending = h.page.miniapp.host.ui.getState();
    const request = h.hostRequest("ui.getState")!;
    expect(request.type).toBe(WEBUI_MINIAPP_BRIDGE_HOST_REQUEST);

    // A message from any other sender neither resolves nor rejects the request.
    h.answerHost(request.requestId as string, { success: true, state: { theme: "dark", language: "zh-CN" } });
    h.fireMessage(
      { type: WEBUI_MINIAPP_BRIDGE_HOST_RESULT, requestId: request.requestId, result: { success: true, state: { theme: "light", language: "en" } } },
      {},
    );
    // Re-send from the parent now; only the parent's answer counts.
    h.answerHost(request.requestId as string, { success: true, state: { theme: "dark", language: "zh-CN" } });
    // The first parent answer already settled it.
    await expect(pending).resolves.toEqual({ theme: "dark", language: "zh-CN" });
  });

  it("subscribes to navigation state, ignores stale revisions, and reports errors to onError", async () => {
    const h = harness();
    const states: unknown[] = [];
    const errors: unknown[] = [];
    const subscription = h.page.miniapp.host.navigation.subscribe(
      (state: unknown) => states.push(state),
      { onError: (error: unknown) => errors.push(error) },
    );
    const request = h.hostRequest("navigation.subscribe")!;
    h.answerHost(request.requestId as string, { success: true });
    h.hostEvent(request.subscriptionId as string, {
      revision: 2,
      state: { key: "nav-1", view: "home", overlay: null },
    });
    // A stale or duplicate revision is ignored.
    h.hostEvent(request.subscriptionId as string, {
      revision: 1,
      state: { key: "old", view: "plugins", overlay: null },
    });
    expect(states).toEqual([{ key: "nav-1", view: "home", overlay: null }]);

    h.hostEvent(request.subscriptionId as string, { error: { code: "permission_denied" } });
    expect(errors).toEqual([{ code: "PERMISSION_DENIED", message: "permission_denied" }]);
    h.hostEvent(request.subscriptionId as string, {
      revision: 3,
      state: { key: "nav-2", view: "plugins", overlay: null },
    });
    expect(states).toHaveLength(1);
    subscription.dispose();
  });

  it("normalizes the legacy host onError failure shape", () => {
    const h = harness();
    const errors: unknown[] = [];
    h.page.mcode.miniapp.host.navigation.subscribe(
      () => undefined,
      { onError: (error: unknown) => errors.push(error) },
    );
    const request = h.hostRequest("navigation.subscribe")!;
    h.hostEvent(request.subscriptionId as string, { error: { code: "permission_denied" } });
    expect(errors).toEqual([{ code: "not_permitted", message: "not_permitted" }]);
  });

  it("opens a target only through the host and maps its result or refusal", async () => {
    const h = harness();
    const pending = h.page.miniapp.host.navigation.open({ id: "settings", section: "appearance" });
    const request = h.hostRequest("navigation.open")!;
    expect(request.target).toEqual({ id: "settings", section: "appearance" });
    h.answerHost(request.requestId as string, { success: true, result: { status: "opened" } });
    await expect(pending).resolves.toEqual({ status: "opened" });

    const refused = h.page.miniapp.host.navigation.open({ id: "home" });
    const refusedRequest = h.hostRequest("navigation.open")!;
    h.answerHost(refusedRequest.requestId as string, { success: false, code: "not_permitted" });
    await expect(refused).rejects.toEqual({ code: "NOT_PERMITTED", message: "not_permitted" });
  });

  it("sends host.composer.append and maps user_cancelled", async () => {
    const h = harness();
    const append = h.page.miniapp.host.composer.append("你好");
    const request = h.hostRequest("composer.append")!;
    expect(request.text).toBe("你好");
    h.answerHost(request.requestId as string, { success: true });
    await expect(append).resolves.toBeUndefined();

    const cancelled = h.page.miniapp.host.composer.append("你好");
    const cancelledRequest = h.hostRequest("composer.append")!;
    h.answerHost(cancelledRequest.requestId as string, { success: false, code: "user_cancelled" });
    await expect(cancelled).rejects.toEqual({ code: "USER_CANCELLED", message: "user_cancelled" });
  });
});

describe("the page files channel", () => {
  const open = {
    handlerId: "mesh",
    files: [{ path: "/workspace/model.stl", name: "model.stl", extension: ".stl" }],
  };

  it("shares one host subscription across listeners and unsubscribes after the last dispose", () => {
    const h = harness();
    const first: unknown[] = [];
    const second: unknown[] = [];
    const one = h.page.miniapp.files.subscribe((event: unknown) => first.push(event));
    const two = h.page.miniapp.files.subscribe((event: unknown) => second.push(event));
    const subscribeRequests = h.posted.filter(
      (message) => message.type === WEBUI_MINIAPP_BRIDGE_FILES_REQUEST && message.method === "subscribe",
    );
    expect(subscribeRequests).toHaveLength(1);
    h.answerFiles(subscribeRequests[0]!.requestId as string, { success: true });
    h.filesEvent(open);
    expect(first).toEqual([open]);
    expect(second).toEqual([open]);

    one.dispose();
    expect(
      h.posted.filter((message) => message.method === "unsubscribe" && message.type === WEBUI_MINIAPP_BRIDGE_FILES_REQUEST),
    ).toHaveLength(0);
    two.dispose();
    expect(
      h.posted.filter((message) => message.method === "unsubscribe" && message.type === WEBUI_MINIAPP_BRIDGE_FILES_REQUEST),
    ).toHaveLength(1);
  });

  it("reports invalid subscribers asynchronously in each shell's failure shape", async () => {
    const h = harness();
    const current: unknown[] = [];
    h.page.miniapp.files.subscribe("not a function", { onError: (error: unknown) => current.push(error) });
    await Promise.resolve();
    expect(current).toEqual([{ code: "INVALID_ARGUMENTS", message: "invalid_request" }]);

    const legacy: unknown[] = [];
    h.page.mcode.miniapp.files.subscribe("not a function", { onError: (error: unknown) => legacy.push(error) });
    await Promise.resolve();
    expect(legacy).toEqual([{ code: "invalid_request", message: "invalid_request" }]);
  });

  it("ends listeners on pagehide with host_unavailable", async () => {
    const h = harness();
    const errors: unknown[] = [];
    h.page.miniapp.files.subscribe(() => undefined, { onError: (error: unknown) => errors.push(error) });
    h.firePageHide();
    expect(errors).toEqual([{ code: "HOST_UNAVAILABLE", message: "host_unavailable" }]);
  });
});
