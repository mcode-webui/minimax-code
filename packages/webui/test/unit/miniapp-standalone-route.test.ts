// The standalone Mini App's route, on both sides of the wire.
//
// ADR 0020 gives the standalone presentation one URL — `/miniapp?plugin=&session=`
// — and it has to mean the same thing in two places: the client must resolve it to
// a document that renders only the Mini App, and the service must serve that
// document rather than a 404. A route that exists in only one of them is a deep
// link that opens a blank page, so both are asserted here.
//
// The service half runs the real `serveHttpRequest` over a real socket with a real
// temporary client directory: what is proven is the production name resolution and
// the token rule, not a stub of them.

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  miniAppDeepLink,
  route,
} from "../../src/client/projection/common/router.js";
import { serveHttpRequest } from "../../src/server/http/router.js";
import { createOperationRegistry } from "../../src/server/operation/operations.js";
import { pluginManagementOperation } from "../../src/server/operation/plugin-management.js";
import { PLUGIN_MANAGEMENT_OPERATION_NAME } from "../../src/shared/operation-names.js";
import type { WebuiHarnessPort } from "../../src/runtime/port.js";

const TOKEN = "standalone-route-token";

describe("the client's routes", () => {
  it("resolves the standalone route and leaves the shell route alone", () => {
    expect(route("/")).toBe("archon");
    expect(route("/archon")).toBe("archon");
    expect(route("/miniapp")).toBe("miniapp");
    expect(route("/launchpad")).toBe("launchpad");
    expect(route("/launchpad/extra")).toBe("404");
    expect(route("/miniapp/extra")).toBe("404");
    expect(route("/nope")).toBe("404");
  });

  it("reads the plugin and the session out of a deep link", () => {
    expect(miniAppDeepLink("?token=abc&plugin=demo.miniapp&session=session-9")).toEqual({
      pluginId: "demo.miniapp",
      sessionId: "session-9",
    });
    // The leading `?` is optional, because the parser is handed `location.search`
    // on one path and a raw query on another.
    expect(miniAppDeepLink("plugin=demo.miniapp&session=session-9")).toEqual({
      pluginId: "demo.miniapp",
      sessionId: "session-9",
    });
  });

  it("allows a home-page launch without a session", () => {
    expect(miniAppDeepLink("?plugin=demo.miniapp")).toEqual({ pluginId: "demo.miniapp" });
  });

  it("refuses a missing plugin or an explicitly empty session", () => {
    expect(miniAppDeepLink("")).toBeUndefined();
    expect(miniAppDeepLink("?session=session-9")).toBeUndefined();
    expect(miniAppDeepLink("?plugin=%20&session=session-9")).toBeUndefined();
    expect(miniAppDeepLink("?plugin=demo.miniapp&session=%20")).toBeUndefined();
  });
});

interface Served {
  readonly status: number;
  readonly body: string;
}

describe("the service's standalone route", () => {
  let clientDir = "";
  let dataDir = "";
  let server: http.Server;
  let origin = "";
  let boundPort: number | undefined;

  /** One request against the real router over a real socket. */
  function get(pathname: string): Promise<Served> {
    return new Promise((resolve, reject) => {
      const request = http.request(`${origin}${pathname}`, { agent: false }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => {
          body += chunk;
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      });
      request.on("error", reject);
      request.end();
    });
  }

  beforeAll(async () => {
    clientDir = await mkdtemp(path.join(os.tmpdir(), "webui-standalone-client-"));
    dataDir = await mkdtemp(path.join(os.tmpdir(), "webui-standalone-data-"));
    await writeFile(
      path.join(clientDir, "index.html"),
      "<!doctype html><html><head><title>webui</title></head><body><div id=\"webui-root\"></div></body></html>",
      "utf8",
    );
    server = http.createServer((request, response) => {
      void serveHttpRequest(request, response, {
        host: "127.0.0.1",
        boundTcpPort: () => boundPort,
        configuredTcpPort: 0,
        credential: { token: TOKEN },
        dev: false,
        clientDir,
        // The only thing the router reads off the harness port on this path is the
        // data directory it injects into the page configuration.
        port: { version: async () => ({ dataDir }) } as unknown as WebuiHarnessPort,
        operations: new Map(),
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    boundPort = typeof address === "object" && address ? address.port : undefined;
    origin = `http://127.0.0.1:${boundPort}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(clientDir, { recursive: true, force: true });
    await rm(dataDir, { recursive: true, force: true });
  });

  it("serves the client document for a standalone deep link", async () => {
    const served = await get(`/miniapp?token=${TOKEN}&plugin=demo.miniapp&session=session-9`);

    expect(served.status).toBe(200);
    // The same document as `/`: the standalone presentation is this client with a
    // different composition, so the runtime configuration is injected just as it
    // is for the workspace.
    expect(served.body).toContain('<div id="webui-root"></div>');
    expect(served.body).toContain("__WEBUI_CONFIG__");
    expect(served.body).toContain(TOKEN);
  });

  it("serves the client document for the Launchpad route", async () => {
    const served = await get(`/launchpad?token=${TOKEN}`);
    expect(served.status).toBe(200);
    expect(served.body).toContain('<div id="webui-root"></div>');
    expect(served.body).toContain(TOKEN);
    expect((await get("/launchpad?token=wrong")).status).toBe(401);
  });

  it("still requires the service token on that route", async () => {
    const served = await get("/miniapp?plugin=demo.miniapp&session=session-9");
    expect(served.status).toBe(401);
  });

  it("does not widen the document routes to any path", async () => {
    expect((await get(`/miniapp-extra?token=${TOKEN}`)).status).toBe(404);
  });
});

describe("feedback attachment HTTP admission", () => {
  it("requires the host credential and same origin for bounded synthetic attachments", async () => {
    const received: unknown[] = [];
    let port: number | undefined;
    const harnessPort = {
      pluginManagement: async (input: unknown) => {
        received.push(input);
        return { submitted: true };
      },
    } as unknown as WebuiHarnessPort;
    const operations = createOperationRegistry(harnessPort);
    const server = http.createServer((request, response) => {
      void serveHttpRequest(request, response, { host: "127.0.0.1", boundTcpPort: () => port, configuredTcpPort: 0, credential: { token: TOKEN }, dev: false, clientDir: undefined, port: harnessPort, operations });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address(); port = typeof address === "object" && address ? address.port : undefined;
    const url = "http://127.0.0.1:" + port + "/plugin-feedback/submit";
    const body = JSON.stringify({ action: "submitPluginFeedback", input: { pluginName: "synthetic", description: "problem", attachments: [{ name: "synthetic.png", mime: "image/png", content: "A".repeat(300_000) }] } });
    try {
      expect((await fetch(url, { method: "POST", body })).status).toBe(401);
      expect((await fetch(url, { method: "POST", headers: { authorization: "Bearer " + TOKEN, origin: "https://foreign.invalid" }, body })).status).toBe(403);
      const response = await fetch(url, { method: "POST", headers: { authorization: "Bearer " + TOKEN }, body });
      expect(response.status).toBe(200); expect(await response.json()).toEqual({ submitted: true });
      expect(received).toHaveLength(1); expect(received[0]).toEqual(JSON.parse(body));
      expect((await fetch(url, { method: "POST", headers: { authorization: "Bearer " + TOKEN }, body: JSON.stringify({ action: "submitPluginWish", input: { description: "no" } }) })).status).toBe(400);
      const invalidAttachment = JSON.stringify({
        action: "submitPluginFeedback",
        input: {
          pluginName: "synthetic",
          description: "problem",
          attachments: [{ name: "bad.svg", mime: "image/svg+xml", content: "YWJj" }],
        },
      });
      expect((await fetch(url, { method: "POST", headers: { authorization: "Bearer " + TOKEN }, body: invalidAttachment })).status).toBe(400);
      expect(received).toHaveLength(1);
    } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  });

  it("generates one request id per feedback request and forwards client abort on the signal", async () => {
    const contexts: { readonly requestId: string; readonly signal?: AbortSignal }[] = [];
    let entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => { entered = resolve; });
    let aborted!: () => void;
    const abortedPromise = new Promise<void>((resolve) => { aborted = resolve; });
    const operations = new Map([
      [
        PLUGIN_MANAGEMENT_OPERATION_NAME,
        {
          operation: pluginManagementOperation,
          handle: async (context: { readonly requestId: string; readonly signal?: AbortSignal }) => {
            contexts.push(context);
            if (contexts.length === 1) return { body: { submitted: true } };
            entered();
            if (context.signal?.aborted) aborted();
            context.signal?.addEventListener("abort", () => aborted(), { once: true });
            return new Promise<{ body: { submitted: true } }>((resolve) => {
              context.signal?.addEventListener(
                "abort",
                () => resolve({ body: { submitted: true } }),
                { once: true },
              );
            });
          },
        },
      ],
    ]);
    let port: number | undefined;
    const harnessPort = {} as WebuiHarnessPort;
    const server = http.createServer((request, response) => {
      void serveHttpRequest(request, response, { host: "127.0.0.1", boundTcpPort: () => port, configuredTcpPort: 0, credential: { token: TOKEN }, dev: false, clientDir: undefined, port: harnessPort, operations });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    port = typeof address === "object" && address ? address.port : undefined;
    const url = "http://127.0.0.1:" + port + "/plugin-feedback/submit";
    const body = JSON.stringify({
      action: "submitPluginFeedback",
      input: { pluginName: "synthetic", description: "problem" },
    });
    try {
      const first = await fetch(url, { method: "POST", headers: { authorization: "Bearer " + TOKEN }, body });
      expect(first.status).toBe(200);
      expect(contexts).toHaveLength(1);
      expect(contexts[0]!.requestId).not.toBe("plugin-feedback-http");
      expect(contexts[0]!.requestId).not.toBe("http");
      expect(contexts[0]!.requestId.length).toBeGreaterThan(0);
      expect(contexts[0]!.signal).toBeInstanceOf(AbortSignal);
      expect(contexts[0]!.signal?.aborted).toBe(false);

      const client = new AbortController();
      const pending = fetch(url, {
        method: "POST",
        headers: { authorization: "Bearer " + TOKEN },
        body,
        signal: client.signal,
      });
      await enteredPromise;
      client.abort();
      await expect(pending).rejects.toThrow();
      await abortedPromise;
      expect(contexts).toHaveLength(2);
      expect(contexts[1]!.requestId).not.toBe(contexts[0]!.requestId);
      expect(contexts[1]!.signal?.aborted).toBe(true);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
