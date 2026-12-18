// The WebUI's multi-account directory and credential lifecycle owner.
//
// One directory per dataDir partition (`webui/accounts/<env>/<region>/<client>`)
// holds a versioned registry and isolated credential slots. It owns every
// `MCodeOAuthCore`, the active projection, login attempts, switches, sign-out
// and the `ManagedAccountsPort` the runtime host consumes. It never copies
// refresh tokens between slots and never re-targets a fixed accountRef to a
// different identity.

import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";

import {
  MCODE_OAUTH_CLIENT_ID,
  MCODE_OAUTH_SCOPES,
  createAuthNamespace,
  createCredentialStore,
  HttpOAuthClient,
  MCodeOAuthCore,
  migrateLegacyAuthNamespace,
  resolveMCodeOAuthEndpointConfig,
  type AccessTokenLease,
  type AuthStatusSnapshot,
  type DeviceAuthorizationPrompt,
  type LogoutResult,
} from "@mavis/oauth-core";
import {
  ManagedAccountsPortError,
  type BoundAuth,
  type ManagedAccountsPort,
  type ManagedAccountsSnapshot,
  type ManagedSource,
  type PrincipalBinding,
} from "@mavis/local-runtime-v2/process-local";

import { WebuiErrorCode } from "../shared/envelope.js";
import type {
  WebuiAccountLoginRequest,
  WebuiAccountLoginStatusRequest,
  WebuiAccountLoginView,
  WebuiAccountSnapshot,
  WebuiAccountStatus,
  WebuiAccountTargetRequest,
  WebuiAccountView,
  WebuiCancelAccountLoginRequest,
  WebuiClaimSigninView,
  WebuiSignOutRequest,
  WebuiSignOutResult,
  WebuiSignOutScope,
  WebuiSigninPanelView,
} from "../shared/contracts/account.js";
import type {
  WebuiCreditFallbackView,
  WebuiResetCardFlowsResult,
  WebuiResetCardListResult,
  WebuiResetCardUseResult,
} from "../shared/contracts/account-billing.js";
import type {
  WebuiAccountProfileView,
  WebuiUsageSummaryView,
} from "../shared/contracts/account-usage.js";
import type { WebuiUsageQuotaResult } from "../shared/contracts/usage-quota.js";
import type { WebuiRuntimeEvent } from "../shared/contracts/stream.js";
import {
  createWebuiAuthContextReader,
  type WebuiAuthContext,
  type WebuiAuthContextReader,
} from "./auth-context.js";
import { DailyCheckinClient } from "./check-in.js";
import { UsageQuotaClient } from "./usage-quota.js";
import {
  ACCOUNT_REGISTRY_SCHEMA_VERSION as REGISTRY_SCHEMA_VERSION,
  WebuiAccountDirectoryStore,
  emptyRegistry,
  type AccountSlot,
  type RegistryDocument,
  type StoredAccountRecord,
  type StoredIdentity,
  type WebuiAccountBuildEnv,
  type WebuiAccountRegion,
  type WebuiSlot,
} from "./account-directory-store.js";

export type {
  WebuiAccountBuildEnv,
  WebuiAccountRegion,
} from "./account-directory-store.js";

const SHARED_SLOT_ID = "shared";
const DEFAULT_DISPLAY_NAME = "MiniMax 账号";
const IDENTITY_TIMEOUT_MS = 3_000;
const PROFILE_TIMEOUT_MS = 2_500;
const PROMPT_CAPTURE_TIMEOUT_MS = 5_000;

const REUSABLE_AUTH_STATUSES = new Set<AuthStatusSnapshot["status"]>([
  "authorizing",
  "authenticated",
  "refreshing",
  "scope_upgrade_required",
  "expired",
]);

export type WebuiAccountErrorReasonCode =
  | "ACTIVE_ACCOUNT_CHANGED"
  | "ACCOUNT_UNAVAILABLE"
  | "IDENTITY_UNVERIFIED"
  | "IDENTITY_MISMATCH"
  | "REAUTH_REQUIRED"
  | "AUTHORIZATION_CHANGED"
  | "MODEL_SOURCE_UNAVAILABLE";

/** Wire-visible account failure: `code` is the stable wire code and
 *  `reasonCode` carries the account-domain classification. */
export class WebuiAccountError extends Error {
  readonly code = WebuiErrorCode.runtimeRejected;
  readonly reasonCode: WebuiAccountErrorReasonCode;
  readonly accountRef?: string;

  constructor(input: {
    readonly reasonCode: WebuiAccountErrorReasonCode;
    readonly message: string;
    readonly accountRef?: string;
  }) {
    super(input.message);
    this.name = "WebuiAccountError";
    this.reasonCode = input.reasonCode;
    this.accountRef = input.accountRef;
  }
}

export interface WebuiAccountOAuthCore {
  getStatus(): Promise<AuthStatusSnapshot>;
  getAccessToken(options: {
    requiredScopes: string[];
    minValidityMs: number;
  }): Promise<AccessTokenLease>;
  handleUnauthorized(context: {
    generation: number;
    loginEpoch?: string;
  }): Promise<"retry" | "logout">;
  login(options: {
    onDeviceAuthorization?: (authorization: DeviceAuthorizationPrompt) => void;
  }): Promise<{ readonly status: "authenticated"; readonly generation: number }>;
  cancelLogin(): Promise<void>;
  logout(options: { revoke: boolean }): Promise<LogoutResult>;
  watch(listener: (status: AuthStatusSnapshot) => void): () => void;
}

export interface WebuiAccountCoreFactoryInput {
  /** The dataDir passed to `createAuthNamespace` for this slot. */
  readonly dataDir: string;
  readonly slotKind: "webui" | "shared";
  readonly slotId: string;
  readonly accountRef?: string;
}

export interface WebuiAccountDirectoryOptions {
  readonly dataDir: string;
  readonly region: WebuiAccountRegion;
  readonly buildEnv: WebuiAccountBuildEnv;
  readonly appVersion?: string;
  readonly authContext: WebuiAuthContextReader;
  readonly nowMs?: () => number;
  readonly fetchImpl?: typeof fetch;
  readonly createCore?: (input: WebuiAccountCoreFactoryInput) => WebuiAccountOAuthCore;
  readonly identityTimeoutMs?: number;
  readonly profileTimeoutMs?: number;
  readonly promptCaptureTimeoutMs?: number;
}

interface CoreEntry {
  readonly slotKey: string;
  readonly slot: AccountSlot;
  readonly core: WebuiAccountOAuthCore;
}

interface RoundProjection {
  readonly accountRef: string;
  readonly authorizationRevision: string;
  readonly slotKey: string;
  readonly core: WebuiAccountOAuthCore;
  readonly loginEpoch?: string;
  readonly lease: AccessTokenLease;
  readonly identity?: StoredIdentity;
  readonly reader: WebuiAuthContextReader;
}

interface ActiveProjection {
  readonly accountRef?: string;
  readonly lineKey: string;
  readonly lease: AccessTokenLease;
  readonly identity?: StoredIdentity;
  readonly round?: RoundProjection;
}

interface LoginAttempt {
  readonly attemptId: string;
  readonly intent: "add" | "reauth";
  readonly targetAccountRef?: string;
  readonly expectedIdentityKey?: string;
  readonly activeRefAtBegin?: string;
  readonly slotId: string;
  readonly core: WebuiAccountOAuthCore;
  readonly createdRevision: number;
  prompt?: WebuiLoginPrompt;
  state: "pending" | "committing" | "authenticated" | "error" | "idle";
  error?: string;
  reasonCode?: string;
  resultAccountRef?: string;
  activated?: boolean;
  cancelled: boolean;
  committed: boolean;
  loginSettled: Promise<void>;
}

interface WebuiLoginPrompt {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly verificationUriComplete?: string;
  readonly expiresAtMs: number;
}

function slotKeyOf(slot: AccountSlot): string {
  return slot.kind === "shared" ? "shared" : `webui:${slot.slotId}`;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T | undefined> {
  return new Promise<T | undefined>((resolvePromise) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolvePromise(undefined);
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(value);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(undefined);
      },
    );
  });
}

function errorCodeOf(error: unknown): string | undefined {
  if (error && typeof error === "object") {
    const code = (error as { readonly code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return undefined;
}

function requiresInteractiveLogin(error: unknown): boolean {
  const code = errorCodeOf(error);
  return (
    code === "AUTH_REQUIRED" ||
    code === "AUTH_SCOPE_UPGRADE_REQUIRED" ||
    code === "AUTH_RESOURCE_CONTRACT_MISMATCH" ||
    code === "AUTH_LOGIN_CANCELLED" ||
    code === "AUTH_SESSION_CHANGED"
  );
}

export class WebuiAccountDirectory {
  private readonly dataDir: string;
  private readonly store: WebuiAccountDirectoryStore;
  private readonly region: WebuiAccountRegion;
  private readonly buildEnv: WebuiAccountBuildEnv;
  private readonly appVersion: string;
  private readonly authContext: WebuiAuthContextReader;
  private readonly now: () => number;
  private readonly options: WebuiAccountDirectoryOptions;
  private readonly identityTimeoutMs: number;
  private readonly profileTimeoutMs: number;
  private readonly promptCaptureTimeoutMs: number;

  private readonly sharedCore: WebuiAccountOAuthCore;
  private readonly sharedCoreKey = "shared";
  private readonly coreEntries = new Map<string, CoreEntry>();
  private readonly rounds = new Map<string, RoundProjection>();
  private readonly usageClients = new Map<
    string,
    { readonly authorizationRevision: string; readonly client: UsageQuotaClient }
  >();
  private readonly checkinClients = new Map<
    string,
    { readonly authorizationRevision: string; readonly client: DailyCheckinClient }
  >();
  private readonly fallbackUsageQuota: UsageQuotaClient;
  private readonly fallbackCheckin: DailyCheckinClient;
  private readonly attempts = new Map<string, LoginAttempt>();
  private readonly accountEventsListeners = new Set<
    (event: WebuiRuntimeEvent) => void
  >();

  private cachedRegistry: RegistryDocument | undefined;
  private registryCorruptDetail: string | undefined;
  private started = false;
  private disposed = false;
  private activeProjection: ActiveProjection | undefined;
  private fallbackLease: AccessTokenLease | undefined;
  private fallbackIdentity: StoredIdentity | undefined;
  private activeAccountRef: string | undefined;
  private stopActiveWatch: (() => void) | undefined;
  private stopRegistryWatcher: (() => void) | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshVersion = 0;
  private activeVersion = 0;
  private projectionTail: Promise<void> = Promise.resolve();
  private lastNotifiedRevision: number | undefined;
  private readonly blockedAccounts = new Set<string>();

  constructor(options: WebuiAccountDirectoryOptions) {
    this.options = options;
    this.dataDir = resolve(options.dataDir);
    this.store = new WebuiAccountDirectoryStore({
      dataDir: this.dataDir,
      region: options.region,
      buildEnv: options.buildEnv,
    });
    this.region = options.region;
    this.buildEnv = options.buildEnv;
    this.appVersion = options.appVersion ?? "webui";
    this.authContext = options.authContext;
    this.now = options.nowMs ?? Date.now;
    this.identityTimeoutMs = options.identityTimeoutMs ?? IDENTITY_TIMEOUT_MS;
    this.profileTimeoutMs = options.profileTimeoutMs ?? PROFILE_TIMEOUT_MS;
    this.promptCaptureTimeoutMs =
      options.promptCaptureTimeoutMs ?? PROMPT_CAPTURE_TIMEOUT_MS;
    this.sharedCore = this.createCore({
      dataDir: this.dataDir,
      slotKind: "shared",
      slotId: SHARED_SLOT_ID,
    });
    this.coreEntries.set(this.sharedCoreKey, {
      slotKey: this.sharedCoreKey,
      slot: { kind: "shared" },
      core: this.sharedCore,
    });
    this.fallbackUsageQuota = this.createUsageClientForFallback();
    this.fallbackCheckin = this.createCheckinClientForFallback();
  }

  /* ------------------------------------------------------------------ */
  /* Public capability surface                                          */
  /* ------------------------------------------------------------------ */

  get oauthCore(): WebuiAccountOAuthCore {
    if (this.activeAccountRef) {
      const record = this.recordFor(this.activeAccountRef);
      if (record) return this.getCore(record.slot).core;
    }
    return this.sharedCore;
  }

  get usageQuota(): UsageQuotaClient {
    if (this.activeAccountRef && this.recordFor(this.activeAccountRef)) {
      return this.usageClientFor(this.activeAccountRef);
    }
    return this.fallbackUsageQuota;
  }

  get activeRef(): string | undefined {
    return this.activeAccountRef;
  }

  watchAccountEvents(
    signal?: AbortSignal,
  ): AsyncIterable<WebuiRuntimeEvent> {
    return {
      [Symbol.asyncIterator]: () => {
        const pending: WebuiRuntimeEvent[] = [];
        let waiting:
          | ((result: IteratorResult<WebuiRuntimeEvent>) => void)
          | undefined;
        let closed = signal?.aborted === true;
        const listener = (event: WebuiRuntimeEvent) => {
          if (waiting) {
            const resolve = waiting;
            waiting = undefined;
            resolve({ done: false, value: event });
          } else {
            pending.push(event);
          }
        };
        const close = () => {
          closed = true;
          this.accountEventsListeners.delete(listener);
          signal?.removeEventListener("abort", close);
          waiting?.({ done: true, value: undefined });
          waiting = undefined;
        };
        if (!closed) {
          this.accountEventsListeners.add(listener);
          signal?.addEventListener("abort", close, { once: true });
        }
        return {
          next(): Promise<IteratorResult<WebuiRuntimeEvent>> {
            if (closed) return Promise.resolve({ done: true, value: undefined });
            if (pending.length) {
              return Promise.resolve({ done: false, value: pending.shift()! });
            }
            return new Promise((resolve) => {
              waiting = resolve;
            });
          },
          return() {
            close();
            return Promise.resolve({ done: true as const, value: undefined });
          },
        };
      },
    };
  }

  snapshot = async (): Promise<WebuiAccountSnapshot> => {
    const read = await this.store.readRegistry();
    if (read.kind === "corrupt") {
      throw new WebuiAccountError({
        reasonCode: "ACCOUNT_UNAVAILABLE",
        message: `The account registry is unreadable (${read.detail}); it was not modified.`,
      });
    }
    const registry = read.kind === "ok" ? read.registry : emptyRegistry();
    this.cachedRegistry = registry;
    this.registryCorruptDetail = undefined;
    return this.toSnapshot(registry);
  };

  managedAccountsPort(): ManagedAccountsPort {
    return {
      snapshot: async () => this.toManagedSnapshot(await this.snapshot()),
      bind: async (source, expectedRevision) =>
        this.bindManagedAccount(source, expectedRevision),
      open: async (binding) => this.openManagedAccount(binding),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Lifecycle                                                          */
  /* ------------------------------------------------------------------ */

  async start(): Promise<void> {
    if (this.disposed) return;
    const read = await this.store.readRegistry();
    if (read.kind === "corrupt") {
      this.registryCorruptDetail = read.detail;
      this.cachedRegistry = undefined;
      this.authContext.setAuthContext(undefined);
      return;
    }
    let registry = read.kind === "ok" ? read.registry : undefined;
    if (registry) {
      this.cachedRegistry = registry;
      await this.store.recoverCleanup(registry);
      const reloaded = await this.store.readRegistry();
      if (reloaded.kind === "ok") {
        registry = reloaded.registry;
        this.cachedRegistry = registry;
      }
    }
    // A single shared CLI login is adopted into the directory when no WebUI
    // account covers it yet. If identity confirmation fails nothing is
    // persisted, but the lease is still projected for the existing single
    // account consumers (plugins, tools) that predate the directory.
    const migrated = await this.syncSharedSlot(registry, registry === undefined);
    if (migrated.registry) {
      registry = migrated.registry;
      this.cachedRegistry = registry;
    }
    if (registry && registry.revision !== this.lastNotifiedRevision) {
      this.lastNotifiedRevision = registry.revision;
    }
    const activeRef = registry?.activeRef;
    if (activeRef) {
      const record = registry?.accounts.find((entry) => entry.accountRef === activeRef);
      if (record) {
        this.activeAccountRef = activeRef;
        await this.verifyAndActivate(record, { resolveIdentity: true });
      } else {
        this.activeAccountRef = undefined;
        await this.projectFallback(undefined, undefined);
      }
    } else {
      this.activeAccountRef = undefined;
      if (registry) {
        await this.projectFallback(undefined, undefined);
      } else {
        await this.projectFallback(migrated.fallbackLease);
      }
    }
    this.started = true;
    this.attachRegistryWatcher();
  }

  watch(): void {
    if (this.disposed) return;
    this.attachActiveWatch();
    void this.refreshActiveProjection().catch(() => undefined);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.started = false;
    this.refreshVersion += 1;
    this.activeVersion += 1;
    this.stopActiveWatch?.();
    this.stopActiveWatch = undefined;
    this.clearRefreshTimer();
    this.closeRegistryWatcher();
    this.activeProjection = undefined;
    this.fallbackLease = undefined;
    this.fallbackIdentity = undefined;
    this.authContext.setAuthContext(undefined);
    for (const attempt of this.attempts.values()) {
      if (attempt.state === "pending" && !attempt.committed) {
        attempt.cancelled = true;
        void attempt.core.cancelLogin().catch(() => undefined);
        void this.store.removeSlotDirectory(attempt.slotId).catch(() => undefined);
      }
    }
    this.attempts.clear();
    this.rounds.clear();
    this.blockedAccounts.clear();
  }

  invalidateAuth(rejectedAccessToken?: string, loginEpoch?: string): void {
    if (this.disposed) return;
    this.authContext.invalidator(rejectedAccessToken, loginEpoch);
    const token = optionalString(rejectedAccessToken);
    const epoch = optionalString(loginEpoch);
    let matched = false;
    for (const round of this.rounds.values()) {
      const context = round.reader.getter();
      if (!context) continue;
      if (token && context.accessToken !== token) continue;
      if (epoch && context.loginEpoch !== epoch) continue;
      round.reader.invalidator(rejectedAccessToken, loginEpoch);
      matched = true;
      void this.refreshRound(round, rejectedAccessToken, loginEpoch).catch(
        () => undefined,
      );
    }
    if (
      !matched &&
      this.canUseLegacySharedFallback() &&
      this.fallbackLease &&
      (!token || this.fallbackLease.accessToken === token)
    ) {
      void this.refreshFallback(rejectedAccessToken, loginEpoch).catch(
        () => undefined,
      );
    }
  }

  /* ------------------------------------------------------------------ */
  /* Account operations (wire)                                          */
  /* ------------------------------------------------------------------ */

  async listAccounts(): Promise<WebuiAccountSnapshot> {
    return this.snapshot();
  }

  async switchAccount(request: {
    readonly accountRef: string;
    readonly expectedRevision: number;
  }): Promise<WebuiAccountSnapshot> {
    const initial = await this.readUsableRegistry();
    const target = initial.registry.accounts.find(
      (entry) => entry.accountRef === request.accountRef,
    );
    if (!target) {
      throw new WebuiAccountError({
        reasonCode: "ACCOUNT_UNAVAILABLE",
        message: "The requested account no longer exists.",
        accountRef: request.accountRef,
      });
    }
    if (target.accountRef === initial.registry.activeRef) {
      return this.toSnapshot(initial.registry);
    }
    if (initial.registry.revision !== request.expectedRevision) {
      return this.toSnapshot(initial.registry);
    }
    if (this.blockedAccounts.has(target.accountRef)) {
      this.assertAccountUsable(target);
    }
    if (target.status === "reauth") {
      throw new WebuiAccountError({
        reasonCode: "REAUTH_REQUIRED",
        message: "The account needs to sign in again.",
        accountRef: target.accountRef,
      });
    }
    const verified = await this.verifyAccountCredential(target, true);
    if (!verified.ok) {
      await this.markStatus(
        target.accountRef,
        verified.status,
        verified.reasonCode,
      ).catch(() => undefined);
      throw new WebuiAccountError({
        reasonCode: verified.reasonCode,
        message: verified.message,
        accountRef: target.accountRef,
      });
    }
    const switched = await this.store.withMutation(async () => {
      const current = await this.readUsableRegistry();
      const freshTarget = current.registry.accounts.find(
        (entry) => entry.accountRef === request.accountRef,
      );
      if (!freshTarget) {
        throw new WebuiAccountError({
          reasonCode: "ACCOUNT_UNAVAILABLE",
          message: "The requested account no longer exists.",
          accountRef: request.accountRef,
        });
      }
      if (current.registry.revision !== request.expectedRevision) {
        return { snapshot: this.toSnapshot(current.registry), committed: false };
      }
      if (current.registry.activeRef === freshTarget.accountRef) {
        return { snapshot: this.toSnapshot(current.registry), committed: false };
      }
      const nowMs = this.now();
      const next: RegistryDocument = {
        ...current.registry,
        revision: current.registry.revision + 1,
        activeRef: freshTarget.accountRef,
        accounts: current.registry.accounts.map((entry) =>
          entry.accountRef === freshTarget.accountRef
            ? {
                ...entry,
                status: "ready" as const,
                ...(verified.identity ? { identity: verified.identity } : {}),
                lastUsedAtMs: nowMs,
                updatedAtMs: nowMs,
              }
            : entry,
        ),
      };
      await this.store.writeRegistry(next);
      this.cachedRegistry = next;
      return { snapshot: this.toSnapshot(next), committed: true, registry: next, target: freshTarget };
    });
    if (!switched.committed) return switched.snapshot;
    await this.commitActiveProjection(
      switched.target!,
      verified.lease,
      verified.identity,
    );
    this.notifyRevision(switched.registry!.revision);
    return switched.snapshot;
  }

  async beginAccountLogin(
    request: WebuiAccountLoginRequest = {},
  ): Promise<WebuiAccountLoginView> {
    const intent = request.intent ?? "add";
    let registry: RegistryDocument;
    try {
      registry = (await this.readUsableRegistry()).registry;
    } catch (error) {
      return {
        state: "error",
        intent,
        ...(request.accountRef ? { accountRef: request.accountRef } : {}),
        error: error instanceof Error ? error.message : String(error),
        reasonCode: error instanceof WebuiAccountError ? error.reasonCode : "ACCOUNT_UNAVAILABLE",
      };
    }
    let target: StoredAccountRecord | undefined;
    if (intent === "reauth") {
      if (!request.accountRef) {
        return {
          state: "error",
          intent,
          error: "Re-authorization requires an account reference.",
          reasonCode: "ACCOUNT_UNAVAILABLE",
        };
      }
      target = registry.accounts.find(
        (entry) => entry.accountRef === request.accountRef,
      );
      if (!target) {
        return {
          state: "error",
          intent,
          accountRef: request.accountRef,
          error: "The account to re-authorize no longer exists.",
          reasonCode: "ACCOUNT_UNAVAILABLE",
        };
      }
    }
    const attemptId = randomUUID();
    const slotId = randomUUID();
    const slot: WebuiSlot = { kind: "webui", slotId };
    await this.store.prepareSlotDirectory(slotId);
    await this.store.writePendingSlot({
      slotId,
      pid: process.pid,
      startedAtMs: this.now(),
      intent,
      ...(target ? { accountRef: target.accountRef } : {}),
    });
    const core = this.createCore({
      dataDir: this.store.slotDataDir(slotId),
      slotKind: "webui",
      slotId,
      ...(target ? { accountRef: target.accountRef } : {}),
    });
    const attempt: LoginAttempt = {
      attemptId,
      intent,
      ...(target
        ? {
            targetAccountRef: target.accountRef,
            expectedIdentityKey: target.identityKey,
          }
        : {}),
      activeRefAtBegin: registry.activeRef,
      slotId,
      core,
      createdRevision: registry.revision,
      state: "pending",
      cancelled: false,
      committed: false,
      loginSettled: Promise.resolve(),
    };
    this.attempts.set(attemptId, attempt);
    const settled = this.runLoginAttempt(attempt);
    attempt.loginSettled = settled;
    // Wait for the prompt, attempt settlement, or the capture timeout.
    return new Promise<WebuiAccountLoginView>((resolvePromise) => {
      let done = false;
      const finish = (view: WebuiAccountLoginView) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearInterval(poller);
        resolvePromise(view);
      };
      const timer = setTimeout(
        () => finish(this.attemptView(attempt)),
        this.promptCaptureTimeoutMs,
      );
      timer.unref?.();
      const poller = setInterval(() => {
        if (done) return;
        if (attempt.prompt || attempt.state !== "pending") {
          finish(this.attemptView(attempt));
        }
      }, 10);
      poller.unref?.();
      void settled.then(() => {
        if (!done) finish(this.attemptView(attempt));
      });
    });
  }

  async getAccountLoginStatus(
    request: WebuiAccountLoginStatusRequest = {},
  ): Promise<WebuiAccountLoginView> {
    const attemptId = optionalString(request.attemptId);
    if (attemptId) {
      const attempt = this.attempts.get(attemptId);
      if (!attempt) return { state: "idle" };
      return this.attemptView(attempt);
    }
    try {
      const snapshot = await this.snapshot();
      if (snapshot.activeRef) {
        return { state: "authenticated", accountRef: snapshot.activeRef };
      }
    } catch {
      // A corrupt registry is not a signed-in account; report idle rather than guessing.
    }
    return { state: "idle" };
  }

  async cancelAccountLogin(
    request: WebuiCancelAccountLoginRequest,
  ): Promise<void> {
    const attemptId = optionalString(request.attemptId);
    if (!attemptId) return;
    const attempt = this.attempts.get(attemptId);
    if (!attempt || attempt.state !== "pending") return;
    attempt.cancelled = true;
    attempt.state = "idle";
    attempt.prompt = undefined;
    this.attempts.delete(attemptId);
    await attempt.core.cancelLogin().catch(() => undefined);
    if (!attempt.committed) await this.store.removeSlotDirectory(attempt.slotId);
  }

  async signOut(request: WebuiSignOutRequest): Promise<WebuiSignOutResult> {
    if (this.disposed) {
      throw new WebuiAccountError({
        reasonCode: "ACCOUNT_UNAVAILABLE",
        message: "The WebUI runtime is closed.",
        accountRef: request.accountRef,
      });
    }
    const initial = await this.readUsableRegistry();
    const target = initial.registry.accounts.find(
      (entry) => entry.accountRef === request.accountRef,
    );
    if (!target) {
      throw new WebuiAccountError({
        reasonCode: "ACCOUNT_UNAVAILABLE",
        message: "The account to sign out no longer exists.",
        accountRef: request.accountRef,
      });
    }
    if (initial.registry.revision !== request.expectedRevision) {
      throw new WebuiAccountError({
        reasonCode: "ACTIVE_ACCOUNT_CHANGED",
        message: "The account directory changed; refresh before signing out.",
        accountRef: request.accountRef,
      });
    }
    this.blockedAccounts.add(target.accountRef);
    const slotKind = target.slot.kind;
    try {
      // Mark it non-bindable before any network revocation starts.
      await this.markStatus(target.accountRef, "reauth", "REAUTH_REQUIRED");
      let revocation: "revoked" | "failed" | "skipped" = "skipped";
      if (request.scope === "remote") {
        const core = this.getCore(target.slot).core;
        try {
          const result = await core.logout({ revoke: true });
          revocation = result.status === "anonymous" ? "revoked" : "failed";
          if (result.status !== "anonymous") {
            await core.logout({ revoke: false }).catch(() => undefined);
          }
        } catch {
          revocation = "failed";
          await core.logout({ revoke: false }).catch(() => undefined);
        }
      }
      if (target.slot.kind === "webui") {
        this.coreEntries.delete(slotKeyOf(target.slot));
        this.rounds.delete(roundKeyOf(target.accountRef, target.authorizationRevision));
        await this.store.removeSlotDirectory(target.slot.slotId);
      }
      const final = await this.store.withMutation(async () => {
        const current = await this.readUsableRegistry();
        const stillThere = current.registry.accounts.find(
          (entry) => entry.accountRef === request.accountRef,
        );
        if (!stillThere) return current.registry;
        const remaining = current.registry.accounts.filter(
          (entry) => entry.accountRef !== request.accountRef,
        );
        const nowMs = this.now();
        const activeRef =
          current.registry.activeRef === request.accountRef
            ? undefined
            : current.registry.activeRef;
        const detachedSharedLogin =
          target.slot.kind === "shared" && request.scope === "local"
            ? {
                identityKey: stillThere.identityKey,
                ...(stillThere.loginEpoch !== undefined
                  ? { loginEpoch: stillThere.loginEpoch }
                  : {}),
              }
            : request.scope === "remote" && target.slot.kind === "shared"
              ? undefined
              : current.registry.detachedSharedLogin;
        const next: RegistryDocument = {
          schemaVersion: REGISTRY_SCHEMA_VERSION,
          revision: current.registry.revision + 1,
          ...(activeRef ? { activeRef } : {}),
          accounts: remaining,
          ...(current.registry.pendingCleanupSlotIds?.length
            ? { pendingCleanupSlotIds: current.registry.pendingCleanupSlotIds }
            : {}),
          ...(detachedSharedLogin ? { detachedSharedLogin } : {}),
        };
        await this.store.writeRegistry(next);
        this.cachedRegistry = next;
        return next;
      });
      this.usageClients.delete(target.accountRef);
      this.checkinClients.delete(target.accountRef);
      const wasActive = initial.registry.activeRef === target.accountRef;
      if (wasActive) {
        this.activeAccountRef = undefined;
        this.activeProjection = undefined;
        this.stopActiveWatch?.();
        this.stopActiveWatch = undefined;
        this.clearRefreshTimer();
        this.authContext.setAuthContext(undefined);
        this.activeVersion += 1;
        this.refreshVersion += 1;
      }
      this.notifyRevision(final.revision);
      return {
        success: true,
        accountRef: target.accountRef,
        scope: request.scope as WebuiSignOutScope,
        slotKind,
        revocation,
        snapshot: this.toSnapshot(final),
      };
    } finally {
      this.blockedAccounts.delete(target.accountRef);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Account-scoped current-identity operations                         */
  /* ------------------------------------------------------------------ */

  async getUsageQuota(
    request?: WebuiAccountTargetRequest & { readonly forceRefresh?: boolean },
  ): Promise<WebuiUsageQuotaResult> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) {
      return this.fallbackUsageQuota.getUsageQuota({
        ...(request?.forceRefresh === true ? { forceRefresh: true } : {}),
      });
    }
    return this.usageClientFor(target.accountRef).getUsageQuota({
      ...(request?.forceRefresh === true ? { forceRefresh: true } : {}),
    });
  }

  async getCreditFallback(
    request?: WebuiAccountTargetRequest,
  ): Promise<WebuiCreditFallbackView> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackUsageQuota.getCreditFallback();
    return this.usageClientFor(target.accountRef).getCreditFallback();
  }

  async setCreditFallback(
    request: WebuiAccountTargetRequest & { readonly enabled: boolean },
  ): Promise<WebuiCreditFallbackView> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) {
      return this.fallbackUsageQuota.setCreditFallback({ enabled: request.enabled });
    }
    return this.usageClientFor(target.accountRef).setCreditFallback({
      enabled: request.enabled,
    });
  }

  async listResetCards(
    request?: WebuiAccountTargetRequest & {
      readonly page?: number;
      readonly size?: number;
    },
  ): Promise<WebuiResetCardListResult> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackUsageQuota.listResetCards(request);
    return this.usageClientFor(target.accountRef).listResetCards(request);
  }

  async useResetCard(
    request: WebuiAccountTargetRequest & {
      readonly sourceType?: string;
      readonly outBizNo?: string;
    },
  ): Promise<WebuiResetCardUseResult> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackUsageQuota.useResetCard(request);
    return this.usageClientFor(target.accountRef).useResetCard(request);
  }

  async queryResetCardFlows(
    request?: WebuiAccountTargetRequest & {
      readonly page?: number;
      readonly size?: number;
      readonly createTimeMs?: number;
    },
  ): Promise<WebuiResetCardFlowsResult> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackUsageQuota.queryResetCardFlows(request);
    return this.usageClientFor(target.accountRef).queryResetCardFlows(request);
  }

  async getAccountUsageSummary(
    request?: WebuiAccountTargetRequest,
  ): Promise<WebuiUsageSummaryView> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackUsageQuota.getUsageSummary();
    return this.usageClientFor(target.accountRef).getUsageSummary();
  }

  async getAccountProfile(
    request?: WebuiAccountTargetRequest,
  ): Promise<WebuiAccountProfileView> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackUsageQuota.getAccountProfile();
    const profile = await this.usageClientFor(target.accountRef).getAccountProfile();
    await this.updateProfileCache(target.accountRef, profile).catch(() => undefined);
    return profile;
  }

  async getSigninPanel(
    request?: WebuiAccountTargetRequest,
  ): Promise<WebuiSigninPanelView> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackCheckin.getSigninPanel();
    return this.checkinClientFor(target.accountRef).getSigninPanel();
  }

  async claimSignin(
    request?: WebuiAccountTargetRequest,
  ): Promise<WebuiClaimSigninView> {
    const target = await this.resolveTarget(request);
    if (!target.accountRef) return this.fallbackCheckin.claimSignin();
    return this.checkinClientFor(target.accountRef).claimSignin();
  }

  /* ------------------------------------------------------------------ */
  /* ManagedAccountsPort                                                */
  /* ------------------------------------------------------------------ */

  private async bindManagedAccount(
    source: ManagedSource,
    expectedRevision?: number,
  ): Promise<PrincipalBinding> {
    const read = await this.store.readRegistry();
    if (read.kind === "corrupt") {
      throw this.portError(
        "ACCOUNT_UNAVAILABLE",
        `The account registry is unreadable (${read.detail}); it was not modified.`,
      );
    }
    const registry = read.kind === "ok" ? read.registry : emptyRegistry();
    this.cachedRegistry = registry;
    const snapshot = this.toManagedSnapshot(this.toSnapshot(registry));
    if (expectedRevision !== undefined && expectedRevision !== registry.revision) {
      throw this.portError(
        "ACTIVE_ACCOUNT_CHANGED",
        "The account directory changed; refresh the selection.",
        undefined,
        snapshot,
      );
    }
    let accountRef: string | undefined;
    if (source.kind === "follow-active") {
      accountRef = registry.activeRef;
      if (!accountRef) {
        throw this.portError(
          "ACCOUNT_UNAVAILABLE",
          "No active account is selected.",
          undefined,
          snapshot,
        );
      }
    } else {
      accountRef = source.accountRef;
    }
    const record = registry.accounts.find((entry) => entry.accountRef === accountRef);
    if (!record) {
      throw this.portError(
        "ACCOUNT_UNAVAILABLE",
        "The requested account is not available.",
        accountRef,
        snapshot,
      );
    }
    if (this.blockedAccounts.has(record.accountRef)) {
      throw this.portError(
        "REAUTH_REQUIRED",
        "The account is being signed out.",
        record.accountRef,
        snapshot,
      );
    }
    if (record.status === "reauth") {
      throw this.portError(
        "REAUTH_REQUIRED",
        "The account needs to sign in again.",
        record.accountRef,
        snapshot,
      );
    }
    if (record.status === "unverified") {
      throw this.portError(
        "IDENTITY_UNVERIFIED",
        "The account identity could not be verified.",
        record.accountRef,
        snapshot,
      );
    }
    return {
      accountRef: record.accountRef,
      authorizationRevision: record.authorizationRevision,
    };
  }

  private async openManagedAccount(binding: PrincipalBinding): Promise<BoundAuth> {
    const read = await this.store.readRegistry();
    if (read.kind === "corrupt") {
      throw this.portError(
        "ACCOUNT_UNAVAILABLE",
        `The account registry is unreadable (${read.detail}); it was not modified.`,
        binding.accountRef,
      );
    }
    const registry = read.kind === "ok" ? read.registry : emptyRegistry();
    this.cachedRegistry = registry;
    const snapshot = this.toManagedSnapshot(this.toSnapshot(registry));
    const record = registry.accounts.find(
      (entry) => entry.accountRef === binding.accountRef,
    );
    if (!record) {
      throw this.portError(
        "ACCOUNT_UNAVAILABLE",
        "The bound account no longer exists.",
        binding.accountRef,
        snapshot,
      );
    }
    if (this.blockedAccounts.has(record.accountRef)) {
      throw this.portError(
        "REAUTH_REQUIRED",
        "The account is being signed out.",
        record.accountRef,
        snapshot,
      );
    }
    if (record.authorizationRevision !== binding.authorizationRevision) {
      throw this.portError(
        "AUTHORIZATION_CHANGED",
        "The account authorization was replaced; re-select and submit again.",
        record.accountRef,
        snapshot,
        record.authorizationRevision,
      );
    }
    if (record.status === "reauth") {
      throw this.portError(
        "REAUTH_REQUIRED",
        "The account needs to sign in again.",
        record.accountRef,
        snapshot,
        record.authorizationRevision,
      );
    }
    if (record.status === "unverified") {
      throw this.portError(
        "IDENTITY_UNVERIFIED",
        "The account identity could not be verified.",
        record.accountRef,
        snapshot,
        record.authorizationRevision,
      );
    }
    const entry = this.getCore(record.slot);
    let lease: AccessTokenLease;
    try {
      lease = await entry.core.getAccessToken({
        requiredScopes: [...MCODE_OAUTH_SCOPES],
        minValidityMs: 30_000,
      });
    } catch (error) {
      if (requiresInteractiveLogin(error)) {
        await this.markStatus(record.accountRef, "reauth", "REAUTH_REQUIRED").catch(
          () => undefined,
        );
        throw this.portError(
          "REAUTH_REQUIRED",
          "The account authorization is no longer valid.",
          record.accountRef,
          this.toManagedSnapshot(await this.snapshot().catch(() => this.toSnapshot(registry))),
          record.authorizationRevision,
        );
      }
      throw this.portError(
        "IDENTITY_UNVERIFIED",
        error instanceof Error ? error.message : String(error),
        record.accountRef,
        snapshot,
        record.authorizationRevision,
      );
    }
    if (optionalString(lease.loginEpoch) !== record.loginEpoch) {
      await this.markStatus(record.accountRef, "reauth", "AUTHORIZATION_CHANGED").catch(
        () => undefined,
      );
      throw this.portError(
        "AUTHORIZATION_CHANGED",
        "The stored authorization round no longer matches this account.",
        record.accountRef,
        this.toManagedSnapshot(await this.snapshot().catch(() => this.toSnapshot(registry))),
        record.authorizationRevision,
      );
    }
    let identity = record.identity;
    if (!identity) {
      const resolved = await this.resolveIdentity(entry.core, lease);
      if (!resolved) {
        await this.markStatus(record.accountRef, "unverified", "IDENTITY_UNVERIFIED").catch(
          () => undefined,
        );
        throw this.portError(
          "IDENTITY_UNVERIFIED",
          "The account identity could not be verified.",
          record.accountRef,
          this.toManagedSnapshot(await this.snapshot().catch(() => this.toSnapshot(registry))),
          record.authorizationRevision,
        );
      }
      if (
        computeIdentityKey(this.buildEnv, this.region, resolved.realUserID) !==
        record.identityKey
      ) {
        await this.markStatus(
          record.accountRef,
          "reauth",
          "AUTHORIZATION_CHANGED",
        ).catch(() => undefined);
        throw this.portError(
          "AUTHORIZATION_CHANGED",
          "The stored authorization now belongs to a different identity.",
          record.accountRef,
          this.toManagedSnapshot(await this.snapshot().catch(() => this.toSnapshot(registry))),
          record.authorizationRevision,
        );
      }
      identity = resolved;
      await this.persistIdentity(record.accountRef, identity).catch(() => undefined);
    }
    const round = await this.projectRound(record, entry, lease, identity);
    return {
      binding: {
        accountRef: record.accountRef,
        authorizationRevision: record.authorizationRevision,
      },
      authContextGetter: () => {
        const current = this.recordFor(record.accountRef);
        if (
          !current ||
          current.authorizationRevision !== record.authorizationRevision ||
          current.status !== "ready" ||
          this.disposed
        ) {
          return undefined;
        }
        return round.reader.getter();
      },
      authContextInvalidator: async (rejectedAccessToken, loginEpoch) => {
        await this.invalidateRound(
          round,
          rejectedAccessToken,
          loginEpoch,
        ).catch(() => undefined);
      },
      release: () => undefined,
    };
  }

  private portError(
    code:
      | "ACTIVE_ACCOUNT_CHANGED"
      | "ACCOUNT_UNAVAILABLE"
      | "IDENTITY_UNVERIFIED"
      | "REAUTH_REQUIRED"
      | "AUTHORIZATION_CHANGED"
      | "MODEL_SOURCE_UNAVAILABLE",
    message: string,
    accountRef?: string,
    snapshot?: ManagedAccountsSnapshot,
    authorizationRevision?: string,
  ): ManagedAccountsPortError {
    return new ManagedAccountsPortError({
      code,
      message,
      ...(accountRef ? { accountRef } : {}),
      ...(authorizationRevision ? { authorizationRevision } : {}),
      ...(snapshot ? { snapshot } : {}),
    });
  }

  /* ------------------------------------------------------------------ */
  /* Login attempt lifecycle                                            */
  /* ------------------------------------------------------------------ */

  private async runLoginAttempt(attempt: LoginAttempt): Promise<void> {
    try {
      await attempt.core.login({
        onDeviceAuthorization: (authorization) => {
          if (attempt.cancelled || attempt.state !== "pending") return;
          attempt.prompt = {
            userCode: authorization.userCode,
            verificationUri: authorization.verificationUri,
            ...(authorization.verificationUriComplete
              ? { verificationUriComplete: authorization.verificationUriComplete }
              : {}),
            expiresAtMs: this.now() + authorization.expiresInSec * 1_000,
          };
        },
      });
      if (attempt.cancelled || this.disposed || attempt.state !== "pending") {
        if (!attempt.committed) await this.store.removeSlotDirectory(attempt.slotId);
        return;
      }
      const lease = await attempt.core.getAccessToken({
        requiredScopes: [...MCODE_OAUTH_SCOPES],
        minValidityMs: 0,
      });
      if (attempt.cancelled || this.disposed || attempt.state !== "pending") {
        if (!attempt.committed) await this.store.removeSlotDirectory(attempt.slotId);
        return;
      }
      const identity = await this.resolveIdentity(attempt.core, lease);
      if (!identity) {
        attempt.state = "error";
        attempt.error = "The signed-in identity could not be verified.";
        attempt.reasonCode = "IDENTITY_UNVERIFIED";
        await this.store.removeSlotDirectory(attempt.slotId);
        return;
      }
      const metadata = await this.readProfileMetadata(attempt.core, lease, identity);
      if (attempt.cancelled || this.disposed || attempt.state !== "pending") {
        if (!attempt.committed) await this.store.removeSlotDirectory(attempt.slotId);
        return;
      }
      if (
        attempt.intent === "reauth" &&
        attempt.expectedIdentityKey !==
          computeIdentityKey(this.buildEnv, this.region, identity.realUserID)
      ) {
        attempt.state = "error";
        attempt.error = "The signed-in account does not match the account being re-authorized.";
        attempt.reasonCode = "IDENTITY_MISMATCH";
        await this.store.removeSlotDirectory(attempt.slotId);
        return;
      }
      attempt.state = "committing";
      const outcome = await this.commitLoginAttempt(
        attempt,
        lease,
        identity,
        metadata,
      );
      attempt.state = outcome.state;
      if (outcome.state === "error") {
        attempt.error = outcome.error;
        attempt.reasonCode = outcome.reasonCode;
        if (!outcome.committed) await this.store.removeSlotDirectory(attempt.slotId);
      } else {
        attempt.resultAccountRef = outcome.accountRef;
        attempt.activated = outcome.activated;
      }
    } catch (error) {
      if (attempt.cancelled || this.disposed) return;
      attempt.state = "error";
      attempt.error = error instanceof Error ? error.message : String(error);
      attempt.reasonCode = requiresInteractiveLogin(error)
        ? "REAUTH_REQUIRED"
        : "IDENTITY_UNVERIFIED";
      if (!attempt.committed) await this.store.removeSlotDirectory(attempt.slotId);
    }
  }

  private async commitLoginAttempt(
    attempt: LoginAttempt,
    lease: AccessTokenLease,
    identity: StoredIdentity,
    metadata: { readonly displayName: string; readonly avatarUrl?: string },
  ): Promise<
    | {
        readonly state: "authenticated";
        readonly committed: boolean;
        readonly accountRef: string;
        readonly activated: boolean;
      }
    | {
        readonly state: "error";
        readonly committed: boolean;
        readonly error: string;
        readonly reasonCode: string;
      }
  > {
    const identityKey = computeIdentityKey(
      this.buildEnv,
      this.region,
      identity.realUserID,
    );
    const loginEpoch = optionalString(lease.loginEpoch);
    const authorizationRevision = randomUUID();
    const slot: WebuiSlot = { kind: "webui", slotId: attempt.slotId };
    const result = await this.store.withMutation(async () => {
      const current = await this.readUsableRegistry();
      if (
        attempt.cancelled ||
        this.disposed ||
        (attempt.state !== "pending" && attempt.state !== "committing") ||
        current.registry.revision < attempt.createdRevision
      ) {
        return {
          state: "error" as const,
          committed: false,
          error: "The login attempt was cancelled.",
          reasonCode: "ACCOUNT_UNAVAILABLE",
          cleanup: [] as string[],
        };
      }
      const nowMs = this.now();
      if (attempt.intent === "reauth") {
        const target = current.registry.accounts.find(
          (entry) => entry.accountRef === attempt.targetAccountRef,
        );
        if (!target) {
          return {
            state: "error" as const,
            committed: false,
            error: "The account to re-authorize no longer exists.",
            reasonCode: "ACCOUNT_UNAVAILABLE",
            cleanup: [] as string[],
          };
        }
        if (target.identityKey !== identityKey) {
          return {
            state: "error" as const,
            committed: false,
            error: "The signed-in account does not match the account being re-authorized.",
            reasonCode: "IDENTITY_MISMATCH",
            cleanup: [] as string[],
          };
        }
        const updatedRecord: StoredAccountRecord = {
          ...target,
          displayName: metadata.displayName || fallbackDisplayName(target.accountRef),
          ...(metadata.avatarUrl ? { avatarUrl: metadata.avatarUrl } : {}),
          slot,
          authorizationRevision,
          ...(loginEpoch ? { loginEpoch } : {}),
          status: "ready",
          identity,
          updatedAtMs: nowMs,
          lastUsedAtMs: nowMs,
        };
        const next: RegistryDocument = {
          schemaVersion: REGISTRY_SCHEMA_VERSION,
          revision: current.registry.revision + 1,
          ...(current.registry.activeRef
            ? { activeRef: current.registry.activeRef }
            : {}),
          accounts: current.registry.accounts.map((entry) =>
            entry.accountRef === target.accountRef ? updatedRecord : entry,
          ),
          ...(current.registry.pendingCleanupSlotIds?.length
            ? { pendingCleanupSlotIds: current.registry.pendingCleanupSlotIds }
            : {}),
          ...(current.registry.detachedSharedLogin
            ? { detachedSharedLogin: current.registry.detachedSharedLogin }
            : {}),
        };
        await this.store.writeRegistry(next);
        this.cachedRegistry = next;
        attempt.committed = true;
        const entry = this.ensureCoreEntry(slot, attempt.core);
        const round = await this.projectRound(
          updatedRecord,
          entry,
          lease,
          identity,
        );
        if (current.registry.activeRef === target.accountRef) {
          await this.activateRecord(updatedRecord, round, lease, identity);
        }
        return {
          state: "authenticated" as const,
          committed: true,
          accountRef: target.accountRef,
          activated: next.activeRef === target.accountRef,
          revision: next.revision,
          cleanup:
            target.slot.kind === "webui" && target.slot.slotId !== attempt.slotId
              ? [target.slot.slotId]
              : [],
        };
      }
      // Adding an account: dedupe by identity.
      const existing = current.registry.accounts.find(
        (entry) => entry.identityKey === identityKey,
      );
      if (existing) {
        const cleanup = [attempt.slotId];
        if (existing.status !== "ready") {
          // The duplicate login just proved the identity; refresh the existing
          // entry's authorization instead of leaving a stale candidate behind.
          const updatedRecord: StoredAccountRecord = {
            ...existing,
            displayName: metadata.displayName || fallbackDisplayName(existing.accountRef),
            ...(metadata.avatarUrl ? { avatarUrl: metadata.avatarUrl } : {}),
            slot,
            authorizationRevision,
            ...(loginEpoch ? { loginEpoch } : {}),
            status: "ready",
            identity,
            updatedAtMs: nowMs,
            lastUsedAtMs: nowMs,
          };
          const next: RegistryDocument = {
            schemaVersion: REGISTRY_SCHEMA_VERSION,
            revision: current.registry.revision + 1,
            ...(current.registry.activeRef
              ? { activeRef: current.registry.activeRef }
              : {}),
            accounts: current.registry.accounts.map((entry) =>
              entry.accountRef === existing.accountRef ? updatedRecord : entry,
            ),
            ...(current.registry.pendingCleanupSlotIds?.length
              ? { pendingCleanupSlotIds: current.registry.pendingCleanupSlotIds }
              : {}),
            ...(current.registry.detachedSharedLogin
              ? { detachedSharedLogin: current.registry.detachedSharedLogin }
              : {}),
          };
          await this.store.writeRegistry(next);
          this.cachedRegistry = next;
          const entry = this.ensureCoreEntry(slot, attempt.core);
          const round = await this.projectRound(
            updatedRecord,
            entry,
            lease,
            identity,
          );
          if (current.registry.activeRef === existing.accountRef) {
            await this.activateRecord(updatedRecord, round, lease, identity);
          }
          if (existing.slot.kind === "webui" && existing.slot.slotId !== attempt.slotId) {
            cleanup.push(existing.slot.slotId);
          }
          attempt.committed = true;
          return {
            state: "authenticated" as const,
            committed: true,
            accountRef: existing.accountRef,
            activated: next.activeRef === existing.accountRef,
            revision: next.revision,
            cleanup,
          };
        }
        const activate =
          current.registry.activeRef === attempt.activeRefAtBegin &&
          current.registry.activeRef !== existing.accountRef;
        if (!activate) {
          attempt.committed = true;
          return {
            state: "authenticated" as const,
            committed: true,
            accountRef: existing.accountRef,
            activated: false,
            revision: current.registry.revision,
            cleanup,
          };
        }
        const updatedRecord: StoredAccountRecord = {
          ...existing,
          lastUsedAtMs: nowMs,
          updatedAtMs: nowMs,
        };
        const next: RegistryDocument = {
          schemaVersion: REGISTRY_SCHEMA_VERSION,
          revision: current.registry.revision + 1,
          activeRef: existing.accountRef,
          accounts: current.registry.accounts.map((entry) =>
            entry.accountRef === existing.accountRef ? updatedRecord : entry,
          ),
          ...(current.registry.pendingCleanupSlotIds?.length
            ? { pendingCleanupSlotIds: current.registry.pendingCleanupSlotIds }
            : {}),
          ...(current.registry.detachedSharedLogin
            ? { detachedSharedLogin: current.registry.detachedSharedLogin }
            : {}),
        };
        await this.store.writeRegistry(next);
        this.cachedRegistry = next;
        const existingCore = this.getCore(existing.slot);
        const existingLease = await existingCore.core
          .getAccessToken({ requiredScopes: [...MCODE_OAUTH_SCOPES], minValidityMs: 0 })
          .catch(() => lease);
        const existingIdentity = existing.identity ?? identity;
        const round = await this.projectRound(
          updatedRecord,
          existingCore,
          existingLease,
          existingIdentity,
        );
        await this.activateRecord(updatedRecord, round, existingLease, existingIdentity);
        attempt.committed = true;
        return {
          state: "authenticated" as const,
          committed: true,
          accountRef: existing.accountRef,
          activated: true,
          revision: next.revision,
          cleanup,
        };
      }
      const accountRef = randomUUID();
      const record: StoredAccountRecord = {
        accountRef,
        identityKey,
        displayName: metadata.displayName || fallbackDisplayName(accountRef),
        ...(metadata.avatarUrl ? { avatarUrl: metadata.avatarUrl } : {}),
        slot,
        authorizationRevision,
        ...(loginEpoch ? { loginEpoch } : {}),
        status: "ready",
        identity,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        lastUsedAtMs: nowMs,
      };
      const activate = current.registry.activeRef === attempt.activeRefAtBegin;
      const next: RegistryDocument = {
        schemaVersion: REGISTRY_SCHEMA_VERSION,
        revision: current.registry.revision + 1,
        ...(activate
          ? { activeRef: accountRef }
          : current.registry.activeRef
            ? { activeRef: current.registry.activeRef }
            : {}),
        accounts: [...current.registry.accounts, record],
        ...(current.registry.pendingCleanupSlotIds?.length
          ? { pendingCleanupSlotIds: current.registry.pendingCleanupSlotIds }
          : {}),
        ...(current.registry.detachedSharedLogin
          ? { detachedSharedLogin: current.registry.detachedSharedLogin }
          : {}),
      };
      await this.store.writeRegistry(next);
      this.cachedRegistry = next;
      attempt.committed = true;
      const entry = this.ensureCoreEntry(slot, attempt.core);
      const round = await this.projectRound(record, entry, lease, identity);
      if (activate) {
        await this.activateRecord(record, round, lease, identity);
      }
      return {
        state: "authenticated" as const,
        committed: true,
        accountRef,
        activated: activate,
        revision: next.revision,
        cleanup: [] as string[],
      };
    });
    if (result.state === "authenticated" && result.cleanup.length > 0) {
      await this.store.cleanupSlotIds(result.cleanup);
    }
    if (result.state === "authenticated") {
      this.notifyRevision(result.revision);
      return {
        state: result.state,
        committed: result.committed,
        accountRef: result.accountRef,
        activated: result.activated,
      };
    }
    return {
      state: result.state,
      committed: result.committed,
      error: result.error,
      reasonCode: result.reasonCode,
    };
  }

  private attemptView(attempt: LoginAttempt): WebuiAccountLoginView {
    if (attempt.state === "authenticated") {
      return {
        state: "authenticated",
        attemptId: attempt.attemptId,
        ...(attempt.resultAccountRef ? { accountRef: attempt.resultAccountRef } : {}),
        ...(attempt.activated !== undefined ? { activated: attempt.activated } : {}),
      };
    }
    if (attempt.state === "error") {
      return {
        state: "error",
        attemptId: attempt.attemptId,
        intent: attempt.intent,
        ...(attempt.targetAccountRef ? { accountRef: attempt.targetAccountRef } : {}),
        error: attempt.error ?? "Account login failed.",
        ...(attempt.reasonCode ? { reasonCode: attempt.reasonCode } : {}),
      };
    }
    if (attempt.state === "idle") return { state: "idle" };
    if (attempt.state === "committing") {
      return {
        state: "pending",
        attemptId: attempt.attemptId,
        intent: attempt.intent,
        ...(attempt.targetAccountRef ? { accountRef: attempt.targetAccountRef } : {}),
        ...(attempt.prompt ? { prompt: attempt.prompt } : {}),
      };
    }
    return {
      state: "pending",
      attemptId: attempt.attemptId,
      intent: attempt.intent,
      ...(attempt.targetAccountRef ? { accountRef: attempt.targetAccountRef } : {}),
      ...(attempt.prompt ? { prompt: attempt.prompt } : {}),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Verification, projection and refresh                               */
  /* ------------------------------------------------------------------ */

  private async verifyAccountCredential(
    record: StoredAccountRecord,
    resolveIdentity: boolean,
  ): Promise<
    | {
        readonly ok: true;
        readonly lease: AccessTokenLease;
        readonly identity?: StoredIdentity;
      }
    | {
        readonly ok: false;
        readonly status: WebuiAccountStatus;
        readonly reasonCode: WebuiAccountErrorReasonCode;
        readonly message: string;
      }
  > {
    const entry = this.getCore(record.slot);
    let lease: AccessTokenLease;
    try {
      lease = await entry.core.getAccessToken({
        requiredScopes: [...MCODE_OAUTH_SCOPES],
        minValidityMs: 0,
      });
    } catch (error) {
      if (requiresInteractiveLogin(error)) {
        return {
          ok: false,
          status: "reauth",
          reasonCode: "REAUTH_REQUIRED",
          message: "The account authorization is no longer valid.",
        };
      }
      return {
        ok: false,
        status: "unverified",
        reasonCode: "IDENTITY_UNVERIFIED",
        message: error instanceof Error ? error.message : String(error),
      };
    }
    if (optionalString(lease.loginEpoch) !== record.loginEpoch) {
      return {
        ok: false,
        status: "reauth",
        reasonCode: "AUTHORIZATION_CHANGED",
        message: "The stored authorization round no longer matches this account.",
      };
    }
    let identity = record.identity;
    if (resolveIdentity || !identity) {
      const resolved = await this.resolveIdentity(entry.core, lease);
      if (resolved) {
        if (
          computeIdentityKey(this.buildEnv, this.region, resolved.realUserID) !==
          record.identityKey
        ) {
          return {
            ok: false,
            status: "reauth",
            reasonCode: "AUTHORIZATION_CHANGED",
            message: "The account authorization now belongs to a different identity.",
          };
        }
        identity = resolved;
      } else if (!identity) {
        return {
          ok: false,
          status: "unverified",
          reasonCode: "IDENTITY_UNVERIFIED",
          message: "The account identity could not be verified.",
        };
      }
    }
    return { ok: true, lease, ...(identity ? { identity } : {}) };
  }

  private async verifyAndActivate(
    record: StoredAccountRecord,
    options: { readonly resolveIdentity: boolean },
  ): Promise<void> {
    const verified = await this.verifyAccountCredential(
      record,
      options.resolveIdentity,
    );
    if (!verified.ok) {
      await this.markStatus(record.accountRef, verified.status, verified.reasonCode, {
        silent: true,
      }).catch(() => undefined);
      this.clearActiveProjection();
      return;
    }
    await this.activateRecord(record, await this.projectRound(record, this.getCore(record.slot), verified.lease, verified.identity), verified.lease, verified.identity);
  }

  private async projectRound(
    record: StoredAccountRecord,
    entry: CoreEntry,
    lease: AccessTokenLease,
    identity?: StoredIdentity,
  ): Promise<RoundProjection> {
    const key = roundKeyOf(record.accountRef, record.authorizationRevision);
    const existing = this.rounds.get(key);
    const reader = existing?.reader ?? createWebuiAuthContextReader();
    const context: WebuiAuthContext = {
      accessToken: lease.accessToken,
      ...(lease.loginEpoch ? { loginEpoch: lease.loginEpoch } : {}),
      ...(identity ?? {}),
    };
    reader.setAuthContext(context);
    const round: RoundProjection = {
      accountRef: record.accountRef,
      authorizationRevision: record.authorizationRevision,
      slotKey: slotKeyOf(record.slot),
      core: entry.core,
      ...(record.loginEpoch ? { loginEpoch: record.loginEpoch } : {}),
      lease,
      ...(identity ? { identity } : {}),
      reader,
    };
    this.rounds.set(key, round);
    this.cachedRegistry = this.cachedRegistry
      ? {
          ...this.cachedRegistry,
          accounts: this.cachedRegistry.accounts.map((entryRecord) =>
            entryRecord.accountRef === record.accountRef
              ? {
                  ...entryRecord,
                  ...(identity && !entryRecord.identity ? { identity } : {}),
                }
              : entryRecord,
          ),
        }
      : this.cachedRegistry;
    return round;
  }

  private async activateRecord(
    record: StoredAccountRecord,
    round: RoundProjection,
    lease: AccessTokenLease,
    identity?: StoredIdentity,
  ): Promise<void> {
    this.activeAccountRef = record.accountRef;
    this.fallbackLease = undefined;
    this.fallbackIdentity = undefined;
    this.activeProjection = {
      accountRef: record.accountRef,
      lineKey: slotKeyOf(record.slot),
      lease,
      ...(identity ? { identity } : {}),
      round,
    };
    this.activeVersion += 1;
    this.refreshVersion += 1;
    this.syncActiveAuthContext(round.reader.getter());
    this.scheduleRefreshTimer(
      record.accountRef,
      round.authorizationRevision,
      lease.expiresAtMs,
      this.activeVersion,
    );
    this.attachActiveWatch();
  }

  private async commitActiveProjection(
    record: StoredAccountRecord,
    lease: AccessTokenLease,
    identity?: StoredIdentity,
  ): Promise<void> {
    const round = await this.projectRound(
      record,
      this.getCore(record.slot),
      lease,
      identity,
    );
    await this.activateRecord(record, round, lease, identity);
  }

  private syncActiveAuthContext(context: WebuiAuthContext | undefined): void {
    this.authContext.setAuthContext(context);
  }

  /**
   * The legacy single-account fallback exists only for a data directory that
   * has never persisted a WebUI registry. Once a registry exists (including an
   * empty one after an explicit sign-out, or a corrupt one that cannot be
   * trusted) the directory is authoritative and the shared CLI credential is
   * never projected automatically.
   */
  private canUseLegacySharedFallback(): boolean {
    return (
      !this.disposed &&
      this.cachedRegistry === undefined &&
      this.registryCorruptDetail === undefined &&
      this.activeAccountRef === undefined
    );
  }

  private async projectFallback(
    lease?: AccessTokenLease,
    identity?: StoredIdentity,
  ): Promise<void> {
    if (this.disposed) return;
    this.fallbackLease = lease;
    this.fallbackIdentity = identity;
    if (!lease) {
      this.authContext.setAuthContext(undefined);
      return;
    }
    this.activeProjection = {
      lineKey: this.sharedCoreKey,
      lease,
      ...(identity ? { identity } : {}),
    };
    this.activeAccountRef = undefined;
    const context: WebuiAuthContext = {
      accessToken: lease.accessToken,
      ...(lease.loginEpoch ? { loginEpoch: lease.loginEpoch } : {}),
      ...(identity ?? {}),
    };
    this.authContext.setAuthContext(context);
    this.scheduleFallbackRefresh(lease.expiresAtMs, this.activeVersion);
  }

  private async readProfileMetadata(
    core: WebuiAccountOAuthCore,
    lease: AccessTokenLease,
    identity: StoredIdentity,
  ): Promise<{ readonly displayName: string; readonly avatarUrl?: string }> {
    const client = new UsageQuotaClient({
      tokenProvider: async () => ({
        accessToken: lease.accessToken,
        realUserID: identity.realUserID,
      }),
      region: this.region,
      buildEnv: this.buildEnv,
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
    const profile = await withTimeout(
      client.getAccountProfile().catch(() => undefined),
      this.profileTimeoutMs,
    );
    const displayName =
      profile?.userName?.trim() ||
      identity.userName?.trim() ||
      identity.userEmail?.trim() ||
      identity.subUserName?.trim() ||
      "";
    const avatarUrl =
      profile?.avatarUrl?.trim() || profile?.defaultAvatarUrl?.trim() || undefined;
    return {
      displayName,
      ...(avatarUrl ? { avatarUrl } : {}),
    };
  }

  private async resolveIdentity(
    _core: WebuiAccountOAuthCore,
    lease: AccessTokenLease,
  ): Promise<StoredIdentity | undefined> {
    const client = new UsageQuotaClient({
      tokenProvider: async () => ({ accessToken: lease.accessToken }),
      region: this.region,
      buildEnv: this.buildEnv,
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
    const identity = await withTimeout(
      client.resolveAccountIdentity(lease.accessToken).catch(() => undefined),
      this.identityTimeoutMs,
    );
    if (!identity) return undefined;
    return {
      realUserID: identity.realUserID,
      ...(identity.userEmail ? { userEmail: identity.userEmail } : {}),
      ...(identity.userName ? { userName: identity.userName } : {}),
      ...(identity.subUserName ? { subUserName: identity.subUserName } : {}),
    };
  }

  private startProjectionQueue(operation: () => Promise<void>): Promise<void> {
    const pending = this.projectionTail.catch(() => undefined).then(operation);
    this.projectionTail = pending.catch(() => undefined);
    return pending;
  }

  private async refreshActiveProjection(
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ): Promise<void> {
    if (this.disposed) return;
    const requestVersion = ++this.refreshVersion;
    const expectedActiveVersion = this.activeVersion;
    const active = this.activeProjection;
    if (active?.accountRef) {
      const record = this.recordFor(active.accountRef);
      if (!record) return;
      const entry = this.getCore(record.slot);
      if (rejectedAccessToken && active.lease.accessToken === rejectedAccessToken) {
        try {
          const outcome = await entry.core.handleUnauthorized({
            generation: active.lease.generation,
            ...(loginEpoch ?? active.lease.loginEpoch
              ? { loginEpoch: loginEpoch ?? active.lease.loginEpoch }
              : {}),
          });
          if (outcome === "logout") {
            await this.markStatus(
              active.accountRef!,
              "reauth",
              "REAUTH_REQUIRED",
            ).catch(() => undefined);
            this.clearActiveProjection();
            return;
          }
        } catch {
          // A concurrent login may have already replaced the lease.
        }
      }
      if (
        this.disposed ||
        this.refreshVersion !== requestVersion ||
        this.activeVersion !== expectedActiveVersion
      ) {
        return;
      }
      await this.startProjectionQueue(async () => {
        if (
          this.disposed ||
          this.refreshVersion !== requestVersion ||
          this.activeVersion !== expectedActiveVersion ||
          this.activeAccountRef !== active.accountRef
        ) {
          return;
        }
        const fresh = this.recordFor(active.accountRef!);
        if (!fresh) return;
        try {
          const lease = await entry.core.getAccessToken({
            requiredScopes: [...MCODE_OAUTH_SCOPES],
            minValidityMs: 0,
          });
          if (optionalString(lease.loginEpoch) !== fresh.loginEpoch) {
            await this.markStatus(
              fresh.accountRef,
              "reauth",
              "AUTHORIZATION_CHANGED",
            ).catch(() => undefined);
            this.clearActiveProjection();
            return;
          }
          let identity = fresh.identity;
          if (!identity) {
            identity = await this.resolveIdentity(entry.core, lease);
            if (!identity) {
              await this.markStatus(
                fresh.accountRef,
                "unverified",
                "IDENTITY_UNVERIFIED",
              ).catch(() => undefined);
            }
          }
          if (
            this.disposed ||
            this.refreshVersion !== requestVersion ||
            this.activeVersion !== expectedActiveVersion ||
            this.activeAccountRef !== fresh.accountRef
          ) {
            return;
          }
          const round = await this.projectRound(fresh, entry, lease, identity);
          await this.activateRecord(fresh, round, lease, identity);
        } catch (error) {
          if (
            requiresInteractiveLogin(error) &&
            this.activeAccountRef === fresh.accountRef
          ) {
            await this.markStatus(
              fresh.accountRef,
              "reauth",
              "REAUTH_REQUIRED",
            ).catch(() => undefined);
            this.clearActiveProjection();
          }
        }
      });
      return;
    }
    // Legacy single-account fallback (no registered active account).
    if (!this.canUseLegacySharedFallback()) {
      if (this.activeProjection) this.clearActiveProjection();
      return;
    }
    const core = this.sharedCore;
    if (rejectedAccessToken && this.fallbackLease?.accessToken === rejectedAccessToken) {
      try {
        const outcome = await core.handleUnauthorized({
          generation: this.fallbackLease.generation,
          ...(loginEpoch ?? this.fallbackLease.loginEpoch
            ? { loginEpoch: loginEpoch ?? this.fallbackLease.loginEpoch }
            : {}),
        });
        if (outcome === "logout") {
          this.clearActiveProjection();
          return;
        }
      } catch {
        // No recovery available.
      }
    }
    if (this.disposed || this.refreshVersion !== requestVersion) return;
    await this.startProjectionQueue(async () => {
      if (this.disposed || this.refreshVersion !== requestVersion) return;
      try {
        const lease = await core.getAccessToken({
          requiredScopes: [...MCODE_OAUTH_SCOPES],
          minValidityMs: 0,
        });
        const identity = await this.resolveIdentity(core, lease);
        if (
          this.disposed ||
          this.refreshVersion !== requestVersion ||
          this.activeAccountRef !== undefined
        ) {
          return;
        }
        if (!this.canUseLegacySharedFallback()) {
          if (this.activeProjection) this.clearActiveProjection();
          return;
        }
        await this.projectFallback(lease, identity);
      } catch {
        if (
          !this.disposed &&
          this.refreshVersion === requestVersion &&
          this.activeAccountRef === undefined
        ) {
          this.clearActiveProjection();
        }
      }
    });
  }

  private async refreshFallback(
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ): Promise<void> {
    await this.refreshActiveProjection(rejectedAccessToken, loginEpoch);
  }

  private async refreshRound(
    round: RoundProjection,
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ): Promise<void> {
    if (this.disposed) return;
    const record = this.recordFor(round.accountRef);
    if (
      !record ||
      record.authorizationRevision !== round.authorizationRevision ||
      record.status !== "ready"
    ) {
      round.reader.setAuthContext(undefined);
      return;
    }
    const entry = this.getCore(record.slot);
    if (rejectedAccessToken && round.lease.accessToken === rejectedAccessToken) {
      try {
        const outcome = await entry.core.handleUnauthorized({
          generation: round.lease.generation,
          ...(loginEpoch ?? round.loginEpoch
            ? { loginEpoch: loginEpoch ?? round.loginEpoch }
            : {}),
        });
        if (outcome === "logout") {
          await this.markStatus(
            round.accountRef,
            "reauth",
            "REAUTH_REQUIRED",
          ).catch(() => undefined);
          round.reader.setAuthContext(undefined);
          if (this.activeAccountRef === round.accountRef) {
            this.clearActiveProjection();
          }
          return;
        }
      } catch {
        // Concurrent refresh or login may have replaced the lease.
      }
    }
    const fresh = this.recordFor(round.accountRef);
    if (
      !fresh ||
      fresh.authorizationRevision !== round.authorizationRevision ||
      fresh.status !== "ready"
    ) {
      round.reader.setAuthContext(undefined);
      return;
    }
    try {
      const lease = await entry.core.getAccessToken({
        requiredScopes: [...MCODE_OAUTH_SCOPES],
        minValidityMs: 0,
      });
      if (optionalString(lease.loginEpoch) !== fresh.loginEpoch) {
        await this.markStatus(
          fresh.accountRef,
          "reauth",
          "AUTHORIZATION_CHANGED",
        ).catch(() => undefined);
        round.reader.setAuthContext(undefined);
        return;
      }
      const identity = fresh.identity ?? round.identity;
      const updated = await this.projectRound(fresh, entry, lease, identity);
      if (this.activeAccountRef === fresh.accountRef) {
        await this.activateRecord(fresh, updated, lease, identity);
      }
    } catch (error) {
      if (requiresInteractiveLogin(error)) {
        await this.markStatus(
          fresh.accountRef,
          "reauth",
          "REAUTH_REQUIRED",
        ).catch(() => undefined);
        round.reader.setAuthContext(undefined);
      }
    }
  }

  private async invalidateRound(
    round: RoundProjection,
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ): Promise<void> {
    round.reader.invalidator(rejectedAccessToken, loginEpoch);
    if (this.activeAccountRef === round.accountRef) {
      this.authContext.invalidator(rejectedAccessToken, loginEpoch);
    }
    await this.refreshRound(round, rejectedAccessToken, loginEpoch);
  }

  private clearActiveProjection(): void {
    this.activeProjection = undefined;
    this.fallbackLease = undefined;
    this.fallbackIdentity = undefined;
    this.clearRefreshTimer();
    this.authContext.setAuthContext(undefined);
    this.activeVersion += 1;
    this.refreshVersion += 1;
  }

  private scheduleRefreshTimer(
    accountRef: string,
    authorizationRevision: string,
    expiresAtMs: number,
    expectedActiveVersion: number,
  ): void {
    this.clearRefreshTimer();
    if (this.disposed) return;
    const delay = Math.max(1_000, expiresAtMs - this.now() - 60_000);
    this.refreshTimer = setTimeout(() => {
      if (
        this.disposed ||
        this.activeAccountRef !== accountRef ||
        this.activeVersion !== expectedActiveVersion
      ) {
        return;
      }
      const record = this.recordFor(accountRef);
      if (!record || record.authorizationRevision !== authorizationRevision) return;
      void this.refreshActiveProjection().catch(() => undefined);
    }, delay);
    this.refreshTimer.unref?.();
  }

  private scheduleFallbackRefresh(
    expiresAtMs: number,
    expectedActiveVersion: number,
  ): void {
    this.clearRefreshTimer();
    if (this.disposed) return;
    const delay = Math.max(1_000, expiresAtMs - this.now() - 60_000);
    this.refreshTimer = setTimeout(() => {
      if (
        this.disposed ||
        this.activeAccountRef !== undefined ||
        this.activeVersion !== expectedActiveVersion
      ) {
        return;
      }
      void this.refreshActiveProjection().catch(() => undefined);
    }, delay);
    this.refreshTimer.unref?.();
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer !== undefined) clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
  }

  private attachActiveWatch(): void {
    this.stopActiveWatch?.();
    this.stopActiveWatch = undefined;
    if (this.disposed) return;
    if (!this.activeAccountRef && !this.canUseLegacySharedFallback()) return;
    const core = this.activeAccountRef
      ? this.recordFor(this.activeAccountRef)
        ? this.getCore(this.recordFor(this.activeAccountRef)!.slot).core
        : this.sharedCore
      : this.sharedCore;
    const watchedAccountRef = this.activeAccountRef;
    const watchedRevision = watchedAccountRef
      ? this.recordFor(watchedAccountRef)?.authorizationRevision
      : undefined;
    const watchedActiveVersion = this.activeVersion;
    this.stopActiveWatch = core.watch((status) => {
      if (this.disposed || watchedActiveVersion !== this.activeVersion) return;
      if (status.status === "refreshing" || status.status === "expired") return;
      if (
        status.status === "anonymous" ||
        status.status === "logging_out" ||
        status.status === "logout_pending"
      ) {
        if (watchedAccountRef) {
          const record = this.recordFor(watchedAccountRef);
          if (record && record.authorizationRevision === watchedRevision) {
            this.clearActiveProjection();
            void this.markStatus(
              watchedAccountRef,
              "reauth",
              "REAUTH_REQUIRED",
              { silent: true },
            ).catch(() => undefined);
          }
        } else {
          this.clearActiveProjection();
        }
        return;
      }
      void core
        .getAccessToken({ requiredScopes: [...MCODE_OAUTH_SCOPES], minValidityMs: 0 })
        .then((lease) => {
          if (this.disposed || watchedActiveVersion !== this.activeVersion) return;
          if (lease.generation < status.generation) return;
          return this.refreshActiveProjection();
        })
        .catch(() => {
          if (this.disposed || watchedActiveVersion !== this.activeVersion) return;
          void this.refreshActiveProjection().catch(() => undefined);
        });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Registry helpers                                                   */
  /* ------------------------------------------------------------------ */

  private async readUsableRegistry(): Promise<{ readonly registry: RegistryDocument }> {
    const read = await this.store.readRegistry();
    if (read.kind === "corrupt") {
      throw new WebuiAccountError({
        reasonCode: "ACCOUNT_UNAVAILABLE",
        message: `The account registry is unreadable (${read.detail}); it was not modified.`,
      });
    }
    const registry = read.kind === "ok" ? read.registry : emptyRegistry();
    this.cachedRegistry = registry;
    return { registry };
  }

  private recordFor(accountRef: string): StoredAccountRecord | undefined {
    return this.cachedRegistry?.accounts.find(
      (entry) => entry.accountRef === accountRef,
    );
  }

  private toSnapshot(registry: RegistryDocument): WebuiAccountSnapshot {
    const accounts: WebuiAccountView[] = registry.accounts.map((record) => ({
      accountRef: record.accountRef,
      displayName: record.displayName,
      ...(record.avatarUrl ? { avatarUrl: record.avatarUrl } : {}),
      status: record.status,
    }));
    return {
      revision: registry.revision,
      ...(registry.activeRef ? { activeRef: registry.activeRef } : {}),
      accounts,
    };
  }

  private toManagedSnapshot(snapshot: WebuiAccountSnapshot): ManagedAccountsSnapshot {
    return {
      revision: snapshot.revision,
      ...(snapshot.activeRef ? { activeRef: snapshot.activeRef } : {}),
      accounts: snapshot.accounts.map((account) => ({
        accountRef: account.accountRef,
        displayName: account.displayName,
        ...(account.avatarUrl ? { avatarUrl: account.avatarUrl } : {}),
        status: account.status,
      })),
    };
  }

  private notifyRevision(revision: number): void {
    if (
      this.lastNotifiedRevision !== undefined &&
      revision <= this.lastNotifiedRevision
    ) {
      return;
    }
    this.lastNotifiedRevision = revision;
    const event: WebuiRuntimeEvent = {
      type: "accounts.changed",
      payload: {
        scope: { region: this.region, buildEnv: this.buildEnv },
        revision,
      },
      timestamp: this.now(),
      source: "webui-accounts",
    };
    for (const listener of this.accountEventsListeners) {
      try {
        listener(event);
      } catch {
        // A subscriber failure must not roll back a committed directory change.
      }
    }
  }

  private attachRegistryWatcher(): void {
    if (this.stopRegistryWatcher || this.disposed) return;
    this.stopRegistryWatcher = this.store.watchRegistry(() => {
      void this.reloadFromDisk().catch(() => undefined);
    });
  }

  private closeRegistryWatcher(): void {
    this.stopRegistryWatcher?.();
    this.stopRegistryWatcher = undefined;
  }

  private async reloadFromDisk(): Promise<void> {
    const read = await this.store.readRegistry();
    if (read.kind !== "ok") return;
    this.cachedRegistry = read.registry;
    this.registryCorruptDetail = undefined;
    this.pruneUnboundClients();
    if (!this.started || this.disposed) {
      this.notifyRevision(read.registry.revision);
      return;
    }
    const activeRef = read.registry.activeRef;
    if (!activeRef && this.fallbackLease) this.clearActiveProjection();
    const activeRecord = activeRef
      ? read.registry.accounts.find((entry) => entry.accountRef === activeRef)
      : undefined;
    if (activeRef !== this.activeAccountRef) {
      this.activeAccountRef = activeRef;
      if (activeRecord) {
        await this.verifyAndActivate(activeRecord, { resolveIdentity: false }).catch(
          () => undefined,
        );
      } else {
        this.clearActiveProjection();
        await this.projectFallback(undefined, undefined).catch(() => undefined);
      }
      // Notify only after the active credential projection reflects the new
      // registry, so binding-isolated consumers (remote control) cannot read
      // the previous account under the new revision.
      this.notifyRevision(read.registry.revision);
      return;
    }
    if (activeRecord && activeRecord.status !== "ready") {
      this.clearActiveProjection();
    } else if (
      activeRecord &&
      ((this.activeProjection?.round?.authorizationRevision !== undefined &&
        this.activeProjection.round.authorizationRevision !==
          activeRecord.authorizationRevision) ||
        (this.activeProjection === undefined && activeRecord.status === "ready"))
    ) {
      await this.verifyAndActivate(activeRecord, { resolveIdentity: false }).catch(
        () => undefined,
      );
    }
    this.notifyRevision(read.registry.revision);
  }

  private pruneUnboundClients(): void {
    const refs = new Set(
      this.cachedRegistry?.accounts.map((entry) => entry.accountRef) ?? [],
    );
    for (const accountRef of this.usageClients.keys()) {
      if (!refs.has(accountRef)) this.usageClients.delete(accountRef);
    }
    for (const accountRef of this.checkinClients.keys()) {
      if (!refs.has(accountRef)) this.checkinClients.delete(accountRef);
    }
  }

  private async markStatus(
    accountRef: string,
    status: WebuiAccountStatus,
    reasonCode?: string,
    options: { readonly silent?: boolean } = {},
  ): Promise<void> {
    if (this.disposed) return;
    let nextRevision: number | undefined;
    await this.store.withMutation(async () => {
      const current = await this.store.readRegistry();
      if (current.kind !== "ok") return;
      const record = current.registry.accounts.find(
        (entry) => entry.accountRef === accountRef,
      );
      if (!record) return;
      if (record.status === status && record.statusReason === reasonCode) return;
      const next: RegistryDocument = {
        ...current.registry,
        revision: current.registry.revision + 1,
        accounts: current.registry.accounts.map((entry) =>
          entry.accountRef === accountRef
            ? {
                ...entry,
                status,
                ...(reasonCode ? { statusReason: reasonCode } : {}),
                updatedAtMs: this.now(),
              }
            : entry,
        ),
      };
      await this.store.writeRegistry(next);
      this.cachedRegistry = next;
      nextRevision = next.revision;
    });
    if (nextRevision !== undefined) {
      if (status !== "ready" && this.activeAccountRef === accountRef) {
        this.clearActiveProjection();
      }
      this.notifyRevision(nextRevision);
    }
  }

  private async persistIdentity(
    accountRef: string,
    identity: StoredIdentity,
  ): Promise<void> {
    if (this.disposed) return;
    await this.store.withMutation(async () => {
      const current = await this.store.readRegistry();
      if (current.kind !== "ok") return;
      const record = current.registry.accounts.find(
        (entry) => entry.accountRef === accountRef,
      );
      if (!record || record.identity) return;
      const next: RegistryDocument = {
        ...current.registry,
        revision: current.registry.revision + 1,
        accounts: current.registry.accounts.map((entry) =>
          entry.accountRef === accountRef
            ? { ...entry, identity, updatedAtMs: this.now() }
            : entry,
        ),
      };
      await this.store.writeRegistry(next);
      this.cachedRegistry = next;
    });
  }

  private async updateProfileCache(
    accountRef: string,
    profile: WebuiAccountProfileView,
  ): Promise<void> {
    const displayName = profile.userName?.trim();
    const avatarUrl =
      profile.avatarUrl?.trim() || profile.defaultAvatarUrl?.trim() || undefined;
    if (!displayName && !avatarUrl) return;
    const record = this.recordFor(accountRef);
    if (!record) return;
    const changedDisplay =
      displayName !== undefined && displayName !== record.displayName;
    const nextAvatar = avatarUrl ?? record.avatarUrl;
    if (!changedDisplay && nextAvatar === record.avatarUrl) return;
    let nextRevision: number | undefined;
    await this.store.withMutation(async () => {
      const current = await this.store.readRegistry();
      if (current.kind !== "ok") return;
      const fresh = current.registry.accounts.find(
        (entry) => entry.accountRef === accountRef,
      );
      if (!fresh) return;
      const updatedName = displayName ?? fresh.displayName;
      const updatedAvatar = avatarUrl ?? fresh.avatarUrl;
      if (updatedName === fresh.displayName && updatedAvatar === fresh.avatarUrl) {
        return;
      }
      const next: RegistryDocument = {
        ...current.registry,
        revision: current.registry.revision + 1,
        accounts: current.registry.accounts.map((entry) =>
          entry.accountRef === accountRef
            ? {
                ...entry,
                displayName: updatedName,
                ...(updatedAvatar ? { avatarUrl: updatedAvatar } : {}),
                profileUpdatedAtMs: this.now(),
                updatedAtMs: this.now(),
              }
            : entry,
        ),
      };
      await this.store.writeRegistry(next);
      this.cachedRegistry = next;
      nextRevision = next.revision;
    });
    if (nextRevision !== undefined) {
      this.notifyRevision(nextRevision);
    }
  }

  private async syncSharedSlot(
    registry: RegistryDocument | undefined,
    _isBootstrap: boolean,
  ): Promise<{
    readonly registry?: RegistryDocument;
    readonly fallbackLease?: AccessTokenLease;
  }> {
    let lease: AccessTokenLease;
    try {
      lease = await this.sharedCore.getAccessToken({
        requiredScopes: [...MCODE_OAUTH_SCOPES],
        minValidityMs: 0,
      });
    } catch {
      return registry ? { registry } : {};
    }
    const identity = await this.resolveIdentity(this.sharedCore, lease);
    const leaseLoginEpoch = optionalString(lease.loginEpoch);
    if (!identity) {
      if (registry) return { registry };
      return { fallbackLease: lease };
    }
    const identityKey = computeIdentityKey(
      this.buildEnv,
      this.region,
      identity.realUserID,
    );
    const metadata = await this.readProfileMetadata(
      this.sharedCore,
      lease,
      identity,
    );
    let resultRegistry: RegistryDocument | undefined = registry;
    let wroteRevision: number | undefined;
    await this.store.withMutation(async () => {
      const read = await this.store.readRegistry();
      if (read.kind === "corrupt") return;
      const current = read.kind === "ok" ? read.registry : emptyRegistry();
      const nowMs = this.now();
      const liveShared = current.accounts.find(
        (entry) => entry.slot.kind === "shared" && entry.status !== "reauth",
      );
      const duplicate = current.accounts.find(
        (entry) => entry.identityKey === identityKey && entry.slot.kind !== "shared",
      );
      let next: RegistryDocument | undefined;
      if (liveShared && liveShared.identityKey === identityKey) {
        if (
          liveShared.loginEpoch !== leaseLoginEpoch ||
          liveShared.status !== "ready"
        ) {
          const updated: StoredAccountRecord = {
            ...liveShared,
            displayName:
              metadata.displayName || liveShared.displayName,
            ...(metadata.avatarUrl && !liveShared.avatarUrl
              ? { avatarUrl: metadata.avatarUrl }
              : {}),
            authorizationRevision:
              liveShared.loginEpoch !== leaseLoginEpoch
                ? randomUUID()
                : liveShared.authorizationRevision,
            ...(leaseLoginEpoch ? { loginEpoch: leaseLoginEpoch } : {}),
            status: "ready",
            identity,
            updatedAtMs: nowMs,
            lastUsedAtMs: liveShared.lastUsedAtMs ?? nowMs,
          };
          next = {
            schemaVersion: REGISTRY_SCHEMA_VERSION,
            revision: current.revision + 1,
            ...(current.activeRef ? { activeRef: current.activeRef } : {}),
            accounts: current.accounts.map((entry) =>
              entry.accountRef === liveShared.accountRef ? updated : entry,
            ),
            ...(current.pendingCleanupSlotIds?.length
              ? { pendingCleanupSlotIds: current.pendingCleanupSlotIds }
              : {}),
            ...(current.detachedSharedLogin
              ? { detachedSharedLogin: current.detachedSharedLogin }
              : {}),
          };
        } else if (metadata.displayName && metadata.displayName !== liveShared.displayName) {
          const updated: StoredAccountRecord = {
            ...liveShared,
            displayName: metadata.displayName,
            ...(metadata.avatarUrl && !liveShared.avatarUrl
              ? { avatarUrl: metadata.avatarUrl }
              : {}),
            updatedAtMs: nowMs,
          };
          next = {
            schemaVersion: REGISTRY_SCHEMA_VERSION,
            revision: current.revision + 1,
            ...(current.activeRef ? { activeRef: current.activeRef } : {}),
            accounts: current.accounts.map((entry) =>
              entry.accountRef === liveShared.accountRef ? updated : entry,
            ),
            ...(current.pendingCleanupSlotIds?.length
              ? { pendingCleanupSlotIds: current.pendingCleanupSlotIds }
              : {}),
            ...(current.detachedSharedLogin
              ? { detachedSharedLogin: current.detachedSharedLogin }
              : {}),
          };
        }
      } else if (liveShared) {
        // External CLI changed identity. The old entry keeps its accountRef
        // and becomes reauth; the new identity becomes its own account.
        const detached: StoredAccountRecord = {
          ...liveShared,
          status: "reauth",
          statusReason: "AUTHORIZATION_CHANGED",
          updatedAtMs: nowMs,
        };
        let accounts = current.accounts.map((entry) =>
          entry.accountRef === liveShared.accountRef ? detached : entry,
        );
        if (!duplicate) {
          const newRef = randomUUID();
          const newRecord: StoredAccountRecord = {
            accountRef: newRef,
            identityKey,
            displayName: metadata.displayName || fallbackDisplayName(newRef),
            ...(metadata.avatarUrl ? { avatarUrl: metadata.avatarUrl } : {}),
            slot: { kind: "shared" },
            authorizationRevision: randomUUID(),
            ...(leaseLoginEpoch ? { loginEpoch: leaseLoginEpoch } : {}),
            status: "ready",
            identity,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
            lastUsedAtMs: nowMs,
            profileUpdatedAtMs: nowMs,
          };
          accounts = [...accounts, newRecord];
        }
        next = {
          schemaVersion: REGISTRY_SCHEMA_VERSION,
          revision: current.revision + 1,
          ...(current.activeRef ? { activeRef: current.activeRef } : {}),
          accounts,
          ...(current.pendingCleanupSlotIds?.length
            ? { pendingCleanupSlotIds: current.pendingCleanupSlotIds }
            : {}),
          ...(current.detachedSharedLogin
            ? { detachedSharedLogin: current.detachedSharedLogin }
            : {}),
        };
      } else {
        const reauthSharedSame = current.accounts.find(
          (entry) =>
            entry.slot.kind === "shared" &&
            entry.status === "reauth" &&
            entry.identityKey === identityKey,
        );
        const detached = current.detachedSharedLogin;
        const matchesDetached =
          detached !== undefined &&
          detached.identityKey === identityKey &&
          (detached.loginEpoch ?? undefined) === (leaseLoginEpoch ?? undefined);
        if (!reauthSharedSame && !duplicate && !matchesDetached) {
          const newRef = randomUUID();
          const activate = current.revision === 0 && !current.activeRef;
          const record: StoredAccountRecord = {
            accountRef: newRef,
            identityKey,
            displayName: metadata.displayName || fallbackDisplayName(newRef),
            ...(metadata.avatarUrl ? { avatarUrl: metadata.avatarUrl } : {}),
            slot: { kind: "shared" },
            authorizationRevision: randomUUID(),
            ...(leaseLoginEpoch ? { loginEpoch: leaseLoginEpoch } : {}),
            status: "ready",
            identity,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
            lastUsedAtMs: nowMs,
            profileUpdatedAtMs: nowMs,
          };
          next = {
            schemaVersion: REGISTRY_SCHEMA_VERSION,
            revision: current.revision + 1,
            ...(activate
              ? { activeRef: newRef }
              : current.activeRef
                ? { activeRef: current.activeRef }
                : {}),
            accounts: [...current.accounts, record],
            ...(current.pendingCleanupSlotIds?.length
              ? { pendingCleanupSlotIds: current.pendingCleanupSlotIds }
              : {}),
          };
        }
      }
      if (next) {
        await this.store.writeRegistry(next);
        this.cachedRegistry = next;
        resultRegistry = next;
        wroteRevision = next.revision;
      } else {
        this.cachedRegistry = current;
        resultRegistry = current;
      }
    });
    if (wroteRevision !== undefined) this.notifyRevision(wroteRevision);
    return resultRegistry ? { registry: resultRegistry } : {};
  }

  private assertAccountUsable(record: StoredAccountRecord): void {
    if (this.blockedAccounts.has(record.accountRef)) {
      throw new WebuiAccountError({
        reasonCode: "REAUTH_REQUIRED",
        message: "The account is being signed out.",
        accountRef: record.accountRef,
      });
    }
    if (record.status === "reauth") {
      throw new WebuiAccountError({
        reasonCode: "REAUTH_REQUIRED",
        message: "The account needs to sign in again.",
        accountRef: record.accountRef,
      });
    }
    if (record.status === "unverified") {
      throw new WebuiAccountError({
        reasonCode: "IDENTITY_UNVERIFIED",
        message: "The account identity could not be verified.",
        accountRef: record.accountRef,
      });
    }
  }

  private async resolveTarget(
    request?: WebuiAccountTargetRequest,
  ): Promise<{ readonly accountRef?: string }> {
    const read = await this.readUsableRegistry();
    const registry = read.registry;
    if (
      request?.expectedRevision !== undefined &&
      request.expectedRevision !== registry.revision
    ) {
      throw new WebuiAccountError({
        reasonCode: "ACTIVE_ACCOUNT_CHANGED",
        message: "The account directory changed; refresh and confirm again.",
        ...(request.accountRef ? { accountRef: request.accountRef } : {}),
      });
    }
    if (request?.accountRef) {
      const record = registry.accounts.find(
        (entry) => entry.accountRef === request.accountRef,
      );
      if (!record) {
        throw new WebuiAccountError({
          reasonCode: "ACCOUNT_UNAVAILABLE",
          message: "The requested account is not available.",
          accountRef: request.accountRef,
        });
      }
      this.assertAccountUsable(record);
      return { accountRef: record.accountRef };
    }
    if (registry.activeRef) {
      const record = registry.accounts.find(
        (entry) => entry.accountRef === registry.activeRef,
      );
      if (!record) {
        throw new WebuiAccountError({
          reasonCode: "ACCOUNT_UNAVAILABLE",
          message: "The active account is not available.",
        });
      }
      this.assertAccountUsable(record);
      return { accountRef: record.accountRef };
    }
    return {};
  }

  /* ------------------------------------------------------------------ */
  /* Per-account clients                                                */
  /* ------------------------------------------------------------------ */

  private usageClientFor(accountRef: string): UsageQuotaClient {
    const authorizationRevision =
      this.recordFor(accountRef)?.authorizationRevision ?? "";
    const existing = this.usageClients.get(accountRef);
    if (existing?.authorizationRevision === authorizationRevision) {
      return existing.client;
    }
    // The client caches identity/billing/quota by bearer. A re-authorization
    // changes the binding (authorizationRevision), so it must get a fresh
    // client rather than reusing caches or an in-flight read from the old one.
    const client = new UsageQuotaClient({
      tokenProvider: async () =>
        this.tokenContextForAccount(accountRef, authorizationRevision),
      region: this.region,
      buildEnv: this.buildEnv,
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
    this.usageClients.set(accountRef, { authorizationRevision, client });
    return client;
  }

  private checkinClientFor(accountRef: string): DailyCheckinClient {
    const authorizationRevision =
      this.recordFor(accountRef)?.authorizationRevision ?? "";
    const existing = this.checkinClients.get(accountRef);
    if (existing?.authorizationRevision === authorizationRevision) {
      return existing.client;
    }
    const client = new DailyCheckinClient({
      tokenProvider: async () => {
        const token = await this.tokenContextForAccount(
          accountRef,
          authorizationRevision,
        );
        if (!token?.realUserID) return undefined;
        return { accessToken: token.accessToken, realUserID: token.realUserID };
      },
      region: this.region,
      buildEnv: this.buildEnv,
      appVersion: this.appVersion,
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
    this.checkinClients.set(accountRef, { authorizationRevision, client });
    return client;
  }

  private createUsageClientForFallback(): UsageQuotaClient {
    return new UsageQuotaClient({
      tokenProvider: async () => {
        // A shared CLI login the user explicitly detached from the WebUI, and
        // a directory with no active/fallback lease, must not keep reading
        // official account data through the CLI credential.
        if (!this.fallbackLease || !this.canUseLegacySharedFallback()) return undefined;
        try {
          const lease = await this.sharedCore.getAccessToken({
            requiredScopes: [...MCODE_OAUTH_SCOPES],
            minValidityMs: 30_000,
          });
          return {
            accessToken: lease.accessToken,
            realUserID:
              this.authContext.getter()?.realUserID ??
              this.fallbackIdentity?.realUserID,
          };
        } catch {
          return undefined;
        }
      },
      region: this.region,
      buildEnv: this.buildEnv,
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
  }

  private createCheckinClientForFallback(): DailyCheckinClient {
    return new DailyCheckinClient({
      tokenProvider: async () => {
        if (!this.fallbackLease || !this.canUseLegacySharedFallback()) return undefined;
        try {
          const lease = await this.sharedCore.getAccessToken({
            requiredScopes: [...MCODE_OAUTH_SCOPES],
            minValidityMs: 30_000,
          });
          const realUserID =
            this.authContext.getter()?.realUserID ??
            this.fallbackIdentity?.realUserID;
          if (!realUserID) return undefined;
          return { accessToken: lease.accessToken, realUserID };
        } catch {
          return undefined;
        }
      },
      region: this.region,
      buildEnv: this.buildEnv,
      appVersion: this.appVersion,
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
    });
  }

  private async tokenContextForAccount(
    accountRef: string,
    expectedAuthorizationRevision?: string,
  ): Promise<
    | {
        readonly accessToken: string;
        readonly realUserID?: string;
      }
    | undefined
  > {
    const record = this.recordFor(accountRef);
    if (
      !record ||
      record.status !== "ready" ||
      (expectedAuthorizationRevision !== undefined &&
        record.authorizationRevision !== expectedAuthorizationRevision)
    ) {
      return undefined;
    }
    const entry = this.getCore(record.slot);
    try {
      const lease = await entry.core.getAccessToken({
        requiredScopes: [...MCODE_OAUTH_SCOPES],
        minValidityMs: 30_000,
      });
      if (optionalString(lease.loginEpoch) !== record.loginEpoch) return undefined;
      const realUserID =
        record.identity?.realUserID ??
        this.rounds
          .get(roundKeyOf(record.accountRef, record.authorizationRevision))
          ?.reader.getter()?.realUserID;
      return {
        accessToken: lease.accessToken,
        ...(realUserID ? { realUserID } : {}),
      };
    } catch {
      return undefined;
    }
  }

  /* ------------------------------------------------------------------ */
  /* OAuth cores                                                        */
  /* ------------------------------------------------------------------ */

  private createCore(input: WebuiAccountCoreFactoryInput): WebuiAccountOAuthCore {
    if (this.options.createCore) return this.options.createCore(input);
    const namespace = createAuthNamespace({
      dataDir: input.dataDir,
      buildEnv: this.buildEnv,
      region: this.region,
    });
    return new MCodeOAuthCore({
      namespace,
      credentialStore: createCredentialStore({
        authHome: namespace.namespaceHome,
      }),
      oauthClient: new HttpOAuthClient(
        resolveMCodeOAuthEndpointConfig(process.env, {
          buildEnv: this.buildEnv,
          region: this.region,
        }),
      ),
      initialize:
        input.slotKind === "shared"
          ? () => migrateLegacyAuthNamespace(namespace)
          : undefined,
    });
  }

  private getCore(slot: AccountSlot): CoreEntry {
    const key = slotKeyOf(slot);
    if (slot.kind === "shared") {
      return this.coreEntries.get(this.sharedCoreKey)!;
    }
    let entry = this.coreEntries.get(key);
    if (!entry) {
      // A registry-referenced slot already exists; construct its core lazily.
      const core = this.createCore({
        dataDir: this.store.slotDataDir(slot.slotId),
        slotKind: "webui",
        slotId: slot.slotId,
      });
      entry = { slotKey: key, slot, core };
      this.coreEntries.set(key, entry);
    }
    return entry;
  }

  private ensureCoreEntry(slot: WebuiSlot, core: WebuiAccountOAuthCore): CoreEntry {
    const key = slotKeyOf(slot);
    let entry = this.coreEntries.get(key);
    if (!entry) {
      entry = { slotKey: key, slot, core };
      this.coreEntries.set(key, entry);
    }
    return entry;
  }
}

export function createWebuiAccountDirectory(
  options: WebuiAccountDirectoryOptions,
): WebuiAccountDirectory {
  return new WebuiAccountDirectory(options);
}

function computeIdentityKey(
  buildEnv: string,
  region: string,
  realUserID: string,
): string {
  return createHash("sha256")
    .update(
      `${buildEnv}\u0000${region}\u0000${MCODE_OAUTH_CLIENT_ID}\u0000${realUserID}`,
    )
    .digest("hex");
}

function roundKeyOf(accountRef: string, authorizationRevision: string): string {
  return `${accountRef}\u0000${authorizationRevision}`;
}

function fallbackDisplayName(accountRef: string): string {
  return `${DEFAULT_DISPLAY_NAME} ${accountRef.slice(0, 4)}`;
}
