import { describe, expect, it, vi } from "vitest";

import type { LocalRuntimeConfig } from "../../../src/infra/config/types.js";
import { withEffectiveMiniAppSuggestionConfig } from "../../../src/infra/config/effective-miniapp-suggestion.js";
import type {
  MiniAppSuggestionAccountPreferencePort,
  MiniAppSuggestionPreference,
} from "../../../src/service/miniapp-suggestion/index.js";

function preferencePort(initial?: MiniAppSuggestionPreference) {
  let stored = initial;
  const read = vi.fn(() => stored);
  const write = vi.fn((enabled: boolean) => {
    stored = {
      enabled,
      ...(stored?.enabledSince !== undefined
        ? { enabledSince: stored.enabledSince }
        : {}),
      ...(enabled && stored?.enabled !== true ? { enabledSince: 500 } : {}),
    };
    return stored;
  });
  return {
    port: { read, write } satisfies MiniAppSuggestionAccountPreferencePort,
    read,
    write,
    set(next: MiniAppSuggestionPreference | undefined) {
      stored = next;
    },
  };
}

describe("the effective Mini App suggestion config boundary", () => {
  it("applies the account choice on reads while the file stays the fallback", () => {
    const config: LocalRuntimeConfig = {
      dataDir: "/tmp/runtime",
      miniAppSuggestion: { enabled: true },
    };
    const account = preferencePort({ enabled: false, enabledSince: 10 });
    const boundary = withEffectiveMiniAppSuggestionConfig({
      configGetter: () => config,
      configUpdater: vi.fn(async () => ({ config })),
      accountPreference: account.port,
    });
    expect(boundary.configGetter().miniAppSuggestion).toEqual({
      enabled: false,
      enabledSince: 10,
    });
    account.set(undefined);
    expect(boundary.configGetter().miniAppSuggestion).toEqual({ enabled: true });
  });

  it("writes the signed-in account choice instead of the config file", async () => {
    const config: LocalRuntimeConfig = {
      dataDir: "/tmp/runtime",
      miniAppSuggestion: { enabled: false, enabledSince: 10 },
    };
    const account = preferencePort(undefined);
    const updater = vi.fn(async () => ({ config }));
    const boundary = withEffectiveMiniAppSuggestionConfig({
      configGetter: () => config,
      configUpdater: updater,
      accountPreference: account.port,
    });
    const result = await boundary.configUpdater({
      field: "miniAppSuggestion.enabled",
      set: true,
    });
    expect(account.write).toHaveBeenCalledWith(true);
    expect(updater).not.toHaveBeenCalled();
    expect(result.config.miniAppSuggestion).toEqual({
      enabled: true,
      enabledSince: 500,
    });
    expect(boundary.configGetter().miniAppSuggestion).toEqual({
      enabled: true,
      enabledSince: 500,
    });
  });

  it("falls back to the config file when no account is signed in or the choice is not the switch", async () => {
    const base: LocalRuntimeConfig = {
      dataDir: "/tmp/runtime",
      miniAppSuggestion: { enabled: true },
    };
    const next: LocalRuntimeConfig = {
      dataDir: "/tmp/runtime",
      beta: { ptc: true },
      miniAppSuggestion: { enabled: false, enabledSince: 20 },
    };
    const account = preferencePort(undefined);
    account.port.write = vi.fn(() => undefined);
    const updater = vi.fn(async () => ({ config: next }));
    const boundary = withEffectiveMiniAppSuggestionConfig({
      configGetter: () => base,
      configUpdater: updater,
      accountPreference: account.port,
    });
    const signedOut = await boundary.configUpdater({
      field: "miniAppSuggestion.enabled",
      set: false,
    });
    expect(updater).toHaveBeenCalledWith({
      field: "miniAppSuggestion.enabled",
      set: false,
    });
    expect(signedOut.config.miniAppSuggestion).toEqual({
      enabled: false,
      enabledSince: 20,
    });

    updater.mockClear();
    const unrelated = await boundary.configUpdater({
      field: "beta.ptc",
      set: true,
    });
    expect(account.port.write).toHaveBeenCalledTimes(1);
    expect(updater).toHaveBeenCalledWith({ field: "beta.ptc", set: true });
    expect(unrelated.config.beta?.ptc).toBe(true);
  });

  it("keeps serving the base config when the preference store throws", () => {
    const config: LocalRuntimeConfig = {
      dataDir: "/tmp/runtime",
      miniAppSuggestion: { enabled: true },
    };
    const boundary = withEffectiveMiniAppSuggestionConfig({
      configGetter: () => config,
      configUpdater: vi.fn(async () => ({ config })),
      accountPreference: {
        read: () => {
          throw new Error("profile store offline");
        },
        write: () => undefined,
      },
    });
    expect(boundary.configGetter()).toBe(config);
  });
});
