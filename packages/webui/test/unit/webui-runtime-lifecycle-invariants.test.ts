// The WebUI runtime's three single-owner invariants: exactly one OAuth core,
// exactly one refresh-timer owner and exactly one close owner, with a single
// host close that is not double-wrapped and a re-close that is idempotent.
//
// These are asserted as *behaviour* through the real factory
// (`createWebuiRuntimeHost`), not as a snapshot of the source. The OAuth-core
// and auth-session constructions are counted by intercepting the modules that
// perform them and delegating to the real implementations, so the test sees an
// extra construction (of either) as a failure. The close owner is counted the
// way a caller sees it: both public close entry points go through one wrapper,
// so the factory-supplied `apiHost.close` runs exactly once for however many
// times the runtime is closed.

import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

/**
 * Remove a data directory the runtime host has just booted against.
 *
 * The host writes its auth store under `auth/prod/cn/`, and it may still be
 * writing when the test tears the directory down. `rm` then reports
 * `ENOTEMPTY: directory not empty` — the removal raced the last write, and
 * the suite file fails with every test in it passing. The provider's own
 * removal has retried for that reason since 782c137b, and 9ac67622 taught the
 * browser-profile removals to as well; the teardown here did not.
 */
const removeDataDir = (dir: string): Promise<void> =>
  rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

import { resetDefaultLocalRuntimeConfig } from "@mavis/local-runtime-v2";

import { createWebuiRuntimeHost } from "../../src/runtime/index.js";
import { webuiOfficialModelRefresh } from "../../src/runtime/assembly.js";
import { createWebuiAuthSession } from "../../src/runtime/auth-session.js";
import { createWebuiRuntimeLifecycle } from "../../src/runtime/lifecycle.js";
import { webuiPluginFailureTextFrom } from "../../src/client/projection/common/plugin-failure-text.js";
import { PluginDesktopFacade } from "../../../local-runtime-v2/src/service/plugin-system/plugin/runtime/desktop-facade.js";
import { OfficialPluginAuthBarrier, resolveOfficialPluginAuthState } from "../../../local-runtime-v2/src/service/plugin-system/plugin/runtime/official-operations.js";
import { InstalledPluginSource } from "@mavis/protocol/local";

// `vi.mock` factories are hoisted above the imports, so the counters they
// close over must be hoisted too.
const counters = vi.hoisted(() => ({
  oauthCoreConstructions: 0,
  authSessionCreations: 0,
  authDisposeCalls: 0,
}));

// Count `MCodeOAuthCore` constructions while keeping the real core: the
// subclass delegates to the upstream implementation, so the runtime behaves
// exactly as it does in production and only the construction count is
// observed. A second OAuth core anywhere in the graph increments this.
vi.mock("@mavis/oauth-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mavis/oauth-core")>();
  class CountingOAuthCore extends actual.MCodeOAuthCore {
    constructor(options: ConstructorParameters<typeof actual.MCodeOAuthCore>[0]) {
      super(options);
      counters.oauthCoreConstructions += 1;
    }
  }
  return { ...actual, MCodeOAuthCore: CountingOAuthCore };
});

// Count the one refresh-timer owner. The refresh timer lives in the auth
// session (`runtime/auth-session.ts`); a second auth session would be a second
// timer owner, so its construction is counted and its `dispose` (the timer's
// teardown, run by the close owner) is counted too.
vi.mock("../../src/runtime/auth-session.js", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../src/runtime/auth-session.js")
  >();
  return {
    ...actual,
    createWebuiAuthSession: (
      options: Parameters<typeof actual.createWebuiAuthSession>[0],
    ) => {
      counters.authSessionCreations += 1;
      const session = actual.createWebuiAuthSession(options);
      const realDispose = session.dispose;
      return {
        ...session,
        dispose: () => {
          counters.authDisposeCalls += 1;
          realDispose();
        },
      };
    },
  };
});

describe("WebUI runtime single-owner invariants", () => {
  it("does not report a signed-in account as logged out when plugin identity lookup fails", async () => {
    const session = createWebuiAuthSession({ dataDir: "unused-synthetic-auth", region: "en", buildEnv: "dev" });
    const lease = { accessToken: "synthetic-token", expiresAtMs: Date.now() + 120_000, generation: 1 };
    vi.spyOn(session.oauthCore, "getAccessToken").mockResolvedValue(lease as never);
    vi.spyOn(session.usageQuota, "resolveAccountIdentity").mockRejectedValue(new Error("identity lookup unavailable"));
    try {
      await session.start();
      expect(session.authContext.getter()?.accessToken).toBe(lease.accessToken);
      const state = () => resolveOfficialPluginAuthState(session.authContext.getter());
      const barrier = new OfficialPluginAuthBarrier({
        isReady: () => state() === "ready",
        isLoggedOut: () => state() === "logged_out",
        timeoutMs: 10,
      });
      const system = { captureOfficialScope: () => ({ principalId: "synthetic-user", deployment: "test" }) };
      const registryClient = { mutate: async () => { throw new Error("identity lookup unavailable"); } };
      const facade = new PluginDesktopFacade({
        system: system as never,
        registryClient: registryClient as never,
        listStandaloneSkills: async () => ({ skills: [], hasMore: false }),
        standaloneSkillIdentities: async () => ({ names: new Set(), sourceUrls: new Set() }),
        waitForOfficialAuth: () => barrier.waitUntilReady(),
      });
      let failure: unknown;
      try {
        await facade.installPlugin({ pluginName: "synthetic-plugin", source: InstalledPluginSource.OFFICIAL });
      } catch (error) {
        failure = error;
      } finally {
        barrier.dispose();
      }
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(TypeError);
      expect(webuiPluginFailureTextFrom(failure)).not.toBe("官方账号未登录，无法操作市场插件。");
    } finally {
      session.dispose();
      vi.restoreAllMocks();
    }
  });
  it("constructs one OAuth core and one refresh-timer owner, and one idempotent close owner", async () => {
    const dataDir = await mkdtemp(
      path.join(os.tmpdir(), "webui-runtime-invariants-"),
    );
    let runtimeCloseCalls = 0;
    try {
      // Keep the runtime's config read hermetic: without these the cold config
      // load performs git auto-config, which is slow and unrelated to the
      // invariants under test.
      vi.stubEnv("MINIMAX_DATA_DIR", dataDir);
      vi.stubEnv("DISABLE_GIT_AUTO_CONFIG", "1");
      resetDefaultLocalRuntimeConfig();
      const before = { ...counters };

      const assembled = await createWebuiRuntimeHost({
        dataDir,
        // The broker is orthogonal to these invariants; keep its preparation
        // scripted so the test does not depend on a bundled resource.
        mcodeTools: {
          prepare: async () => ({
            requested: false,
            ready: false,
            category: "disabled" as const,
            ensureCommandPath: () => undefined,
            dispose: async () => undefined,
          }),
        },
        factory: async (options) => ({
          apiHost: {
            async close(): Promise<void> {
              runtimeCloseCalls += 1;
            },
          },
          dataDir: options.dataDir,
        }),
      });

      // The counters are module-level and the case above built an auth
      // session of its own, so what this case owns is what it added.
      // (1) Exactly one OAuth core construction.
      expect(counters.oauthCoreConstructions - before.oauthCoreConstructions).toBe(1);
      // (2) Exactly one refresh-timer owner (the single auth session).
      expect(counters.authSessionCreations - before.authSessionCreations).toBe(1);

      // (3) Exactly one close owner. Both public entry points reach the same
      // wrapper, so the factory host's close runs once — two independent close
      // owners would each invoke it and the count would be two.
      await assembled.host.apiHost.close();
      await assembled.harnessPort.close();
      expect(runtimeCloseCalls).toBe(1);
      // The refresh-timer owner's teardown ran exactly once, through that same
      // single close owner.
      expect(counters.authDisposeCalls - before.authDisposeCalls).toBe(1);

      // Idempotent re-close: nothing runs a second time.
      await assembled.host.apiHost.close();
      await assembled.harnessPort.close();
      expect(runtimeCloseCalls).toBe(1);
      expect(counters.authDisposeCalls - before.authDisposeCalls).toBe(1);
    } finally {
      resetDefaultLocalRuntimeConfig();
      vi.unstubAllEnvs();
      await removeDataDir(dataDir);
    }
  });

  it("releases auth, broker and browser owners when host creation fails", async () => {
    const dataDir = await mkdtemp(
      path.join(os.tmpdir(), "webui-runtime-startup-failure-"),
    );
    const beforeDisposeCalls = counters.authDisposeCalls;
    const brokerDispose = vi.fn(async () => undefined);
    const browserClose = vi.fn(async () => undefined);
    try {
      vi.stubEnv("MINIMAX_DATA_DIR", dataDir);
      vi.stubEnv("DISABLE_GIT_AUTO_CONFIG", "1");
      resetDefaultLocalRuntimeConfig();
      await expect(
        createWebuiRuntimeHost({
          dataDir,
          browserProvider: {
            adapter: { async execute() { return undefined; } },
            close: browserClose,
          },
          mcodeTools: {
            prepare: async () => ({
              requested: false,
              ready: false,
              category: "disabled" as const,
              ensureCommandPath: () => undefined,
              dispose: brokerDispose,
            }),
          },
          factory: async () => { throw new Error("factory failed"); },
        }),
      ).rejects.toThrow("factory failed");
      expect(counters.authDisposeCalls).toBe(beforeDisposeCalls + 1);
      expect(brokerDispose).toHaveBeenCalledTimes(1);
      expect(browserClose).toHaveBeenCalledTimes(1);
    } finally {
      resetDefaultLocalRuntimeConfig();
      vi.unstubAllEnvs();
      await removeDataDir(dataDir);
    }
  });

  it("does not restore auth or arm a timer when a refresh finishes after dispose", async () => {
    const dataDir = await mkdtemp(
      path.join(os.tmpdir(), "webui-auth-dispose-race-"),
    );
    vi.useFakeTimers();
    try {
      const session = createWebuiAuthSession({
        dataDir,
        region: "en",
        buildEnv: "dev",
      });
      let release!: (value: unknown) => void;
      vi.spyOn(session.oauthCore, "getAccessToken").mockReturnValue(
        new Promise((resolve) => { release = resolve; }) as never,
      );
      vi.spyOn(session.usageQuota, "resolveAccountIdentity").mockResolvedValue(
        { realUserID: "test-user" },
      );
      const refresh = session.start();
      session.dispose();
      release({
        accessToken: "late-token",
        expiresAtMs: Date.now() + 60_000,
        generation: 1,
      });
      await refresh;
      expect(session.authContext.getter()).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      await removeDataDir(dataDir);
    }
  });
});

/**
 * The close owner's completion.
 *
 * `close()` used to be idempotent in the sense that it did no second work: the
 * second caller was answered "already closed" and resolved at once, while the
 * first was still releasing owners — so a caller awaiting `close()` could
 * return before the host, the broker or the Browser profile were gone, and
 * never saw a failure that happened after it returned.
 */
describe("the runtime close owner", () => {
  it("shares one completion and one failure between concurrent callers", async () => {
    let rejectBroker!: (error: unknown) => void;
    const broker = new Promise<void>((_resolve, reject) => {
      rejectBroker = reject;
    });
    let authDisposals = 0;
    let providerCloses = 0;
    const lifecycle = createWebuiRuntimeLifecycle({
      disposeAuth: () => {
        authDisposals += 1;
      },
      disposeMcodeTools: () => broker,
      closeBrowserProvider: () => {
        providerCloses += 1;
      },
    });

    const first = lifecycle.close();
    const second = lifecycle.close();
    // One close, shared: the second caller is not told "already closed" while
    // the first is still tearing owners down.
    expect(second).toBe(first);
    rejectBroker(new Error("the broker did not stop"));

    await expect(first).rejects.toThrow("the broker did not stop");
    await expect(second).rejects.toThrow("the broker did not stop");
    expect(authDisposals).toBe(1);
    // The owner after the failing one was still released.
    expect(providerCloses).toBe(1);
  });

  it("keeps the settled close after it failed", async () => {
    let attempts = 0;
    const lifecycle = createWebuiRuntimeLifecycle({
      disposeAuth: () => {
        attempts += 1;
        throw new Error("auth watch did not stop");
      },
      disposeMcodeTools: async () => undefined,
    });
    await expect(lifecycle.close()).rejects.toThrow("auth watch did not stop");
    await expect(lifecycle.close()).rejects.toThrow("auth watch did not stop");
    expect(attempts).toBe(1);
  });
});

/**
 * The official model catalogue refresh.
 *
 * The shared provider config carries the cloud snapshot, and the runtime's own
 * list refresh never runs for a multi-account host, so this client drives the
 * channel itself. What is asserted here is the credential rule: an anonymous
 * start must not replace the account's catalogue with the anonymous one, and a
 * failing refresh must not fail a model list.
 */
describe("the official model catalogue refresh", () => {
  it("refreshes only for a signed-in identity and never rejects", async () => {
    const refresh = vi.fn(async () => undefined);
    await webuiOfficialModelRefresh({
      identity: () => ({ accessToken: "synthetic-token" }),
      refresh,
    })();
    expect(refresh).toHaveBeenCalledTimes(1);

    await webuiOfficialModelRefresh({ identity: () => undefined, refresh })();
    expect(refresh).toHaveBeenCalledTimes(1);

    await expect(
      webuiOfficialModelRefresh({
        identity: () => ({ accessToken: "synthetic-token" }),
        refresh: async () => {
          throw new Error("the gateway is unavailable");
        },
      })(),
    ).resolves.toBeUndefined();

    await expect(
      webuiOfficialModelRefresh({
        identity: () => ({ accessToken: "synthetic-token" }),
        refresh: undefined,
      })(),
    ).resolves.toBeUndefined();
  });

  it("does not refresh the official catalogue on an anonymous start", async () => {
    const dataDir = await mkdtemp(
      path.join(os.tmpdir(), "webui-official-model-refresh-"),
    );
    const refreshOfficialModels = vi.fn(async () => undefined);
    try {
      vi.stubEnv("MINIMAX_DATA_DIR", dataDir);
      vi.stubEnv("DISABLE_GIT_AUTO_CONFIG", "1");
      resetDefaultLocalRuntimeConfig();
      const assembled = await createWebuiRuntimeHost({
        dataDir,
        mcodeTools: {
          prepare: async () => ({
            requested: false,
            ready: false,
            category: "disabled" as const,
            ensureCommandPath: () => undefined,
            dispose: async () => undefined,
          }),
        },
        factory: async (options) => ({
          apiHost: {
            async close(): Promise<void> {
              return undefined;
            },
            refreshOfficialModels,
          },
          dataDir: options.dataDir,
        }),
      });
      // The startup trigger and the account-directory subscription are both
      // armed by now; with no signed-in identity neither may reach the channel.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(refreshOfficialModels).not.toHaveBeenCalled();
      await assembled.host.apiHost.close();
    } finally {
      resetDefaultLocalRuntimeConfig();
      vi.unstubAllEnvs();
      await removeDataDir(dataDir);
    }
  });
});
