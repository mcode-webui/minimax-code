// The wire skeleton the three socket-carrying operations share (U24).
//
// `request`, `stream` and `watchTerminal` used to write the same socket setup
// three times: mint a requestId, send the same envelope on `open`, parse each
// frame and drop anything that answers a different request. The consolidation
// lives in `openWireSession`, and these cases pin the part that is now shared —
// which nothing pinned before. The three callers' own policies (what settles
// them, whether a close is an error) stay covered where they already were, in
// `webui-service.test.ts`.
import { describe, expect, it, vi } from "vitest";

import { createWebuiTransport } from "../../src/client/platform/transport.js";
import { createWebuiWire } from "../../src/client/platform/wire.js";
import { DESIGN_MAX_KEEPALIVE_BYTES } from "../../src/shared/design-input.js";
import { runWebuiMutation } from "../../src/client/conversation/request-freshness.js";
import {
  WebuiErrorCode,
  WebuiWireError,
} from "../../src/shared/envelope.js";

describe("plugin feedback attachment transport", () => {
  const body = { action: "submitPluginFeedback" as const, input: { pluginName: "synthetic", description: "problem", attachments: [{ name: "image.png", mime: "image/png", content: "A".repeat(300_000) }] } };

  it("routes attachment feedback through authenticated HTTP and propagates failures", async () => {
    const original = globalThis.fetch;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(JSON.stringify({ submitted: true }), { status: 200 })).mockResolvedValueOnce(new Response('failed', { status: 502 }));
    globalThis.fetch = fetcher;
    try {
      const transport = transportWith(ControllableSocket);
      expect(await transport.pluginManagement!(body)).toEqual({ submitted: true });
      const [url, request] = fetcher.mock.calls[0]!;
      expect(String(url)).toBe("http://127.0.0.1:1/plugin-feedback/submit");
      expect(new Headers(request?.headers).get("Authorization")).toBe("Bearer fixture-token");
      expect(JSON.parse(String(request?.body))).toEqual(body);
      await expect(transport.pluginManagement!(body)).rejects.toThrow();
    } finally { globalThis.fetch = original; }
  });

  it("keeps structured server refusals and reports a non-JSON 200 as invalid_response", async () => {
    const original = globalThis.fetch;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "payload_too_large", message: "Feedback submission is too large" }), {
          status: 413,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: "unauthorized", message: "Unauthorized" }), {
          status: 401,
        }),
      )
      .mockResolvedValueOnce(
        new Response("<html>not json</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
      );
    globalThis.fetch = fetcher;
    try {
      const transport = transportWith(ControllableSocket);
      const tooLarge = await transport.pluginManagement!(body).catch((cause: unknown) => cause);
      expect(tooLarge).toBeInstanceOf(WebuiWireError);
      expect(tooLarge).toMatchObject({
        code: "payload_too_large",
        status: 413,
        message: "payload_too_large: Feedback submission is too large",
      });
      const unauthorized = await transport.pluginManagement!(body).catch((cause: unknown) => cause);
      expect(unauthorized).toBeInstanceOf(WebuiWireError);
      expect(unauthorized).toMatchObject({
        code: "unauthorized",
        status: 401,
        message: "unauthorized: Unauthorized",
      });
      const invalid = await transport.pluginManagement!(body).catch((cause: unknown) => cause);
      expect(invalid).toBeInstanceOf(WebuiWireError);
      expect(invalid).toMatchObject({ code: "invalid_response", status: 200 });
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("native Design media HTTP transport", () => {
  it("uses keepalive for bounded compact drafts and measures UTF-8 before starting an oversized request", async () => {
    const original = globalThis.fetch, fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ draft: { revision: "d1" } }), { status: 200 }));
    globalThis.fetch = fetcher;
    try {
      const transport = transportWith(ControllableSocket), body = { documentId: "A", action: { type: "save_draft_edits" as const, edits: [] } };
      await transport.applyDesignAction(body);
      expect(fetcher.mock.calls[0]?.[1]?.keepalive).toBe(true);
      const large = { ...body, documentId: "汉".repeat(Math.ceil(DESIGN_MAX_KEEPALIVE_BYTES / 3)) };
      await expect(transport.applyDesignAction(large)).rejects.toMatchObject({ code: "draft_too_large" });
      expect(fetcher).toHaveBeenCalledTimes(1);
    } finally { globalThis.fetch = original; }
  });
  it("carries a normal audio payload beyond the websocket envelope limit through the authenticated native action endpoint", async () => {
    const original = globalThis.fetch, result = { documents: [], tasks: [], library: [] };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(result), { status: 200 }));
    globalThis.fetch = fetcher;
    try {
      const transport = transportWith(ControllableSocket), body = { documentId: "synthetic", action: { type: "upload" as const, kind: "audio" as const, name: "four-seconds.wav", base64: "A".repeat(400_000) } };
      expect(await transport.applyDesignAction(body)).toEqual(result);
      const [url, request] = fetcher.mock.calls[0]!;
      expect(String(url)).toBe("http://127.0.0.1:1/design-assets/actions");
      expect(new Headers(request?.headers).get("Authorization")).toBe("Bearer fixture-token");
      expect(JSON.parse(String(request?.body))).toEqual(body);
    } finally { globalThis.fetch = original; }
  });
  it("explains a plain-text 405 as a page/host version mismatch instead of failing on JSON parsing", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("Method Not Allowed", { status: 405, headers: { "content-type": "text/plain; charset=utf-8" } }),
    );
    try {
      await expect(
        transportWith(ControllableSocket).applyDesignAction({ action: { type: "upload", kind: "image", name: "a.png", base64: "AA==" } }),
      ).rejects.toMatchObject({ code: "host_version_mismatch", status: 405 });
      await expect(
        transportWith(ControllableSocket).applyDesignAction({ action: { type: "upload", kind: "image", name: "a.png", base64: "AA==" } }),
      ).rejects.toThrow(/405.*版本|版本.*405/u);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("keeps a plain-text 401 as an authentication failure and a non-JSON 200 as an invalid response", async () => {
    const original = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response("Unauthorized", { status: 401, headers: { "content-type": "text/plain" } }),
      );
      await expect(
        transportWith(ControllableSocket).applyDesignAction({ action: { type: "upload", kind: "image", name: "a.png", base64: "AA==" } }),
      ).rejects.toMatchObject({ code: "unauthorized", status: 401 });
      globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValue(
        new Response("<html>not json</html>", { status: 200, headers: { "content-type": "text/html" } }),
      );
      await expect(
        transportWith(ControllableSocket).applyDesignAction({ action: { type: "upload", kind: "image", name: "a.png", base64: "AA==" } }),
      ).rejects.toMatchObject({ code: "invalid_response", status: 200 });
    } finally {
      globalThis.fetch = original;
    }
  });

  it("preserves structured size refusal instead of reporting a disconnected websocket", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ code: "payload_too_large", message: "Media exceeds the native limit" }), { status: 413 }));
    try { await expect(transportWith(ControllableSocket).applyDesignAction({ action: { type: "publish", name: "too-large.png", base64: "AA==" } })).rejects.toMatchObject({ code: "payload_too_large", status: 413, message: "payload_too_large: Media exceeds the native limit" }); }
    finally { globalThis.fetch = original; }
  });
});

/** A socket that records what was sent and lets a test deliver frames. */
class ControllableSocket {
  static latest: ControllableSocket | undefined;

  readonly sent: string[] = [];
  private readonly listeners = new Map<string, Array<(event: { data?: unknown }) => void>>();
  private closed = false;

  constructor(_url: string) {
    ControllableSocket.latest = this;
    queueMicrotask(() => this.emit("open", {}));
  }

  addEventListener(
    type: "open" | "message" | "error" | "close",
    listener: (event: { data?: unknown }) => void,
  ): void {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit("close", {});
  }

  fail(): void {
    this.emit("error", {});
  }

  /** The request frame the transport wrote, parsed. */
  get request(): { requestId: string; operation: string; body: unknown; [key: string]: unknown } {
    return JSON.parse(this.sent[0] ?? "{}") as never;
  }

  /**
   * Deliver a frame the way the service does: every frame it writes carries the
   * protocol version, and the client now checks it. The fixtures below used to
   * omit it and passed precisely because nothing validated the envelope — so a
   * frame from a service speaking a different version was accepted as an answer.
   */
  deliver(payload: Record<string, unknown>): void {
    this.emit("message", { data: JSON.stringify({ protocolVersion: 1, ...payload }) });
  }

  /** A payload that is not JSON at all — `deliver` always stringifies to valid JSON. */
  deliverRaw(data: string): void {
    this.emit("message", { data });
  }

  private emit(type: string, event: { data?: unknown }): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

/** The socket writes its request frame from an `open` microtask. */
const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

function transportWith(socket: typeof ControllableSocket) {
  return createWebuiTransport({
    websocketUrl: "ws://127.0.0.1:1",
    token: "fixture-token",
    webSocket: socket as unknown as NonNullable<
      Parameters<typeof createWebuiTransport>[0]["webSocket"]
    >,
  });
}

describe("the transcript recovery connection", () => {
  it("reuses one handshake while keeping active-turn and cross-session history responses separate", async () => {
    vi.useFakeTimers();
    try {
      const sockets: ControllableSocket[] = [];
      class RecoverySocket extends ControllableSocket {
        constructor(url: string) { super(url); sockets.push(this); }
      }
      const transport = transportWith(RecoverySocket);
      const active = transport.getActiveTurn({ id: "one" });
      const first = transport.loadMessages({ id: "one" });
      const second = transport.loadMessages({ id: "two", before: "older" });
      const catalogue = transport.loadSessions();
      await tick();
      for (const socket of sockets) {
        for (const request of socket.sent.map((text) => JSON.parse(text)).reverse()) {
          socket.deliver({ kind: "response", requestId: request.requestId, body: request.operation === "getActiveTurn"
            ? { turnId: "running", busyReason: "turn", locallyOwned: false }
            : request.operation === "listSessions" ? { sessions: [] }
            : { messages: [{ msgId: request.body.id, role: "user", msgContent: request.body.before ?? "head" }] } });
        }
      }
      await expect(active).resolves.toMatchObject({ turnId: "running" });
      await expect(first).resolves.toMatchObject({ messages: [{ msgId: "one", msgContent: "head" }] });
      await expect(second).resolves.toMatchObject({ messages: [{ msgId: "two", msgContent: "older" }] });
      await expect(catalogue).resolves.toEqual({ sessions: [] });
      await vi.advanceTimersByTimeAsync(1000);
      expect(sockets).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });
});

describe("the browser input connection", () => {
  const input = {
    command: {
      kind: "text" as const,
      target: { surface: "isolated-chromium" as const, browserId: "b", targetId: "t", generation: 1 },
      text: "a",
    },
  };

  it("reuses a connection and correlates overlapping input responses", async () => {
    vi.useFakeTimers();
    try {
      const transport = transportWith(ControllableSocket);
      const first = transport.sendBrowserInput(input);
      await tick();
      const socket = ControllableSocket.latest!;
      const second = transport.sendBrowserInput({ ...input, runId: "run-2" });
      await tick();
      expect(ControllableSocket.latest).toBe(socket);
      expect(socket.sent).toHaveLength(2);
      const [a, b] = socket.sent.map((text) => JSON.parse(text));
      expect(a.requestId).not.toBe(b.requestId);
      expect(b.body.runId).toBe("run-2");
      socket.deliver({ kind: "response", requestId: b.requestId, body: { accepted: true } });
      socket.deliver({ kind: "error", requestId: a.requestId, code: "browser_target_stale", message: "stale" });
      await expect(first).rejects.toMatchObject({ code: "browser_target_stale" });
      await expect(second).resolves.toEqual({ accepted: true });
      const third = transport.sendBrowserInput(input);
      expect(ControllableSocket.latest).toBe(socket);
      const c = JSON.parse(socket.sent[2]!);
      socket.deliver({ kind: "response", requestId: c.requestId, body: { accepted: true } });
      await third;
      await vi.advanceTimersByTimeAsync(1000);
      const fourth = transport.sendBrowserInput(input);
      await tick();
      const replacement = ControllableSocket.latest!;
      expect(replacement).not.toBe(socket);
      replacement.deliver({ kind: "response", requestId: replacement.request.requestId, body: { accepted: true } });
      await fourth;
      await vi.advanceTimersByTimeAsync(1000);
    } finally { vi.useRealTimers(); }
  });

  it("rejects outstanding inputs on disconnect without replaying them", async () => {
    const transport = transportWith(ControllableSocket);
    const first = transport.sendBrowserInput(input);
    const second = transport.sendBrowserInput(input);
    const assertions = Promise.all([
      expect(first).rejects.toThrow("closed before the response"),
      expect(second).rejects.toThrow("closed before the response"),
    ]);
    await tick();
    const socket = ControllableSocket.latest!;
    expect(socket.sent).toHaveLength(2);
    socket.close();
    await assertions;
    await tick();
    expect(ControllableSocket.latest).toBe(socket);
  });

  it("times out one request without settling or replaying its neighbour", async () => {
    vi.useFakeTimers();
    try {
      const wire = createWebuiWire({ websocketUrl: "ws://127.0.0.1:1", token: "synthetic",
        webSocket: ControllableSocket, requestTimeoutMs: 100 });
      const first = wire.request("sendBrowserInput", input.command, { reuseConnection: true });
      const failed = expect(first).rejects.toThrow("timed out after 100ms");
      await tick();
      const socket = ControllableSocket.latest!;
      await vi.advanceTimersByTimeAsync(50);
      const second = wire.request("sendBrowserInput", input.command, { reuseConnection: true });
      await vi.advanceTimersByTimeAsync(50);
      await failed;
      const [a, b] = socket.sent.map((text) => JSON.parse(text));
      socket.deliver({ kind: "response", requestId: a.requestId, body: { accepted: true } });
      socket.deliver({ kind: "response", requestId: b.requestId, body: { accepted: true } });
      await expect(second).resolves.toEqual({ accepted: true });
      expect(socket.sent).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1000);
    } finally { vi.useRealTimers(); }
  });

  it("reports its own deadline as a timeout outcome, not as an unclassified transport failure", async () => {
    // The producer and the classifier meet here: the write's own budget is the
    // only fact that can say "the answer never arrived", and the mutation
    // interface has to be able to branch on it without matching English text.
    vi.useFakeTimers();
    try {
      const wire = createWebuiWire({
        websocketUrl: "ws://127.0.0.1:1",
        token: "synthetic",
        webSocket: ControllableSocket,
        requestTimeoutMs: 100,
      });
      const outcome = runWebuiMutation(() => wire.request("sendBrowserInput", input.command));
      await tick();
      await vi.advanceTimersByTimeAsync(100);
      const settled = await outcome;

      expect(settled.status).toBe("failed");
      if (settled.status !== "failed") throw new Error("unreachable");
      expect(settled.category).toBe("timeout");
      expect(settled.error).toBeInstanceOf(Error);
      expect((settled.error as Error).message).toContain("timed out after 100ms");
      // The safe policy for an unknown write result is preserved: a timeout is
      // not a refusal, so nothing downstream may treat it as "did not land".
      expect(settled.category).not.toBe("refused");
    } finally {
      vi.useRealTimers();
    }
  });

  it("fails all outstanding requests when their shared envelope is invalid", async () => {
    const transport = transportWith(ControllableSocket);
    const first = transport.sendBrowserInput(input);
    const second = transport.sendBrowserInput(input);
    const assertions = Promise.all([
      expect(first).rejects.toMatchObject({ code: WebuiErrorCode.invalidEnvelope }),
      expect(second).rejects.toMatchObject({ code: WebuiErrorCode.invalidEnvelope }),
    ]);
    await tick();
    ControllableSocket.latest!.deliverRaw("not json");
    await assertions;
  });
});

describe("the browser extension download", () => {
  it.each(["ws", "wss"])("preserves endpoint base paths and token encoding for %s downloads", (scheme) => {
    const wire = createWebuiWire({ websocketUrl: `${scheme}://runtime.example:8443/base/`, token: "a+b&c", webSocket: ControllableSocket });
    const expected = scheme === "wss" ? "https:" : "http:";
    for (const address of [wire.browserExtensionUrl(), wire.workspaceFileUrl({ workspaceDir: "/w", path: "a" }), wire.miniappStandaloneUrl({ pluginId: "p" })]) {
      const url = new URL(address);
      expect(url.protocol).toBe(expected);
      expect(url.pathname).toMatch(/^\/base\//u);
      expect(url.searchParams.get("token")).toBe("a+b&c");
    }
  });
  it("spells a wss endpoint as https for every download address", () => {
    // One projection for all of them: a secure socket means a secure page, and
    // the three builders used to agree with each other only by coincidence.
    const wire = createWebuiWire({
      websocketUrl: "wss://runtime.example:8443",
      token: "fixture-token",
      webSocket: ControllableSocket,
    });

    expect(wire.browserExtensionUrl()).toBe(
      "https://runtime.example:8443/browser-extension?token=fixture-token",
    );
    expect(wire.workspaceFileUrl({ workspaceDir: "/w", path: "a.ts" })).toBe(
      "https://runtime.example:8443/workspace-file?dir=%2Fw&path=a.ts&token=fixture-token",
    );
    expect(wire.workspaceFileUrl({ workspaceDir: "/w", path: "/artifacts/图 1.png" })).toBe(
      "https://runtime.example:8443/workspace-file?dir=%2Fartifacts&path=%E5%9B%BE+1.png&token=fixture-token",
    );
    expect(wire.miniappStandaloneUrl({ pluginId: "p" })).toBe(
      "https://runtime.example:8443/miniapp?token=fixture-token&plugin=p",
    );
  });

  it("is addressed by the socket's own base and token", () => {
    const transport = transportWith(ControllableSocket);

    // The route is admitted like every other document the host serves, so the
    // link carries the per-start token; and the base is the socket's own with
    // `ws:` turned into `http:`, because the two share a prefix.
    expect(transport.browserExtensionPackageUrl()).toBe(
      "http://127.0.0.1:1/browser-extension?token=fixture-token",
    );
  });
});

describe("the shared request envelope", () => {
  it("writes one request frame naming the operation, with a fresh id", async () => {
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    const socket = ControllableSocket.latest!;
    const request = socket.request;
    expect(request).toMatchObject({
      protocolVersion: 1,
      kind: "request",
      operation: "listSessions",
      body: { name: "main", limit: 500 },
    });
    expect(request.requestId).toMatch(/^[0-9a-f-]{36}$/u);
    socket.deliver({ kind: "response", requestId: request.requestId, body: { sessions: [] } });
    await expect(pending).resolves.toEqual({ sessions: [] });
  });

  it("ignores a frame answering a different request", async () => {
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    const socket = ControllableSocket.latest!;
    const mine = socket.request.requestId;
    // A frame for someone else must not settle this promise — and it arrives
    // first, so a filter that dropped only later frames would be caught here.
    socket.deliver({ kind: "response", requestId: "another-request", body: { poison: true } });
    socket.deliver({ kind: "response", requestId: mine, body: { sessions: [] } });
    await expect(pending).resolves.toEqual({ sessions: [] });
  });

  it("rejects the request when the socket answers with something unparseable", async () => {
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    ControllableSocket.latest!.deliverRaw("{not json");
    // The code is the branchable half; the message names the operation so a
    // reader can tell which request produced it.
    await expect(pending).rejects.toThrow("listSessions returned invalid JSON");
    await expect(pending).rejects.toMatchObject({
      code: WebuiErrorCode.invalidEnvelope,
    });
  });
});

describe("the terminal watch", () => {
  it("forwards event frames and stops on request", async () => {
    const transport = transportWith(ControllableSocket);
    const frames: unknown[] = [];
    const stop = transport.watchTerminal({ terminalId: "t1" }, (frame) => frames.push(frame));
    await tick();
    const socket = ControllableSocket.latest!;
    expect(socket.request).toMatchObject({
      kind: "request",
      operation: "watchTerminal",
      body: { terminalId: "t1" },
    });
    const id = socket.request.requestId;
    socket.deliver({ kind: "event", requestId: id, body: { chunk: "one" } });
    // Neither a response frame nor an event frame without an object body is a
    // terminal frame; a watch that forwarded them would hand the caller
    // something the type says cannot arrive.
    socket.deliver({ kind: "response", requestId: id, body: { chunk: "ignored" } });
    socket.deliver({ kind: "event", requestId: id, body: "raw" });
    socket.deliver({ kind: "event", requestId: id, body: { chunk: "two" } });
    expect(frames).toEqual([{ chunk: "one" }, { chunk: "two" }]);
    stop();
    socket.deliver({ kind: "event", requestId: id, body: { chunk: "after-stop" } });
    expect(frames).toEqual([{ chunk: "one" }, { chunk: "two" }]);
  });
});

describe("the Mini App agent turn watch", () => {
  it.each(["close", "error"] as const)("settles as unknown when the socket %s without a final frame", async (event) => {
    const transport = transportWith(ControllableSocket);
    const frames: unknown[] = [];
    const failures: Error[] = [];
    transport.watchMiniAppAgentTurn(
      {
        pluginId: "fixture.miniapp",
        hostSessionId: "host-session",
        connection: 1,
        requestId: "turn-1",
        method: "run",
        text: "hello",
        observe: true,
      },
      (frame) => frames.push(frame),
      (error) => failures.push(error),
    );
    await tick();
    const socket = ControllableSocket.latest!;
    if (event === "close") socket.close();
    else socket.fail();
    expect(frames).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ code: "result_unknown" });
  });
});

describe("the Mini App presentation lease watch", () => {
  it("serializes a home-page link and lease without a session", async () => {
    const transport = transportWith(ControllableSocket);
    const link = new URL(transport.miniappStandaloneUrl({ pluginId: "fixture.miniapp" }));
    expect(link.pathname).toBe("/miniapp");
    expect(link.searchParams.get("plugin")).toBe("fixture.miniapp");
    expect(link.searchParams.get("token")).toBe("fixture-token");
    expect(link.searchParams.has("session")).toBe(false);
    const stop = transport.watchMiniAppPresentation({ pluginId: "fixture.miniapp" }, () => undefined);
    await tick();
    expect(ControllableSocket.latest!.request.body).toEqual({ pluginId: "fixture.miniapp" });
    stop();
  });

  it("reacquires the lease after an unexpected transport close", async () => {
    vi.useFakeTimers();
    try {
      const transport = transportWith(ControllableSocket);
      const failures: Error[] = [];
      const stop = transport.watchMiniAppPresentation(
        { pluginId: "fixture.miniapp", sessionId: "session-1" },
        () => undefined,
        (error) => failures.push(error),
      );
      await tick();
      const first = ControllableSocket.latest!;
      expect(first.request.operation).toBe("watchMiniAppPresentation");
      first.close();
      expect(failures).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(250);
      await tick();
      const replacement = ControllableSocket.latest!;
      expect(replacement).not.toBe(first);
      expect(replacement.request.operation).toBe("watchMiniAppPresentation");
      expect(replacement.request.body).toEqual({ pluginId: "fixture.miniapp", sessionId: "session-1" });

      stop();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(ControllableSocket.latest).toBe(replacement);
    } finally {
      vi.useRealTimers();
    }
  });

  it("backs off repeated short-lived lease reconnects", async () => {
    vi.useFakeTimers();
    try {
      const transport = transportWith(ControllableSocket);
      const failures: Error[] = [];
      const stop = transport.watchMiniAppPresentation(
        { pluginId: "fixture.miniapp", sessionId: "session-1" },
        () => undefined,
        (error) => failures.push(error),
      );
      await tick();
      const first = ControllableSocket.latest!;
      first.fail();
      expect(failures).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(250);
      await tick();
      const second = ControllableSocket.latest!;
      expect(second).not.toBe(first);
      second.fail();
      expect(failures).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(499);
      expect(ControllableSocket.latest).toBe(second);
      await vi.advanceTimersByTimeAsync(1);
      await tick();
      expect(ControllableSocket.latest).not.toBe(second);

      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

// The delivery handle (`stream`'s third argument). A streaming operation used to return a promise
// and nothing else, so the client held no disposer at all: the only ways a stream
// could end were `[DONE]`, an error, or the socket dropping. These cases pin the
// handle the application can now keep, and that detaching is about THIS client's
// observation only — the request was already accepted by the host.
describe("the delivery handle a streaming operation hands out", () => {
  it("stops delivering frames and closes the socket when it is closed", async () => {
    const transport = transportWith(ControllableSocket);
    const frames: unknown[] = [];
    let delivery: { close: () => void } | undefined;
    const settled = transport.sendMessage(
      { id: "s1", content: "hello" },
      (frame) => frames.push(frame),
      (handle) => {
        delivery = handle;
      },
    );
    await tick();
    const socket = ControllableSocket.latest!;
    const id = socket.request.requestId;
    socket.deliver({ kind: "event", requestId: id, body: { dataJson: "{\"chunk\":1}" } });
    expect(frames).toHaveLength(1);

    expect(delivery).toBeDefined();
    delivery!.close();
    // A detach settles the operation: there is no error to report, because the
    // host accepted this request long ago. Failing here would make a deliberate
    // detach look like a dropped connection.
    await expect(settled).resolves.toBeUndefined();

    // And it only stops the client watching.
    socket.deliver({ kind: "event", requestId: id, body: { dataJson: "{\"chunk\":2}" } });
    expect(frames).toHaveLength(1);
  });

  it("hands out one for an attachment too", async () => {
    const transport = transportWith(ControllableSocket);
    let delivery: { close: () => void } | undefined;
    void transport.resumeSession({ id: "s1" }, () => undefined, (handle) => {
      delivery = handle;
    });
    await tick();
    expect(delivery).toBeDefined();
    // Closing twice is harmless: a detach and a terminal exit can both race here.
    delivery!.close();
    delivery!.close();
  });

  it("still settles on [DONE] when nobody detaches", async () => {
    const transport = transportWith(ControllableSocket);
    const frames: unknown[] = [];
    const settled = transport.sendMessage(
      { id: "s1", content: "hello" },
      (frame) => frames.push(frame),
      () => undefined,
    );
    await tick();
    const socket = ControllableSocket.latest!;
    const id = socket.request.requestId;
    socket.deliver({ kind: "event", requestId: id, body: { dataJson: "[DONE]" } });
    await expect(settled).resolves.toBeUndefined();
    expect(frames).toHaveLength(1);
  });
});

describe("an inbound frame is judged before it is believed", () => {
  it("carries the service's own code on a refusal, so callers branch on it", async () => {
    // Before this, every refusal arrived as `new Error(frame.message)` and the
    // service's stable code was dropped on the floor. A caller could therefore
    // only tell "shutting down" from "unsupported operation" by matching English
    // text that no gate protects.
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      protocolVersion: 1,
      kind: "error",
      requestId: socket.request.requestId,
      code: "shutting_down",
      message: "service is shutting down",
    });

    const error = await pending.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(WebuiWireError);
    // The stable half is what survived.
    expect((error as WebuiWireError).code).toBe(WebuiErrorCode.shuttingDown);
    expect((error as WebuiWireError).requestId).toBe(socket.request.requestId);
  });

  it("keeps an unfamiliar but stable code rather than flattening it", async () => {
    // A runtime that raises a code of its own has said something more precise
    // than "harness error"; the client's correct response is not to erase it.
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      protocolVersion: 1,
      kind: "error",
      requestId: socket.request.requestId,
      code: "capability_unavailable",
      message: "runtime host does not expose project listing",
    });

    const error = await pending.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect((error as WebuiWireError).code).toBe(
      WebuiErrorCode.capabilityUnavailable,
    );
  });

  it("carries the Mini App preparation reason to the request caller", async () => {
    const transport = transportWith(ControllableSocket);
    const pending = transport.openMiniApp!({ pluginId: "fixture" });
    const refused = expect(pending).rejects.toMatchObject({
      code: "MINIAPP_PREPARATION_FAILED",
      reasonCode: "OWNED_ELSEWHERE",
    });
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      protocolVersion: 1,
      kind: "error",
      requestId: socket.request.requestId,
      code: "MINIAPP_PREPARATION_FAILED",
      message: "Mini App publication preparation failed",
      reasonCode: "OWNED_ELSEWHERE",
    });
    await refused;
  });

  it("refuses a frame from a different protocol version instead of reading it as an answer", async () => {
    // The client used to `JSON.parse(...) as WireFrame` and check nothing else,
    // so a frame from a service speaking another version was accepted as though
    // it had answered.
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      protocolVersion: 99,
      kind: "response",
      requestId: socket.request.requestId,
      body: { sessions: [], hasMore: false },
    });

    const error = await pending.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect((error as WebuiWireError).code).toBe(WebuiErrorCode.protocolMismatch);
  });

  it("names a malformed frame of the right version as an envelope failure", async () => {
    // Same version, wrong shape: a different situation from a version mismatch,
    // and the client needs to tell them apart.
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      protocolVersion: 1,
      kind: "gossip",
      requestId: socket.request.requestId,
    });

    const error = await pending.then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect((error as WebuiWireError).code).toBe(WebuiErrorCode.invalidEnvelope);
  });

  it("ignores an unrelated named response rather than answering with it", async () => {
    // It belongs to another request. Dropping it is the only correct action:
    // settling this request with it would answer the wrong question.
    const transport = transportWith(ControllableSocket);
    const pending = transport.loadSessions();
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      protocolVersion: 1,
      kind: "response",
      requestId: "some-other-request",
      body: { sessions: [{ sessionId: "elsewhere" }], hasMore: false },
    });
    socket.deliver({
      protocolVersion: 1,
      kind: "response",
      requestId: socket.request.requestId,
      body: { sessions: [], hasMore: false },
    });

    await expect(pending).resolves.toEqual({ sessions: [], hasMore: false });
  });
});

describe("the browser frame connection", () => {
  const target = {
    surface: "isolated-chromium" as const,
    browserId: "browser-1",
    targetId: "tab-1",
    generation: 1,
  };

  it("reports the service's refusal instead of dropping it", async () => {
    // An error frame is the service saying the stream gave up. Dropping it
    // leaves the panel waiting for a picture that is never coming, and the
    // panel cannot tell "still loading" from "the service stopped" on its
    // own — so the refusal has to reach it.
    const transport = transportWith(ControllableSocket);
    const frames: unknown[] = [];
    const failures: Error[] = [];
    const stop = transport.watchBrowserFrames(
      { surface: "isolated-chromium", target },
      (frame) => frames.push(frame),
      (error) => failures.push(error),
    );
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      kind: "error",
      requestId: socket.request.requestId,
      code: "browser_operation_timeout",
      message: "The browser delivered no frame for \"tab-1\" within 60000 ms.",
    });
    await tick();

    expect(frames).toHaveLength(0);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.message).toContain("delivered no frame");
    // The code is the branchable half; the message carries the budget and
    // changes with it.
    expect((failures[0] as unknown as { code?: string }).code).toBe("browser_operation_timeout");
    stop();
  });

  it("keeps delivering frames after the watch was opened", async () => {
    const transport = transportWith(ControllableSocket);
    const frames: unknown[] = [];
    const failures: Error[] = [];
    const stop = transport.watchBrowserFrames(
      { surface: "isolated-chromium", target },
      (frame) => frames.push(frame),
      (error) => failures.push(error),
    );
    await tick();
    const socket = ControllableSocket.latest!;
    socket.deliver({
      kind: "event",
      requestId: socket.request.requestId,
      body: { target, data: "QUJD", format: "jpeg", sequence: 1 },
    });
    await tick();

    expect(frames).toHaveLength(1);
    expect(failures).toHaveLength(0);
    stop();
  });
});
