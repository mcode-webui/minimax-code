import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getConfigPath,
  resetConfig,
  resolveConfigFromRaw,
} from "../src/config.js";
import {
  parseMiniAppSuggestionConfig,
  withEffectiveMiniAppSuggestion,
} from "../src/miniapp-suggestion-config.js";
import { updateLocalConfigFile } from "../../local-runtime/src/config/update.js";

describe("Mini App suggestion config parsing", () => {
  it("defaults to enabled and ignores malformed input", () => {
    expect(parseMiniAppSuggestionConfig({})).toEqual({ enabled: true });
    expect(parseMiniAppSuggestionConfig({ miniAppSuggestion: null })).toEqual({
      enabled: true,
    });
    expect(
      parseMiniAppSuggestionConfig({ miniAppSuggestion: "disabled" }),
    ).toEqual({ enabled: true });
    expect(
      parseMiniAppSuggestionConfig({
        miniAppSuggestion: { enabled: "false", enabledSince: -1 },
      }),
    ).toEqual({ enabled: true });
  });

  it("keeps an explicit choice and a valid enabledSince stamp", () => {
    expect(
      parseMiniAppSuggestionConfig({
        miniAppSuggestion: { enabled: false, enabledSince: 0 },
      }),
    ).toEqual({ enabled: false, enabledSince: 0 });
    expect(
      parseMiniAppSuggestionConfig({
        miniAppSuggestion: { enabled: true, enabledSince: Number.NaN },
      }),
    ).toEqual({ enabled: true });
  });

  it("resolves the section with the default enabled", () => {
    expect(
      resolveConfigFromRaw({}, "/tmp/miniapp-suggestion-config").miniAppSuggestion,
    ).toEqual({ enabled: true });
    expect(
      resolveConfigFromRaw(
        { miniAppSuggestion: { enabled: false } },
        "/tmp/miniapp-suggestion-config",
      ).miniAppSuggestion,
    ).toEqual({ enabled: false });
  });
});

describe("effective Mini App suggestion preference", () => {
  it("keeps the file value when the account has not chosen", () => {
    const config = {
      dataDir: "/tmp/x",
      miniAppSuggestion: { enabled: false, enabledSince: 100 },
    };
    expect(withEffectiveMiniAppSuggestion(config, undefined)).toBe(config);
  });

  it("lets the account choice override the file value and stamp", () => {
    const config = {
      dataDir: "/tmp/x",
      miniAppSuggestion: { enabled: true, enabledSince: 100 },
    };
    expect(
      withEffectiveMiniAppSuggestion(config, { enabled: false }),
    ).toEqual({
      dataDir: "/tmp/x",
      miniAppSuggestion: { enabled: false },
    });
    expect(
      withEffectiveMiniAppSuggestion(config, {
        enabled: true,
        enabledSince: 200,
      }).miniAppSuggestion,
    ).toEqual({ enabled: true, enabledSince: 200 });
  });
});

describe("Mini App suggestion config writes", () => {
  let root = "";
  let configPath = "";

  beforeEach(() => {
    root = fs.mkdtempSync(join(os.tmpdir(), "mcode-miniapp-suggestion-"));
    const dataDir = join(root, "profile");
    fs.mkdirSync(dataDir);
    vi.spyOn(os, "homedir").mockReturnValue(root);
    vi.stubEnv("MINIMAX_DATA_DIR", dataDir);
    vi.stubEnv("__MAVIS_RUNTIME_MANAGED", "0");
    configPath = getConfigPath();
    fs.mkdirSync(join(configPath, ".."), { recursive: true });
    fs.writeFileSync(
      configPath,
      yaml.dump({
        promptSuggestion: { enabled: false },
        miniAppSuggestion: { enabled: false, enabledSince: 123 },
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetConfig();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("updates the prompt suggestion switch without touching sibling keys", async () => {
    const result = await updateLocalConfigFile({
      field: "promptSuggestion.enabled",
      set: true,
    });
    expect(result.config.promptSuggestion?.enabled).toBe(true);
    expect(result.config.miniAppSuggestion).toEqual({
      enabled: false,
      enabledSince: 123,
    });
  });

  it("validates the Mini App switch as a boolean and rejects scalar put", async () => {
    await expect(
      updateLocalConfigFile({ field: "miniAppSuggestion.enabled", set: "on" }),
    ).rejects.toThrow(/must be a boolean/);
    await expect(
      updateLocalConfigFile({
        field: "miniAppSuggestion.enabled",
        put: { enabled: true },
      }),
    ).rejects.toThrow(/Unsupported config update operation/);
  });

  it("stamps enabledSince only on a false-to-true transition", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(5000);
    let result = await updateLocalConfigFile({
      field: "miniAppSuggestion.enabled",
      set: true,
    });
    expect(result.config.miniAppSuggestion).toEqual({
      enabled: true,
      enabledSince: 5000,
    });

    now.mockReturnValue(6000);
    result = await updateLocalConfigFile({
      field: "miniAppSuggestion.enabled",
      set: true,
    });
    expect(result.config.miniAppSuggestion).toEqual({
      enabled: true,
      enabledSince: 5000,
    });

    result = await updateLocalConfigFile({
      field: "miniAppSuggestion.enabled",
      set: false,
    });
    expect(result.config.miniAppSuggestion).toEqual({
      enabled: false,
      enabledSince: 5000,
    });

    now.mockReturnValue(7000);
    result = await updateLocalConfigFile({
      field: "miniAppSuggestion.enabled",
      set: true,
    });
    expect(result.config.miniAppSuggestion).toEqual({
      enabled: true,
      enabledSince: 7000,
    });
  });
});
