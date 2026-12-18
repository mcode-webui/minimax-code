// Multi-account directory: isolated credential slots, stable references,
// switching, re-authorization, sign-out, restart recovery, 401 isolation and
// the ManagedAccountsPort the runtime host consumes. All network endpoints are
// a deterministic synthetic fetch; no real account or credential is used.

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  createAuthNamespace,
  type AuthStatusSnapshot,
  type DeviceAuthorizationPrompt,
  type LogoutResult,
} from "@mavis/oauth-core";
import { ManagedAccountsPortError } from "@mavis/local-runtime-v2/process-local";

import {
  beginAccountLoginOperation,
  cancelAccountLoginOperation,
  claimSigninOperation,
  getAccountLoginStatusOperation,
  getUsageQuotaOperation,
  listAccountsOperation,
  signOutOperation,
  switchAccountOperation,
} from "../../src/server/operation/account.js";
import { createSessionOperation } from "../../src/server/operation/session.js";
import {
  enqueueMessageOperation,
  sendMessageOperation,
} from "../../src/server/operation/interaction.js";
import { selectModelOperation } from "../../src/server/operation/queue.js";
import { dispatchWebuiFrame } from "../../src/server/operation/operation-dispatch.js";
import { createWebuiRuntimeHost } from "../../src/runtime/assembly.js";
import type {
  WebuiOperation,
  WebuiOperationHandler,
  WebuiOperationRegistryEntry,
} from "../../src/server/operation/operation-contract.js";

import {
  WebuiAccountError,
  type WebuiAccountCoreFactoryInput,
  type WebuiAccountOAuthCore,
} from "../../src/runtime/account-directory.js";
import {
  createWebuiAuthSession,
  type WebuiAuthSession,
  type WebuiAuthSessionOptions,
} from "../../src/runtime/auth-session.js";
import type { WebuiRuntimeEvent } from "../../src/shared/contracts/stream.js";
import type { WebuiAccountLoginView } from "../../src/shared/contracts/account.js";
import type { WebuiServerFrame } from "../../src/shared/envelope.js";

interface FakeIdentity {
  readonly realUserID: string;
  readonly userName: string;
  readonly avatarUrl?: string;
  readonly token: string;
}

interface FakeCredential {
  readonly accessToken: string;
  readonly loginEpoch: string;
  readonly generation: number;
  readonly expiresAtMs: number;
  readonly identity: FakeIdentity;
}

interface PendingLogin {
  readonly state: FakeSlotState;
  readonly resolve: (value: { readonly status: "authenticated"; readonly generation: number }) => void;
  readonly reject: (error: Error) => void;
}

interface FakeSlotState {
  credential?: FakeCredential;
  status: AuthStatusSnapshot["status"];
  generation: number;
  readonly listeners: Set<(status: AuthStatusSnapshot) => void>;
  readonly logoutCalls: Array<{ readonly revoke: boolean }>;
  refreshCount: number;
  loginCount: number;
  unauthorizedCalls: number;
  cancelCount: number;
  refreshInFlight?: Promise<FakeCredential>;
  revokeFails?: boolean;
  unauthorizedLogout?: boolean;
}

function authRequiredError(): Error {
  return Object.assign(new Error("AUTH_REQUIRED"), { code: "AUTH_REQUIRED" });
}

class FakeHub {
  private tokenSequence = 0;
  private epochSequence = 0;
  private readonly slots = new Map<string, FakeSlotState>();
  private readonly identities = new Map<string, FakeIdentity>();
  private readonly pending: PendingLogin[] = [];
  readonly fetchCalls: Array<{ readonly url: string; readonly token: string }> = [];

  slot(key: string): FakeSlotState {
    let state = this.slots.get(key);
    if (!state) {
      state = {
        status: "anonymous",
        generation: 0,
        listeners: new Set(),
        logoutCalls: [],
        refreshCount: 0,
        loginCount: 0,
        unauthorizedCalls: 0,
        cancelCount: 0,
      };
      this.slots.set(key, state);
    }
    return state;
  }

  seed(
    key: string,
    input: { readonly id: string; readonly name: string; readonly avatarUrl?: string },
  ): FakeCredential {
    const state = this.slot(key);
    const credential = this.issueCredential(state, input);
    state.credential = credential;
    state.status = "authenticated";
    return credential;
  }

  private issueCredential(
    state: FakeSlotState,
    input: { readonly id: string; readonly name: string; readonly avatarUrl?: string },
    loginEpoch?: string,
  ): FakeCredential {
    const token = `token-${++this.tokenSequence}`;
    const identity: FakeIdentity = {
      realUserID: input.id,
      userName: input.name,
      ...(input.avatarUrl ? { avatarUrl: input.avatarUrl } : {}),
      token,
    };
    this.identities.set(token, identity);
    state.generation += 1;
    return {
      accessToken: token,
      loginEpoch: loginEpoch ?? `epoch-${++this.epochSequence}`,
      generation: state.generation,
      expiresAtMs: Date.now() + 60 * 60 * 1_000,
      identity,
    };
  }

  identityForToken(token: string): FakeIdentity | undefined {
    return this.identities.get(token);
  }

  registerPending(entry: PendingLogin): void {
    this.pending.push(entry);
  }

  cancelPending(state: FakeSlotState): void {
    const index = this.pending.findIndex((entry) => entry.state === state);
    if (index >= 0) {
      const [entry] = this.pending.splice(index, 1);
      entry?.reject(Object.assign(new Error("cancelled"), { code: "AUTH_LOGIN_CANCELLED" }));
    }
  }

  seedForRefresh(state: FakeSlotState, current: FakeCredential): FakeCredential {
    const token = `token-${++this.tokenSequence}`;
    const identity: FakeIdentity = { ...current.identity, token };
    this.identities.set(token, identity);
    state.generation += 1;
    return {
      accessToken: token,
      loginEpoch: current.loginEpoch,
      generation: state.generation,
      expiresAtMs: Date.now() + 60 * 60 * 1_000,
      identity,
    };
  }

  rotateForUnauthorized(state: FakeSlotState, current: FakeCredential): FakeCredential {
    const token = `token-${++this.tokenSequence}`;
    const identity: FakeIdentity = { ...current.identity, token };
    this.identities.set(token, identity);
    state.generation += 1;
    return {
      accessToken: token,
      loginEpoch: current.loginEpoch,
      generation: state.generation,
      expiresAtMs: Date.now() + 60 * 60 * 1_000,
      identity,
    };
  }

  createCore = (input: WebuiAccountCoreFactoryInput): WebuiAccountOAuthCore =>
    new FakeCore(this, input.dataDir);

  pendingLoginCount(): number {
    return this.pending.length;
  }

  completeLogin(input: {
    readonly id: string;
    readonly name: string;
    readonly avatarUrl?: string;
  }): void {
    const pending = this.pending.shift();
    if (!pending) throw new Error("no pending synthetic login");
    const credential = this.issueCredential(pending.state, input);
    pending.state.credential = credential;
    pending.state.status = "authenticated";
    pending.resolve({ status: "authenticated", generation: credential.generation });
  }

  failLogin(message: string): void {
    const pending = this.pending.shift();
    if (!pending) throw new Error("no pending synthetic login");
    pending.state.status = "anonymous";
    pending.reject(new Error(message));
  }

  stateForIdentity(realUserID: string): FakeSlotState {
    for (const state of this.slots.values()) {
      if (state.credential?.identity.realUserID === realUserID) return state;
    }
    throw new Error(`no synthetic slot for ${realUserID}`);
  }

  expireIdentity(realUserID: string): void {
    const state = this.stateForIdentity(realUserID);
    if (!state.credential) throw new Error("cannot expire a signed-out slot");
    state.credential = { ...state.credential, expiresAtMs: Date.now() - 1 };
  }

  replaceSharedCredential(
    key: string,
    input: { readonly id: string; readonly name: string },
  ): FakeCredential {
    const state = this.slot(key);
    const credential = this.issueCredential(state, input);
    state.credential = credential;
    state.status = "authenticated";
    return credential;
  }

  clearSlot(key: string): void {
    const state = this.slot(key);
    state.credential = undefined;
    state.status = "anonymous";
    state.generation += 1;
  }
}

class FakeCore implements WebuiAccountOAuthCore {
  constructor(
    private readonly hub: FakeHub,
    private readonly dataDir: string,
  ) {}

  private get state(): FakeSlotState {
    return this.hub.slot(this.dataDir);
  }

  private leaseOf(credential: FakeCredential) {
    return {
      accessToken: credential.accessToken,
      loginEpoch: credential.loginEpoch,
      expiresAtMs: credential.expiresAtMs,
      generation: credential.generation,
      scopes: ["agent.default"] as const,
      audience: "agent-backend" as const,
    };
  }

  async getStatus(): Promise<AuthStatusSnapshot> {
    const state = this.state;
    return {
      status: state.status,
      generation: state.generation,
      scopes: ["agent.default"],
    };
  }

  async getAccessToken(options: {
    requiredScopes: string[];
    minValidityMs: number;
  }): Promise<{
    accessToken: string;
    loginEpoch?: string;
    expiresAtMs: number;
    generation: number;
    scopes: readonly ["agent.default"];
    audience: "agent-backend";
  }> {
    const state = this.state;
    const current = state.credential;
    if (!current || state.status !== "authenticated") throw authRequiredError();
    if (current.expiresAtMs - Date.now() > options.minValidityMs) {
      return this.leaseOf(current);
    }
    if (state.refreshInFlight) {
      return this.leaseOf(await state.refreshInFlight);
    }
    const promise = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      state.refreshCount += 1;
      const next = this.hub.seedForRefresh(state, current);
      state.credential = next;
      return next;
    })();
    state.refreshInFlight = promise;
    try {
      return this.leaseOf(await promise);
    } finally {
      if (state.refreshInFlight === promise) state.refreshInFlight = undefined;
    }
  }

  async handleUnauthorized(context: {
    generation: number;
    loginEpoch?: string;
  }): Promise<"retry" | "logout"> {
    const state = this.state;
    state.unauthorizedCalls += 1;
    const current = state.credential;
    if (!current || state.status !== "authenticated") return "logout";
    if (state.unauthorizedLogout) return "logout";
    if (context.loginEpoch !== undefined && context.loginEpoch !== current.loginEpoch) {
      throw Object.assign(new Error("AUTH_SESSION_CHANGED"), {
        code: "AUTH_SESSION_CHANGED",
      });
    }
    if (current.generation > context.generation) return "retry";
    const next = this.hub.rotateForUnauthorized(state, current);
    state.credential = next;
    return "retry";
  }

  async login(options: {
    onDeviceAuthorization?: (authorization: DeviceAuthorizationPrompt) => void;
  }): Promise<{ readonly status: "authenticated"; readonly generation: number }> {
    const state = this.state;
    state.loginCount += 1;
    options.onDeviceAuthorization?.({
      userCode: "ABCD-1234",
      verificationUri: "https://auth.example.invalid/device",
      verificationUriComplete: "https://auth.example.invalid/device?code=ABCD-1234",
      expiresInSec: 600,
    });
    return new Promise((resolve, reject) => {
      this.hub.registerPending({
        state,
        resolve: (value) => resolve(value),
        reject,
      });
    });
  }

  async cancelLogin(): Promise<void> {
    const state = this.state;
    state.cancelCount += 1;
    this.hub.cancelPending(state);
  }

  async logout(options: { revoke: boolean }): Promise<LogoutResult> {
    const state = this.state;
    state.logoutCalls.push({ revoke: options.revoke });
    if (options.revoke && state.revokeFails) {
      state.generation += 1;
      return { status: "logout_pending", generation: state.generation };
    }
    state.credential = undefined;
    state.status = "anonymous";
    state.generation += 1;
    return { status: "anonymous", generation: state.generation };
  }

  watch(listener: (status: AuthStatusSnapshot) => void): () => void {
    const state = this.state;
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeFetch(hub: FakeHub): typeof fetch {
  return async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    const token = (headers.get("authorization") ?? "").replace(/^Bearer\s+/iu, "");
    hub.fetchCalls.push({ url, token });
    if (url.includes("/v1/api/user/info")) {
      const identity = hub.identityForToken(token);
      if (!identity) {
        return jsonResponse({ base_resp: { status_code: 1004 } }, 401);
      }
      return jsonResponse({
        base_resp: { status_code: 0 },
        data: {
          userInfo: {
            realUserID: identity.realUserID,
            user_name: identity.userName,
          },
        },
      });
    }
    if (url.includes("/matrix/api/v1/user/profile")) {
      const identity = hub.identityForToken(token);
      if (!identity) return jsonResponse({ statusInfo: { code: 401 } }, 401);
      return jsonResponse({
        statusInfo: { code: 0 },
        data: {
          user_name: identity.userName,
          ...(identity.avatarUrl ? { avatar_url: identity.avatarUrl } : {}),
        },
      });
    }
    return jsonResponse({ statusInfo: { code: 1 } }, 500);
  };
}

function sessionFor(
  dataDir: string,
  hub: FakeHub,
  extra: Partial<WebuiAuthSessionOptions> = {},
): WebuiAuthSession {
  return createWebuiAuthSession({
    dataDir,
    region: "en",
    buildEnv: "test",
    createCore: hub.createCore,
    fetchImpl: fakeFetch(hub),
    identityTimeoutMs: 200,
    profileTimeoutMs: 200,
    promptCaptureTimeoutMs: 200,
    ...extra,
  });
}

async function waitForLogin(
  session: WebuiAuthSession,
  attemptId: string,
): Promise<WebuiAccountLoginView> {
  for (let i = 0; i < 100; i += 1) {
    const view = await session.getAccountLoginStatus({ attemptId });
    if (view.state !== "pending") return view;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("login did not settle");
}

async function startAddLogin(
  session: WebuiAuthSession,
  hub: FakeHub,
  identity: { readonly id: string; readonly name: string; readonly avatarUrl?: string },
): Promise<void> {
  const began = await session.beginAccountLogin({ intent: "add" });
  expect(began.state).toBe("pending");
  if (began.state !== "pending") throw new Error("expected pending");
  expect(began.attemptId).toBeTruthy();
  expect(began.prompt?.userCode).toBe("ABCD-1234");
  hub.completeLogin(identity);
  const settled = await waitForLogin(session, began.attemptId);
  expect(settled.state).toBe("authenticated");
}

const cleanup: string[] = [];
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "webui-accounts-"));
  cleanup.push(dir);
  return dir;
}
import { afterAll } from "vitest";
afterAll(async () => {
  await Promise.all(
    cleanup.map((dir) =>
      rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
    ),
  );
});

describe("multi-account directory", () => {
  it("adopts a shared CLI login as the initial active account and sanitizes storage", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), {
      id: "user-a",
      name: "Alice",
      avatarUrl: "https://avatar.example.invalid/a.png",
    });
    const session = sessionFor(dataDir, hub);
    await session.start();
    const snapshot = await session.listAccounts();
    expect(snapshot.accounts).toHaveLength(1);
    expect(snapshot.accounts[0]).toMatchObject({
      displayName: "Alice",
      avatarUrl: "https://avatar.example.invalid/a.png",
      status: "ready",
    });
    expect(snapshot.activeRef).toBe(snapshot.accounts[0]?.accountRef);
    expect(session.authContext.getter()?.realUserID).toBe("user-a");
    expect(session.authContext.getter()?.accessToken).toBe("token-1");
    // The index never stores a token or device URL.
    const registryPath = path.join(
      dataDir,
      "webui",
      "accounts",
      "test",
      "en",
      "mcode-public",
      "registry.json",
    );
    const raw = await readFile(registryPath, "utf8");
    expect(raw).not.toContain("token-1");
    expect(raw).not.toContain("auth.example.invalid");
    if (process.platform !== "win32") {
      expect((await stat(registryPath)).mode & 0o777).toBe(0o600);
    }
    session.dispose();
  });

  it("adds an isolated account, switches, pins bindings and keeps 401s per account", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    const events: WebuiRuntimeEvent[] = [];
    const controller = new AbortController();
    const reader = (async () => {
      try {
        for await (const event of session.watchAccountEvents(controller.signal)) {
          events.push(event);
        }
      } catch {
        // aborted
      }
    })();

    await startAddLogin(session, hub, { id: "user-b", name: "Bob" });
    const afterAdd = await session.listAccounts();
    expect(afterAdd.accounts.map((entry) => entry.displayName)).toEqual(["Alice", "Bob"]);
    const alice = afterAdd.accounts.find((entry) => entry.displayName === "Alice")!;
    const bob = afterAdd.accounts.find((entry) => entry.displayName === "Bob")!;
    expect(afterAdd.activeRef).toBe(bob.accountRef);
    expect(session.authContext.getter()?.realUserID).toBe("user-b");
    const changed = events.find((event) => event.type === "accounts.changed");
    expect(changed).toMatchObject({
      type: "accounts.changed",
      source: "webui-accounts",
      payload: { scope: { region: "en", buildEnv: "test" } },
    });
    expect(typeof (changed?.payload as { revision?: unknown }).revision).toBe("number");

    const port = session.managedAccounts();
    const aliceBinding = await port.bind({ kind: "pinned", accountRef: alice.accountRef });
    const bobBinding = await port.bind({ kind: "pinned", accountRef: bob.accountRef });
    const followBinding = await port.bind({ kind: "follow-active" }, afterAdd.revision);
    expect(followBinding.accountRef).toBe(bob.accountRef);

    const [aliceAuth, bobAuth] = await Promise.all([
      port.open(aliceBinding),
      port.open(bobBinding),
    ]);
    expect(aliceAuth.authContextGetter()?.realUserID).toBe("user-a");
    expect(bobAuth.authContextGetter()?.realUserID).toBe("user-b");
    expect(aliceAuth.authContextGetter()?.accessToken).not.toBe(
      bobAuth.authContextGetter()?.accessToken,
    );

    // A 401 on A only refreshes A's authorization; B and the active account stay put.
    const bobTokenBefore = bobAuth.authContextGetter()?.accessToken;
    const staleAliceToken = aliceAuth.authContextGetter()?.accessToken;
    await aliceAuth.authContextInvalidator(staleAliceToken, "epoch-1");
    expect(aliceAuth.authContextGetter()?.accessToken).not.toBe(staleAliceToken);
    expect(aliceAuth.authContextGetter()?.realUserID).toBe("user-a");
    expect(bobAuth.authContextGetter()?.accessToken).toBe(bobTokenBefore);
    expect(bobAuth.authContextGetter()?.realUserID).toBe("user-b");
    expect((await session.listAccounts()).activeRef).toBe(bob.accountRef);

    // A stale switch returns the latest snapshot without changing the active account.
    const conflict = await session.switchAccount({
      accountRef: alice.accountRef,
      expectedRevision: afterAdd.revision - 1,
    });
    expect(conflict.activeRef).toBe(bob.accountRef);
    const switched = await session.switchAccount({
      accountRef: alice.accountRef,
      expectedRevision: conflict.revision,
    });
    expect(switched.activeRef).toBe(alice.accountRef);
    expect(session.authContext.getter()?.realUserID).toBe("user-a");
    // The pinned B binding still serves B, not the new active account.
    expect(bobAuth.authContextGetter()?.realUserID).toBe("user-b");
    // Re-selecting the active account is idempotent.
    const same = await session.switchAccount({
      accountRef: alice.accountRef,
      expectedRevision: switched.revision,
    });
    expect(same.revision).toBe(switched.revision);

    controller.abort();
    await reader;
    session.dispose();
  });

  it("keeps concurrent login attempts independent and hides prompts without the matching attemptId", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    const session = sessionFor(dataDir, hub);
    await session.start();
    const first = await session.beginAccountLogin({ intent: "add" });
    const second = await session.beginAccountLogin({ intent: "add" });
    if (first.state !== "pending" || second.state !== "pending") {
      throw new Error("expected two pending attempts");
    }
    expect(first.attemptId).not.toBe(second.attemptId);
    // A poll without an attempt id never sees another attempt's prompt.
    expect(await session.getAccountLoginStatus({})).toEqual({ state: "idle" });
    expect(await session.getAccountLoginStatus({ attemptId: "unknown-attempt" })).toEqual({
      state: "idle",
    });
    await session.cancelAccountLogin({ attemptId: first.attemptId });
    expect(await session.getAccountLoginStatus({ attemptId: first.attemptId })).toEqual({
      state: "idle",
    });
    expect(
      await session.getAccountLoginStatus({ attemptId: second.attemptId }),
    ).toMatchObject({ state: "pending", attemptId: second.attemptId });
    hub.completeLogin({ id: "user-a", name: "Alice" });
    const settled = await waitForLogin(session, second.attemptId);
    expect(settled.state).toBe("authenticated");
    expect((await session.listAccounts()).accounts).toHaveLength(1);
    // A timed-out/expired device login settles as an error and adds no account.
    const expired = await session.beginAccountLogin({ intent: "add" });
    if (expired.state !== "pending") throw new Error("expected pending");
    hub.failLogin("device code expired");
    const failed = await waitForLogin(session, expired.attemptId);
    expect(failed).toMatchObject({ state: "error", attemptId: expired.attemptId });
    expect((await session.listAccounts()).accounts).toHaveLength(1);
    session.dispose();
  });

  it("re-authorizes the same accountRef and rejects an identity mismatch", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    const first = await session.listAccounts();
    const alice = first.accounts[0]!;
    const oldBinding = await session.managedAccounts().bind({
      kind: "pinned",
      accountRef: alice.accountRef,
    });

    // Re-auth with a different identity must not overwrite the entry.
    const mismatch = await session.beginAccountLogin({
      intent: "reauth",
      accountRef: alice.accountRef,
    });
    expect(mismatch.state).toBe("pending");
    if (mismatch.state !== "pending") throw new Error("expected pending");
    hub.completeLogin({ id: "user-c", name: "Carol" });
    const mismatchResult = await waitForLogin(session, mismatch.attemptId);
    expect(mismatchResult).toMatchObject({
      state: "error",
      reasonCode: "IDENTITY_MISMATCH",
    });
    expect((await session.listAccounts()).accounts[0]?.accountRef).toBe(alice.accountRef);
    expect((await session.listAccounts()).activeRef).toBe(alice.accountRef);

    // Re-auth with the same identity replaces the authorization round.
    const good = await session.beginAccountLogin({
      intent: "reauth",
      accountRef: alice.accountRef,
    });
    expect(good.state).toBe("pending");
    if (good.state !== "pending") throw new Error("expected pending");
    const previousAuthRevision = oldBinding.authorizationRevision;
    hub.completeLogin({ id: "user-a", name: "Alice" });
    const goodResult = await waitForLogin(session, good.attemptId);
    expect(goodResult.state).toBe("authenticated");
    const after = await session.listAccounts();
    expect(after.accounts).toHaveLength(1);
    expect(after.accounts[0]?.accountRef).toBe(alice.accountRef);
    expect(after.activeRef).toBe(alice.accountRef);
    const newBinding = await session.managedAccounts().bind({
      kind: "pinned",
      accountRef: alice.accountRef,
    });
    expect(newBinding.authorizationRevision).not.toBe(previousAuthRevision);
    await expect(session.managedAccounts().open(oldBinding)).rejects.toMatchObject({
      code: "AUTHORIZATION_CHANGED",
    });
    const opened = await session.managedAccounts().open(newBinding);
    expect(opened.authContextGetter()?.realUserID).toBe("user-a");
    session.dispose();
  });

  it("keeps a later switch when an add-login completes and supports cancel", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    await startAddLogin(session, hub, { id: "user-b", name: "Bob" });
    const two = await session.listAccounts();
    const alice = two.accounts.find((entry) => entry.displayName === "Alice")!;
    const bob = two.accounts.find((entry) => entry.displayName === "Bob")!;
    // Switch back to Alice, start adding Carol, then switch to Bob before it finishes.
    const toAlice = await session.switchAccount({
      accountRef: alice.accountRef,
      expectedRevision: two.revision,
    });
    const carolLogin = await session.beginAccountLogin({ intent: "add" });
    if (carolLogin.state !== "pending") throw new Error("expected pending");
    const toBob = await session.switchAccount({
      accountRef: bob.accountRef,
      expectedRevision: toAlice.revision,
    });
    hub.completeLogin({ id: "user-d", name: "Dave" });
    const result = await waitForLogin(session, carolLogin.attemptId);
    expect(result).toMatchObject({ state: "authenticated", activated: false });
    const after = await session.listAccounts();
    expect(after.activeRef).toBe(bob.accountRef);
    expect(after.accounts.map((entry) => entry.displayName)).toEqual([
      "Alice",
      "Bob",
      "Dave",
    ]);
    expect(toBob.activeRef).toBe(bob.accountRef);

    // Cancel a pending login: no account is added and no late success publishes.
    const cancelledLogin = await session.beginAccountLogin({ intent: "add" });
    if (cancelledLogin.state !== "pending") throw new Error("expected pending");
    await session.cancelAccountLogin({ attemptId: cancelledLogin.attemptId });
    expect((await session.listAccounts()).accounts).toHaveLength(3);
    expect(hub.pendingLoginCount()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect((await session.listAccounts()).accounts).toHaveLength(3);
    session.dispose();
  });

  it("signs out an explicit target/version and detaches a shared CLI slot without logging out the CLI", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    const sharedCredential = hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    await startAddLogin(session, hub, { id: "user-b", name: "Bob" });
    const snapshot = await session.listAccounts();
    const bob = snapshot.accounts.find((entry) => entry.displayName === "Bob")!;
    const alice = snapshot.accounts.find((entry) => entry.displayName === "Alice")!;
    const bobState = hub.stateForIdentity("user-b");

    // Stale revision is refused.
    await expect(
      session.signOutAccount({
        accountRef: bob.accountRef,
        expectedRevision: snapshot.revision - 1,
        scope: "remote",
      }),
    ).rejects.toMatchObject({ reasonCode: "ACTIVE_ACCOUNT_CHANGED" });

    // Remote sign-out of the active WebUI account revokes it and clears activeRef.
    // Every accounts.changed emitted while signing out must observe the
    // already-cleared projection so a binding watcher cannot re-read the old
    // account's credential under the new revision.
    const eventAuthStates: Array<string | undefined> = [];
    const eventAbort = new AbortController();
    const eventReader = (async () => {
      try {
        for await (const event of session.watchAccountEvents(eventAbort.signal)) {
          if (event.type !== "accounts.changed") continue;
          eventAuthStates.push(session.authContext.getter()?.realUserID);
        }
      } catch {
        // aborted
      }
    })();
    const signedOut = await session.signOutAccount({
      accountRef: bob.accountRef,
      expectedRevision: snapshot.revision,
      scope: "remote",
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    eventAbort.abort();
    await eventReader;
    expect(eventAuthStates.length).toBeGreaterThan(0);
    expect(eventAuthStates.every((state) => state === undefined)).toBe(true);
    expect(signedOut).toMatchObject({
      success: true,
      accountRef: bob.accountRef,
      scope: "remote",
      slotKind: "webui",
      revocation: "revoked",
    });
    expect(signedOut.snapshot.activeRef).toBeUndefined();
    expect(session.authContext.getter()).toBeUndefined();
    await expect(
      session.managedAccounts().bind({ kind: "follow-active" }),
    ).rejects.toMatchObject({ code: "ACCOUNT_UNAVAILABLE" });
    expect(bobState.logoutCalls).toEqual([{ revoke: true }]);

    // Local disconnect of the shared CLI slot leaves its credential intact.
    const afterBob = await session.listAccounts();
    const detached = await session.signOutAccount({
      accountRef: alice.accountRef,
      expectedRevision: afterBob.revision,
      scope: "local",
    });
    expect(detached).toMatchObject({
      success: true,
      slotKind: "shared",
      revocation: "skipped",
    });
    expect(detached.snapshot.accounts).toHaveLength(0);
    expect(hub.slot(path.resolve(dataDir)).logoutCalls).toEqual([]);
    expect(hub.slot(path.resolve(dataDir)).credential?.accessToken).toBe(
      sharedCredential.accessToken,
    );
    // Restart does not silently re-adopt the detached shared login.
    session.dispose();
    const restarted = sessionFor(dataDir, hub);
    await restarted.start();
    // The real host arms credential watching after start; doing so must not
    // rediscover and project the detached CLI login as a fallback.
    restarted.watch();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await restarted.listAccounts()).accounts).toHaveLength(0);
    expect(restarted.authContext.getter()).toBeUndefined();
    // The detached WebUI must not keep consuming the CLI credential.
    const fetchesAfterDetach = hub.fetchCalls.length;
    expect(await restarted.getUsageQuota()).toEqual({ signedIn: false });
    expect(hub.fetchCalls.length).toBe(fetchesAfterDetach);
    expect(await restarted.getAuthCredential()).toBeUndefined();
    restarted.dispose();
  });

  it("recovers after a restart, keeps references and cleans only owned orphan slots", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const first = sessionFor(dataDir, hub);
    await first.start();
    await startAddLogin(first, hub, { id: "user-b", name: "Bob" });
    const before = await first.listAccounts();
    const bobBinding = await first.managedAccounts().bind({
      kind: "pinned",
      accountRef: before.accounts.find((entry) => entry.displayName === "Bob")!.accountRef,
    });
    first.dispose();

    // An orphan candidate left by a dead process and a slot with no ownership
    // marker: only the clearly owned dead candidate is removed.
    const slotsDir = path.join(
      dataDir,
      "webui",
      "accounts",
      "test",
      "en",
      "mcode-public",
      "slots",
    );
    const orphan = path.join(slotsDir, "orphan-slot-1");
    const unknown = path.join(slotsDir, "unknown-slot-1");
    await mkdir(orphan, { recursive: true });
    await mkdir(unknown, { recursive: true });
    await writeFile(
      path.join(orphan, "pending.json"),
      JSON.stringify({
        schemaVersion: 1,
        slotId: "orphan-slot-1",
        pid: 999999,
        startedAtMs: 1,
        intent: "add",
      }),
      "utf8",
    );

    const second = sessionFor(dataDir, hub);
    await second.start();
    const after = await second.listAccounts();
    expect(after.accounts.map((entry) => entry.accountRef)).toEqual(
      before.accounts.map((entry) => entry.accountRef),
    );
    expect(after.activeRef).toBe(before.activeRef);
    expect(second.authContext.getter()?.realUserID).toBe("user-b");
    const reopened = await second.managedAccounts().open(bobBinding);
    expect(reopened.authContextGetter()?.realUserID).toBe("user-b");
    await expect(stat(orphan)).rejects.toThrow();
    await stat(unknown);
    second.dispose();
  });

  it("blocks an old reference when the external CLI slot changes identity", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const first = sessionFor(dataDir, hub);
    await first.start();
    const before = await first.listAccounts();
    const aliceRef = before.accounts[0]!.accountRef;
    const aliceBinding = await first.managedAccounts().bind({
      kind: "pinned",
      accountRef: aliceRef,
    });
    first.dispose();

    // The CLI signs in as someone else in the shared namespace.
    hub.replaceSharedCredential(path.resolve(dataDir), { id: "user-c", name: "Carol" });
    const second = sessionFor(dataDir, hub);
    await second.start();
    second.watch();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(second.authContext.getter()).toBeUndefined();
    const after = await second.listAccounts();
    const oldAlice = after.accounts.find((entry) => entry.accountRef === aliceRef)!;
    expect(oldAlice.status).toBe("reauth");
    const carol = after.accounts.find((entry) => entry.displayName === "Carol")!;
    expect(carol.accountRef).not.toBe(aliceRef);
    expect(carol.status).toBe("ready");
    // The old reference never silently points at Carol.
    await expect(
      second.managedAccounts().bind({ kind: "pinned", accountRef: aliceRef }),
    ).rejects.toMatchObject({ code: "REAUTH_REQUIRED" });
    await expect(second.managedAccounts().open(aliceBinding)).rejects.toBeInstanceOf(
      ManagedAccountsPortError,
    );
    const carolBinding = await second.managedAccounts().bind({
      kind: "pinned",
      accountRef: carol.accountRef,
    });
    const carolAuth = await second.managedAccounts().open(carolBinding);
    expect(carolAuth.authContextGetter()?.realUserID).toBe("user-c");
    // Active pointer stayed on the old reference and is blocked rather than switched.
    expect(after.activeRef).toBe(aliceRef);
    await expect(second.managedAccounts().bind({ kind: "follow-active" })).rejects.toMatchObject({
      code: "REAUTH_REQUIRED",
    });
    second.dispose();
  });

  it("refreshes expired tokens in isolation and merges concurrent refreshes per slot", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    await startAddLogin(session, hub, { id: "user-b", name: "Bob" });
    const snapshot = await session.listAccounts();
    const aliceRef = snapshot.accounts.find((entry) => entry.displayName === "Alice")!.accountRef;
    const bobRef = snapshot.accounts.find((entry) => entry.displayName === "Bob")!.accountRef;
    const port = session.managedAccounts();
    hub.expireIdentity("user-a");
    hub.expireIdentity("user-b");
    const [authA, authB] = await Promise.all([
      port.open(await port.bind({ kind: "pinned", accountRef: aliceRef })),
      port.open(await port.bind({ kind: "pinned", accountRef: bobRef })),
    ]);
    expect(authA.authContextGetter()?.realUserID).toBe("user-a");
    expect(authB.authContextGetter()?.realUserID).toBe("user-b");
    const stateA = hub.stateForIdentity("user-a");
    const stateB = hub.stateForIdentity("user-b");
    expect(stateA.refreshCount).toBe(1);
    expect(stateB.refreshCount).toBe(1);

    // Two concurrent opens of the same account share one refresh.
    hub.expireIdentity("user-b");
    const bindingB = await port.bind({ kind: "pinned", accountRef: bobRef });
    const before = stateB.refreshCount;
    await Promise.all([port.open(bindingB), port.open(bindingB)]);
    expect(stateB.refreshCount).toBe(before + 1);
    session.dispose();
  });

  it("isolates usage clients by account and authorization binding", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    await startAddLogin(session, hub, { id: "user-b", name: "Bob" });
    const afterAdd = await session.listAccounts();
    const aliceRef = afterAdd.accounts.find((entry) => entry.displayName === "Alice")!.accountRef;
    const bobRef = afterAdd.accounts.find((entry) => entry.displayName === "Bob")!.accountRef;

    await session.switchAccount({
      accountRef: aliceRef,
      expectedRevision: afterAdd.revision,
    });
    const aliceClientBefore = session.usageQuota;
    await session.switchAccount({
      accountRef: bobRef,
      expectedRevision: (await session.listAccounts()).revision,
    });
    const bobClient = session.usageQuota;
    expect(bobClient).not.toBe(aliceClientBefore);

    // Re-authorizing Alice replaces her binding; the cached client from the
    // previous authorization must not be reused and cannot mint data for the
    // new binding.
    await session.switchAccount({
      accountRef: aliceRef,
      expectedRevision: (await session.listAccounts()).revision,
    });
    const aliceClient = session.usageQuota;
    expect(aliceClient).toBe(aliceClientBefore);
    const reauth = await session.beginAccountLogin({
      intent: "reauth",
      accountRef: aliceRef,
    });
    if (reauth.state !== "pending") throw new Error("expected pending");
    hub.completeLogin({ id: "user-a", name: "Alice" });
    expect((await waitForLogin(session, reauth.attemptId)).state).toBe("authenticated");
    const aliceClientAfter = session.usageQuota;
    expect(aliceClientAfter).not.toBe(aliceClient);
    const callsBeforeOldRead = hub.fetchCalls.length;
    expect(await aliceClient.getUsageQuota()).toEqual({ signedIn: false });
    expect(hub.fetchCalls.length).toBe(callsBeforeOldRead);
    session.dispose();
  });

  it("rejects stale account-targeted writes before touching the account API", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    const snapshot = await session.listAccounts();
    const aliceRef = snapshot.accounts[0]!.accountRef;
    const callsBefore = hub.fetchCalls.length;
    await expect(
      session.setCreditFallback({
        enabled: true,
        accountRef: aliceRef,
        expectedRevision: snapshot.revision + 5,
      }),
    ).rejects.toMatchObject({ reasonCode: "ACTIVE_ACCOUNT_CHANGED" });
    expect(hub.fetchCalls.length).toBe(callsBefore);
    await expect(
      session.getAccountProfile({ accountRef: "missing-account-ref" }),
    ).rejects.toMatchObject({ reasonCode: "ACCOUNT_UNAVAILABLE" });
    await expect(
      session.claimSignin({ accountRef: aliceRef, expectedRevision: snapshot.revision + 1 }),
    ).rejects.toBeInstanceOf(WebuiAccountError);
    session.dispose();
  });

  it("uses the real oauth-core shared slot for the legacy login bootstrap", async () => {
    const dataDir = await tempDir();
    const namespace = createAuthNamespace({ dataDir, buildEnv: "test", region: "en" });
    await mkdir(namespace.namespaceHome, { recursive: true, mode: 0o700 });
    const expiresAtMs = Date.now() + 60 * 60 * 1_000;
    await writeFile(
      namespace.statePath,
      `${JSON.stringify({
        schemaVersion: 2,
        status: "authenticated",
        storeKind: "file",
        clientId: "mcode-public",
        scopes: ["agent.default"],
        audience: "agent-backend",
        buildEnv: "test",
        region: "en",
        generation: 1,
        expiresAtMs,
      })}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    await writeFile(
      namespace.credentialPath,
      `${JSON.stringify({
        schemaVersion: 1,
        records: {
          [`${namespace.credentialKey.service}\0${namespace.credentialKey.account}`]: {
            schemaVersion: 1,
            accessToken: "real-token",
            refreshToken: "real-refresh",
            tokenType: "Bearer",
            clientId: "mcode-public",
            scopes: ["agent.default"],
            audience: "agent-backend",
            expiresAtMs,
            generation: 1,
            loginEpoch: "real-epoch-a",
          },
        },
      })}\n`,
      { encoding: "utf8", mode: 0o600 },
    );
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/api/user/info")) {
        return jsonResponse({
          base_resp: { status_code: 0 },
          data: { userInfo: { realUserID: "real-user-a", user_name: "Real Alice" } },
        });
      }
      if (url.includes("/matrix/api/v1/user/profile")) {
        return jsonResponse({ statusInfo: { code: 0 }, data: { user_name: "Real Alice" } });
      }
      return jsonResponse({ statusInfo: { code: 1 } }, 500);
    };
    const first = createWebuiAuthSession({
      dataDir,
      region: "en",
      buildEnv: "test",
      fetchImpl,
      identityTimeoutMs: 200,
      profileTimeoutMs: 200,
    });
    await first.start();
    const snapshot = await first.listAccounts();
    expect(snapshot.accounts).toHaveLength(1);
    expect(snapshot.accounts[0]).toMatchObject({
      displayName: "Real Alice",
      status: "ready",
    });
    expect(first.authContext.getter()?.accessToken).toBe("real-token");
    expect(first.authContext.getter()?.loginEpoch).toBe("real-epoch-a");
    // Restart restores the same reference and authorization round from disk.
    const accountRef = snapshot.accounts[0]!.accountRef;
    first.dispose();
    const second = createWebuiAuthSession({
      dataDir,
      region: "en",
      buildEnv: "test",
      fetchImpl,
      identityTimeoutMs: 200,
      profileTimeoutMs: 200,
    });
    await second.start();
    const restarted = await second.listAccounts();
    expect(restarted.activeRef).toBe(accountRef);
    expect(restarted.accounts[0]?.accountRef).toBe(accountRef);
    const binding = await second.managedAccounts().bind({
      kind: "pinned",
      accountRef,
    });
    const auth = await second.managedAccounts().open(binding);
    expect(auth.authContextGetter()?.accessToken).toBe("real-token");
    expect(auth.authContextGetter()?.loginEpoch).toBe("real-epoch-a");
    expect(auth.authContextGetter()?.realUserID).toBe("real-user-a");
    second.dispose();
  });

  it("refuses to overwrite a corrupt registry and does not auto-select", async () => {
    const dataDir = await tempDir();
    const hub = new FakeHub();
    hub.seed(path.resolve(dataDir), { id: "user-a", name: "Alice" });
    const session = sessionFor(dataDir, hub);
    await session.start();
    session.dispose();
    const registryPath = path.join(
      dataDir,
      "webui",
      "accounts",
      "test",
      "en",
      "mcode-public",
      "registry.json",
    );
    await writeFile(registryPath, "{not-json", "utf8");
    const restarted = sessionFor(dataDir, hub);
    await restarted.start();
    restarted.watch();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await expect(restarted.listAccounts()).rejects.toMatchObject({
      reasonCode: "ACCOUNT_UNAVAILABLE",
    });
    expect(await readFile(registryPath, "utf8")).toBe("{not-json");
    expect(restarted.authContext.getter()).toBeUndefined();
    const callsBefore = hub.fetchCalls.length;
    await expect(restarted.getUsageQuota()).rejects.toMatchObject({
      reasonCode: "ACCOUNT_UNAVAILABLE",
    });
    expect(hub.fetchCalls.length).toBe(callsBefore);
    restarted.dispose();
  });
});


describe("account and model wire contracts", () => {
  it("validates account directory, switch, login and sign-out bodies", () => {
    expect(listAccountsOperation.validate({}).ok).toBe(true);
    expect(listAccountsOperation.validate(undefined).ok).toBe(false);
    expect(
      switchAccountOperation.validate({ accountRef: "ref-a", expectedRevision: 2 }),
    ).toEqual({ ok: true, body: { accountRef: "ref-a", expectedRevision: 2 } });
    expect(
      switchAccountOperation.validate({ accountRef: "ref-a", expectedRevision: -1 }).ok,
    ).toBe(false);
    expect(
      switchAccountOperation.validate({ accountRef: "ref-a", expectedRevision: 2, extra: 1 }).ok,
    ).toBe(false);
    expect(beginAccountLoginOperation.validate({})).toEqual({
      ok: true,
      body: { intent: "add" },
    });
    expect(
      beginAccountLoginOperation.validate({ intent: "reauth", accountRef: "ref-a" }),
    ).toEqual({
      ok: true,
      body: { intent: "reauth", accountRef: "ref-a" },
    });
    expect(beginAccountLoginOperation.validate({ intent: "reauth" }).ok).toBe(false);
    expect(
      beginAccountLoginOperation.validate({ intent: "add", accountRef: "ref-a" }).ok,
    ).toBe(false);
    expect(getAccountLoginStatusOperation.validate({})).toEqual({ ok: true, body: {} });
    expect(
      getAccountLoginStatusOperation.validate({ attemptId: "attempt-1" }),
    ).toEqual({ ok: true, body: { attemptId: "attempt-1" } });
    expect(cancelAccountLoginOperation.validate({ attemptId: "attempt-1" })).toEqual({
      ok: true,
      body: { attemptId: "attempt-1" },
    });
    expect(cancelAccountLoginOperation.validate({}).ok).toBe(false);
    expect(
      signOutOperation.validate({
        accountRef: "ref-a",
        expectedRevision: 3,
        scope: "remote",
      }),
    ).toEqual({
      ok: true,
      body: { accountRef: "ref-a", expectedRevision: 3, scope: "remote" },
    });
    expect(
      signOutOperation.validate({ accountRef: "ref-a", expectedRevision: 3 }).ok,
    ).toBe(false);
    expect(getUsageQuotaOperation.validate(undefined)).toEqual({ ok: true, body: {} });
    expect(
      getUsageQuotaOperation.validate({
        accountRef: "ref-a",
        expectedRevision: 3,
        forceRefresh: true,
      }),
    ).toEqual({
      ok: true,
      body: { forceRefresh: true, accountRef: "ref-a", expectedRevision: 3 },
    });
    expect(
      claimSigninOperation.validate({ accountRef: "ref-a", expectedRevision: 1 }),
    ).toEqual({ ok: true, body: { accountRef: "ref-a", expectedRevision: 1 } });
    expect(claimSigninOperation.validate({ extra: 1 }).ok).toBe(false);
  });

  it("validates and preserves modelSource and expectedAccountRevision on every entry", () => {
    const source = { kind: "pinned", accountRef: "ref-b" } as const;
    expect(
      selectModelOperation.validate({
        providerId: "minimax",
        modelId: "m1",
        reasoning: true,
        modelSource: source,
        expectedAccountRevision: 4,
      }),
    ).toMatchObject({
      ok: true,
      body: {
        providerId: "minimax",
        modelId: "m1",
        reasoning: true,
        modelSource: source,
        expectedAccountRevision: 4,
      },
    });
    expect(
      selectModelOperation.validate({
        providerId: "minimax",
        modelId: "m1",
        reasoning: "yes",
      }).ok,
    ).toBe(false);
    expect(
      selectModelOperation.validate({
        providerId: "minimax",
        modelId: "m1",
        modelSource: { kind: "pinned" },
      }).ok,
    ).toBe(false);
    expect(
      createSessionOperation.validate({
        name: "new session",
        model: {
          providerId: "minimax",
          modelId: "m1",
          modelSource: { kind: "follow-active" },
          expectedAccountRevision: 2,
        },
      }),
    ).toMatchObject({
      ok: true,
      body: {
        name: "new session",
        model: {
          providerId: "minimax",
          modelId: "m1",
          modelSource: { kind: "follow-active" },
          expectedAccountRevision: 2,
        },
      },
    });
    expect(
      createSessionOperation.validate({
        name: "new session",
        model: { providerId: "minimax", modelId: "m1", modelSource: { kind: "pinned" } },
      }).ok,
    ).toBe(false);
    const message = {
      id: "session-1",
      model: {
        providerId: "minimax",
        modelId: "m1",
        modelSource: { kind: "pinned", accountRef: "ref-b" },
      },
    };
    expect(sendMessageOperation.validate(message)).toMatchObject({ ok: true });
    expect(
      enqueueMessageOperation.validate({ ...message, content: "hello" }),
    ).toMatchObject({ ok: true });
    expect(
      sendMessageOperation.validate({
        id: "session-1",
        model: { providerId: "minimax", modelId: "m1", modelSource: { kind: "bogus" } },
      }).ok,
    ).toBe(false);
  });

  it("carries WebuiAccountError reasonCode on the wire error frame", async () => {
    const operations = new Map<string, WebuiOperationRegistryEntry>([
      [
        switchAccountOperation.name,
        {
          operation: switchAccountOperation as WebuiOperation,
          handle: (async () => {
            throw new WebuiAccountError({
              reasonCode: "ACCOUNT_UNAVAILABLE",
              message: "missing account",
              accountRef: "ref-a",
            });
          }) as WebuiOperationHandler<unknown>,
        },
      ],
    ]);
    const frames: WebuiServerFrame[] = [];
    const ws = {
      readyState: 1,
      OPEN: 1,
      send(payload: string) {
        frames.push(JSON.parse(payload) as WebuiServerFrame);
      },
    };
    await dispatchWebuiFrame(
      ws as never,
      {
        protocolVersion: 1,
        kind: "request",
        requestId: "req-1",
        operation: "switchAccount",
        body: { accountRef: "ref-a", expectedRevision: 1 },
      },
      operations,
      true,
      () => undefined,
    );
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({
      kind: "error",
      requestId: "req-1",
      code: "runtime_rejected",
      reasonCode: "ACCOUNT_UNAVAILABLE",
    });
  });

  it("injects the ManagedAccountsPort into the runtime host options", async () => {
    const dataDir = await tempDir();
    const host = await createWebuiRuntimeHost({
      dataDir,
      appVersion: "accounts-test",
      factory: async (options) => {
        const port = options.managedAccounts;
        expect(port).toBeTruthy();
        const snapshot = await port!.snapshot();
        expect(snapshot).toEqual({ revision: 0, accounts: [] });
        return {
          apiHost: { close: async () => undefined },
          dataDir: options.dataDir,
        };
      },
    });
    await host.harnessPort.close();
  });
});
