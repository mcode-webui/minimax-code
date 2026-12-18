/**
 * The Mini App wire operation vertical.
 *
 * Three operations, one runtime capability, and one seam that has to stay sealed:
 * `openMiniApp` starts a Mini App through the runtime facade and answers with the
 * **proxy's** URL — the Mini App's own origin, surface path and launch credential
 * never appear in a response. The proxy itself is real here (one listener on a
 * loopback port forwarding to a real upstream `http.Server`), so "one Mini App
 * per registration on the shared port" is asserted against a listener that
 * actually binds rather than against a call count alone: a second listener on
 * the same port could not bind at all.
 *
 * The runtime side is a scripted facade behind the harness port (evidence level
 * 3). What is *not* covered here: the runtime's own start/stop path, the
 * credential its guard installs, and a separate consumer of `viewUrl`.
 */
import http from "node:http";
import type { Duplex } from "node:stream";

import { MINIAPP_LOOPBACK_TOKEN_HEADER } from "@mavis/shared/miniapp-surface";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createHarnessPortFromHost } from "../../src/runtime/harness/adapter.js";
import { MINIAPP_CAPABILITY_ABSENT } from "../../src/runtime/port.js";
import type { WebuiOperationPort } from "../../src/server/operation/bind-handlers.js";
import { createMiniAppHandlerEntries } from "../../src/server/operation/handlers/miniapp.js";
import { createMiniAppLaunchpadHandlerEntries } from "../../src/server/operation/handlers/miniapp-launchpad.js";
import {
  callMiniAppToolOperation,
  listMiniAppsOperation,
  listMiniAppPermissionsOperation,
  openMiniAppOperation,
  setMiniAppPermissionOperation,
  stopMiniAppOperation,
  watchMiniAppPresentationOperation,
  watchMiniAppPresenterOperation,
} from "../../src/server/operation/miniapp.js";
import { createOperationRegistry } from "../../src/server/operation/operations.js";
import type { WebuiOperationRegistryEntry } from "../../src/server/operation/operation-contract.js";
import {
  startMiniAppProxyHost,
  type MiniAppProxy,
  type MiniAppProxyHost,
  type MiniAppProxyRegistration,
  type MiniAppProxyStarter,
  type MiniAppProxyTarget,
} from "../../src/server/miniapp/proxy.js";
import { WebuiErrorCode } from "../../src/shared/envelope.js";
import { createMiniAppPresenter } from "../../src/server/miniapp/presenter.js";
import type {
  WebuiMiniAppPresentationIntent,
  WebuiMiniAppPresentationState,
  WebuiMiniAppSummary,
} from "../../src/shared/contracts/miniapp.js";

const CREDENTIAL = "miniapp-credential-0123456789";
const SECOND_CREDENTIAL = "miniapp-credential-9876543210";
const SURFACE_PATH = "/surface/dashboard";

/** One plugin id per case, so each case derives a port of its own. */
const VIEW_PLUGIN = "operation.miniapp.view";
const REPLACE_PLUGIN = "operation.miniapp.replace";
const STOP_PLUGIN = "operation.miniapp.stop";
const UNREACHABLE_PLUGIN = "operation.miniapp.unreachable";
const RESTART_PLUGIN = "operation.miniapp.restart";
const UPDATE_PLUGIN = "operation.miniapp.update";
const NO_UPDATE_PLUGIN = "operation.miniapp.no-update";
const REOPEN_FAIL_PLUGIN = "operation.miniapp.reopen-fail";
const PROXY_FAIL_PLUGIN = "operation.miniapp.proxy-fail";
const WINDOW_PLUGIN = "operation.miniapp.window";

interface Seen {
  readonly headers: http.IncomingHttpHeaders;
}

const seen: Seen[] = [];
const upgraded = new Set<Duplex>();
let upstream: http.Server;
let upstreamOrigin = "";

beforeAll(async () => {
  upstream = http.createServer((request, response) => {
    seen.push({ headers: { ...request.headers } });
    response.writeHead(200, { "content-type": "text/plain" }).end("from-upstream");
  });
  upstream.on("upgrade", (request, socket) => {
    upgraded.add(socket);
    socket.once("close", () => upgraded.delete(socket));
    seen.push({ headers: { ...request.headers } });
    socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\n\r\n");
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const address = upstream.address();
  const port = typeof address === "object" && address ? address.port : 0;
  upstreamOrigin = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  // An upgraded socket leaves the server's own tracking, so the fixture ends it
  // explicitly — the same teardown the proxy suite uses.
  for (const socket of upgraded) socket.destroy();
  upgraded.clear();
  upstream?.closeAllConnections();
  await new Promise<void>((resolve) => upstream?.close(() => resolve()));
});

interface FacadeCalls {
  readonly opened: Array<{ readonly pluginId: string; readonly signal?: AbortSignal }>;
  readonly stopped: string[];
  readonly restarted: string[];
  readonly updated: Array<{ readonly pluginId: string; readonly signal?: AbortSignal }>;
  readonly surfaceReports: Array<{
    readonly tabs: readonly {
      readonly pluginId: string;
      readonly sessionId?: string;
      readonly state: "visible" | "hidden";
      readonly hiddenAtMs?: number;
    }[];
  }>;
  /** Every session id the lease asked about. */
  readonly sessions: string[];
  /** Makes the next open of this plugin answer with a fresh credential. */
  rotateCredential(pluginId: string, credential: string): void;
  /** How the session lookup answers for this id. */
  setSession(sessionId: string, answer: SessionAnswer): void;
}

/** How the scripted runtime answers `getSession`. */
type SessionAnswer = "live" | "missing" | "broken";

/**
 * The runtime side, scripted. It answers exactly what the port declares: publishable
 * rows for the catalogue, and server-only launch coordinates for an open.
 */
function createFacade(): { readonly port: WebuiOperationPort; readonly calls: FacadeCalls } {
  const opened: Array<{ pluginId: string; signal?: AbortSignal }> = [];
  const stopped: string[] = [];
  const restarted: string[] = [];
  const updated: Array<{ pluginId: string; signal?: AbortSignal }> = [];
  const surfaceReports: Array<{
    tabs: readonly {
      pluginId: string;
      sessionId?: string;
      state: "visible" | "hidden";
      hiddenAtMs?: number;
    }[];
  }> = [];
  const sessions: string[] = [];
  const sessionAnswers = new Map<string, SessionAnswer>();
  const credentials = new Map<string, string>();
  const summary = (pluginId: string): WebuiMiniAppSummary => ({
    pluginId,
    displayName: "Fixture Mini App",
    runtime: { kind: "process", status: "running" },
  });
  const port = {
    async listMiniApps() {
      return { miniApps: [summary(VIEW_PLUGIN), summary(REPLACE_PLUGIN)] };
    },
    async openMiniApp(request: { pluginId: string; signal?: AbortSignal }) {
      opened.push(request);
      if (request.pluginId === REOPEN_FAIL_PLUGIN)
        throw new Error("proxy could not be re-opened");
      return {
        miniApp: summary(request.pluginId),
        launch: {
          origin: upstreamOrigin,
          surfacePath: SURFACE_PATH,
          runId: `run-${opened.length}`,
          credential: credentials.get(request.pluginId) ?? CREDENTIAL,
          credentialHeader: MINIAPP_LOOPBACK_TOKEN_HEADER,
        },
      };
    },
    async stopMiniApp(request: { pluginId: string }) {
      stopped.push(request.pluginId);
    },
    async reportMiniAppSurfaces(request: (typeof surfaceReports)[number]) {
      surfaceReports.push(request);
      return { success: true as const };
    },
    async listMiniAppLaunchpad() {
      return {
        creations: [
          {
            id: "creation-1",
            pluginId: "fixture.miniapp",
            title: "Fixture creation",
            status: "building",
            createdAt: 1_000,
          },
        ],
      };
    },
    async getMiniAppCreation(request: { creationId?: string; sessionId?: string }) {
      return {
        id: request.creationId ?? "creation-1",
        pluginId: "fixture.miniapp",
        requirements: "Fixture requirements",
        status: "building" as const,
        createdAt: 1_000,
      };
    },
    async startMiniAppCreation(request: { requestId: string; requirements: string }) {
      return {
        id: request.requestId,
        pluginId: "fixture.miniapp",
        requirements: request.requirements,
        status: "building" as const,
        createdAt: 1_000,
      };
    },
    async stopMiniAppCreation() {
      return { success: true as const };
    },
    async removeMiniAppCreation() {
      return { success: true as const };
    },
    async restartMiniApp(request: { pluginId: string }) {
      restarted.push(request.pluginId);
    },
    async transcribeMiniAppSpeech(request: {
      pluginId: string;
      onPartial?: (text: string) => void;
    }) {
      request.onPartial?.("你");
      return "你好";
    },
    async updateMiniApp(request: { pluginId: string }) {
      updated.push(request);
      if (request.pluginId === NO_UPDATE_PLUGIN)
        throw Object.assign(new Error("Mini App has no pending update"), {
          code: "MINIAPP_NO_UPDATE",
        });
    },
    async getSession(request: { id: string }) {
      sessions.push(request.id);
      const answer = sessionAnswers.get(request.id) ?? "live";
      if (answer === "missing")
        // The runtime's own shape for a session that is not there.
        throw Object.assign(new Error(`session ${request.id} not found`), {
          status: 404,
          key: "SESSION_NOT_FOUND",
        });
      if (answer === "broken") throw new Error("harness unavailable");
      return { session: { sessionId: request.id } };
    },
  } as unknown as WebuiOperationPort;
  return {
    port,
    calls: {
      opened,
      stopped,
      restarted,
      updated,
      surfaceReports,
      sessions,
      rotateCredential: (pluginId, credential) => credentials.set(pluginId, credential),
      setSession: (sessionId, answer) => sessionAnswers.set(sessionId, answer),
    },
  };
}

type Outcome = Awaited<ReturnType<WebuiOperationRegistryEntry["handle"]>>;

function bodyOf(outcome: Outcome): unknown {
  return "body" in outcome ? outcome.body : undefined;
}

/** One handler set, invoked through the same validate → handle path the wire uses. */
function createHandlers(
  port: WebuiOperationPort,
  startProxy?: MiniAppProxyStarter,
): (name: string, body: unknown) => Promise<unknown> {
  const entries = createMiniAppHandlerEntries(port, startProxy ? { startProxy } : {});
  return async (name, body) => {
    const entry = entries.get(name);
    if (!entry) throw new Error(`no Mini App handler for ${name}`);
    const validated = entry.operation.validate(body);
    if (!validated.ok) throw new Error(`rejected: ${validated.message}`);
    return bodyOf(await entry.handle({ requestId: `request-${name}` }, validated.body));
  };
}

interface StarterRecord {
  readonly target: MiniAppProxyTarget;
  readonly viewUrl: string;
  readonly proxy: MiniAppProxy;
  closed: boolean;
}

/** The path segment a Mini App is served under. */
function segmentOf(pluginId: string): string {
  return encodeURIComponent(pluginId);
}

/**
 * The real proxy, with the lifecycle it reports made observable.
 *
 * Wrapping rather than replacing: the shared listener, its port and its
 * forwarding are the production ones, so a leak would be a real second
 * listener and not a simulated one.
 */
function countingStarter() {
  const records: StarterRecord[] = [];
  let host: MiniAppProxyHost | undefined;
  const startProxy = async (registration: MiniAppProxyRegistration): Promise<MiniAppProxy> => {
    host ??= await startMiniAppProxyHost({ port: 0 });
    const proxy = await host.register(registration);
    const record: StarterRecord = {
      target: registration.target,
      viewUrl: proxy.viewUrl,
      proxy,
      closed: false,
    };
    records.push(record);
    return {
      port: proxy.port,
      viewUrl: proxy.viewUrl,
      async close() {
        record.closed = true;
        await proxy.close();
      },
    };
  };
  const closeAll = async () => {
    for (const record of records) {
      if (record.closed) continue;
      record.closed = true;
      await record.proxy.close();
    }
    await host?.close();
    host = undefined;
  };
  return { records, startProxy, closeAll, port: () => host?.port ?? 0 };
}

interface Fetched {
  readonly status: number;
  readonly body: string;
  readonly headers: http.IncomingHttpHeaders;
}

/** Reads the logical window id embedded in a served page bridge script. */
function windowIdOf(script: string): string {
  const match = /var WINDOW_ID = ("(?:[^"\\]|\\.)*");/.exec(script);
  expect(match).not.toBeNull();
  return JSON.parse(match?.[1] ?? "") as string;
}

function get(url: string): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { agent: false }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
      });
      response.on("end", () =>
        resolve({ status: response.statusCode ?? 0, body, headers: response.headers }),
      );
    });
    request.on("error", reject);
    request.end();
  });
}

function post(url: string, body: Buffer, headers: Record<string, string> = {}): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      url,
      { method: "POST", agent: false, headers },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          text += chunk;
        });
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            body: text,
            headers: response.headers,
          }),
        );
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}

describe("the Mini App descriptors", () => {
  it("refuses a body on the catalogue operation", () => {
    expect(listMiniAppsOperation.validate(undefined)).toEqual({ ok: true, body: undefined });
    expect(listMiniAppsOperation.validate({})).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: "listMiniApps does not accept a body",
    });
  });

  it("requires a non-empty, bounded pluginId on the two mutations", () => {
    for (const operation of [openMiniAppOperation, stopMiniAppOperation]) {
      expect(operation.validate(null)).toEqual({
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `${operation.name} body must be an object`,
      });
      expect(operation.validate({})).toEqual({
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `${operation.name} body requires a non-empty pluginId`,
      });
      expect(operation.validate({ pluginId: "   " })).toEqual({
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `${operation.name} body requires a non-empty pluginId`,
      });
      expect(operation.validate({ pluginId: 7 })).toEqual({
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `${operation.name} body requires a non-empty pluginId`,
      });
      expect(operation.validate({ pluginId: "x".repeat(201) })).toEqual({
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `${operation.name} pluginId must be at most 200 characters`,
      });
      expect(operation.validate({ pluginId: " fixture.miniapp " })).toEqual({
        ok: true,
        body: { pluginId: "fixture.miniapp" },
      });
    }
  });

  it("requires only a pluginId on the permission list", () => {
    expect(listMiniAppPermissionsOperation.validate({ pluginId: " fixture.miniapp " })).toEqual({
      ok: true,
      body: { pluginId: "fixture.miniapp" },
    });
    expect(listMiniAppPermissionsOperation.validate(undefined)).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: "listMiniAppPermissions body must be an object",
    });
  });

  it("requires a bounded permission id and a boolean on the permission writer", () => {
    const operation = setMiniAppPermissionOperation;
    // The message text is part of the behaviour: a relaxed predicate must not read as a pass.
    expect(operation.validate({ pluginId: "fixture.miniapp" })).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires a non-empty permission`,
    });
    expect(operation.validate({ pluginId: "fixture.miniapp", permission: 7 })).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires a non-empty permission`,
    });
    expect(
      operation.validate({ pluginId: "fixture.miniapp", permission: "x".repeat(201) }),
    ).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} permission must be at most 200 characters`,
    });
    expect(
      operation.validate({ pluginId: "fixture.miniapp", permission: "device:microphone" }),
    ).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires a boolean enabled`,
    });
    // A string that reads as a boolean is not one: the switch must not be guessed at.
    expect(
      operation.validate({
        pluginId: "fixture.miniapp",
        permission: "device:microphone",
        enabled: "false",
      }),
    ).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires a boolean enabled`,
    });
    expect(
      operation.validate({
        pluginId: " fixture.miniapp ",
        permission: " device:microphone ",
        enabled: false,
      }),
    ).toEqual({
      ok: true,
      body: { pluginId: "fixture.miniapp", permission: "device:microphone", enabled: false },
    });
  });

  it("accepts an origin-relative path on the open and refuses the rest", () => {
    expect(openMiniAppOperation.validate({ pluginId: "fixture.miniapp" })).toEqual({
      ok: true,
      body: { pluginId: "fixture.miniapp" },
    });
    expect(
      openMiniAppOperation.validate({ pluginId: "fixture.miniapp", path: "/items/42?tab=details" }),
    ).toEqual({
      ok: true,
      body: { pluginId: "fixture.miniapp", path: "/items/42?tab=details" },
    });
    // The shipped runtime's surface rules: a path that could leave the Mini App's
    // own origin, or that carries what a page never receives, is refused.
    for (const path of [
      "items/42",
      "//elsewhere.example/steal",
      "/items/42#fragment",
      "/items/42 with space",
      "/items/42%zz",
      `/${"x".repeat(4097)}`,
      7,
    ]) {
      expect(openMiniAppOperation.validate({ pluginId: "fixture.miniapp", path })).toEqual({
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "openMiniApp path must be an origin-relative path",
      });
    }
  });
});

describe("a host without the Mini App capability", () => {
  it("fails each operation with a typed refusal rather than an empty success", async () => {
    const handle = createHandlers({} as WebuiOperationPort);
    const cases: Array<[string, unknown]> = [
      ["listMiniApps", undefined],
      ["openMiniApp", { pluginId: VIEW_PLUGIN }],
      ["stopMiniApp", { pluginId: VIEW_PLUGIN }],
      ["watchMiniAppPresentation", { pluginId: VIEW_PLUGIN, sessionId: "session-1" }],
    ];
    for (const [name, body] of cases) {
      const failure = await handle(name, body).catch((error: unknown) => error);
      expect(failure, name).toBeInstanceOf(Error);
      expect((failure as Error).name, name).toBe("WebuiCapabilityUnavailableError");
      expect(
        (failure as { readonly code?: unknown }).code,
        name,
      ).toBe(WebuiErrorCode.capabilityUnavailable);
      expect((failure as Error).message, name).toBe(MINIAPP_CAPABILITY_ABSENT);
    }
  });

  it("still registers the three operations, so the refusal is not an unknown operation", () => {
    const registry = createOperationRegistry({} as WebuiOperationPort);
    for (const name of ["listMiniApps", "openMiniApp", "stopMiniApp"])
      expect(registry.has(name), name).toBe(true);
  });
});

describe("listMiniApps", () => {
  it("answers with the runtime catalogue, rows and runtime state included", async () => {
    const { port } = createFacade();
    const handle = createHandlers(port);

    expect(await handle("listMiniApps", undefined)).toEqual({
      miniApps: [
        {
          pluginId: VIEW_PLUGIN,
          displayName: "Fixture Mini App",
          runtime: { kind: "process", status: "running" },
          detached: false,
          presentationRevision: 0,
        },
        {
          pluginId: REPLACE_PLUGIN,
          displayName: "Fixture Mini App",
          runtime: { kind: "process", status: "running" },
          detached: false,
          presentationRevision: 0,
        },
      ],
    });
  });
});

describe("reportMiniAppSurfaces", () => {
  it("sends the union of fresh client snapshots and replaces that client's previous one", async () => {
    const { port, calls } = createFacade();
    const handle = createHandlers(port);

    await handle("reportMiniAppSurfaces", {
      clientId: "one",
      tabs: [{ pluginId: "a", state: "visible" }],
    });
    expect(calls.surfaceReports.at(-1)).toEqual({
      tabs: [{ pluginId: "a", state: "visible" }],
    });

    await handle("reportMiniAppSurfaces", {
      clientId: "two",
      tabs: [{ pluginId: "b", state: "hidden", hiddenAtMs: 5 }],
    });
    expect(calls.surfaceReports.at(-1)).toEqual({
      tabs: [
        { pluginId: "a", state: "visible" },
        { pluginId: "b", state: "hidden", hiddenAtMs: 5 },
      ],
    });

    await handle("reportMiniAppSurfaces", { clientId: "one", tabs: [] });
    expect(calls.surfaceReports.at(-1)).toEqual({
      tabs: [{ pluginId: "b", state: "hidden", hiddenAtMs: 5 }],
    });
  });

  it("refuses a malformed snapshot before reaching the runtime", async () => {
    const { port, calls } = createFacade();
    const handle = createHandlers(port);

    await expect(
      handle("reportMiniAppSurfaces", {
        clientId: "one",
        tabs: [{ pluginId: "a", state: "wrong" }],
      }),
    ).rejects.toThrow("rejected");
    expect(calls.surfaceReports).toEqual([]);
  });
});

describe("openMiniApp over a real loopback proxy", () => {
  it("answers with the proxy's URL and never the Mini App's own coordinates", async () => {
    const { port } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      const body = await handle("openMiniApp", { pluginId: VIEW_PLUGIN });
      const proxyPort = starter.port();
      const viewPath = `/${segmentOf(VIEW_PLUGIN)}${SURFACE_PATH}`;

      expect(body).toEqual({
        pluginId: VIEW_PLUGIN,
        viewUrl: `http://127.0.0.1:${proxyPort}${viewPath}`,
        // The generation this start issued: what a page-bridge call must echo to
        // prove it is still the document being served.
        connection: 1,
      });
      expect(Object.keys(body as object).sort()).toEqual([
        "connection",
        "pluginId",
        "viewUrl",
      ]);
      const serialised = JSON.stringify(body);
      expect(serialised).not.toContain(CREDENTIAL);
      expect(serialised).not.toContain(MINIAPP_LOOPBACK_TOKEN_HEADER);
      expect(serialised).toContain(SURFACE_PATH);
      expect(serialised).not.toContain(upstreamOrigin);

      // The URL is not decorative: it serves the page, and the credential the
      // runtime issued reaches the Mini App's own guard from the proxy.
      expect(starter.records).toHaveLength(1);
      expect(starter.records[0]?.target).toEqual({
        pluginId: VIEW_PLUGIN,
        upstreamOrigin,
        surfacePath: SURFACE_PATH,
        credential: CREDENTIAL,
        credentialHeader: MINIAPP_LOOPBACK_TOKEN_HEADER,
      });
      const fetched = await get(`http://127.0.0.1:${proxyPort}${viewPath}`);
      expect(fetched.status).toBe(200);
      expect(fetched.body).toBe("from-upstream");
      expect(seen.at(-1)?.headers[MINIAPP_LOOPBACK_TOKEN_HEADER]).toBe(CREDENTIAL);
      expect(fetched.headers).not.toHaveProperty(MINIAPP_LOOPBACK_TOKEN_HEADER);
    } finally {
      await handle("stopMiniApp", { pluginId: VIEW_PLUGIN }).catch(() => undefined);
      await starter.closeAll();
    }
  });

  it("keeps one listener per plugin: a second open replaces it instead of doubling it", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    const viewPath = `/${segmentOf(REPLACE_PLUGIN)}${SURFACE_PATH}`;
    try {
      const first = await handle("openMiniApp", { pluginId: REPLACE_PLUGIN });
      const proxyPort = starter.port();
      calls.rotateCredential(REPLACE_PLUGIN, SECOND_CREDENTIAL);
      const second = await handle("openMiniApp", { pluginId: REPLACE_PLUGIN });

      // Two opens, two starts, and the second took the same route on the one
      // shared port — which it could not have done had the first route still
      // been there.
      expect(calls.opened).toHaveLength(2);
      expect(starter.records).toHaveLength(2);
      expect(starter.records[0]?.closed).toBe(true);
      expect(starter.records[1]?.closed).toBe(false);
      // The answer is the same presentation, opened again: same plugin and URL,
      // and a generation that advanced because a new document is being served.
      const openedFirst = first as {
        readonly pluginId: string;
        readonly viewUrl: string;
        readonly connection: number;
      };
      const openedSecond = second as typeof openedFirst;
      const { connection: firstConnection, ...firstShape } = openedFirst;
      const { connection: secondConnection, ...secondShape } = openedSecond;
      expect(firstShape).toEqual(secondShape);
      expect(secondConnection).toBe(firstConnection + 1);
      expect((second as { readonly viewUrl: string }).viewUrl).toBe(
        `http://127.0.0.1:${proxyPort}${viewPath}`,
      );

      // The live route is the replacement: it injects the credential the second
      // launch issued, not the one the closed registration was built with.
      await get(`http://127.0.0.1:${proxyPort}${viewPath}`);
      expect(seen.at(-1)?.headers[MINIAPP_LOOPBACK_TOKEN_HEADER]).toBe(SECOND_CREDENTIAL);
    } finally {
      await handle("stopMiniApp", { pluginId: REPLACE_PLUGIN }).catch(() => undefined);
      await starter.closeAll();
    }
  });

  it("serialises two opens for one plugin instead of racing them onto one port", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      const bodies = await Promise.all([
        handle("openMiniApp", { pluginId: UNREACHABLE_PLUGIN }),
        handle("openMiniApp", { pluginId: UNREACHABLE_PLUGIN }),
      ]);

      expect(calls.opened).toHaveLength(2);
      expect(starter.records).toHaveLength(2);
      expect(starter.records[0]?.closed).toBe(true);
      expect(starter.records.filter((record) => !record.closed)).toHaveLength(1);
      // Serialised, not raced: one presentation at a time, so the second call's
      // generation is the first one's plus one rather than the same answer twice.
      const openedFirst = bodies[0] as {
        readonly pluginId: string;
        readonly viewUrl: string;
        readonly connection: number;
      };
      const openedSecond = bodies[1] as typeof openedFirst;
      const { connection: firstConnection, ...firstShape } = openedFirst;
      const { connection: secondConnection, ...secondShape } = openedSecond;
      expect(firstShape).toEqual(secondShape);
      expect(secondConnection).toBe(firstConnection + 1);
      expect(calls.stopped).toEqual([]);
    } finally {
      await handle("stopMiniApp", { pluginId: UNREACHABLE_PLUGIN }).catch(() => undefined);
      await starter.closeAll();
    }
  });

  it("keeps one window id across reopens and issues a new one after a stop", async () => {
    const { port } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    const bridgePath = `/__miniapp/${segmentOf(WINDOW_PLUGIN)}/bridge.js`;
    try {
      await handle("openMiniApp", { pluginId: WINDOW_PLUGIN });
      const first = await get(`http://127.0.0.1:${starter.port()}${bridgePath}`);
      expect(first.status).toBe(200);
      const firstId = windowIdOf(first.body);
      expect(firstId).not.toBe("");

      // A host page reload or view remount opens the running Mini App again.
      // The refreshed page reads the same id, so its window lease is recovered
      // instead of falling back to an explicit takeover.
      await handle("openMiniApp", { pluginId: WINDOW_PLUGIN });
      const reopened = await get(`http://127.0.0.1:${starter.port()}${bridgePath}`);
      expect(reopened.status).toBe(200);
      expect(windowIdOf(reopened.body)).toBe(firstId);

      // Stopping ends the surface's lifecycle; the next open is a new window.
      expect(await handle("stopMiniApp", { pluginId: WINDOW_PLUGIN })).toEqual({ success: true });
      await handle("openMiniApp", { pluginId: WINDOW_PLUGIN });
      const afterStop = await get(`http://127.0.0.1:${starter.port()}${bridgePath}`);
      expect(afterStop.status).toBe(200);
      expect(windowIdOf(afterStop.body)).not.toBe(firstId);
    } finally {
      await handle("stopMiniApp", { pluginId: WINDOW_PLUGIN }).catch(() => undefined);
      await starter.closeAll();
    }
  });

  it("gives restart and update a fresh window id for the replacement generation", async () => {
    const { port } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    const bridgePath = `/__miniapp/${segmentOf(WINDOW_PLUGIN)}/bridge.js`;
    try {
      await handle("openMiniApp", { pluginId: WINDOW_PLUGIN });
      const firstId = windowIdOf(
        (await get(`http://127.0.0.1:${starter.port()}${bridgePath}`)).body,
      );

      // Restart replaces the runtime generation, so the replacement page is a
      // new surface rather than reusing the stopped one's id.
      await handle("restartMiniApp", { pluginId: WINDOW_PLUGIN });
      const restartedId = windowIdOf(
        (await get(`http://127.0.0.1:${starter.port()}${bridgePath}`)).body,
      );
      expect(restartedId).not.toBe(firstId);

      const updated = await handle("updateMiniApp", { pluginId: WINDOW_PLUGIN });
      expect(updated).toMatchObject({ success: true });
      const updatedId = windowIdOf(
        (await get(`http://127.0.0.1:${starter.port()}${bridgePath}`)).body,
      );
      expect(updatedId).not.toBe(restartedId);
    } finally {
      await handle("stopMiniApp", { pluginId: WINDOW_PLUGIN }).catch(() => undefined);
      await starter.closeAll();
    }
  });

  it("stops the runtime it started when its proxy cannot be bound", async () => {
    const { port, calls } = createFacade();
    const handle = createHandlers(port, async () => {
      throw new Error("loopback port is already in use");
    });

    await expect(handle("openMiniApp", { pluginId: STOP_PLUGIN })).rejects.toThrow(
      "loopback port is already in use",
    );
    expect(calls.stopped).toEqual([STOP_PLUGIN]);
  });
});

describe("stopMiniApp", () => {
  it("stops the runtime and drops that plugin's registration", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    const viewPath = `/${segmentOf(STOP_PLUGIN)}${SURFACE_PATH}`;
    try {
      const opened = await handle("openMiniApp", { pluginId: STOP_PLUGIN });
      const proxyPort = starter.port();
      expect((opened as { readonly viewUrl: string }).viewUrl).toBe(
        `http://127.0.0.1:${proxyPort}${viewPath}`,
      );
      expect((await get(`http://127.0.0.1:${proxyPort}${viewPath}`)).status).toBe(200);

      expect(await handle("stopMiniApp", { pluginId: STOP_PLUGIN })).toEqual({ success: true });
      expect(calls.stopped).toEqual([STOP_PLUGIN]);
      expect(starter.records[0]?.closed).toBe(true);
      // The shared listener stays up for the other Mini Apps, so the stopped
      // one answers nothing rather than refusing the connection.
      expect((await get(`http://127.0.0.1:${proxyPort}${viewPath}`)).status).toBe(404);

      // A stop for a plugin that is not running is still a stop: the runtime is
      // asked, and there is no listener to close.
      expect(await handle("stopMiniApp", { pluginId: STOP_PLUGIN })).toEqual({ success: true });
      expect(calls.stopped).toEqual([STOP_PLUGIN, STOP_PLUGIN]);
    } finally {
      await starter.closeAll();
    }
  });
});

describe("restartMiniApp / updateMiniApp", () => {
  it("restarts the runtime, then re-opens the proxy for the new generation", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    const viewPath = `/${segmentOf(RESTART_PLUGIN)}${SURFACE_PATH}`;
    try {
      const body = (await handle("restartMiniApp", { pluginId: RESTART_PLUGIN })) as {
        readonly success: true;
        readonly view: { readonly viewUrl: string };
      };
      expect(body.success).toBe(true);
      expect(calls.restarted).toEqual([RESTART_PLUGIN]);
      expect(starter.records).toHaveLength(1);
      expect(body.view.viewUrl).toBe(`http://127.0.0.1:${starter.port()}${viewPath}`);
      expect(JSON.stringify(body)).not.toContain(CREDENTIAL);
    } finally {
      await starter.closeAll();
    }
  });

  it("applies an update and answers with the re-opened view", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      const body = (await handle("updateMiniApp", { pluginId: UPDATE_PLUGIN })) as {
        readonly success: true;
        readonly view: { readonly viewUrl: string };
      };
      expect(body.success).toBe(true);
      expect(calls.updated.map((request) => request.pluginId)).toEqual([UPDATE_PLUGIN]);
      expect(body.view.viewUrl).toContain(`/${segmentOf(UPDATE_PLUGIN)}${SURFACE_PATH}`);
    } finally {
      await starter.closeAll();
    }
  });

  it("keeps the runtime's no-update refusal and starts nothing", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      const failure = await handle("updateMiniApp", { pluginId: NO_UPDATE_PLUGIN }).catch(
        (error: unknown) => error,
      );
      expect((failure as { readonly code?: unknown }).code).toBe("MINIAPP_NO_UPDATE");
      expect(calls.updated.map((request) => request.pluginId)).toEqual([NO_UPDATE_PLUGIN]);
      expect(starter.records).toHaveLength(0);
    } finally {
      await starter.closeAll();
    }
  });

  it("reports a replacement that cannot start as restart_failed", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      const failure = await handle("restartMiniApp", { pluginId: REOPEN_FAIL_PLUGIN }).catch(
        (error: unknown) => error,
      );
      expect((failure as { readonly code?: unknown }).code).toBe("restart_failed");
      // A launch that never happened has no custody to release.
      expect(calls.stopped).toEqual([]);
      expect(starter.records).toHaveLength(0);
    } finally {
      await starter.closeAll();
    }
  });

  it("drops the window id when reopening fails so the next open starts a fresh surface", async () => {
    const { port } = createFacade();
    const starter = countingStarter();
    let failProxy = false;
    const startProxy = async (registration: MiniAppProxyRegistration) => {
      if (failProxy && registration.target.pluginId === WINDOW_PLUGIN) {
        throw new Error("proxy listener failed");
      }
      return starter.startProxy(registration);
    };
    const handle = createHandlers(port, startProxy);
    const bridgePath = `/__miniapp/${segmentOf(WINDOW_PLUGIN)}/bridge.js`;
    try {
      await handle("openMiniApp", { pluginId: WINDOW_PLUGIN });
      const firstId = windowIdOf(
        (await get(`http://127.0.0.1:${starter.port()}${bridgePath}`)).body,
      );

      failProxy = true;
      expect(await handle("restartMiniApp", { pluginId: WINDOW_PLUGIN })).toEqual({
        success: true,
        reopenFailed: true,
      });

      failProxy = false;
      await handle("openMiniApp", { pluginId: WINDOW_PLUGIN });
      const nextId = windowIdOf(
        (await get(`http://127.0.0.1:${starter.port()}${bridgePath}`)).body,
      );
      expect(nextId).not.toBe(firstId);
    } finally {
      await handle("stopMiniApp", { pluginId: WINDOW_PLUGIN }).catch(() => undefined);
      await starter.closeAll();
    }
  });

  it("reports a proxy that cannot serve the replacement as reopenFailed", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const startProxy = async (registration: MiniAppProxyRegistration) => {
      if (registration.target.pluginId === PROXY_FAIL_PLUGIN)
        throw new Error("proxy listener failed");
      return starter.startProxy(registration);
    };
    const handle = createHandlers(port, startProxy);
    try {
      const body = await handle("restartMiniApp", { pluginId: PROXY_FAIL_PLUGIN });
      expect(body).toEqual({ success: true, reopenFailed: true });
      // The update committed and the app runs; only this service's page is gone.
      expect(calls.stopped).toEqual([]);
      expect(starter.records).toHaveLength(0);
    } finally {
      await starter.closeAll();
    }
  });

  it("does not stop a start that the runtime refused", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      await expect(handle("openMiniApp", { pluginId: REOPEN_FAIL_PLUGIN })).rejects.toThrow(
        "proxy could not be re-opened",
      );
      expect(calls.stopped).toEqual([]);
    } finally {
      await starter.closeAll();
    }
  });

  it("replaces the old registration and issues a new connection on restart", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      const opened = (await handle("openMiniApp", { pluginId: RESTART_PLUGIN })) as {
        readonly connection?: number;
      };
      const restarted = (await handle("restartMiniApp", { pluginId: RESTART_PLUGIN })) as {
        readonly view: { readonly connection?: number };
      };
      expect(calls.restarted).toEqual([RESTART_PLUGIN]);
      expect(starter.records).toHaveLength(2);
      // The old listener is closed, so a page still holding its URL is gone.
      expect(starter.records[0]?.closed).toBe(true);
      expect(starter.records[1]?.closed).toBe(false);
      expect(restarted.view.connection).not.toBe(opened.connection);
    } finally {
      await starter.closeAll();
    }
  });

  it("validates the plugin id before the runtime is asked", async () => {
    const { port, calls } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      for (const name of ["restartMiniApp", "updateMiniApp"]) {
        for (const body of [undefined, {}, { pluginId: "" }, { pluginId: 7 }]) {
          const failure = await handle(name, body).catch((error: unknown) => error);
          expect((failure as Error).message).toContain(`rejected: ${name} body`);
        }
      }
      expect(calls.restarted).toEqual([]);
      expect(calls.updated).toEqual([]);
      expect(starter.records).toHaveLength(0);
    } finally {
      await starter.closeAll();
    }
  });
});

describe("listMiniAppLaunchpad", () => {
  function createLaunchpadHandlers(port: WebuiOperationPort) {
    const entries = createMiniAppLaunchpadHandlerEntries(port);
    return async (name: string, body: unknown) => {
      const entry = entries.get(name);
      if (!entry) throw new Error(`no Launchpad handler for ${name}`);
      const validated = entry.operation.validate(body);
      if (!validated.ok) throw new Error(`rejected: ${validated.message}`);
      return bodyOf(await entry.handle({ requestId: `request-${name}` }, validated.body));
    };
  }

  it("answers the account's records and takes no body", async () => {
    const { port } = createFacade();
    const handle = createLaunchpadHandlers(port);

    await expect(handle("listMiniAppLaunchpad", undefined)).resolves.toEqual({
      creations: [
        {
          id: "creation-1",
          pluginId: "fixture.miniapp",
          title: "Fixture creation",
          status: "building",
          createdAt: 1_000,
        },
      ],
    });
    await expect(handle("listMiniAppLaunchpad", {})).rejects.toThrow(
      "rejected: listMiniAppLaunchpad does not accept a body",
    );
  });

  it("refuses when the host composes no Launchpad", async () => {
    const handle = createLaunchpadHandlers({} as WebuiOperationPort);

    const failure = await handle("listMiniAppLaunchpad", undefined).catch(
      (error: unknown) => error,
    );
    expect((failure as { readonly code?: unknown }).code).toBe(
      WebuiErrorCode.capabilityUnavailable,
    );
  });
});

describe("the creation commands", () => {
  function createLaunchpadHandlers(port: WebuiOperationPort) {
    const entries = createMiniAppLaunchpadHandlerEntries(port);
    return async (name: string, body: unknown) => {
      const entry = entries.get(name);
      if (!entry) throw new Error(`no Launchpad handler for ${name}`);
      const validated = entry.operation.validate(body);
      if (!validated.ok) throw new Error(`rejected: ${validated.message}`);
      return bodyOf(await entry.handle({ requestId: `request-${name}` }, validated.body));
    };
  }

  it("starts a creation and answers with the record", async () => {
    const { port } = createFacade();
    const handle = createLaunchpadHandlers(port);

    await expect(
      handle("startMiniAppCreation", {
        requestId: "creation-2",
        requirements: "记住筛选条件",
      }),
    ).resolves.toMatchObject({
      id: "creation-2",
      requirements: "记住筛选条件",
      status: "building",
    });
  });

  it("stops and removes by creation id", async () => {
    const { port } = createFacade();
    const handle = createLaunchpadHandlers(port);

    await expect(handle("stopMiniAppCreation", { creationId: "creation-1" })).resolves.toEqual({
      success: true,
    });
    await expect(handle("removeMiniAppCreation", { creationId: "creation-1" })).resolves.toEqual({
      success: true,
    });
  });

  it("rejects malformed creation commands before the runtime is asked", async () => {
    const { port } = createFacade();
    const handle = createLaunchpadHandlers(port);

    for (const [name, body] of [
      ["startMiniAppCreation", { requirements: "missing request id" }],
      ["startMiniAppCreation", { requestId: "bad id!", requirements: "x" }],
      ["startMiniAppCreation", { requestId: "creation-3", requirements: "x".repeat(12_001) }],
      ["stopMiniAppCreation", {}],
      ["removeMiniAppCreation", { creationId: "" }],
      ["getMiniAppCreation", {}],
      ["getMiniAppCreation", { creationId: "a", sessionId: "b" }],
    ] as const) {
      const failure = await handle(name, body).catch((error: unknown) => error);
      expect((failure as Error).message).toContain(`rejected: ${name}`);
    }
  });
});

describe("page speech through the proxy", () => {
  it("serves the Host transcript with partial frames after an open", async () => {
    const { port } = createFacade();
    const starter = countingStarter();
    const handle = createHandlers(port, starter.startProxy);
    try {
      await handle("openMiniApp", { pluginId: UPDATE_PLUGIN });
      const response = await post(
        `http://127.0.0.1:${starter.port()}/__miniapp/${segmentOf(UPDATE_PLUGIN)}/speech/transcribe`,
        Buffer.from([1, 2, 3, 4]),
        { "content-type": "application/octet-stream" },
      );
      expect(response.status).toBe(200);
      expect(response.headers["content-type"]).toContain("text/event-stream");
      expect(response.body).toContain('"text":"你","final":false');
      expect(response.body).toContain('"text":"你好","final":true');
    } finally {
      await starter.closeAll();
    }
  });
});

describe("the runtime adapter behind the port", () => {
  const runtimeSummary = {
    pluginId: "fixture.miniapp",
    displayName: "Fixture Mini App",
    runtime: { kind: "process", status: "running" },
    // Not part of the publishable row; must not survive the conversion.
    launch: { credential: CREDENTIAL },
  };

  function scriptedHost() {
    const calls: string[] = [];
    const host = {
      apiHost: { close: async () => {} },
      cliService: {
        listMiniApps: async () => {
          calls.push("listMiniApps");
          return { miniApps: [runtimeSummary] };
        },
        openMiniApp: async (request: { pluginId: string; signal?: AbortSignal }) => {
          calls.push(`openMiniApp:${request.pluginId}`);
          return {
            miniApp: runtimeSummary,
            launch: {
              origin: upstreamOrigin,
              surfacePath: SURFACE_PATH,
              runId: "run-1",
              credential: CREDENTIAL,
            },
          };
        },
        stopMiniApp: async (request: { pluginId: string }) => {
          calls.push(`stopMiniApp:${request.pluginId}`);
        },
        listMiniAppLaunchpad: async () => {
          calls.push("listMiniAppLaunchpad");
          return {
            ok: true,
            state: {
              creations: [
                {
                  id: "creation-1",
                  pluginId: "fixture.miniapp",
                  title: "Fixture creation",
                  status: "building",
                  createdAt: 1_000,
                  // Detail-only fields must not survive the wire conversion.
                  requirements: "private requirements body",
                  workspaceDir: "/private/workspace",
                },
              ],
            },
          };
        },
        getMiniAppCreation: async () => ({
          ok: true,
          creation: { id: "creation-1", pluginId: "fixture.miniapp" },
        }),
        startMiniAppCreation: async () => ({
          ok: true,
          creation: { id: "creation-1", pluginId: "fixture.miniapp" },
        }),
        stopMiniAppCreation: async () => ({ ok: true, success: true }),
        removeMiniAppCreation: async () => ({ ok: true, success: true }),
      } as never,
    };
    return { port: createHarnessPortFromHost(host), calls };
  }

  it("publishes the catalogue row without the fields the wire does not carry", async () => {
    const { port } = scriptedHost();

    const list = await port.listMiniApps!();

    expect(list).toEqual({
      miniApps: [
        {
          pluginId: "fixture.miniapp",
          displayName: "Fixture Mini App",
          runtime: { kind: "process", status: "running" },
        },
      ],
    });
    expect(JSON.stringify(list)).not.toContain(CREDENTIAL);
  });

  it("hands the launch over with the credential and the header its guard reads", async () => {
    const { port, calls } = scriptedHost();

    const launch = await port.openMiniApp!({ pluginId: "fixture.miniapp" });

    expect(calls).toEqual(["openMiniApp:fixture.miniapp"]);
    expect(launch).toEqual({
      miniApp: {
        pluginId: "fixture.miniapp",
        displayName: "Fixture Mini App",
        runtime: { kind: "process", status: "running" },
      },
      launch: {
        origin: upstreamOrigin,
        surfacePath: SURFACE_PATH,
        runId: "run-1",
        credential: CREDENTIAL,
        credentialHeader: MINIAPP_LOOPBACK_TOKEN_HEADER,
      },
    });
  });

  it("forwards a stop", async () => {
    const { port, calls } = scriptedHost();

    await expect(port.stopMiniApp!({ pluginId: "fixture.miniapp" })).resolves.toBeUndefined();
    expect(calls).toEqual(["stopMiniApp:fixture.miniapp"]);
  });

  it("publishes Launchpad rows without the detail fields", async () => {
    const { port, calls } = scriptedHost();

    const state = await port.listMiniAppLaunchpad!();

    expect(calls).toEqual(["listMiniAppLaunchpad"]);
    expect(state).toEqual({
      creations: [
        {
          id: "creation-1",
          pluginId: "fixture.miniapp",
          title: "Fixture creation",
          status: "building",
          createdAt: 1_000,
        },
      ],
    });
    expect(JSON.stringify(state)).not.toContain("private");
  });

  it("refuses the whole Launchpad when the host has only the list member", async () => {
    const port = createHarnessPortFromHost({
      apiHost: { close: async () => {} },
      cliService: {
        listMiniAppLaunchpad: async () => ({ ok: true, state: { creations: [] } }),
      } as never,
    });

    const failure = await port.listMiniAppLaunchpad!().catch((error: unknown) => error);
    expect((failure as { readonly code?: unknown }).code).toBe(
      WebuiErrorCode.capabilityUnavailable,
    );
  });

  it("refuses when the runtime's facade has no Mini App cell", async () => {
    const port = createHarnessPortFromHost({
      apiHost: { close: async () => {} },
      cliService: {} as never,
    });

    for (const call of [
      () => port.listMiniApps!(),
      () => port.openMiniApp!({ pluginId: "fixture.miniapp" }),
      () => port.stopMiniApp!({ pluginId: "fixture.miniapp" }),
    ]) {
      const failure = await call().catch((error: unknown) => error);
      expect((failure as { readonly code?: unknown }).code).toBe(
        WebuiErrorCode.capabilityUnavailable,
      );
      expect((failure as Error).message).toBe(MINIAPP_CAPABILITY_ABSENT);
    }
  });
});

/**
 * The standalone presentation lease over the wire.
 *
 * ADR 0020 ties the record to the standalone document's connection, so the two
 * things to prove are that the stream holds it (and that the catalogue says so
 * while it does) and that the stream ending is what releases it. The session half
 * is the ticket's other criterion: an ended session is reported beside a page that
 * keeps rendering, and a lookup that merely failed is a failure rather than an
 * ended session.
 */
describe("watchMiniAppPresentation", () => {
  // The scripted catalogue lists two plugins; a lease case needs one of them, so
  // the row it reads back is a row the listing actually carries.
  const LEASE_PLUGIN = VIEW_PLUGIN;
  const SESSION = "session-lease";

  interface LeaseStream {
    readonly frames: AsyncIterator<WebuiMiniAppPresentationState>;
  }

  /**
   * One handler set per case.
   *
   * Essential rather than tidy: the lease record lives in the handler closure, so
   * a second set would answer the catalogue from a record the stream never wrote
   * to — and the "detached reflects the live presentation" assertion would then
   * pass or fail for the wrong reason.
   */
  function createLeaseHarness(port: WebuiOperationPort) {
    const entries = createMiniAppHandlerEntries(port);
    const handle = async (name: string, body: unknown): Promise<unknown> => {
      const entry = entries.get(name);
      if (!entry) throw new Error(`no Mini App handler for ${name}`);
      const validated = entry.operation.validate(body);
      if (!validated.ok) throw new Error(validated.message);
      return bodyOf(await entry.handle({ requestId: `request-${name}` }, validated.body));
    };
    /** Invoke the stream operation the way the dispatcher does, and keep its source. */
    const openLease = async (
      body: { readonly pluginId: string; readonly sessionId?: string },
      signal?: AbortSignal,
    ): Promise<LeaseStream> => {
      const entry = entries.get(watchMiniAppPresentationOperation.name);
      if (!entry) throw new Error("watchMiniAppPresentation is not registered");
      const validated = entry.operation.validate(body);
      if (!validated.ok) throw new Error(validated.message);
      const result = await entry.handle(
        { requestId: "lease", ...(signal ? { signal } : {}) },
        validated.body,
      );
      if (!("stream" in result) || !result.stream.ok) throw new Error("expected a stream");
      const source = result.stream.source as AsyncIterable<WebuiMiniAppPresentationState>;
      return { frames: source[Symbol.asyncIterator]() };
    };
    return { handle, openLease };
  }

  it("registers the lease beside the other three, so it is not an unknown operation", () => {
    const registry = createOperationRegistry({} as WebuiOperationPort);
    expect(registry.has(watchMiniAppPresentationOperation.name)).toBe(true);
  });

  it("holds a home-page lease without looking up or inventing a session", async () => {
    const { port, calls } = createFacade();
    const { handle, openLease } = createLeaseHarness(port);
    const controller = new AbortController();
    const lease = await openLease({ pluginId: LEASE_PLUGIN }, controller.signal);
    expect((await lease.frames.next()).value).toEqual({
      pluginId: LEASE_PLUGIN,
      presentationRevision: 1,
      session: "none",
    });
    expect(calls.sessions).toEqual([]);
    expect(await handle("listMiniApps", undefined)).toMatchObject({
      miniApps: expect.arrayContaining([expect.objectContaining({ pluginId: LEASE_PLUGIN, detached: true })]),
    });
    controller.abort();
    await lease.frames.next();
    expect(await handle("listMiniApps", undefined)).toMatchObject({
      miniApps: expect.arrayContaining([expect.objectContaining({ pluginId: LEASE_PLUGIN, detached: false })]),
    });
  });

  it("holds the lease while the stream is open, and the catalogue says so", async () => {
    const { port, calls } = createFacade();
    const { handle, openLease } = createLeaseHarness(port);
    const controller = new AbortController();
    const lease = await openLease(
      { pluginId: LEASE_PLUGIN, sessionId: SESSION },
      controller.signal,
    );

    const first = await lease.frames.next();
    expect(first.done).toBe(false);
    expect(first.value).toEqual({
      pluginId: LEASE_PLUGIN,
      sessionId: SESSION,
      presentationRevision: 1,
      session: "live",
    });
    expect(calls.sessions).toEqual([SESSION]);

    // `detached` is the live record, not a constant: it is true now.
    const listed = (await handle("listMiniApps", undefined)) as {
      miniApps: ReadonlyArray<{ pluginId: string; detached: boolean; presentationRevision: number }>;
    };
    const row = listed.miniApps.find((candidate) => candidate.pluginId === LEASE_PLUGIN);
    expect(row).toMatchObject({ detached: true, presentationRevision: 1 });

    // A second frame never arrives on its own: the stream is the lease, not a feed.
    const parked = await Promise.race([
      lease.frames.next().then(() => "settled" as const),
      new Promise<"parked">((resolve) => setTimeout(() => resolve("parked"), 20)),
    ]);
    expect(parked).toBe("parked");

    // The connection going away is the release.
    controller.abort();
    await lease.frames.next().catch(() => undefined);
    const afterClose = (await handle("listMiniApps", undefined)) as {
      miniApps: ReadonlyArray<{ pluginId: string; detached: boolean; presentationRevision: number }>;
    };
    expect(afterClose.miniApps.find((candidate) => candidate.pluginId === LEASE_PLUGIN)).toMatchObject(
      // The revision stays where it was: it counts acquisitions, it is not a flag.
      { detached: false, presentationRevision: 1 },
    );
  });

  it("moves the revision on each acquisition the inline view can read", async () => {
    const { port } = createFacade();
    const { handle, openLease } = createLeaseHarness(port);
    const first = new AbortController();
    const reopened = await openLease(
      { pluginId: LEASE_PLUGIN, sessionId: SESSION },
      first.signal,
    );
    expect((await reopened.frames.next()).value).toMatchObject({ presentationRevision: 1 });
    first.abort();
    await reopened.frames.next().catch(() => undefined);

    const second = new AbortController();
    const again = await openLease(
      { pluginId: LEASE_PLUGIN, sessionId: SESSION },
      second.signal,
    );
    expect((await again.frames.next()).value).toMatchObject({ presentationRevision: 2 });

    const listed = (await handle("listMiniApps", undefined)) as {
      miniApps: ReadonlyArray<{ pluginId: string; detached: boolean; presentationRevision: number }>;
    };
    expect(listed.miniApps.find((candidate) => candidate.pluginId === LEASE_PLUGIN)).toMatchObject({
      detached: true,
      presentationRevision: 2,
    });
    second.abort();
    await again.frames.next().catch(() => undefined);
  });

  it("reports a session the runtime no longer has, and keeps the page's lease", async () => {
    const { port, calls } = createFacade();
    const { openLease } = createLeaseHarness(port);
    calls.setSession(SESSION, "missing");
    const controller = new AbortController();
    const lease = await openLease({ pluginId: LEASE_PLUGIN, sessionId: SESSION }, controller.signal);

    const frame = await lease.frames.next();
    // Reported, not enforced: the Mini App is plugin-scoped, so the lease is taken
    // exactly as it would be for a live session and the view keeps rendering.
    expect(frame.value).toMatchObject({ session: "ended", presentationRevision: 1 });

    controller.abort();
    await lease.frames.next().catch(() => undefined);
  });

  it("keeps the presentation lease when session lookup cannot confirm a live or ended session", async () => {
    const { port, calls } = createFacade();
    const { handle, openLease } = createLeaseHarness(port);
    calls.setSession(SESSION, "broken");
    const controller = new AbortController();

    const lease = await openLease(
      { pluginId: LEASE_PLUGIN, sessionId: SESSION },
      controller.signal,
    );
    const frame = await lease.frames.next();

    // Lookup is observational: keep the app presentation alive without claiming
    // the session ended. The lease prevents another document opening a duplicate.
    expect(frame.value).toMatchObject({ session: "unresolved", presentationRevision: 1 });
    const listed = (await handle("listMiniApps", undefined)) as {
      miniApps: ReadonlyArray<{ pluginId: string; detached: boolean; presentationRevision: number }>;
    };
    expect(
      listed.miniApps.find((candidate) => candidate.pluginId === LEASE_PLUGIN),
    ).toMatchObject({ detached: true, presentationRevision: 1 });
    controller.abort();
    await lease.frames.next().catch(() => undefined);
  });
});

describe("watchMiniAppPresenter", () => {
  it("replays the active request and streams later close events until disconnected", async () => {
    const presenter = createMiniAppPresenter({});
    await presenter.presenter.open({ sessionId: "session-presenter", pluginId: "agent.app" });
    const entries = createMiniAppHandlerEntries({} as WebuiOperationPort, { presenter });
    const entry = entries.get(watchMiniAppPresenterOperation.name);
    if (!entry) throw new Error("watchMiniAppPresenter is not registered");
    const controller = new AbortController();
    const result = await entry.handle({ requestId: "presenter", signal: controller.signal }, undefined);
    if (!("stream" in result) || !result.stream.ok) throw new Error("expected a presenter stream");
    const frames = (result.stream.source as AsyncIterable<WebuiMiniAppPresentationIntent>)[Symbol.asyncIterator]();

    expect(await frames.next()).toEqual({
      done: false,
      value: {
        epoch: expect.any(String),
        revision: 1,
        action: "open",
        sessionId: "session-presenter",
        pluginId: "agent.app",
      },
    });
    await presenter.presenter.close({ pluginId: "agent.app" });
    expect(await frames.next()).toEqual({
      done: false,
      value: {
        epoch: (presenter.snapshot() as WebuiMiniAppPresentationIntent).epoch,
        revision: 2,
        action: "close",
        sessionId: "session-presenter",
        pluginId: "agent.app",
      },
    });
    controller.abort();
    expect(await frames.next()).toMatchObject({ done: true });
  });
});

describe("the Mini App permission operations on the wire", () => {
  const permissionPort = () => {
    const written: { pluginId: string; permission: string; enabled: boolean }[] = [];
    const port = {
      listMiniAppPermissions: async (pluginId: string) => ({
        pluginId,
        source: "official" as const,
        items: [{ id: "device:microphone", enabled: true }],
      }),
      setMiniAppPermission: async (request: {
        pluginId: string;
        permission: string;
        enabled: boolean;
      }) => {
        written.push({ ...request });
        return {
          pluginId: request.pluginId,
          source: "official" as const,
          items: [{ id: request.permission, enabled: request.enabled }],
        };
      },
    } as unknown as WebuiOperationPort;
    return { port, written };
  };

  it("answers the declared list a row asked for", async () => {
    const { port } = permissionPort();
    const call = createHandlers(port);

    expect(
      await call(listMiniAppPermissionsOperation.name, { pluginId: "minimax-pet" }),
    ).toEqual({
      pluginId: "minimax-pet",
      source: "official",
      items: [{ id: "device:microphone", enabled: true }],
    });
  });

  it("forwards a switch and answers the list the runtime now holds", async () => {
    const { port, written } = permissionPort();
    const call = createHandlers(port);

    expect(
      await call(setMiniAppPermissionOperation.name, {
        pluginId: "minimax-pet",
        permission: "device:microphone",
        enabled: false,
      }),
    ).toEqual({
      pluginId: "minimax-pet",
      source: "official",
      items: [{ id: "device:microphone", enabled: false }],
    });
    expect(written).toEqual([
      { pluginId: "minimax-pet", permission: "device:microphone", enabled: false },
    ]);
  });

  it("reports the capability missing rather than an empty list", async () => {
    // A host without the permission methods must say so: an empty list would read
    // as "this Mini App declares nothing", which is a different answer.
    const call = createHandlers({} as unknown as WebuiOperationPort);

    await expect(
      call(listMiniAppPermissionsOperation.name, { pluginId: "minimax-pet" }),
    ).rejects.toMatchObject({ code: WebuiErrorCode.capabilityUnavailable });
  });
});

describe("the Mini App tool operation on the wire", () => {
  it("requires a method this channel has, and nothing else for a listing", () => {
    const operation = callMiniAppToolOperation;

    expect(operation.validate({ pluginId: "minimax-pet" })).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires a method`,
    });
    expect(operation.validate({ pluginId: "minimax-pet", method: "invoke" })).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} method must be list, request or call`,
    });
    expect(operation.validate({ pluginId: "minimax-pet", method: "list" })).toEqual({
      ok: true,
      body: { pluginId: "minimax-pet", method: "list" },
    });
  });

  it("requires a tool name for a call and bounded, non-empty names for a request", () => {
    const operation = callMiniAppToolOperation;

    expect(operation.validate({ pluginId: "minimax-pet", method: "call" })).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires a tool name`,
    });
    expect(operation.validate({ pluginId: "minimax-pet", method: "request", names: [] })).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires between 1 and 10 tool names`,
    });
    expect(
      operation.validate({
        pluginId: "minimax-pet",
        method: "request",
        names: Array.from({ length: 11 }, (_, index) => `tool-${index}`),
      }),
    ).toEqual({
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation.name} body requires between 1 and 10 tool names`,
    });
  });

  it("answers a refusal as a body, because the page has to receive its code", async () => {
    const call = createHandlers({
      miniAppToolCall: async () => {
        throw Object.assign(new Error("refused"), { code: "TOOL_NOT_PERMITTED" });
      },
    } as unknown as WebuiOperationPort);

    expect(
      await call(callMiniAppToolOperation.name, {
        pluginId: "minimax-pet",
        method: "call",
        name: "mcp__files__read",
        arguments: {},
      }),
    ).toEqual({ ok: false, code: "TOOL_NOT_PERMITTED" });
  });

  it("forwards the answer the channel gave", async () => {
    const delivered: unknown[] = [];
    const call = createHandlers({
      miniAppToolCall: async (request: unknown) => {
        delivered.push(request);
        return { tools: [{ name: "mcp__files__read", decision: "allow" }] };
      },
    } as unknown as WebuiOperationPort);

    expect(
      await call(callMiniAppToolOperation.name, { pluginId: "minimax-pet", method: "list" }),
    ).toEqual({ ok: true, value: { tools: [{ name: "mcp__files__read", decision: "allow" }] } });
    expect(delivered).toEqual([{ pluginId: "minimax-pet", method: "list" }]);
  });
});
