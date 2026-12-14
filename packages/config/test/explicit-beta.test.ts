import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { readExplicitBetaFeature } from "../src/config.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function configFile(body: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "explicit-beta-"));
  roots.push(root);
  const path = join(root, "config.yaml");
  await writeFile(path, body, "utf8");
  return path;
}

describe("explicit beta feature reads", () => {
  it("returns only a boolean the operator wrote", async () => {
    expect(
      readExplicitBetaFeature(
        "pluginMarketplaces",
        await configFile("beta:\n  pluginMarketplaces: false\n"),
      ),
    ).toBe(false);
    expect(
      readExplicitBetaFeature(
        "pluginMarketplaces",
        await configFile("beta:\n  pluginMarketplaces: true\n"),
      ),
    ).toBe(true);
    expect(
      readExplicitBetaFeature(
        "pluginMarketplaces",
        await configFile("beta:\n  advisor: true\n"),
      ),
    ).toBeUndefined();
    expect(
      readExplicitBetaFeature("pluginMarketplaces", await configFile("logLevel: info\n")),
    ).toBeUndefined();
  });

  it("rejects a non-boolean value instead of coercing it", async () => {
    expect(
      readExplicitBetaFeature(
        "pluginMarketplaces",
        await configFile('beta:\n  pluginMarketplaces: "false"\n'),
      ),
    ).toBeUndefined();
  });
});

describe("default config path", () => {
  const previousProfile = process.env.__MAVIS_RUNTIME_PROFILE;
  const previousDataDir = process.env.__MAVIS_RUNTIME_DATA_DIR;
  const previousLegacy = process.env.__MAVIS_ALLOW_LEGACY_RUNTIME_ENV;
  afterEach(() => {
    if (previousProfile === undefined) delete process.env.__MAVIS_RUNTIME_PROFILE;
    else process.env.__MAVIS_RUNTIME_PROFILE = previousProfile;
    if (previousDataDir === undefined) delete process.env.__MAVIS_RUNTIME_DATA_DIR;
    else process.env.__MAVIS_RUNTIME_DATA_DIR = previousDataDir;
    if (previousLegacy === undefined) delete process.env.__MAVIS_ALLOW_LEGACY_RUNTIME_ENV;
    else process.env.__MAVIS_ALLOW_LEGACY_RUNTIME_ENV = previousLegacy;
  });

  it("reads the profile-scoped config the runtime resolves", async () => {
    const root = await mkdtemp(join(tmpdir(), "explicit-beta-profile-"));
    roots.push(root);
    await writeFile(
      join(root, "config.yaml"),
      "beta:\n  pluginMarketplaces: false\n",
      "utf8",
    );
    process.env.__MAVIS_ALLOW_LEGACY_RUNTIME_ENV = "1";
    process.env.__MAVIS_RUNTIME_PROFILE = "p3-regression";
    process.env.__MAVIS_RUNTIME_DATA_DIR = root;

    expect(readExplicitBetaFeature("pluginMarketplaces")).toBe(false);
  });
});
