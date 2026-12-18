// Real WebUI runtime assembly -> real local-runtime-v2 host, with two
// synthetic official accounts. The only outside dependency replaced is the
// network: OAuth device authorization, identity/profile reads and model calls
// are answered by a loopback HTTP receiver and a fetch stub that never contacts
// a real host. Credential files are written by the real OAuth core into a
// temporary data directory.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createMCodeAuthManager } from "@mavis/oauth-core";

import type { WebuiStreamResult } from "../../src/shared/contracts/stream.js";
import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

interface ReceiverRequest {
  readonly url: string;
  readonly authorization?: string;
  readonly body: string;
}

interface Receiver {
  readonly url: string;
  readonly requests: ReceiverRequest[];
  /** Holds any model response whose request body contains `marker` until released. */
  hold(marker: string): void;
  release(marker: string): void;
  close(): Promise<void>;
}

async function startReceiver(): Promise<Receiver> {
  const requests: ReceiverRequest[] = [];
  const holds = new Map<string, { readonly promise: Promise<void>; readonly release: () => void }>();
  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    request.on("end", () => {
      void (async () => {
      const url = request.url ?? "";
      const authorization =
        typeof request.headers.authorization === "string"
          ? request.headers.authorization
          : undefined;
      if (url.includes("/content")) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ pass: true, safe: true, action: 1, errorCode: 0 }));
        return;
      }
      requests.push({ url, ...(authorization ? { authorization } : {}), body });
      const held = [...holds.entries()].find(([marker]) => body.includes(marker));
      if (held) await held[1].promise;
      const anthropic = request.headers["x-stub-format"] === "anthropic" || url.endsWith("/messages");
      response.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      if (anthropic) {
        const event = (name: string, payload: Record<string, unknown>) =>
          `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`;
        response.write(
          event("message_start", {
            type: "message_start",
            message: {
              id: "msg_stub",
              type: "message",
              role: "assistant",
              model: "MiniMax-M3",
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 10, output_tokens: 1 },
            },
          }),
        );
        response.write(
          event("content_block_start", {
            type: "content_block_start",
            index: 0,
            content_block: { type: "text", text: "" },
          }),
        );
        response.write(
          event("content_block_delta", {
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "stub answer" },
          }),
        );
        response.write(event("content_block_stop", { type: "content_block_stop", index: 0 }));
        response.write(
          event("message_delta", {
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 2 },
          }),
        );
        response.write(event("message_stop", { type: "message_stop" }));
        response.end();
        return;
      }
      const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-stub",
          object: "chat.completion.chunk",
          created: 1,
          model: "MiniMax-M3",
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;
      response.write(frame({ role: "assistant", content: "stub answer" }, null));
      response.write(frame({}, "stop"));
      response.write("data: [DONE]\n\n");
      response.end();
      })().catch((error: unknown) => {
        response.destroy(error instanceof Error ? error : new Error(String(error)));
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    hold: (marker) => {
      if (holds.has(marker)) throw new Error(`receiver already holds ${marker}`);
      let release!: () => void;
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      holds.set(marker, { promise, release });
    },
    release: (marker) => {
      const held = holds.get(marker);
      if (!held) throw new Error(`receiver is not holding ${marker}`);
      holds.delete(marker);
      held.release();
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface SyntheticIdentity {
  readonly realUserID: string;
  readonly userName: string;
  readonly email: string;
  readonly avatarUrl: string;
}

const IDENTITY_A: SyntheticIdentity = {
  realUserID: "uid-synthetic-a",
  userName: "Alice Synthetic",
  email: "alice@example.test",
  avatarUrl: "https://avatar.example.test/alice.png",
};
const IDENTITY_B: SyntheticIdentity = {
  realUserID: "uid-synthetic-b",
  userName: "Bob Synthetic",
  email: "bob@example.test",
  avatarUrl: "https://avatar.example.test/bob.png",
};
const TOKEN_A = "synthetic-token-a-v1";
const TOKEN_B = "synthetic-token-b-v1";

function syntheticOAuthGrant(accessToken: string, refreshToken: string): Response {
  return Response.json({
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: "Bearer",
    scope: "agent.default",
    expires_in: 3_600,
  });
}

/** Seed the shared CLI login (account A) through the real OAuth core + FileStore. */
async function seedSharedLogin(dataDir: string): Promise<void> {
  const seedFetch: typeof fetch = async (input) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/oauth2/device/code") || url.endsWith("/device")) {
      return Response.json({
        user_code: "SEED-A",
        device_code: "seed-device-a",
        verification_uri: "https://auth.synthetic.test/verify",
        verification_uri_complete: "https://auth.synthetic.test/verify?code=SEED-A",
        expires_in: 300,
        interval: 1,
      });
    }
    if (url.includes("/oauth2/token") || url.endsWith("/token")) {
      return syntheticOAuthGrant(TOKEN_A, "synthetic-refresh-a-v1");
    }
    if (url.includes("/oauth2/revoke") || url.endsWith("/revoke")) {
      return new Response(null, { status: 200 });
    }
    throw new Error(`unexpected seed request: ${url}`);
  };
  const manager = createMCodeAuthManager({
    dataDir,
    buildEnv: "test",
    region: "en",
    fetchImpl: seedFetch,
    endpoints: {
      deviceAuthorizationEndpoint: "https://auth.synthetic.test/oauth2/device/code",
      tokenEndpoint: "https://auth.synthetic.test/oauth2/token",
      revocationEndpoint: "https://auth.synthetic.test/oauth2/revoke",
    },
  });
  let prompt = false;
  const result = await manager.login({
    onDeviceAuthorization: () => {
      prompt = true;
    },
  });
  expect(prompt).toBe(true);
  expect(result.status).toBe("authenticated");
}

function identityForToken(token: string): SyntheticIdentity | undefined {
  if (token === TOKEN_A || token === "synthetic-token-a-v2") return IDENTITY_A;
  if (token === TOKEN_B || token === "synthetic-token-b-v2") return IDENTITY_B;
  return undefined;
}

/**
 * Global fetch stub for the WebUI auth/quota clients. Only loopback requests
 * (the controlled receiver) are passed to the real fetch; anything else is
 * answered locally, so a wrong URL fails closed instead of reaching the network.
 */
function installSyntheticNetwork(receiverUrl: string): void {
  const realFetch = globalThis.fetch.bind(globalThis);
  let issued = 0;
  const syntheticFetch: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(input, init);
    const url = request.url;
    const parsed = new URL(url);
    if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
      return realFetch(request);
    }
    if (url.includes("/oauth2/device/code") || url.endsWith("/device")) {
      issued += 1;
      return Response.json({
        user_code: `ADD-${issued}`,
        device_code: `add-device-${issued}`,
        verification_uri: "https://auth.synthetic.test/verify",
        verification_uri_complete: `https://auth.synthetic.test/verify?code=ADD-${issued}`,
        expires_in: 300,
        interval: 1,
      });
    }
    if (url.includes("/oauth2/token") || url.endsWith("/token")) {
      const body = await request.text();
      const grantType = new URLSearchParams(body).get("grant_type");
      if (grantType === "refresh_token") {
        return syntheticOAuthGrant("synthetic-token-b-v2", "synthetic-refresh-b-v2");
      }
      return syntheticOAuthGrant(TOKEN_B, "synthetic-refresh-b-v1");
    }
    if (url.includes("/oauth2/revoke") || url.endsWith("/revoke")) {
      return new Response(null, { status: 200 });
    }
    if (url.includes("/content")) {
      return Response.json({ pass: true, safe: true, action: 1, errorCode: 0 });
    }
    const authorization = request.headers.get("authorization") ?? "";
    const token = authorization.replace(/^Bearer\s+/iu, "");
    if (url.includes("/v1/api/user/info")) {
      const identity = identityForToken(token);
      if (!identity) return Response.json({ base_resp: { status_code: 1004 } }, { status: 401 });
      return Response.json({
        base_resp: { status_code: 0 },
        data: {
          userInfo: {
            realUserID: identity.realUserID,
            user_name: identity.userName,
            email: identity.email,
          },
        },
      });
    }
    if (url.includes("/matrix/api/v1/user/profile")) {
      const identity = identityForToken(token);
      if (!identity) return Response.json({ statusInfo: { code: 401 } }, { status: 401 });
      return Response.json({
        statusInfo: { code: 0 },
        data: { user_name: identity.userName, avatar_url: identity.avatarUrl },
      });
    }
    // Official model call: the controlled loopback receiver is the only place
    // an actual model request may go.
    if (
      url.includes("/chat/completions") ||
      url.includes("/messages") ||
      url.includes("/llm/")
    ) {
      const body = await request.text();
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (authorization) headers.authorization = authorization;
      if (url.endsWith("/messages")) headers["x-stub-format"] = "anthropic";
      return realFetch(receiverUrl, { method: "POST", headers, body });
    }
    // Unrecognized official metadata endpoints fail closed with an empty
    // successful envelope; no real network request is made.
    if (url.includes("account-test") || url.includes("matrix-overseas-test") || parsed.protocol === "https:") {
      return Response.json({
        errorCode: 0,
        action: 1,
        statusInfo: { code: 0 },
        base_resp: { status_code: 0 },
        data: {},
      });
    }
    return Response.json({ errorCode: 0, action: 1 });
  };
  vi.stubGlobal("fetch", syntheticFetch);
}

const cleanupFns: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  for (const cleanup of cleanupFns.splice(0).reverse()) await cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const previousEnv = {
  dataDir: process.env.MINIMAX_DATA_DIR,
  region: process.env.MAVIS_REGION,
  buildEnv: process.env.MAVIS_BUILD_ENV,
  // configureWebuiRuntimeEnvironment sets this managed flag; leaving it set
  // makes the next test's config warm-up rewrite the managed preset base URL.
  managed: process.env.__MAVIS_RUNTIME_MANAGED,
};

afterEach(() => {
  if (previousEnv.dataDir === undefined) delete process.env.MINIMAX_DATA_DIR;
  else process.env.MINIMAX_DATA_DIR = previousEnv.dataDir;
  if (previousEnv.region === undefined) delete process.env.MAVIS_REGION;
  else process.env.MAVIS_REGION = previousEnv.region;
  if (previousEnv.buildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = previousEnv.buildEnv;
  if (previousEnv.managed === undefined) delete process.env.__MAVIS_RUNTIME_MANAGED;
  else process.env.__MAVIS_RUNTIME_MANAGED = previousEnv.managed;
});

function configYaml(): string {
  return [
    "defaultModel: minimax/MiniMax-M3",
    "contentReview:",
    "  testBaseURL: https://review.synthetic.test",
    "provider:",
    "  minimax:",
    "    name: MiniMax",
    "    api: openai-completions",
    "    options:",
    "      authMode: managed-login",
    "      baseURL: https://agent.minimax.io/mavis/api/v1/llm/v1",
    "      apiKey: placeholder",
    "    models:",
    "      MiniMax-M3:",
    "        reasoning: true",
    "        thinking_config:",
    "          mode: switchable",
    "          default_value: 'true'",
    "        limit:",
    "          context: 100000",
    "          output: 4096",
    "        modalities:",
    "          input: [text]",
    "          output: [text]",
    "      MiniMax-M3.1:",
    "        reasoning: true",
    "        thinking_config:",
    "          mode: switchable",
    "          default_value: 'true'",
    "        limit:",
    "          context: 100000",
    "          output: 4096",
    "        modalities:",
    "          input: [text]",
    "          output: [text]",
    "",
  ].join("\n");
}

interface Booted {
  readonly host: Awaited<ReturnType<typeof import("../../src/runtime/assembly.js")["createWebuiRuntimeHost"]>>;
  readonly receiver: Receiver;
}

async function boot(version: string): Promise<Booted> {
  const receiver = await startReceiver();
  cleanupFns.push(() => receiver.close());
  const dataDir = await mkdtemp(join(tmpdir(), "webui-real-multi-account-"));
  await mkdir(join(dataDir, "workspace"), { recursive: true });
  await writeFile(join(dataDir, "config.yaml"), configYaml(), { mode: 0o600 });
  process.env.MINIMAX_DATA_DIR = dataDir;
  process.env.MAVIS_REGION = "en";
  process.env.MAVIS_BUILD_ENV = "test";
  await seedSharedLogin(dataDir);
  installSyntheticNetwork(receiver.url);
  const configModule = await import("@mavis/config");
  configModule.resetConfig();
  // Warm the config cache with the isolated scope/config file before the
  // runtime host imports and caches its own default provider graph.
  configModule.getConfig();
  const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
  const host = await createWebuiRuntimeHost({
    dataDir,
    appVersion: version,
    mcodeTools: {
      prepare: async () => ({
        requested: false,
        ready: false,
        category: "disabled" as const,
        ensureCommandPath: () => undefined,
        dispose: async () => undefined,
      }),
    },
  });
  cleanupFns.push(async () => {
    await host.host.apiHost.close().catch(() => undefined);
    await removeRealHostDataDir(dataDir);
    configModule.resetConfig();
  });
  return { host, receiver };
}

async function poll<T>(
  read: () => Promise<T>,
  predicate: (value: T) => boolean,
  label: string,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  while (Date.now() < deadline) {
    last = await read();
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${label}; last=${JSON.stringify(last)}`);
}

async function addBobThroughRealLogin(
  host: Booted["host"]["host"],
): Promise<{ readonly aliceRef: string; readonly bobRef: string; readonly revision: number }> {
  const begin = await host.beginAccountLogin!({ intent: "add" });
  expect(begin.state).not.toBe("error");
  if (begin.state === "pending") {
    const settled = await poll(
      () => host.getAccountLoginStatus!({ attemptId: begin.attemptId }),
      (view) => view.state !== "pending",
      "Bob login settlement",
    );
    expect(settled).toMatchObject({ state: "authenticated" });
  } else {
    // The synthetic token endpoint can finish before the first poll.
    expect(begin).toMatchObject({ state: "authenticated" });
  }
  const snapshot = await poll(
    () => host.listAccounts!(),
    (value) => value.accounts.length === 2,
    "two accounts in directory",
  );
  const alice = snapshot.accounts.find((entry) => entry.displayName === IDENTITY_A.userName);
  const bob = snapshot.accounts.find((entry) => entry.displayName === IDENTITY_B.userName);
  if (!alice || !bob) throw new Error("synthetic accounts were not named as expected");
  return { aliceRef: alice.accountRef, bobRef: bob.accountRef, revision: snapshot.revision };
}

async function drainSend(result: WebuiStreamResult): Promise<void> {
  if (!result.ok) {
    throw new Error(`sendMessage failed: ${result.status} ${JSON.stringify(result.body)}`);
  }
  for await (const _frame of result.source) {
    // The real turn runs through the loopback model receiver.
  }
}

function receiverRequestsFor(receiver: Receiver, marker: string): ReceiverRequest[] {
  return receiver.requests.filter((request) => request.body.includes(marker));
}

/** Only the actual turn request; title/prompt-suggestion calls on the same session are separate. */
function mainTurnRequestsFor(receiver: Receiver, marker: string): ReceiverRequest[] {
  return receiver.requests.filter(
    (request) =>
      request.body.includes(marker) && request.body.includes("<deferred-tool-catalog>"),
  );
}

describe("WebUI runtime assembly with two synthetic accounts through V2", () => {
  it(
    "lists both accounts and official same-name models, then binds a pinned B selection on first send and session select",
    async () => {
      const { host, receiver } = await boot("real-multi-account-routing");
      try {
        const events: unknown[] = [];
        const controller = new AbortController();
        const reader = (async () => {
          try {
            for await (const event of host.harnessPort.watchEvents(controller.signal)) {
              if (event.type === "accounts.changed") events.push(event);
            }
          } catch {
            // aborted at end
          }
        })();

        // Shared CLI login A is adopted; B is added through the real device login.
        const initial = await host.host.listAccounts!();
        expect(initial.accounts).toHaveLength(1);
        expect(initial.accounts[0]).toMatchObject({
          displayName: IDENTITY_A.userName,
          avatarUrl: IDENTITY_A.avatarUrl,
          status: "ready",
        });
        const { aliceRef, bobRef, revision } = await addBobThroughRealLogin(host.host);
        const two = await host.host.listAccounts!();
        expect(two.accounts.map((entry) => entry.displayName).sort()).toEqual([
          IDENTITY_A.userName,
          IDENTITY_B.userName,
        ]);
        expect(two.activeRef).toBe(bobRef);

        // Switch active to A; pinned B rows stay selectable next to follow-active.
        const afterSwitch = await host.host.switchAccount!({
          accountRef: aliceRef,
          expectedRevision: revision,
        });
        expect(afterSwitch.activeRef).toBe(aliceRef);
        expect((await host.harnessPort.listModels!()).length).toBeGreaterThan(0);
        const models = await host.harnessPort.listModels!();
        const official = models.filter(
          (row) => row.providerId === "minimax" && row.modelId === "MiniMax-M3",
        );
        expect(official.map((row) => row.modelSource)).toEqual([
          { kind: "follow-active" },
          { kind: "pinned", accountRef: aliceRef },
          { kind: "pinned", accountRef: bobRef },
        ]);
        const bobRow = official.find(
          (row) =>
            row.modelSource?.kind === "pinned" &&
            row.modelSource.accountRef === bobRef,
        );
        expect(bobRow).toMatchObject({
          accountLabel: IDENTITY_B.userName,
          resolvedAccountRef: bobRef,
          availability: "candidate",
        });
        // No per-account entitlement API exists: a ready account row is a catalog
        // candidate, not a confirmed permission claim.
        expect(bobRow?.available).toBeUndefined();

        // A pinned selection without a session cannot write a global default.
        await expect(
          host.harnessPort.selectModel!({
            providerId: "minimax",
            modelId: "MiniMax-M3",
            modelSource: { kind: "pinned", accountRef: bobRef },
            expectedAccountRevision: afterSwitch.revision,
          }),
        ).rejects.toMatchObject({ code: "MODEL_SOURCE_UNAVAILABLE" });

        // First-send draft: create the session with pinned B, then send without
        // restating the model; the accepted route must use B's token while A is
        // the active account.
        const created = await host.harnessPort.createSession!({
          name: "mavis",
          model: {
            providerId: "minimax",
            modelId: "MiniMax-M3",
            modelSource: { kind: "pinned", accountRef: bobRef },
            expectedAccountRevision: afterSwitch.revision,
          },
        });
        expect(created.sessionId).toBeTypeOf("string");
        if (!created.sessionId) throw new Error("session not created");
        const createdView = created as {
          readonly session?: { readonly model?: { readonly modelSource?: unknown } };
        };
        expect(createdView.session?.model?.modelSource).toEqual({
          kind: "pinned",
          accountRef: bobRef,
        });

        await drainSend(
          await host.harnessPort.sendMessage!({
            id: created.sessionId,
            content: "prompt-first-draft-pinned-b",
          }),
        );
        const firstRequest = await poll(
          async () => receiverRequestsFor(receiver, "prompt-first-draft-pinned-b")[0],
          (value) => value !== undefined,
          "first pinned-B model request",
        );
        expect(firstRequest.authorization).toBe(`Bearer ${TOKEN_B}`);
        expect(
          receiverRequestsFor(receiver, "prompt-first-draft-pinned-b").some(
            (request) => request.authorization === `Bearer ${TOKEN_A}`,
          ),
        ).toBe(false);

        // Session select: start a follow-active session, select pinned B with the
        // directory revision, switch the active account to B, then send. The
        // persisted pinned source still decides the token.
        const follow = await host.harnessPort.createSession!({
          name: "mavis",
          model: {
            providerId: "minimax",
            modelId: "MiniMax-M3",
            modelSource: { kind: "follow-active" },
            expectedAccountRevision: afterSwitch.revision,
          },
        });
        const followId = follow.sessionId;
        if (!followId) throw new Error("follow session not created");
        const selected = await host.harnessPort.selectModel!({
          sessionId: followId,
          providerId: "minimax",
          modelId: "MiniMax-M3",
          modelSource: { kind: "pinned", accountRef: bobRef },
          expectedAccountRevision: afterSwitch.revision,
        });
        expect(selected).toEqual({ success: true });
        const selectedSnapshot = await host.host.listAccounts!();
        await host.host.switchAccount!({
          accountRef: bobRef,
          expectedRevision: selectedSnapshot.revision,
        });
        await drainSend(
          await host.harnessPort.sendMessage!({
            id: followId,
            content: "prompt-session-selected-pinned-b",
          }),
        );
        const selectedRequest = await poll(
          async () => receiverRequestsFor(receiver, "prompt-session-selected-pinned-b")[0],
          (value) => value !== undefined,
          "session-selected pinned-B model request",
        );
        expect(selectedRequest.authorization).toBe(`Bearer ${TOKEN_B}`);

        expect(events.length).toBeGreaterThan(0);
        expect(events[0]).toMatchObject({
          type: "accounts.changed",
          source: "webui-accounts",
          payload: { scope: { region: "en", buildEnv: "test" } },
        });
        controller.abort();
        await reader;
      } finally {
        // cleanupFns closes the host and receiver
      }
    },
    120_000,
  );

  it(
    "queues a pinned-B message through the WebUI adapter and keeps the accepted binding",
    async () => {
      const { host, receiver } = await boot("real-multi-account-queue");
      const { aliceRef, bobRef, revision } = await addBobThroughRealLogin(host.host);
      // Session explicitly pinned to B; active account is A.
      await host.host.switchAccount!({ accountRef: aliceRef, expectedRevision: revision });
      const snapshot = await host.host.listAccounts!();
      const session = await host.harnessPort.createSession!({
        name: "mavis",
        model: {
          providerId: "minimax",
          modelId: "MiniMax-M3",
          modelSource: { kind: "pinned", accountRef: bobRef },
          expectedAccountRevision: snapshot.revision,
        },
      });
      const sessionId = session.sessionId;
      if (!sessionId) throw new Error("queue session not created");
      const enqueued = await host.harnessPort.enqueueMessage!({
        id: sessionId,
        content: "prompt-queued-pinned-b",
        model: {
          providerId: "minimax",
          modelId: "MiniMax-M3",
          modelSource: { kind: "pinned", accountRef: bobRef },
          expectedAccountRevision: snapshot.revision,
        },
      });
      expect(enqueued.status).toBe("queued");
      const request = await poll(
        async () => receiverRequestsFor(receiver, "prompt-queued-pinned-b")[0],
        (value) => value !== undefined,
        "queued pinned-B model request",
        20_000,
      );
      expect(request.authorization).toBe(`Bearer ${TOKEN_B}`);
      const persisted = (
        await host.harnessPort.getSession!({ id: sessionId })
      ) as { readonly session?: { readonly model?: { readonly modelSource?: unknown } } };
      expect(persisted.session?.model?.modelSource).toEqual({
        kind: "pinned",
        accountRef: bobRef,
      });
      expect(
        receiverRequestsFor(receiver, "prompt-queued-pinned-b").some(
          (entry) => entry.authorization === `Bearer ${TOKEN_A}`,
        ),
      ).toBe(false);
    },
    120_000,
  );

  // Regression for the accepted per-message binding crossing the harness
  // canonical snapshot on a follow-active session for both direct send and queue.
  it(
    "binds an explicit per-message pinned B on both send and queue",
    async () => {
      const { host, receiver } = await boot("real-multi-account-explicit-b");
      const { aliceRef, bobRef, revision } = await addBobThroughRealLogin(host.host);
      await host.host.switchAccount!({ accountRef: aliceRef, expectedRevision: revision });
      const before = await host.host.listAccounts!();
      const session = await host.harnessPort.createSession!({
        name: "mavis",
        model: {
          providerId: "minimax",
          modelId: "MiniMax-M3",
          modelSource: { kind: "follow-active" },
          expectedAccountRevision: before.revision,
        },
      });
      const sessionId = session.sessionId;
      if (!sessionId) throw new Error("session not created");
      const model = {
        providerId: "minimax",
        modelId: "MiniMax-M3",
        modelSource: { kind: "pinned" as const, accountRef: bobRef },
        expectedAccountRevision: before.revision,
      };
      await drainSend(
        await host.harnessPort.sendMessage!({
          id: sessionId,
          content: "prompt-explicit-send-pinned-b",
          model,
        }),
      );
      const sendRequests = mainTurnRequestsFor(receiver, "prompt-explicit-send-pinned-b");
      expect(sendRequests.length).toBeGreaterThan(0);
      expect(sendRequests.every((entry) => entry.authorization === `Bearer ${TOKEN_B}`)).toBe(true);
      const enqueued = await host.harnessPort.enqueueMessage!({
        id: sessionId,
        content: "prompt-explicit-queue-pinned-b",
        model,
      });
      expect(enqueued.status).toBe("queued");
      const queueRequest = await poll(
        async () => mainTurnRequestsFor(receiver, "prompt-explicit-queue-pinned-b")[0],
        (value) => value !== undefined,
        "explicit queued pinned-B model request",
        8_000,
      );
      expect(queueRequest.authorization).toBe(`Bearer ${TOKEN_B}`);
    },
    120_000,
  );

  it(
    "keeps an explicit pinned-B queued message on B when the active account switches before dispatch",
    async () => {
      const { host, receiver } = await boot("real-multi-account-queue-switch");
      const { aliceRef, bobRef } = await addBobThroughRealLogin(host.host);
      // addBob leaves B active. A follow-active session created now accepts a
      // held first turn on B while the queued message declares explicit pinned B.
      const beforeCreate = await host.host.listAccounts!();
      expect(beforeCreate.activeRef).toBe(bobRef);
      const session = await host.harnessPort.createSession!({
        name: "mavis",
        model: {
          providerId: "minimax",
          modelId: "MiniMax-M3",
          modelSource: { kind: "follow-active" },
          expectedAccountRevision: beforeCreate.revision,
        },
      });
      const sessionId = session.sessionId;
      if (!sessionId) throw new Error("session not created");
      receiver.hold("prompt-hold-before-queue-switch");
      const heldStream = await host.harnessPort.sendMessage!({
        id: sessionId,
        content: "prompt-hold-before-queue-switch",
      });
      const heldDone = drainSend(heldStream);
      await poll(
        async () => mainTurnRequestsFor(receiver, "prompt-hold-before-queue-switch")[0],
        (value) => value !== undefined,
        "held follow-active turn",
      );
      // The first turn occupies the session so the next message remains queued.
      const queued = await host.harnessPort.enqueueMessage!({
        id: sessionId,
        content: "prompt-queued-explicit-pinned-b-after-switch",
        model: {
          providerId: "minimax",
          modelId: "MiniMax-M3",
          modelSource: { kind: "pinned", accountRef: bobRef },
          expectedAccountRevision: beforeCreate.revision,
        },
      });
      expect(queued.status).toBe("queued");
      const queueView = await host.harnessPort.listQueueMessages!({ id: sessionId });
      const queuedItem = queueView.items?.find(
        (item) => item.content === "prompt-queued-explicit-pinned-b-after-switch",
      );
      expect(queuedItem).toBeDefined();
      expect(queuedItem?.modelInfo).toMatchObject({
        modelSource: { kind: "pinned", accountRef: bobRef },
        resolvedAccountRef: bobRef,
      });
      // Switch active account B -> A while the held turn runs and the explicit
      // pinned-B message waits in the queue.
      const switched = await host.host.switchAccount!({
        accountRef: aliceRef,
        expectedRevision: (await host.host.listAccounts!()).revision,
      });
      expect(switched.activeRef).toBe(aliceRef);
      receiver.release("prompt-hold-before-queue-switch");
      await heldDone;
      const queuedRequest = await poll(
        async () =>
          mainTurnRequestsFor(receiver, "prompt-queued-explicit-pinned-b-after-switch")[0],
        (value) => value !== undefined,
        "queued pinned-B request after active account switch",
        20_000,
      );
      expect(queuedRequest.authorization).toBe(`Bearer ${TOKEN_B}`);
      expect(
        mainTurnRequestsFor(receiver, "prompt-queued-explicit-pinned-b-after-switch").some(
          (entry) => entry.authorization === `Bearer ${TOKEN_A}`,
        ),
      ).toBe(false);
      // The held follow-active turn was accepted while B was active; the later
      // switch does not redirect its in-flight request either.
      expect(
        mainTurnRequestsFor(receiver, "prompt-hold-before-queue-switch").every(
          (entry) => entry.authorization === `Bearer ${TOKEN_B}`,
        ),
      ).toBe(true);
    },
    120_000,
  );

  it(
    "creates and edits a scheduled task through the WebUI cron adapter and executes it on the fixed account",
    async () => {
      const { host, receiver } = await boot("real-multi-account-cron");
      const { aliceRef, bobRef, revision } = await addBobThroughRealLogin(host.host);
      // Active A when the task is created; follow-active must pin A at write time.
      await host.host.switchAccount!({ accountRef: aliceRef, expectedRevision: revision });
      const beforeCreate = await host.host.listAccounts!();
      const created = await host.harnessPort.createCronTask!({
        name: "synthetic multi-account cron",
        agentName: "mavis",
        schedule: { kind: "recurring", expression: "0 0 1 1 *" },
        prompt: "prompt-cron-pinned-a",
        sessionTarget: { mode: "new" },
        model: "minimax/MiniMax-M3",
        modelSource: { kind: "follow-active" },
        expectedAccountRevision: beforeCreate.revision,
      });
      expect(created.modelSource).toEqual({ kind: "pinned", accountRef: aliceRef });

      // Switch the active account to B; editing only the prompt preserves A.
      const switched = await host.host.switchAccount!({
        accountRef: bobRef,
        expectedRevision: beforeCreate.revision,
      });
      const edited = await host.harnessPort.updateCronTask!({
        cronId: created.cronId,
        prompt: "prompt-cron-pinned-a-edited",
        expectedAccountRevision: switched.revision,
      });
      expect(edited.modelSource).toEqual({ kind: "pinned", accountRef: aliceRef });

      // Stale write-time revision reaches the caller as the V2 domain error.
      await expect(
        host.harnessPort.updateCronTask!({
          cronId: created.cronId,
          prompt: "prompt-cron-stale",
          expectedAccountRevision: switched.revision - 1,
        }),
      ).rejects.toMatchObject({
        code: "ACTIVE_ACCOUNT_CHANGED",
      });

      const run = await host.harnessPort.runCronTaskNow!({ cronId: created.cronId });
      expect(run.cronId).toBe(created.cronId);
      const request = await poll(
        async () => receiverRequestsFor(receiver, "prompt-cron-pinned-a-edited")[0],
        (value) => value !== undefined,
        "cron pinned-A model request",
        20_000,
      );
      expect(request.authorization).toBe(`Bearer ${TOKEN_A}`);
      expect(
        receiverRequestsFor(receiver, "prompt-cron-pinned-a-edited").some(
          (entry) => entry.authorization === `Bearer ${TOKEN_B}`,
        ),
      ).toBe(false);

      const listed = await host.harnessPort.listCronTasks!({});
      expect(listed.items.find((item) => item.cronId === created.cronId)?.modelSource).toEqual({
        kind: "pinned",
        accountRef: aliceRef,
      });

      // Explicit pinned B is recorded as-is and executes on B even though A is
      // active again.
      const backToA = await host.host.switchAccount!({
        accountRef: aliceRef,
        expectedRevision: (await host.host.listAccounts!()).revision,
      });
      expect(backToA.activeRef).toBe(aliceRef);
      const pinnedB = await host.harnessPort.createCronTask!({
        name: "pinned-B cron",
        agentName: "mavis",
        schedule: { kind: "recurring", expression: "0 0 1 1 *" },
        prompt: "prompt-cron-pinned-b",
        sessionTarget: { mode: "new" },
        model: "minimax/MiniMax-M3",
        modelSource: { kind: "pinned", accountRef: bobRef },
      });
      expect(pinnedB.modelSource).toEqual({ kind: "pinned", accountRef: bobRef });
      await host.harnessPort.runCronTaskNow!({ cronId: pinnedB.cronId });
      const pinnedBRequest = await poll(
        async () => receiverRequestsFor(receiver, "prompt-cron-pinned-b")[0],
        (value) => value !== undefined,
        "cron pinned-B model request",
        20_000,
      );
      expect(pinnedBRequest.authorization).toBe(`Bearer ${TOKEN_B}`);
    },
    120_000,
  );
});
