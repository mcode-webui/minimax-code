// The authenticated read of Apollo's `agent_config.ptc_default` for the WebUI.
//
// Two properties are the whole point of this file:
//
//   * it is the ONLY path whose answer may decide a WebUI Session mode. The
//     unauthenticated `common_config` lane (`provider-presets.client.ts`) is a
//     600ms single-key read used for provider presets; reusing it here would
//     both time out on a 20-30KB body and let an anonymous read decide a mode.
//   * it never reports a body, a token or a user id. It returns the four parsed
//     facts the resolver needs, and `undefined` for every failure so the caller
//     fails closed.
//
// The request shape follows the one first-party signed GET the WebUI already
// sends (`usage-quota.ts`): Bearer token, `yy`/`x-timestamp`/`x-signature`
// headers from `signing.ts`, a short timeout and one retry on transport/5xx
// failures.

import {
  isPtcDefaultConfigured,
  matchPtcDefaultUser,
  parsePtcDefaultConfig,
} from "@mavis/config";

import type { WebuiAuthContext } from "./auth-context.js";
import { webuiFirstPartySignatureHeaders } from "./signing.js";

/** The resolver's answer shape; kept structural so no package boundary leaks. */
export interface WebuiPtcRemoteDefaultAnswer {
  readonly configured: boolean;
  readonly hit: boolean;
  readonly enabled?: boolean;
  readonly version: string;
}

export interface WebuiPtcDefaultReaderOptions {
  /** The current credential; `undefined` when signed out. */
  readonly getAuth: () => WebuiAuthContext | undefined;
  /** The agent API origin, e.g. `https://agent.minimax.cn`. */
  readonly getOrigin: () => string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly nowMs?: () => number;
  /** The plan requires at least five seconds for this 20-30KB key. */
  readonly timeoutMs?: number;
  readonly attempts?: number;
  readonly logger?: {
    warn(fields: Record<string, unknown>, message: string): void;
  };
}

const COMMON_CONFIG_PATH = "/v1/api/config/web/common_config";
const AGENT_CONFIG_KEY = "agent_config";
const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_ATTEMPTS = 2;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * One authenticated GET. Resolves `undefined` for signed-out, HTTP failure,
 * network/timeout exhaustion, a non-zero business code, or a body without the
 * key — every one of which must leave the decision to the build default.
 */
export function createWebuiPtcDefaultReader(
  options: WebuiPtcDefaultReaderOptions,
): (account: { readonly uid: string }) => Promise<WebuiPtcRemoteDefaultAnswer | undefined> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const nowMs = options.nowMs ?? Date.now;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const attempts = Math.max(1, options.attempts ?? DEFAULT_ATTEMPTS);
  const log = (fields: Record<string, unknown>, message: string): void => {
    try {
      options.logger?.warn(fields, message);
    } catch {
      // Diagnostics never decide a mode.
    }
  };

  return async (account) => {
    const auth = options.getAuth();
    const token = auth?.accessToken?.trim();
    const realUserID = auth?.realUserID?.trim();
    const origin = options.getOrigin()?.trim();
    // The account the resolver is deciding for has to be the account the token
    // belongs to; a mismatch means the sign-in changed under the request.
    if (!token || !realUserID || !origin || realUserID !== account.uid) return undefined;

    let url: URL;
    try {
      url = new URL(COMMON_CONFIG_PATH, origin);
    } catch {
      return undefined;
    }
    url.searchParams.set("filter", AGENT_CONFIG_KEY);
    url.searchParams.set("client", "desktop");
    const pathWithSearch = `${url.pathname}${url.search}`;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const requestTime = nowMs();
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": "MiniMaxCode",
            Authorization: `Bearer ${token}`,
            ...webuiFirstPartySignatureHeaders({ pathWithSearch, nowMs: requestTime }),
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        // A rejected credential is final; only transport/5xx answers are retried.
        if (response.status === 401 || response.status === 403) {
          log({ status: response.status }, "ptc remote default read rejected");
          return undefined;
        }
        if (!response.ok) {
          if (response.status >= 500 && attempt + 1 < attempts) continue;
          log({ status: response.status }, "ptc remote default read failed");
          return undefined;
        }
        const body: unknown = await response.json();
        if (!isRecord(body)) return undefined;
        const statusInfo = isRecord(body.statusInfo) ? body.statusInfo : undefined;
        if (statusInfo && typeof statusInfo.code === "number" && statusInfo.code !== 0) {
          log({ code: statusInfo.code }, "ptc remote default read returned a business error");
          return undefined;
        }
        const data = isRecord(body.data) ? body.data : undefined;
        const raw = data?.[AGENT_CONFIG_KEY];
        if (!isRecord(raw)) return undefined;
        const parsed = parsePtcDefaultConfig(raw.ptc_default);
        const hit = matchPtcDefaultUser(parsed, account.uid);
        return {
          configured: isPtcDefaultConfigured(raw.ptc_default),
          hit: hit.in_whitelist || hit.in_rollout,
          ...(typeof parsed.enabled === "boolean" ? { enabled: parsed.enabled } : {}),
          version: parsed.version,
        };
      } catch (error) {
        // Timeout, DNS, abort: one retry, then fail closed with no body logged.
        if (attempt + 1 < attempts) continue;
        log(
          { reason: error instanceof Error ? error.name : "read-failed" },
          "ptc remote default read unavailable",
        );
        return undefined;
      }
    }
    return undefined;
  };
}

/**
 * The server's own answer to "which account does this Bearer belong to".
 *
 * This is plan V1-b's cross-check in code: the resolver only applies an
 * `agent_config` answer to a subject whose uid the server itself returned for
 * the same token. A uid copied from local state is not enough.
 */
export async function readWebuiAccountIdentity(options: {
  readonly auth: () => WebuiAuthContext | undefined;
  readonly getOrigin: () => string | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly nowMs?: () => number;
  readonly timeoutMs?: number;
}): Promise<string | undefined> {
  const auth = options.auth();
  const token = auth?.accessToken?.trim();
  const origin = options.getOrigin()?.trim();
  if (!token || !origin) return undefined;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = (options.nowMs ?? Date.now)();
  let url: URL;
  try {
    url = new URL("/v1/api/user/info", origin);
  } catch {
    return undefined;
  }
  url.search = new URLSearchParams({
    device_platform: "mcode",
    biz_id: "3",
    app_id: "3001",
    version_code: "22201",
    unix: String(now),
    timezone_offset: String(-new Date(now).getTimezoneOffset() * 60),
    sys_language: "zh",
    lang: "zh",
    device_id: "0",
    os_name: process.platform,
    browser_name: "mcode",
    user_id: "0",
    client: "mcode",
  }).toString();
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "MiniMaxCode",
        Authorization: `Bearer ${token}`,
        ...webuiFirstPartySignatureHeaders({
          pathWithSearch: `${url.pathname}${url.search}`,
          nowMs: now,
        }),
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    if (!isRecord(body)) return undefined;
    const statusInfo = isRecord(body.statusInfo) ? body.statusInfo : undefined;
    if (statusInfo && typeof statusInfo.code === "number" && statusInfo.code !== 0) return undefined;
    const data = isRecord(body.data) ? body.data : undefined;
    const userInfo = data && isRecord(data.userInfo) ? data.userInfo : undefined;
    const uid = userInfo?.realUserID;
    return typeof uid === "string" && uid.trim() ? uid.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** How long one server-side subject verification vouches for an account. */
const SUBJECT_VERIFICATION_TTL_MS = 5 * 60_000;

/**
 * The origin the authenticated agent API lives on. The signed lane talks to the
 * same host the model provider points at, so an operator's region/preset choice
 * is honoured instead of a hard-coded host.
 */
export function webuiAgentConfigOrigin(
  config: { readonly provider?: Record<string, unknown> | undefined },
  fallback?: string,
): string | undefined {
  const minimax = config.provider?.minimax;
  if (isRecord(minimax)) {
    const providerOptions = isRecord(minimax.options) ? minimax.options : undefined;
    const baseURL = providerOptions?.baseURL;
    if (typeof baseURL === "string" && baseURL.trim()) {
      try {
        return new URL(baseURL).origin;
      } catch {
        // A malformed override is not an origin; fall through.
      }
    }
  }
  return fallback;
}

/** The account identity the resolver keys its per-subject overlay on. */
export interface WebuiPtcDefaultAccount {
  readonly uid: string;
  readonly epoch: number;
}

/**
 * What the WebUI injects as the runtime's remote-default port.
 *
 * `enabled: false` returns `undefined`, which is the shipped default: until V1
 * (an identity-bearing read the server accepts) has been observed, the port is
 * not wired, so the Session policy is the plain config decision and no overlay
 * row is written. `subjectsVerified` is the V1-b gate for the same reason.
 */
export interface WebuiPtcDefaultPort {
  currentAccount(): WebuiPtcDefaultAccount | undefined;
  subjectsVerified(): boolean;
  /**
   * V1-b: ask the server which account the current token is, and answer whether
   * it is the account this decision is for. The resolver calls this before it
   * may apply a remote answer; `false` fails closed.
   */
  verifySubject(account: WebuiPtcDefaultAccount): Promise<boolean>;
  readRemoteDefault(
    account: WebuiPtcDefaultAccount,
  ): Promise<WebuiPtcRemoteDefaultAnswer | undefined>;
  readonly appVersion: string;
}

export interface WebuiPtcDefaultPortOptions {
  readonly enabled: boolean;
  readonly subjectsVerified: boolean;
  readonly auth: { getter: () => WebuiAuthContext | undefined };
  readonly appVersion: string;
  readonly configGetter: () => { readonly provider?: Record<string, unknown> | undefined };
  readonly fallbackOrigin?: string;
  readonly fetchImpl?: typeof fetch;
  readonly nowMs?: () => number;
  readonly timeoutMs?: number;
  readonly attempts?: number;
  readonly logger?: {
    warn(fields: Record<string, unknown>, message: string): void;
  };
}

export function createWebuiPtcDefaultPort(
  options: WebuiPtcDefaultPortOptions,
): WebuiPtcDefaultPort | undefined {
  if (!options.enabled) return undefined;
  const read = createWebuiPtcDefaultReader({
    getAuth: () => options.auth.getter(),
    getOrigin: () => webuiAgentConfigOrigin(options.configGetter(), options.fallbackOrigin),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.nowMs ? { nowMs: options.nowMs } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.attempts ? { attempts: options.attempts } : {}),
    ...(options.logger ? { logger: options.logger } : {}),
  });
  // Bumped whenever the signed-in identity or its login epoch changes, so an
  // answer for the previous account is dropped rather than applied to the next.
  let epoch = 1;
  let identityKey: string | undefined;
  let verified: { readonly key: string; readonly atMs: number } | undefined;
  return {
    currentAccount() {
      const auth = options.auth.getter();
      const uid = auth?.realUserID?.trim();
      const token = auth?.accessToken?.trim();
      if (!uid || !token) return undefined;
      const loginEpoch = auth?.loginEpoch ?? "";
      const key = `${uid}\u0000${loginEpoch}`;
      if (key !== identityKey) {
        identityKey = key;
        epoch += 1;
        verified = undefined;
      }
      return { uid, epoch };
    },
    subjectsVerified: () => options.subjectsVerified,
    async verifySubject(account) {
      const auth = options.auth.getter();
      const token = auth?.accessToken?.trim();
      if (!token || auth?.realUserID?.trim() !== account.uid) return false;
      const key = `${account.uid}\u0000${auth.loginEpoch ?? ""}`;
      const now = (options.nowMs ?? Date.now)();
      if (verified?.key === key && now - verified.atMs < SUBJECT_VERIFICATION_TTL_MS) return true;
      const serverUid = await readWebuiAccountIdentity({
        auth: () => options.auth.getter(),
        getOrigin: () => webuiAgentConfigOrigin(options.configGetter(), options.fallbackOrigin),
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
        ...(options.nowMs ? { nowMs: options.nowMs } : {}),
        ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
      });
      const ok = typeof serverUid === "string" && serverUid === account.uid;
      if (ok) verified = { key, atMs: now };
      return ok;
    },
    readRemoteDefault: read,
    appVersion: options.appVersion,
  };
}
