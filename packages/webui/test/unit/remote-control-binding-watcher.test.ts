/**
 * The binding watcher.
 *
 * The claim under test is that the service keeps its producer on the binding
 * the phone is actually on.
 *
 * The regression this pins is the one that cost three rounds of pairing: the
 * bridge's own pairing poll lives only inside a pairing window and confirms
 * whichever binding exists when it first ticks — which, right after a second
 * pairing, is the *previous* one. The phone then sits on a new binding while
 * the producer stays on the old one, and the phone reports the client as
 * offline. The watcher keeps the binding up to date.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createWebuiRemoteControl } from "../../src/runtime/remote-control/owner.js";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function dataDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "webui-rc-watch-"));
  dirs.push(dir);
  return dir;
}

/** A WebSocket that completes the handshake the way the gateway does. */
function socketFactory(urls: string[]) {
  return (url: string) => {
    urls.push(url);
    const handlers = new Map<string, (arg?: unknown) => void>();
    const socket = {
      on(event: string, cb: (arg?: unknown) => void) {
        handlers.set(event, cb);
        if (event === "open") setTimeout(() => cb(), 0);
      },
      send() {},
      close() {},
      readyState: 1,
    };
    setTimeout(() => {
      handlers.get("message")?.(
        JSON.stringify({
          v: 1,
          id: "hello-1",
          ts: Date.now(),
          type: "ctrl.hello",
          payload: { connection_id: "conn-1", server_time_ms: Date.now(), max_message_bytes: 1024 },
          source: "gateway",
          trace_id: "trace-1",
        }),
      );
    }, 5);
    return socket as never;
  };
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** Waits for the phase to become what the test is waiting for. */
async function waitForPhase(
  controller: ReturnType<typeof createWebuiRemoteControl>,
  phase: string,
  timeoutMs = 3000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let current = "";
  while (Date.now() < deadline) {
    current = (await controller.getStatus()).phase;
    if (current === phase) return current;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return current;
}

describe("the remote-control binding watcher", () => {
  it("picks up the binding the phone paired while the service was not looking", async () => {
    const dir = dataDir();
    const urls: string[] = [];
    const controller = createWebuiRemoteControl({
      host: {
        apiHost: { close: async () => {} },
        cliService: {
          watchEvents: async function* watchEvents() {
            await new Promise<void>(() => {});
          },
        } as never,
        dataDir: dir,
        getAuthCredential: async () => ({
          accessToken: "lease-token",
          realUserID: "42",
        }),
      } as never,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      wsFactory: socketFactory(urls),
      bindingWatchIntervalMs: 20,
      fetchImpl: (async (input: string | URL) => {
        if (String(input).includes("/desktop/bindings")) {
          return jsonResponse({
            binding: {
              state: "bound",
              binding_id: 4242,
              ticket: "ticket-1",
              endpoint: "wss://gateway.example.invalid/remote-control/v1/connect",
            },
          });
        }
        return jsonResponse({ binding: { state: "none" } });
      }) as unknown as typeof fetch,
    });

    // The first status read creates the proxy, and the proxy starts the watcher.
    await controller.getStatus();

    expect(await waitForPhase(controller, "connected")).toBe("connected");
    expect(urls.some((url) => url.includes("binding_id=4242"))).toBe(true);
  });

  it("exposes the server's aggregate device counts and refreshes them while connected", async () => {
    const dir = dataDir();
    const urls: string[] = [];
    const counts = { consumer: 1, online: 1 };
    const controller = createWebuiRemoteControl({
      host: {
        apiHost: { close: async () => {} },
        cliService: {
          watchEvents: async function* watchEvents() {
            await new Promise<void>(() => {});
          },
        } as never,
        dataDir: dir,
        getAuthCredential: async () => ({
          accessToken: "lease-token",
          realUserID: "42",
        }),
      } as never,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      wsFactory: socketFactory(urls),
      bindingWatchIntervalMs: 20,
      fetchImpl: (async (input: string | URL) => {
        if (String(input).includes("/desktop/bindings")) {
          return jsonResponse({
            binding: {
              state: "bound",
              binding_id: 4242,
              ticket: "ticket-1",
              endpoint: "wss://gateway.example.invalid/remote-control/v1/connect",
              consumer_count: counts.consumer,
              online_consumer_count: counts.online,
            },
          });
        }
        return jsonResponse({ binding: { state: "none" } });
      }) as unknown as typeof fetch,
    });

    await controller.getStatus();
    expect(await waitForPhase(controller, "connected")).toBe("connected");

    const deadline = Date.now() + 3000;
    let status = await controller.getStatus();
    while (Date.now() < deadline && status.consumerCount !== 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = await controller.getStatus();
    }
    expect(status.consumerCount).toBe(1);
    expect(status.onlineConsumerCount).toBe(1);

    counts.consumer = 2;
    counts.online = 2;
    const nextDeadline = Date.now() + 3000;
    while (Date.now() < nextDeadline && status.consumerCount !== 2) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = await controller.getStatus();
    }
    expect(status.consumerCount).toBe(2);
    expect(status.onlineConsumerCount).toBe(2);
    // Refreshing counts must not tear down the live socket.
    expect(urls.filter((url) => url.includes("binding_id=4242"))).toHaveLength(1);
  });

  it("keeps an already-bound producer connected while a second device pairs", async () => {
    const dir = dataDir();
    const urls: string[] = [];
    const server = { bindingId: 4242, consumer: 1, online: 1 };
    const controller = createWebuiRemoteControl({
      host: {
        apiHost: { close: async () => {} },
        cliService: {
          watchEvents: async function* watchEvents() {
            await new Promise<void>(() => {});
          },
        } as never,
        dataDir: dir,
        getAuthCredential: async () => ({
          accessToken: "lease-token",
          realUserID: "42",
        }),
      } as never,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      wsFactory: socketFactory(urls),
      bindingWatchIntervalMs: 20,
      pollIntervalMs: 30,
      fetchImpl: (async (input: string | URL) => {
        const url = String(input);
        if (url.includes("/pairing/code")) {
          return jsonResponse({ pairing_code: "1234", expires_in_s: 300 });
        }
        if (url.includes("/desktop/bindings")) {
          return jsonResponse({
            binding: {
              state: "bound",
              binding_id: server.bindingId,
              ticket: `ticket-${server.bindingId}`,
              endpoint: "wss://gateway.example.invalid/remote-control/v1/connect",
              consumer_count: server.consumer,
              online_consumer_count: server.online,
            },
          });
        }
        return jsonResponse({ binding: { state: "none" } });
      }) as unknown as typeof fetch,
    });

    await controller.getStatus();
    expect(await waitForPhase(controller, "connected")).toBe("connected");
    const baselineDeadline = Date.now() + 3000;
    let status = await controller.getStatus();
    while (Date.now() < baselineDeadline && status.consumerCount !== 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      status = await controller.getStatus();
    }
    expect(status.consumerCount).toBe(1);

    // Adding a second device while already bound: the server answers with the
    // existing binding until the new phone confirms the code.
    const pairing = await controller.connect({ requestCode: true });
    expect(pairing.phase).toBe("pairing");
    expect(pairing.pairingCode).toBe("1234");

    await new Promise((resolve) => setTimeout(resolve, 150));
    status = await controller.getStatus();
    expect(status.phase).toBe("pairing");
    expect(status.bindingId).toBe(4242);

    // The new phone confirms: the representative binding rotates and the count grows.
    server.bindingId = 4343;
    server.consumer = 2;
    server.online = 2;
    expect(await waitForPhase(controller, "connected")).toBe("connected");
    status = await controller.getStatus();
    expect(status.bindingId).toBe(4343);
    expect(status.consumerCount).toBe(2);
    expect(status.onlineConsumerCount).toBe(2);
    expect(urls.some((url) => url.includes("binding_id=4343"))).toBe(true);
  });

  it("reconnects at startup from the persisted binding without a browser status read", async () => {
    const dir = dataDir();
    const stateDir = path.join(dir, "remote-control");
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(
      path.join(stateDir, "state.json"),
      JSON.stringify({
        desktop_device_id: "11111111-2222-3333-4444-555555555555",
        binding_id: 4242,
        bound_user_id: "42",
        producer_type: "desktop",
      }),
      "utf8",
    );
    const urls: string[] = [];
    const requests: string[] = [];
    const controller = createWebuiRemoteControl({
      host: {
        apiHost: { close: async () => {} },
        cliService: {
          watchEvents: async function* watchEvents() {
            await new Promise<void>(() => {});
          },
        } as never,
        dataDir: dir,
        getAuthCredential: async () => ({
          accessToken: "lease-token",
          realUserID: "42",
        }),
      } as never,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      wsFactory: socketFactory(urls),
      // Long enough that only the immediate resume lookup can connect in this test.
      bindingWatchIntervalMs: 10_000,
      fetchImpl: (async (input: string | URL) => {
        requests.push(String(input));
        if (String(input).includes("/desktop/bindings")) {
          return jsonResponse({
            binding: {
              state: "bound",
              binding_id: 4242,
              ticket: "ticket-1",
              endpoint: "wss://gateway.example.invalid/remote-control/v1/connect",
            },
          });
        }
        return jsonResponse({ binding: { state: "none" } });
      }) as unknown as typeof fetch,
    });

    // No getStatus()/watchStatus() call: the service resumes on its own.
    controller.resume();

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !urls.some((url) => url.includes("binding_id=4242"))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(urls.some((url) => url.includes("binding_id=4242"))).toBe(true);
    expect(requests.some((url) => url.includes("/desktop/bindings"))).toBe(true);
    expect((await controller.getStatus()).phase).toBe("connected");
  });

  it("leaves a host that never bound alone at startup", async () => {
    const dir = dataDir();
    const requests: string[] = [];
    const controller = createWebuiRemoteControl({
      host: {
        apiHost: { close: async () => {} },
        cliService: {
          watchEvents: async function* watchEvents() {
            await new Promise<void>(() => {});
          },
        } as never,
        dataDir: dir,
        getAuthCredential: async () => ({
          accessToken: "lease-token",
          realUserID: "42",
        }),
      } as never,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      bindingWatchIntervalMs: 20,
      fetchImpl: (async (input: string | URL) => {
        requests.push(String(input));
        return jsonResponse({ binding: { state: "none" } });
      }) as unknown as typeof fetch,
    });

    controller.resume();
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(requests).toHaveLength(0);
    expect(existsSync(path.join(dir, "remote-control", "state.json"))).toBe(false);
  });

  it("follows the binding when the phone pairs again", async () => {
    const dir = dataDir();
    const urls: string[] = [];
    let bindingId = 4242;
    const controller = createWebuiRemoteControl({
      host: {
        apiHost: { close: async () => {} },
        cliService: {
          watchEvents: async function* watchEvents() {
            await new Promise<void>(() => {});
          },
        } as never,
        dataDir: dir,
        getAuthCredential: async () => ({
          accessToken: "lease-token",
          realUserID: "42",
        }),
      } as never,
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      wsFactory: socketFactory(urls),
      bindingWatchIntervalMs: 20,
      fetchImpl: (async (input: string | URL) => {
        if (String(input).includes("/desktop/bindings")) {
          return jsonResponse({
            binding: {
              state: "bound",
              binding_id: bindingId,
              ticket: `ticket-${bindingId}`,
              endpoint: "wss://gateway.example.invalid/remote-control/v1/connect",
            },
          });
        }
        return jsonResponse({ binding: { state: "none" } });
      }) as unknown as typeof fetch,
    });

    await controller.getStatus();
    expect(await waitForPhase(controller, "connected")).toBe("connected");

    // The phone pairs again: the server hands out a new binding.
    bindingId = 4343;

    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !urls.some((url) => url.includes("binding_id=4343"))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(urls.some((url) => url.includes("binding_id=4343"))).toBe(true);
  });
});
