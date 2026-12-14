// The user-marketplace release gate against the real host.
//
// `initializePluginService` reads `compatibility.configGetter().beta.pluginMarketplaces`
// to decide whether marketplaces are available. The plugin compatibility object is
// assembled in `compat/v1/runtime.ts`; when that hand-off is missing, the gate is
// always false and every marketplace operation answers PLUGIN_MARKETPLACE_DISABLED
// while the unit suites stay green (they inject their own compatibility object).
//
// This test boots the production assembly, so the occurrence that matters is the
// real one, and asks the real wire for the built-in marketplaces.

import { afterEach, describe, expect, it } from "vitest";

import {
  bodyOf,
  bootRealHost,
  closeAllBootedHosts,
  connect,
  expectAnswered,
} from "./miniapp-real-flow-support.js";

const originalBuildEnv = process.env.MAVIS_BUILD_ENV;
const originalRegion = process.env.MAVIS_REGION;

afterEach(async () => {
  await closeAllBootedHosts();
  if (originalBuildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = originalBuildEnv;
  if (originalRegion === undefined) delete process.env.MAVIS_REGION;
  else process.env.MAVIS_REGION = originalRegion;
});

describe("plugin marketplaces against the real host", () => {
  it("lists the built-in marketplaces instead of reporting the feature disabled", async () => {
    // The WebUI's own dev launcher resolves the environment as `dev`; that is
    // the channel where Desktop's internal-only marketplace rollout is on.
    process.env.MAVIS_REGION = "cn";
    process.env.MAVIS_BUILD_ENV = "dev";
    const host = await bootRealHost();
    const client = await connect(host.url);

    const answered = expectAnswered(
      await client.call("pluginManagement", { action: "listPluginMarketplaces" }),
    );
    const marketplaces = bodyOf(answered).marketplaces;
    expect(Array.isArray(marketplaces)).toBe(true);
    const names = (marketplaces as { name?: unknown }[]).map((item) => item.name);
    expect(names).toEqual(expect.arrayContaining(["official", "local"]));
  }, 60_000);
});
