// The Mini App page bridge's host half, and the composer append behind it.
//
// The property the ticket names is negative and easy to lose: declining leaves the
// existing draft untouched. So each refusal case asserts that `writeDraft` was
// never called, not merely that the returned code was a refusal — a handler that
// wrote first and asked afterwards would pass a code-only assertion.
//
// The sender check is the other half. Any window can post to this one, so the
// tests pin that only the framed document on the framed origin is answered, and
// that a view URL which cannot be parsed answers nothing at all.

import { afterEach, describe, expect, it, vi } from "vitest";
import { runInNewContext } from "node:vm";

import {
  webuiMiniAppBridgeAppend,
  webuiMiniAppBridgeRequest,
  webuiMiniAppBridgeSenderAllowed,
  webuiMiniAppDraftWithAppend,
} from "../../src/client/features/miniapp/application/miniapp-bridge.js";
import {
  WEBUI_MINIAPP_BRIDGE_APPEND_REQUEST,
  WEBUI_MINIAPP_COMPOSER_MAX_TEXT_LENGTH,
} from "../../src/shared/contracts/miniapp.js";
import {
  WEBUI_MINIAPP_BRIDGE_TITLE_EVENT,
  webuiMiniAppTitleEvent,
} from "../../src/shared/contracts/miniapp-host.js";
import { miniAppPageBridge } from "../../src/server/miniapp/bridge.js";
import { miniAppRouteShim } from "../../src/server/miniapp/route-shim.js";
import { miniappFrameUrl } from "../../src/client/platform/miniapp-frame-url.js";

const VIEW_URL = "http://127.0.0.1:49152";

function frame(): object {
  return { contentWindow: true };
}

describe("reading a bridge request", () => {
  it("accepts the declared request shape and nothing else", () => {
    expect(
      webuiMiniAppBridgeRequest({ type: WEBUI_MINIAPP_BRIDGE_APPEND_REQUEST, requestId: "r-1", text: "hi" }),
    ).toEqual({ requestId: "r-1", text: "hi" });
    expect(webuiMiniAppBridgeRequest({ type: "something-else", requestId: "r-1", text: "hi" })).toBeUndefined();
    expect(webuiMiniAppBridgeRequest({ type: WEBUI_MINIAPP_BRIDGE_APPEND_REQUEST, text: "hi" })).toBeUndefined();
    expect(webuiMiniAppBridgeRequest({ type: WEBUI_MINIAPP_BRIDGE_APPEND_REQUEST, requestId: "r", text: 7 })).toBeUndefined();
    expect(webuiMiniAppBridgeRequest(null)).toBeUndefined();
    expect(webuiMiniAppBridgeRequest("text")).toBeUndefined();
  });
});

describe("the injected page capability list", () => {
  it("reports implemented methods and leaves unsupported native APIs unavailable", () => {
    const window = { mcode: {}, parent: { postMessage: vi.fn() }, addEventListener: vi.fn() };
    // The page script reads these at load: it measures the page's own background
    // (`document.documentElement` / `document.body`) and watches for the host
    // painting over it (`MutationObserver`). A served document has all three; this
    // context is a bare vm, so the harness supplies them.
    const surface = {
      style: {
        getPropertyValue: () => "",
        getPropertyPriority: () => "",
        setProperty: () => undefined,
        removeProperty: () => undefined,
      },
      classList: { contains: () => false, toggle: () => undefined },
    };
    class MutationObserverStub {
      observe() {}
      disconnect() {}
    }
    const document = { documentElement: surface, body: surface };
    runInNewContext(miniAppPageBridge("fixture.miniapp", "fixture-window").script, { window, Map, Math, Date, Promise, Error, document, MutationObserver: MutationObserverStub, WeakMap });
    expect(window.parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: "mcode:miniapp:files-request", method: "document-start", documentId: expect.any(String) }), "*");
    const has = (window.mcode as { miniapp: { capabilities: { has(name: string): boolean } } })
      .miniapp.capabilities.has;

    expect(has("message.append")).toBe(true);
    expect(has("agent.sessions")).toBe(true);
    expect(has("agent.session")).toBe(true);
    // Honoured as a watch over the runtime's settled turns, so a page stops treating
    // its task list as unsupported.
    expect(has("agent.observe")).toBe(true);
    expect(has("session.list")).toBe(true);
    expect(has("session.get")).toBe(true);
    expect(has("session.observe")).toBe(true);
    expect(has("tool.request")).toBe(true);
    expect(has("speech.transcribe")).toBe(true);
    // Honoured as a floating box inside this page, so the page stops treating its
    // window features as unsupported.
    expect(has("window")).toBe(true);
    expect(has("window.update")).toBe(true);
    expect(has("window.getState")).toBe(true);
    expect(has("window.focus")).toBe(true);
    expect(has("window.onDidChangeState")).toBe(true);
    // Files subscribe is served and advertised; a capability the host lacks would stay false.
    expect(has("files.subscribe")).toBe(true);
    // Host-delivered notifications travel over the gated host channel.
    expect(has("host.notifications.permission")).toBe(true);
    expect(has("host.notifications.requestPermission")).toBe(true);
    expect(has("host.notifications.show")).toBe(true);
    expect(has("host.notifications.close")).toBe(true);

    const page = (window as { miniapp?: Record<string, unknown> }).miniapp;
    const legacy = (window as unknown as { mcode: { miniapp: Record<string, unknown> } }).mcode.miniapp;
    // Desktop 3.1.24 exposes two shells: the current one and a distinct legacy one.
    expect(page).not.toBe(legacy);
    expect(typeof (page as { session: { list: unknown } }).session.list).toBe("function");
    expect(typeof (page as { tool: { request: unknown } }).tool.request).toBe("function");
  });
});

describe("the sender check", () => {
  it("answers only the framed window on the framed origin", () => {
    const target = frame();
    expect(
      webuiMiniAppBridgeSenderAllowed({ origin: VIEW_URL, viewUrl: VIEW_URL, source: target, frame: target }),
    ).toBe(true);
    // A second frame, or the page's own window: not the document this view framed.
    expect(
      webuiMiniAppBridgeSenderAllowed({ origin: VIEW_URL, viewUrl: VIEW_URL, source: frame(), frame: target }),
    ).toBe(false);
    // The right window, a foreign origin.
    expect(
      webuiMiniAppBridgeSenderAllowed({
        origin: "https://example.test",
        viewUrl: VIEW_URL,
        source: target,
        frame: target,
      }),
    ).toBe(false);
    // A different port on loopback is a different origin.
    expect(
      webuiMiniAppBridgeSenderAllowed({
        origin: "http://127.0.0.1:49153",
        viewUrl: VIEW_URL,
        source: target,
        frame: target,
      }),
    ).toBe(false);
  });

  it("answers nothing when the view URL cannot be parsed", () => {
    const target = frame();
    expect(
      webuiMiniAppBridgeSenderAllowed({ origin: VIEW_URL, viewUrl: "not a url", source: target, frame: target }),
    ).toBe(false);
  });
});

describe("a confirmed append", () => {
  const request = { requestId: "r-1", text: "从 Mini App 追加" };

  it("appends to the draft the host read, keeping what the person wrote", async () => {
    const writeDraft = vi.fn();
    const confirm = vi.fn(() => true);
    const result = await webuiMiniAppBridgeAppend({
      request,
      sessionId: "session-1",
      pluginName: "Dashboard",
      confirm,
      readDraft: () => "我自己的草稿",
      writeDraft,
    });
    expect(result).toEqual({ success: true });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(writeDraft).toHaveBeenCalledWith("我自己的草稿\n从 Mini App 追加");
  });

  it("detects the plugin name in the question it asks, so the confirmation names the page", async () => {
    const confirm = vi.fn((_question: string) => false);
    await webuiMiniAppBridgeAppend({
      request,
      sessionId: "session-1",
      pluginName: "Dashboard",
      confirm,
      readDraft: () => "",
      writeDraft: vi.fn(),
    });
    expect(confirm.mock.calls[0]![0]).toContain("Dashboard");
  });

  it("leaves the draft untouched when the person declines", async () => {
    const writeDraft = vi.fn();
    const result = await webuiMiniAppBridgeAppend({
      request,
      sessionId: "session-1",
      pluginName: "Dashboard",
      confirm: () => false,
      readDraft: () => "已有草稿",
      writeDraft,
    });
    expect(result).toEqual({ success: false, code: "user_cancelled" });
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it("refuses text past the contract's bound without asking the person", async () => {
    const writeDraft = vi.fn();
    const confirm = vi.fn(() => true);
    const result = await webuiMiniAppBridgeAppend({
      request: { requestId: "r-2", text: "x".repeat(WEBUI_MINIAPP_COMPOSER_MAX_TEXT_LENGTH + 1) },
      sessionId: "session-1",
      pluginName: "Dashboard",
      confirm,
      readDraft: () => "",
      writeDraft,
    });
    expect(result).toEqual({ success: false, code: "text_too_large" });
    expect(confirm).not.toHaveBeenCalled();
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it("refuses an append with no composer to target", async () => {
    const writeDraft = vi.fn();
    const result = await webuiMiniAppBridgeAppend({
      request,
      pluginName: "Dashboard",
      confirm: () => true,
      readDraft: () => "",
      writeDraft,
    });
    expect(result).toEqual({ success: false, code: "target_unavailable" });
    expect(writeDraft).not.toHaveBeenCalled();
  });

  it("appends after a draft that already ends in a newline without adding a blank line", () => {
    expect(webuiMiniAppDraftWithAppend("", "x")).toBe("x");
    expect(webuiMiniAppDraftWithAppend("a", "x")).toBe("a\nx");
    expect(webuiMiniAppDraftWithAppend("a\n", "x")).toBe("a\nx");
  });
});

describe("the framed URL", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps a loopback view URL as it is", () => {
    expect(miniappFrameUrl("http://127.0.0.1:49152/page?mode=dashboard")).toBe(
      "http://127.0.0.1:49152/page?mode=dashboard",
    );
  });

  it("replaces a wildcard host with the host the page was reached at", () => {
    // A page opened on a LAN address cannot fetch a wildcard, and the
    // loopback address it would fall back to is the reader's own machine.
    vi.stubGlobal("window", { location: { hostname: "192.168.1.129" } });
    expect(miniappFrameUrl("http://0.0.0.0:49152/page?mode=dashboard")).toBe(
      "http://192.168.1.129:49152/page?mode=dashboard",
    );
  });

  it("keeps the proxy's own port, so the Mini App stays on its own origin", () => {
    vi.stubGlobal("window", { location: { hostname: "192.168.1.129" } });
    const framed = miniappFrameUrl("http://0.0.0.0:49152/page");
    expect(new URL(framed).port).toBe("49152");
    expect(new URL(framed).origin).not.toBe("http://192.168.1.129:2233");
  });

  it("keeps a view URL it cannot parse", () => {
    expect(miniappFrameUrl("not a url")).toBe("not a url");
  });
});

describe("the Mini App route shim", () => {
  const LOCATION = {
    href: "http://127.0.0.1:49152/fixture.miniapp/page",
    host: "127.0.0.1:49152",
    origin: "http://127.0.0.1:49152",
  };

  it("leaves native-origin APIs alone on a per-app hostname origin and still reports the title", () => {
    const posted: unknown[] = [];
    const fetch = () => Promise.resolve({});
    const localStorage = { getItem: () => "native" };
    const window = {
      location: {
        href: "http://fixture-miniapp-abc123.localhost:49152/page",
        host: "fixture-miniapp-abc123.localhost:49152",
        origin: "http://fixture-miniapp-abc123.localhost:49152",
      },
      parent: { postMessage: (data: unknown) => posted.push(data) },
      fetch,
      localStorage,
    };
    const document = { title: "Native Origin", readyState: "complete", documentElement: null };
    const context = {
      window,
      document,
      MutationObserver: class {
        observe() {}
      },
    };
    runInNewContext(miniAppRouteShim("fixture.miniapp", { perAppOrigin: true }), context);

    expect(
      (window as unknown as { __mcodeMiniAppPlugin?: unknown }).__mcodeMiniAppPlugin,
    ).toBe("fixture.miniapp");
    expect(window.fetch).toBe(fetch);
    expect(window.localStorage).toBe(localStorage);
    expect(posted).toContainEqual({
      type: WEBUI_MINIAPP_BRIDGE_TITLE_EVENT,
      title: "Native Origin",
    });
    const bridged = miniAppPageBridge("fixture.miniapp", "fixture-window");
    expect(bridged.perAppOriginScript).toBeDefined();
    expect(bridged.perAppOriginScript).not.toContain("XMLHttpRequest");
    expect(bridged.perAppOriginScript).not.toContain("localStorage");
    expect(bridged.script).toContain("XMLHttpRequest");
  });

  it("names the Mini App on the requests its own page makes", async () => {
    const stamped: (string | null)[] = [];
    const window = {
      location: LOCATION,
      fetch: (
        _input: string,
        init?: { readonly headers?: { get?: (name: string) => string | null } },
      ) => {
        stamped.push(init?.headers?.get?.("x-mcode-miniapp-route") ?? null);
        return Promise.resolve({});
      },
    };
    runInNewContext(miniAppRouteShim("fixture.miniapp"), { window, Headers, URL, Promise });

    await window.fetch("/api/bootstrap");
    expect(stamped[0]).toBe("fixture.miniapp");

    // Another origin is another server's business: a header there would ask
    // for a preflight the Mini App never made.
    await window.fetch("https://elsewhere.example/api");
    expect(stamped[1]).toBe(null);
  });

  it("overwrites a page-supplied route hint and keeps the request's own headers", async () => {
    const seen: Headers[] = [];
    const window = {
      location: LOCATION,
      fetch: (_input: unknown, init?: { readonly headers?: unknown }) => {
        seen.push(init?.headers as Headers);
        return Promise.resolve({});
      },
    };
    runInNewContext(miniAppRouteShim("fixture.miniapp"), { window, Headers, URL, Promise });

    await window.fetch("/api/bootstrap", {
      headers: {
        "x-mcode-miniapp-route": "other.miniapp",
        "x-custom": "kept",
      },
    });
    expect(seen[0].get("x-mcode-miniapp-route")).toBe("fixture.miniapp");
    expect(seen[0].get("x-custom")).toBe("kept");

    await window.fetch({
      url: "http://127.0.0.1:49152/api/bootstrap",
      headers: new Headers({
        "x-from-request": "kept",
        "x-mcode-miniapp-route": "other.miniapp",
      }),
    });
    expect(seen[1].get("x-mcode-miniapp-route")).toBe("fixture.miniapp");
    expect(seen[1].get("x-from-request")).toBe("kept");
  });

  it("names the Mini App in a socket URL, where a header cannot travel", () => {
    const opened: string[] = [];
    class FakeWebSocket {
      constructor(url: string) {
        opened.push(url);
      }
    }
    const window = { location: LOCATION, WebSocket: FakeWebSocket };
    runInNewContext(miniAppRouteShim("fixture.miniapp"), { window, URL, Promise });

    new window.WebSocket("ws://127.0.0.1:49152/socket");
    expect(opened[0]).toBe("ws://127.0.0.1:49152/socket?mcode_route=fixture.miniapp");
  });

  it("stamps XMLHttpRequest, EventSource and sendBeacon on this origin", () => {
    const headers: string[] = [];
    const eventSources: string[] = [];
    const beacons: string[] = [];
    class FakeXhr {
      open(_method: string, _url: string) {}
      setRequestHeader(name: string, value: string) {
        headers.push(`${name}: ${value}`);
      }
    }
    class FakeEventSource {
      constructor(url: string) {
        eventSources.push(url);
      }
    }
    const window = {
      location: LOCATION,
      XMLHttpRequest: FakeXhr,
      EventSource: FakeEventSource,
      navigator: {
        sendBeacon: (url: string, _data?: unknown) => {
          beacons.push(url);
          return true;
        },
      },
    };
    runInNewContext(miniAppRouteShim("fixture.miniapp"), { window, URL, Promise });

    const xhr = new window.XMLHttpRequest();
    xhr.open("GET", "/api/bootstrap");
    expect(headers).toEqual(["x-mcode-miniapp-route: fixture.miniapp"]);

    new window.EventSource("/events");
    expect(eventSources).toEqual([
      "http://127.0.0.1:49152/events?mcode_route=fixture.miniapp",
    ]);

    window.navigator.sendBeacon("/beacon", undefined);
    expect(beacons).toEqual(["http://127.0.0.1:49152/beacon?mcode_route=fixture.miniapp"]);
  });

  it("keeps each Mini App's own storage, on an origin they now share", () => {
    const store = new Map<string, string>();
    const sessionStore = new Map<string, string>();
    const storage = (backing: Map<string, string>) => ({
      get length() {
        return backing.size;
      },
      key: (index: number) => [...backing.keys()][index] ?? null,
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value);
      },
      removeItem: (key: string) => {
        backing.delete(key);
      },
      clear: () => backing.clear(),
    });
    const window = {
      location: LOCATION,
      localStorage: storage(store),
      sessionStorage: storage(sessionStore),
    };
    runInNewContext(miniAppRouteShim("fixture.miniapp"), { window, URL, Promise, Proxy });

    window.localStorage.setItem("theme", "dark");
    expect([...store.keys()]).toEqual(["mcode.miniapp.fixture.miniapp.theme"]);
    expect(window.localStorage.getItem("theme")).toBe("dark");
    expect(window.localStorage.length).toBe(1);

    // A page that reads a key as a property sees its own value, and one that
    // lists the keys it holds sees its own keys.
    expect((window.localStorage as unknown as Record<string, unknown>).theme).toBe("dark");
    expect(Object.keys(window.localStorage)).toEqual(["theme"]);

    // Another Mini App's key is not this Mini App's key.
    store.set("mcode.miniapp.other.miniapp.theme", "light");
    expect(window.localStorage.getItem("theme")).toBe("dark");
    expect(window.localStorage.length).toBe(1);
    expect(Object.keys(window.localStorage)).toEqual(["theme"]);

    // sessionStorage is per-tab but still shared by every Mini App framed in
    // the same tab, so it receives the same namespace.
    window.sessionStorage.setItem("draft", "mine");
    expect([...sessionStore.keys()]).toEqual(["mcode.miniapp.fixture.miniapp.draft"]);
    sessionStore.set("mcode.miniapp.other.miniapp.draft", "other");
    expect(window.sessionStorage.getItem("draft")).toBe("mine");
    expect(window.sessionStorage.length).toBe(1);
  });

  function scopedContext(
    pluginId: string,
    shared: {
      readonly cookies: Map<string, string>;
      readonly caches: {
        open(name: string): Promise<{ match(request: unknown): Promise<unknown> }>;
        keys(): Promise<string[]>;
        has(name: string): Promise<boolean>;
        delete(name: string): Promise<boolean>;
      };
      readonly cacheStore: Map<string, Map<string, unknown>>;
      readonly broadcastNames: string[];
      readonly serviceWorker: {
        register: (url: string) => Promise<unknown>;
        getRegistrations: () => Promise<unknown[]>;
      };
    },
  ) {
    const posted: unknown[] = [];
    const parent = { postMessage: (data: unknown) => posted.push(data) };
    const document = {
      title: "My Dashboard",
      readyState: "complete",
      documentElement: null as unknown,
      cookie: "",
    };
    Object.defineProperty(document, "cookie", {
      configurable: true,
      enumerable: true,
      get: () =>
        [...shared.cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; "),
      set: (raw: string) => {
        const first = String(raw).split(";")[0] ?? "";
        const separator = first.indexOf("=");
        if (separator < 0) return;
        shared.cookies.set(first.slice(0, separator).trim(), first.slice(separator + 1));
      },
    });
    class FakeBroadcastChannel {
      constructor(name: string) {
        shared.broadcastNames.push(name);
      }
    }
    const window = {
      location: LOCATION,
      parent,
      document,
      navigator: { serviceWorker: shared.serviceWorker },
      caches: shared.caches,
      BroadcastChannel: FakeBroadcastChannel,
    };
    runInNewContext(miniAppRouteShim(pluginId), {
      window,
      document,
      float: undefined,
      URL,
      Promise,
      encodeURIComponent,
    });
    return { window, document, posted };
  }

  it("scopes document.cookie, CacheStorage, BroadcastChannel and Service Worker to the Mini App", async () => {
    const cookies = new Map<string, string>([
      ["mcode.other.miniapp.sid", "other"],
      ["mcode.fixture.miniapp.sid", "mine"],
      ["__Host-shared", "shared"],
    ]);
    const cacheStore = new Map<string, Map<string, unknown>>();
    const broadcastNames: string[] = [];
    const serviceWorker = {
      register: async () => ({ scope: "/" }),
      getRegistrations: async () => [{ scope: "/" }],
    };
    const shared = {
      cookies,
      cacheStore,
      broadcastNames,
      serviceWorker,
      caches: {
        open: async (name: string) => {
          if (!cacheStore.has(name)) cacheStore.set(name, new Map());
          const entries = cacheStore.get(name)!;
          return {
            match: async (request: unknown) => entries.get(String(request)),
          };
        },
        keys: async () => [...cacheStore.keys()],
        has: async (name: string) => cacheStore.has(name),
        delete: async (name: string) => cacheStore.delete(name),
      },
    };
    const fixture = scopedContext("fixture.miniapp", shared);

    // Only this Mini App's cookies are visible, with the shared-origin prefix
    // removed; an unprefixed __Host cookie stays unavailable on this origin.
    expect(fixture.document.cookie).toBe("sid=mine");
    fixture.document.cookie = "sid=new; Path=/; HttpOnly";
    expect(cookies.get("mcode.fixture.miniapp.sid")).toBe("new");
    expect(cookies.get("mcode.other.miniapp.sid")).toBe("other");

    // CacheStorage is namespaced by cache name, and keys/matches see only ours.
    const cache = await fixture.window.caches.open("data");
    await (cache.match as (request: unknown) => Promise<unknown>)("remote");
    const underlying = [...cacheStore.keys()];
    expect(underlying).toEqual(["mcode.miniapp.fixture.miniapp.cache.data"]);
    expect(await fixture.window.caches.keys()).toEqual(["data"]);
    expect(await fixture.window.caches.has("data")).toBe(true);
    expect(await fixture.window.caches.has("absent")).toBe(false);

    new fixture.window.BroadcastChannel("updates");
    expect(broadcastNames).toEqual(["mcode.miniapp.fixture.miniapp.bc.updates"]);

    // A Service Worker would claim the whole shared origin, so registration is
    // refused and enumeration is empty on this surface.
    await expect(fixture.window.navigator.serviceWorker.register("/sw.js")).rejects.toThrow(
      "service_worker_unavailable",
    );
    await expect(fixture.window.navigator.serviceWorker.getRegistrations()).resolves.toEqual([]);

    // The raw same-origin store is still shared: the shim scopes the page's
    // views, it is not an origin boundary (documented in the isolation note).
    expect(cookies.has("mcode.other.miniapp.sid")).toBe(true);
  });

  it("reports the page title to its host and validates the title event", () => {
    const shared = {
      cookies: new Map<string, string>(),
      cacheStore: new Map<string, Map<string, unknown>>(),
      broadcastNames: [] as string[],
      serviceWorker: {
        register: async () => undefined,
        getRegistrations: async () => [],
      },
      caches: {
        open: async () => ({ match: async () => undefined }),
        keys: async () => [],
        has: async () => false,
        delete: async () => false,
      },
    };
    const fixture = scopedContext("fixture.miniapp", shared);
    expect(fixture.posted).toContainEqual({
      type: WEBUI_MINIAPP_BRIDGE_TITLE_EVENT,
      title: "My Dashboard",
    });
    expect(
      webuiMiniAppTitleEvent({ type: WEBUI_MINIAPP_BRIDGE_TITLE_EVENT, title: "  New title  " }),
    ).toEqual({ type: WEBUI_MINIAPP_BRIDGE_TITLE_EVENT, title: "New title" });
    expect(webuiMiniAppTitleEvent({ type: WEBUI_MINIAPP_BRIDGE_TITLE_EVENT, title: 7 })).toBeUndefined();
    expect(
      webuiMiniAppTitleEvent({ type: WEBUI_MINIAPP_BRIDGE_TITLE_EVENT, title: "x".repeat(257) }),
    ).toBeUndefined();
  });

  it("namespaces IndexedDB databases and hides another app's names from databases()", async () => {
    const opened: string[] = [];
    const deleted: string[] = [];
    const window = {
      location: LOCATION,
      indexedDB: {
        open: (name: string) => {
          opened.push(name);
          return {};
        },
        deleteDatabase: (name: string) => {
          deleted.push(name);
          return {};
        },
        cmp: () => 0,
        databases: async () => [
          { name: "mcode.miniapp.fixture.miniapp.notes", version: 1 },
          { name: "mcode.miniapp.other.miniapp.notes", version: 1 },
        ],
      },
    };
    runInNewContext(miniAppRouteShim("fixture.miniapp"), { window, URL, Promise, Proxy });

    window.indexedDB.open("notes");
    window.indexedDB.deleteDatabase("notes");
    expect(opened).toEqual(["mcode.miniapp.fixture.miniapp.notes"]);
    expect(deleted).toEqual(["mcode.miniapp.fixture.miniapp.notes"]);
    await expect(window.indexedDB.databases()).resolves.toEqual([
      { name: "notes", version: 1 },
    ]);
  });
});

describe("the page speech channel", () => {
  function run(fetchImpl: typeof fetch) {
    const window = { mcode: {}, parent: {}, addEventListener: vi.fn() };
    const surface = {
      style: {
        getPropertyValue: () => "",
        getPropertyPriority: () => "",
        setProperty: () => undefined,
        removeProperty: () => undefined,
      },
      classList: { contains: () => false, toggle: () => undefined },
    };
    class MutationObserverStub {
      observe() {}
      disconnect() {}
    }
    const document = { documentElement: surface, body: surface };
    runInNewContext(miniAppPageBridge("fixture.miniapp", "fixture-window").script, {
      window,
      fetch: fetchImpl,
      TextDecoder,
      TextEncoder,
      AbortController,
      Uint8Array,
      Map,
      Math,
      Date,
      Promise,
      Error,
      JSON,
      document,
      MutationObserver: MutationObserverStub,
      WeakMap,
    });
    return window.mcode as {
      miniapp: {
        speech: {
          transcribe(
            audio: Uint8Array,
            options?: { readonly onPartial?: (text: string) => void },
          ): Promise<string>;
        };
      };
    };
  }

  function sse(body: string): typeof fetch {
    return (async () => ({
      ok: true,
      status: 200,
      body: {
        getReader() {
          const chunks = [new TextEncoder().encode(body)];
          return {
            read: async () =>
              chunks.length > 0 ? { done: false, value: chunks.shift()! } : { done: true, value: undefined },
          };
        },
      },
    })) as unknown as typeof fetch;
  }

  it("posts the PCM and resolves the final transcript with partials", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return sse(
        'data: {"text":"你好","final":false}\n\n' +
          'data: {"text":"你好世界","final":true}\n\n',
      )(url, init);
    }) as typeof fetch;
    const page = run(fetchImpl);
    const partials: string[] = [];

    await expect(
      page.miniapp.speech.transcribe(new Uint8Array([1, 2]), {
        onPartial: (text) => partials.push(text),
      }),
    ).resolves.toBe("你好世界");
    expect(partials).toEqual(["你好"]);
    expect(calls[0]!.url).toBe("/__miniapp/fixture.miniapp/speech/transcribe");
    expect((calls[0]!.init.headers as Record<string, string>)["content-type"]).toBe(
      "application/octet-stream",
    );
  });

  it("maps an oversized upload and an error frame", async () => {
    const tooLarge = run(
      (async () => ({ ok: false, status: 413, body: null })) as unknown as typeof fetch,
    );
    await expect(
      tooLarge.miniapp.speech.transcribe(new Uint8Array([1])),
    ).rejects.toThrow("audio_too_large");

    const failed = run(sse('data: {"error":{"code":"transcription_failed"}}\n\n'));
    await expect(
      failed.miniapp.speech.transcribe(new Uint8Array([1])),
    ).rejects.toThrow("transcription_failed");
  });
});
