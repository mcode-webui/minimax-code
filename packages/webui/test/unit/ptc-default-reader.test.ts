import { describe, expect, it, vi } from "vitest";

import {
  createWebuiPtcDefaultPort,
  createWebuiPtcDefaultReader,
  readWebuiAccountIdentity,
} from "../../src/runtime/ptc-default-reader.js";

/**
 * The authenticated reader is the only path allowed to decide a WebUI remote
 * default. These cases pin its contract: it sends the first-party signed GET,
 * it parses only `data.agent_config.ptc_default`, and every failure resolves
 * `undefined` so the resolver fails closed. No body, token or uid is returned.
 */

const ORIGIN = "https://agent.example.invalid";
const ACCOUNT = { uid: "user-a" };

function agentConfigBody(ptcDefault: unknown): string {
  return JSON.stringify({
    data: { agent_config: { ptc_default: ptcDefault } },
    statusInfo: { code: 0, message: "success" },
  });
}

function reader(
  fetchImpl: typeof fetch,
  auth: { accessToken?: string; realUserID?: string; loginEpoch?: string } | undefined = {
    accessToken: "token-abc",
    realUserID: "user-a",
  },
) {
  return createWebuiPtcDefaultReader({
    getAuth: () => auth,
    getOrigin: () => ORIGIN,
    fetchImpl,
    nowMs: () => 1_700_000_000_000,
    attempts: 2,
    timeoutMs: 5_000,
  });
}

describe("PTC remote default reader", () => {
  it("sends a signed Bearer GET for agent_config and returns only parsed facts", async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url: String(input), headers });
      return new Response(
        agentConfigBody({ enabled: true, rollout_percent: 100, user_ids: [], version: "v-fixture" }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const answer = await reader(fetchImpl)(ACCOUNT);
    expect(answer).toEqual({ configured: true, hit: true, enabled: true, version: "v-fixture" });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe("/v1/api/config/web/common_config");
    expect(url.searchParams.get("filter")).toBe("agent_config");
    expect(url.searchParams.get("client")).toBe("desktop");
    expect(calls[0]!.headers.Authorization).toBe("Bearer token-abc");
    expect(calls[0]!.headers.yy).toMatch(/^[0-9a-f]{32}$/u);
    expect(calls[0]!.headers["x-signature"]).toMatch(/^[0-9a-f]{32}$/u);
    // The answer carries no body and no identity.
    expect(JSON.stringify(answer)).not.toContain("token-abc");
    expect(JSON.stringify(answer)).not.toContain("user-a");
  });

  it("fails closed on a rejected credential, a business error and a malformed body", async () => {
    const unauthorized = vi.fn(async () => new Response("{}", { status: 401 })) as unknown as typeof fetch;
    expect(await reader(unauthorized)(ACCOUNT)).toBeUndefined();
    expect(unauthorized).toHaveBeenCalledTimes(1);

    const businessError = vi.fn(async () =>
      new Response(JSON.stringify({ data: {}, statusInfo: { code: 40001 } }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await reader(businessError)(ACCOUNT)).toBeUndefined();

    const malformed = vi.fn(async () => new Response(JSON.stringify({ data: "nope" }), { status: 200 })) as unknown as typeof fetch;
    expect(await reader(malformed)(ACCOUNT)).toBeUndefined();
  });

  it("retries one transport failure and then gives up", async () => {
    const flaky = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(agentConfigBody({ enabled: false, version: "v-off" }), { status: 200 }),
      ) as unknown as typeof fetch;
    expect(await reader(flaky)(ACCOUNT)).toEqual({
      configured: true,
      hit: true,
      enabled: false,
      version: "v-off",
    });
    expect(flaky).toHaveBeenCalledTimes(2);

    const down = vi.fn(async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
    expect(await reader(down)(ACCOUNT)).toBeUndefined();
    expect(down).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 403 and reports an exhausted timeout as unavailable", async () => {
    const forbidden = vi.fn(async () => new Response("{}", { status: 403 })) as unknown as typeof fetch;
    expect(await reader(forbidden)(ACCOUNT)).toBeUndefined();
    expect(forbidden).toHaveBeenCalledTimes(1);

    const timingOut = vi.fn(async () => {
      throw Object.assign(new Error("timed out"), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    expect(await reader(timingOut)(ACCOUNT)).toBeUndefined();
    expect(timingOut).toHaveBeenCalledTimes(2);
  });

  it("treats an unconfigured or non-hit rollout as such, and never reads without a matching token", async () => {
    const unconfigured = vi.fn(async () =>
      new Response(agentConfigBody({ rollout_percent: 100, user_ids: [] }), { status: 200 }),
    ) as unknown as typeof fetch;
    expect(await reader(unconfigured)(ACCOUNT)).toEqual({
      configured: false,
      hit: true,
      version: "",
    });

    const notHit = vi.fn(async () =>
      new Response(agentConfigBody({ enabled: true, rollout_percent: 0, user_ids: [], version: "v" }), {
        status: 200,
      }),
    ) as unknown as typeof fetch;
    expect((await reader(notHit)(ACCOUNT))?.hit).toBe(false);

    // A token for a different account is not sent for this account's decision.
    const mismatched = vi.fn(async () => new Response(agentConfigBody({ enabled: true }), { status: 200 })) as unknown as typeof fetch;
    expect(await reader(mismatched, { accessToken: "t", realUserID: "user-b" })(ACCOUNT)).toBeUndefined();
    expect(mismatched).not.toHaveBeenCalled();
  });
});

describe("PTC subject verification (V1-b)", () => {
  it("reads the server's own account id for the token with a signed GET", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify({ data: { userInfo: { realUserID: "server-user-1" } }, statusInfo: { code: 0 } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const uid = await readWebuiAccountIdentity({
      auth: () => ({ accessToken: "token-abc", realUserID: "server-user-1" }),
      getOrigin: () => ORIGIN,
      fetchImpl,
      nowMs: () => 1_700_000_000_000,
    });
    expect(uid).toBe("server-user-1");
    expect(calls[0]).toContain("/v1/api/user/info");
    expect(calls[0]).toContain("device_platform=mcode");
  });

  it("verifies the subject against the server and caches a pass", async () => {
    let fetches = 0;
    const fetchImpl = vi.fn(async () => {
      fetches += 1;
      return new Response(
        JSON.stringify({ data: { userInfo: { realUserID: "user-a" } }, statusInfo: { code: 0 } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const port = createWebuiPtcDefaultPort({
      enabled: true,
      subjectsVerified: false,
      appVersion: "fixture",
      configGetter: () => ({}),
      fallbackOrigin: ORIGIN,
      fetchImpl,
      nowMs: () => 1_700_000_000_000,
      auth: {
        getter: () => ({ accessToken: "token-abc", realUserID: "user-a", loginEpoch: "e1" }),
      },
    })!;
    const account = port.currentAccount()!;
    expect(await port.verifySubject(account)).toBe(true);
    expect(await port.verifySubject(account)).toBe(true);
    // One server check per account/epoch inside the verification window.
    expect(fetches).toBe(1);
  });

  it("re-verifies after the TTL and treats HTTP/business failures as unverified", async () => {
    let fetches = 0;
    let now = 1_700_000_000_000;
    const fetchImpl = vi.fn(async () => {
      fetches += 1;
      return new Response(
        JSON.stringify({ data: { userInfo: { realUserID: "user-a" } }, statusInfo: { code: 0 } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const port = createWebuiPtcDefaultPort({
      enabled: true,
      subjectsVerified: false,
      appVersion: "fixture",
      configGetter: () => ({}),
      fallbackOrigin: ORIGIN,
      fetchImpl,
      nowMs: () => now,
      auth: { getter: () => ({ accessToken: "t", realUserID: "user-a", loginEpoch: "e1" }) },
    })!;
    expect(await port.verifySubject(port.currentAccount()!)).toBe(true);
    now += 5 * 60_000 + 1;
    expect(await port.verifySubject(port.currentAccount()!)).toBe(true);
    expect(fetches).toBe(2);

    const denied = createWebuiPtcDefaultPort({
      enabled: true,
      subjectsVerified: false,
      appVersion: "fixture",
      configGetter: () => ({}),
      fallbackOrigin: ORIGIN,
      fetchImpl: vi.fn(async () => new Response("{}", { status: 401 })) as unknown as typeof fetch,
      nowMs: () => now,
      auth: { getter: () => ({ accessToken: "t", realUserID: "user-a" }) },
    })!;
    expect(await denied.verifySubject(denied.currentAccount()!)).toBe(false);

    const businessError = createWebuiPtcDefaultPort({
      enabled: true,
      subjectsVerified: false,
      appVersion: "fixture",
      configGetter: () => ({}),
      fallbackOrigin: ORIGIN,
      fetchImpl: vi.fn(async () =>
        new Response(JSON.stringify({ data: {}, statusInfo: { code: 40001 } }), { status: 200 }),
      ) as unknown as typeof fetch,
      nowMs: () => now,
      auth: { getter: () => ({ accessToken: "t", realUserID: "user-a" }) },
    })!;
    expect(await businessError.verifySubject(businessError.currentAccount()!)).toBe(false);

    const timeout = createWebuiPtcDefaultPort({
      enabled: true,
      subjectsVerified: false,
      appVersion: "fixture",
      configGetter: () => ({}),
      fallbackOrigin: ORIGIN,
      fetchImpl: vi.fn(async () => {
        throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      }) as unknown as typeof fetch,
      nowMs: () => now,
      auth: { getter: () => ({ accessToken: "t", realUserID: "user-a" }) },
    })!;
    expect(await timeout.verifySubject(timeout.currentAccount()!)).toBe(false);
  });

  it("fails verification when the server names a different account", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(
        JSON.stringify({ data: { userInfo: { realUserID: "someone-else" } }, statusInfo: { code: 0 } }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;
    const port = createWebuiPtcDefaultPort({
      enabled: true,
      subjectsVerified: false,
      appVersion: "fixture",
      configGetter: () => ({}),
      fallbackOrigin: ORIGIN,
      fetchImpl,
      nowMs: () => 1_700_000_000_000,
      auth: { getter: () => ({ accessToken: "token-abc", realUserID: "user-a" }) },
    })!;
    expect(await port.verifySubject(port.currentAccount()!)).toBe(false);
  });
});

describe("PTC WebUI default port", () => {
  const base = {
    enabled: true,
    subjectsVerified: true,
    appVersion: "fixture",
    configGetter: () => ({}),
    fallbackOrigin: ORIGIN,
    fetchImpl: vi.fn() as unknown as typeof fetch,
  };

  it("is absent while the owner flag is off (the shipped default)", () => {
    const port = createWebuiPtcDefaultPort({
      ...base,
      enabled: false,
      auth: { getter: () => undefined },
    });
    expect(port).toBeUndefined();
  });

  it("bumps the account epoch on a login-epoch change and reports signed-out as none", () => {
    let auth: { accessToken?: string; realUserID?: string; loginEpoch?: string } | undefined = {
      accessToken: "t1",
      realUserID: "user-a",
      loginEpoch: "e1",
    };
    const port = createWebuiPtcDefaultPort({ ...base, auth: { getter: () => auth } })!;
    const first = port.currentAccount();
    expect(first?.uid).toBe("user-a");
    expect(port.currentAccount()?.epoch).toBe(first?.epoch);
    auth = { accessToken: "t1", realUserID: "user-a", loginEpoch: "e2" };
    expect(port.currentAccount()?.epoch).toBe((first?.epoch ?? 0) + 1);
    auth = { realUserID: "user-a" };
    expect(port.currentAccount()).toBeUndefined();
    expect(port.subjectsVerified()).toBe(true);
  });
});
