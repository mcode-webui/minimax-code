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
