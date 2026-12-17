// The user-marketplace release gate and the MCP authorization entry, against
// the real host.
//
// `initializePluginService` reads `compatibility.configGetter().beta.pluginMarketplaces`
// to decide whether marketplaces are available. The plugin compatibility object is
// assembled in `compat/v1/runtime.ts`; when that hand-off is missing, the gate is
// always false and every marketplace operation answers PLUGIN_MARKETPLACE_DISABLED
// while the unit suites stay green (they inject their own compatibility object).
//
// This test boots the production assembly, so the occurrence that matters is the
// real one, and asks the real wire for the built-in marketplaces. The MCP half
// proves the authorization facade is reachable through the same operation.

import { access, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect } from "@playwright/test";

import {
  bodyOf,
  bootRealHost,
  closeAllBootedHosts,
  connect,
  expectAnswered,
  publishLocalPackage,
  waitFor,
  writeMiniAppPackage,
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

async function marketplaceNames(operationBody: Record<string, unknown>): Promise<unknown[]> {
  const host = await bootRealHost();
  const client = await connect(host.url);
  const answered = expectAnswered(
    await client.call("pluginManagement", operationBody),
  );
  return (bodyOf(answered).marketplaces as { name?: unknown }[]).map((item) => item.name);
}

describe("plugin marketplaces against the real host", () => {
  it("lists the built-in marketplaces in a production-scoped WebUI build", async () => {
    process.env.MAVIS_REGION = "cn";
    process.env.MAVIS_BUILD_ENV = "prod";
    expect(await marketplaceNames({ action: "listPluginMarketplaces" })).toEqual(
      expect.arrayContaining(["official", "local"]),
    );
  }, 60_000);

  it("honours an explicit beta.pluginMarketplaces:false in production", async () => {
    process.env.MAVIS_REGION = "cn";
    process.env.MAVIS_BUILD_ENV = "prod";
    const host = await bootRealHost({
      configYaml: "beta:\n  pluginMarketplaces: false\n",
    });
    const client = await connect(host.url);

    const answered = await client.call("pluginManagement", {
      action: "listPluginMarketplaces",
    });
    expect(answered.kind).toBe("error");
    expect(answered.code).toBe("PLUGIN_MARKETPLACE_DISABLED");
  }, 60_000);

  it("reports an official-only plugin policy as a policy decision, not a build gate", async () => {
    process.env.MAVIS_REGION = "cn";
    process.env.MAVIS_BUILD_ENV = "prod";
    const host = await bootRealHost({
      configYaml: "plugins:\n  onlyOfficial: true\n",
    });
    const client = await connect(host.url);

    const answered = await client.call("pluginManagement", {
      action: "listPluginMarketplaces",
    });
    expect(answered.kind).toBe("error");
    expect(answered.code).toBe("PLUGIN_MARKETPLACE_POLICY_DISABLED");
  }, 60_000);

  it("lists the built-in marketplaces instead of reporting the feature disabled", async () => {
    // The WebUI's own dev launcher resolves the environment as `dev`; that is
    // the channel where Desktop's internal-only marketplace rollout is on.
    process.env.MAVIS_REGION = "cn";
    process.env.MAVIS_BUILD_ENV = "dev";
    expect(await marketplaceNames({ action: "listPluginMarketplaces" })).toEqual(
      expect.arrayContaining(["official", "local"]),
    );
  }, 60_000);
});

describe("plugin policy against the real host", () => {
  it("marks a forbidden local Plugin as forbidden in the installed list", async () => {
    const host = await bootRealHost({
      configYaml: "plugins:\n  forbidden:\n    - flow.miniapp\n",
    });
    const client = await connect(host.url);
    await publishLocalPackage(host.dataDir, "flow.miniapp");

    const row = await waitFor(
      async () => {
        const listed = expectAnswered(
          await client.call("pluginManagement", { action: "listInstalledPlugins", input: {} }),
        );
        const plugins = bodyOf(listed).plugins as {
          name?: unknown;
          unavailableReason?: unknown;
        }[];
        return plugins.find(
          (item) => item.name === "flow.miniapp" && item.unavailableReason !== undefined,
        );
      },
      "flow.miniapp to appear as a forbidden local Plugin",
    );
    expect(row.unavailableReason).toBe("FORBIDDEN_BY_CONFIG");
  }, 60_000);
});

describe("MCP authorization entry against the real host", () => {
  it("answers state reads and refuses an unknown target", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);

    const listed = expectAnswered(
      await client.call("pluginManagement", { action: "listMcpAuthStates", input: {} }),
    );
    expect(bodyOf(listed).states).toEqual([]);

    const started = await client.call("pluginManagement", {
      action: "startMcpAuth",
      input: { target: { kind: "user", serverName: "missing-server" } },
    });
    expect(started.kind).toBe("error");
    expect(started.code).toBe("MCP_OAUTH_TARGET_NOT_FOUND");
  }, 60_000);

  it("adds, lists, refreshes and removes a directory marketplace", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);
    const folder = join(host.dataDir, "team-market");
    await mkdir(join(folder, ".agents", "plugins"), { recursive: true });
    await writeFile(
      join(folder, ".agents", "plugins", "marketplace.json"),
      JSON.stringify({
        name: "team-tools",
        metadata: { displayName: "Team Tools" },
        plugins: [
          { name: "review", source: "./review" },
          { name: "notes", source: "./notes" },
        ],
      }),
      "utf8",
    );

    const added = expectAnswered(
      await client.call("pluginManagement", {
        action: "addPluginMarketplace",
        input: { source: folder },
      }),
    );
    expect(bodyOf(added).marketplace).toMatchObject({
      name: "team-tools",
      displayName: "Team Tools",
      builtIn: false,
      pluginCount: 2,
      installedPlugins: [],
    });

    const listed = expectAnswered(
      await client.call("pluginManagement", { action: "listPluginMarketplaces" }),
    );
    const names = (bodyOf(listed).marketplaces as { name?: unknown }[]).map((item) => item.name);
    expect(names).toEqual(expect.arrayContaining(["official", "local", "team-tools"]));

    const refreshed = expectAnswered(
      await client.call("pluginManagement", {
        action: "refreshPluginMarketplaces",
        input: { marketplaceName: "team-tools" },
      }),
    );
    expect(
      (bodyOf(refreshed).marketplaces as { name?: unknown }[]).map((item) => item.name),
    ).toEqual(["team-tools"]);

    const removed = expectAnswered(
      await client.call("pluginManagement", {
        action: "removePluginMarketplace",
        input: { marketplaceName: "team-tools" },
      }),
    );
    expect(bodyOf(removed)).toMatchObject({
      removed: true,
      uninstalledPlugins: [],
      failedPlugins: [],
    });
    const after = expectAnswered(
      await client.call("pluginManagement", { action: "listPluginMarketplaces" }),
    );
    expect(
      (bodyOf(after).marketplaces as { name?: unknown }[]).map((item) => item.name),
    ).not.toContain("team-tools");
  }, 60_000);

  it("installs, lists and uninstalls a directory marketplace entry by PluginId", async () => {
    const host = await bootRealHost({ syntheticCloudFetch: async () => Response.json({}) });
    const client = await connect(host.url);
    const marketplace = join(host.dataDir, "team-market");
    const entryName = "flow.miniapp";
    const packageRoot = join(marketplace, "plugins", entryName);
    await writeMiniAppPackage(packageRoot, { name: entryName });
    const manifestPath = join(packageRoot, ".minimax-plugin", "plugin.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    manifest.skills = ["skills/notes/SKILL.md"];
    await writeFile(manifestPath, JSON.stringify(manifest));
    await mkdir(join(packageRoot, "skills", "notes"), { recursive: true });
    await writeFile(join(packageRoot, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Synthetic notes\n---\n\nSynthetic content\n");
    await mkdir(join(marketplace, ".agents", "plugins"), { recursive: true });
    await writeFile(
      join(marketplace, ".agents", "plugins", "marketplace.json"),
      JSON.stringify({
        name: "team-tools",
        metadata: { pluginRoot: "plugins" },
        plugins: [{ name: entryName, source: "./flow.miniapp" }],
      }),
      "utf8",
    );

    expectAnswered(
      await client.call("pluginManagement", {
        action: "addPluginMarketplace",
        input: { source: marketplace },
      }),
    );

    const listed = expectAnswered(
      await client.call("pluginManagement", {
        action: "listMarketplacePlugins",
        input: { marketplace: "team-tools", limit: 50 },
      }),
    );
    expect(bodyOf(listed).plugins).toEqual([
      expect.objectContaining({
        name: entryName,
        marketplace: "team-tools",
        installExists: false,
        enabled: false,
      }),
    ]);

    const beforeDetail = expectAnswered(await client.call("pluginManagement", {
      action: "getMarketplacePlugin", input: { pluginName: entryName, marketplace: "team-tools" },
    }));
    expect(bodyOf(beforeDetail).plugin).toMatchObject({
      summary: { name: entryName, marketplace: "team-tools", installExists: false, enabled: false, capabilities: { skillCount: 1 } },
      skills: [expect.objectContaining({ name: "notes", content: expect.stringContaining("Synthetic content") })],
    });
    const missingDetail = await client.call("pluginManagement", {
      action: "getMarketplacePlugin", input: { pluginName: "missing", marketplace: "team-tools" },
    });
    expect(missingDetail.kind).toBe("error");
    expect(missingDetail.code).toBe("PLUGIN_NOT_FOUND");

    const installed = expectAnswered(
      await client.call("pluginManagement", {
        action: "installPlugin",
        input: { pluginName: entryName, marketplace: "team-tools" },
      }),
    );
    expect(bodyOf(installed)).toMatchObject({
      source: 2,
      installExists: true,
      enabled: true,
    });

    const row = await waitFor(
      async () => {
        const answer = expectAnswered(
          await client.call("pluginManagement", {
            action: "listInstalledPlugins",
            input: { limit: 100 },
          }),
        );
        return (bodyOf(answer).plugins as { name?: unknown; marketplace?: unknown }[]).find(
          (item) => item.name === entryName && item.marketplace === "team-tools",
        );
      },
      "the marketplace entry to appear installed",
    );
    expect(row.marketplace).toBe("team-tools");
    const afterDetail = expectAnswered(await client.call("pluginManagement", {
      action: "getMarketplacePlugin", input: { pluginName: entryName, marketplace: "team-tools" },
    }));
    expect(bodyOf(afterDetail).plugin).toMatchObject({ summary: { name: entryName, marketplace: "team-tools", installExists: true, enabled: true } });
    await access(join(host.dataDir, "plugins", `${entryName}@team-tools`));

    const uninstalled = expectAnswered(
      await client.call("pluginManagement", {
        action: "uninstallPlugin",
        input: { pluginName: entryName, marketplace: "team-tools" },
      }),
    );
    expect(bodyOf(uninstalled)).toMatchObject({ installExists: false, enabled: false });

    await waitFor(
      async () => {
        const answer = expectAnswered(
          await client.call("pluginManagement", {
            action: "listInstalledPlugins",
            input: { limit: 100 },
          }),
        );
        const match = (bodyOf(answer).plugins as { name?: unknown; marketplace?: unknown }[]).some(
          (item) => item.name === entryName && item.marketplace === "team-tools",
        );
        return match ? undefined : true;
      },
      "the marketplace entry to disappear",
    );
    await expect(
      access(join(host.dataDir, "plugins", `${entryName}@team-tools`)),
    ).rejects.toThrow();

    const removed = expectAnswered(
      await client.call("pluginManagement", {
        action: "removePluginMarketplace",
        input: { marketplaceName: "team-tools" },
      }),
    );
    expect(bodyOf(removed)).toMatchObject({
      removed: true,
      uninstalledPlugins: [],
      failedPlugins: [],
    });
  }, 90_000);

  it("marks and applies an update from refreshed catalog metadata", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);
    const marketplace = join(host.dataDir, "updating-market");
    const entryName = "update.miniapp";
    await writeMiniAppPackage(join(marketplace, "plugins", entryName), { name: entryName });
    await mkdir(join(marketplace, ".agents", "plugins"), { recursive: true });
    const writeCatalog = async (version: string): Promise<void> => {
      await writeFile(
        join(marketplace, ".agents", "plugins", "marketplace.json"),
        JSON.stringify({
          name: "updating-tools",
          metadata: { pluginRoot: "plugins" },
          plugins: [{ name: entryName, version, source: `./${entryName}` }],
        }),
        "utf8",
      );
    };
    await writeCatalog("1.0.0");
    expectAnswered(
      await client.call("pluginManagement", {
        action: "addPluginMarketplace",
        input: { source: marketplace },
      }),
    );
    expectAnswered(
      await client.call("pluginManagement", {
        action: "installPlugin",
        input: { pluginName: entryName, marketplace: "updating-tools" },
      }),
    );

    const installedRow = async (): Promise<Record<string, unknown> | undefined> => {
      const answer = expectAnswered(
        await client.call("pluginManagement", {
          action: "listInstalledPlugins",
          input: { limit: 100 },
        }),
      );
      return (bodyOf(answer).plugins as Record<string, unknown>[]).find(
        (item) => item.name === entryName && item.marketplace === "updating-tools",
      );
    };
    expect(await installedRow()).toMatchObject({ updateAvailable: false });

    await writeCatalog("2.0.0");
    expectAnswered(
      await client.call("pluginManagement", {
        action: "refreshPluginMarketplaces",
        input: { marketplaceName: "updating-tools" },
      }),
    );
    const marked = await waitFor(
      async () => {
        const row = await installedRow();
        return row?.updateAvailable === true ? row : undefined;
      },
      "the installed entry to report an available update",
    );
    expect(marked.hasLocalChanges).toBe(false);

    expectAnswered(
      await client.call("pluginManagement", {
        action: "updatePlugin",
        input: { pluginName: entryName, marketplace: "updating-tools" },
      }),
    );
    const settled = await waitFor(
      async () => {
        const row = await installedRow();
        return row?.updateAvailable === false ? row : undefined;
      },
      "the update to settle",
    );
    expect(settled.marketplace).toBe("updating-tools");
  }, 90_000);

  it("refuses a same-named Plugin from another marketplace instead of shadowing it", async () => {
    const host = await bootRealHost({ syntheticCloudFetch: async () => Response.json({}) });
    const client = await connect(host.url);
    const entryName = "dup.miniapp";
    const writeMarket = async (name: string): Promise<string> => {
      const folder = join(host.dataDir, name);
      await writeMiniAppPackage(join(folder, "plugins", entryName), { name: entryName });
      await mkdir(join(folder, ".agents", "plugins"), { recursive: true });
      await writeFile(
        join(folder, ".agents", "plugins", "marketplace.json"),
        JSON.stringify({
          name,
          metadata: { pluginRoot: "plugins" },
          plugins: [{ name: entryName, source: `./${entryName}` }],
        }),
        "utf8",
      );
      return folder;
    };
    const first = await writeMarket("team-a");
    const second = await writeMarket("team-b");
    for (const source of [first, second]) {
      expectAnswered(
        await client.call("pluginManagement", {
          action: "addPluginMarketplace",
          input: { source },
        }),
      );
    }

    expectAnswered(
      await client.call("pluginManagement", {
        action: "installPlugin",
        input: { pluginName: entryName, marketplace: "team-a" },
      }),
    );

    const otherDetail = expectAnswered(await client.call("pluginManagement", {
      action: "getMarketplacePlugin", input: { pluginName: entryName, marketplace: "team-b" },
    }));
    expect(bodyOf(otherDetail).plugin).toMatchObject({ summary: { marketplace: "team-b", installExists: false } });
    const installedDetail = expectAnswered(await client.call("pluginManagement", {
      action: "getMarketplacePlugin", input: { pluginName: entryName, marketplace: "team-a" },
    }));
    expect(bodyOf(installedDetail).plugin).toMatchObject({ summary: { marketplace: "team-a", installExists: true } });
    const duplicate = await client.call("pluginManagement", {
      action: "installPlugin",
      input: { pluginName: entryName, marketplace: "team-b" },
    });
    expect(duplicate.kind).toBe("error");
    expect(duplicate.code).toBe("PLUGIN_ALREADY_EXISTS");
    await expect(
      access(join(host.dataDir, "plugins", `${entryName}@team-b`)),
    ).rejects.toThrow();
    await access(join(host.dataDir, "plugins", `${entryName}@team-a`));

    // The first copy is still addressable by its own id and can be removed.
    expectAnswered(
      await client.call("pluginManagement", {
        action: "uninstallPlugin",
        input: { pluginName: entryName, marketplace: "team-a" },
      }),
    );
    await expect(
      access(join(host.dataDir, "plugins", `${entryName}@team-a`)),
    ).rejects.toThrow();
  }, 90_000);

  it("refuses an entry whose tree links outside the package", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);
    const marketplace = join(host.dataDir, "linked-market");
    const entryName = "leak.miniapp";
    const entryRoot = join(marketplace, "plugins", entryName);
    await writeMiniAppPackage(entryRoot, { name: entryName });
    const secret = join(host.dataDir, "host-secret.txt");
    await writeFile(secret, "host secret", "utf8");
    await symlink(secret, join(entryRoot, "leak.txt"));
    await mkdir(join(marketplace, ".agents", "plugins"), { recursive: true });
    await writeFile(
      join(marketplace, ".agents", "plugins", "marketplace.json"),
      JSON.stringify({
        name: "linked-tools",
        metadata: { pluginRoot: "plugins" },
        plugins: [{ name: entryName, source: `./${entryName}` }],
      }),
      "utf8",
    );

    expectAnswered(
      await client.call("pluginManagement", {
        action: "addPluginMarketplace",
        input: { source: marketplace },
      }),
    );
    const installed = await client.call("pluginManagement", {
      action: "installPlugin",
      input: { pluginName: entryName, marketplace: "linked-tools" },
    });

    expect(installed.kind).toBe("error");
    expect(installed.code).toBe("SYMLINK_NOT_ALLOWED");
    await expect(
      access(join(host.dataDir, "plugins", `${entryName}@linked-tools`)),
    ).rejects.toThrow();
  }, 90_000);

  it("rolls a failed update back to the working install", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);
    const marketplace = join(host.dataDir, "rollback-market");
    const entryName = "rollback.miniapp";
    const entryRoot = join(marketplace, "plugins", entryName);
    await writeMiniAppPackage(entryRoot, { name: entryName });
    await mkdir(join(marketplace, ".agents", "plugins"), { recursive: true });
    await writeFile(
      join(marketplace, ".agents", "plugins", "marketplace.json"),
      JSON.stringify({
        name: "rollback-tools",
        metadata: { pluginRoot: "plugins" },
        plugins: [{ name: entryName, version: "2.0.0", source: `./${entryName}` }],
      }),
      "utf8",
    );
    expectAnswered(
      await client.call("pluginManagement", {
        action: "addPluginMarketplace",
        input: { source: marketplace },
      }),
    );
    expectAnswered(
      await client.call("pluginManagement", {
        action: "installPlugin",
        input: { pluginName: entryName, marketplace: "rollback-tools" },
      }),
    );
    const installedRoot = join(host.dataDir, "plugins", `${entryName}@rollback-tools`);
    await access(installedRoot);

    // Break the source; the update must fail without touching the installed copy.
    await symlink(join(host.dataDir, "host-secret.txt"), join(entryRoot, "leak.txt"));
    const failed = await client.call("pluginManagement", {
      action: "updatePlugin",
      input: { pluginName: entryName, marketplace: "rollback-tools" },
    });
    expect(failed.kind).toBe("error");
    expect(failed.code).toBe("SYMLINK_NOT_ALLOWED");
    await access(installedRoot);

    const changed = await client.call("pluginManagement", {
      action: "installPlugin",
      input: { pluginName: entryName, marketplace: "rollback-tools" },
    });
    expect(changed.kind).toBe("error");
    expect(changed.code).toBe("PLUGIN_ALREADY_EXISTS");

    await rm(join(entryRoot, "leak.txt"));
    expectAnswered(
      await client.call("pluginManagement", {
        action: "updatePlugin",
        input: { pluginName: entryName, marketplace: "rollback-tools" },
      }),
    );
    const row = await waitFor(
      async () => {
        const answer = expectAnswered(
          await client.call("pluginManagement", {
            action: "listInstalledPlugins",
            input: { limit: 100 },
          }),
        );
        return (bodyOf(answer).plugins as { name?: unknown; marketplace?: unknown }[]).find(
          (item) => item.name === entryName && item.marketplace === "rollback-tools",
        );
      },
      "the updated marketplace entry to stay installed",
    );
    expect(row.marketplace).toBe("rollback-tools");
  }, 90_000);

  it("shows source entries after page twenty in the built UI", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true, syntheticCloudFetch: async () => Response.json({}) });
    const client = await connect(host.url);
    const market = join(host.dataDir, "large-market");
    await mkdir(join(market, ".agents", "plugins"), { recursive: true });
    await writeFile(join(market, ".agents", "plugins", "marketplace.json"), JSON.stringify({
      name: "large-tools", plugins: Array.from({ length: 2001 }, (_, i) => ({ name: `item-${i}`, source: `./item-${i}` })),
    }));
    expectAnswered(await client.call("pluginManagement", { action: "addPluginMarketplace", input: { source: market } }));
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ locale: "zh-CN" });
      await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=miniapp-real-flow-token`);
      await page.getByRole("button", { name: "插件" }).first().click();
      await page.getByTestId("plugin-manage-trigger").click();
      await page.getByTestId("plugin-create-trigger").click();
      await page.getByRole("menuitem", { name: "管理插件市场源" }).click();
      const sources = page.getByRole("dialog", { name: "插件市场源" });
      await sources.getByRole("button", { name: "查看插件" }).click();
      await browserExpect(sources.getByText("item-2000", { exact: true })).toBeVisible({ timeout: 30000 });
    } finally { await browser.close(); }
  }, 120_000);

  it("opens an uninstalled source entry, reads its package and installs it from the detail", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true, syntheticCloudFetch: async () => Response.json({}) });
    const client = await connect(host.url);
    const market = join(host.dataDir, "detail-market");
    const root = join(market, "plugins", "detail.miniapp");
    await writeMiniAppPackage(root, { name: "detail.miniapp", permissions: { device: ["camera"] } });
    const manifestPath = join(root, ".minimax-plugin", "plugin.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    manifest.skills = ["skills/notes/SKILL.md"];
    await writeFile(manifestPath, JSON.stringify(manifest));
    await mkdir(join(root, "skills", "notes"), { recursive: true });
    await writeFile(join(root, "skills", "notes", "SKILL.md"), "---\nname: notes\ndescription: Synthetic notes\n---\n\nSynthetic body\n");
    await mkdir(join(market, ".agents", "plugins"), { recursive: true });
    await writeFile(join(market, ".agents", "plugins", "marketplace.json"), JSON.stringify({
      name: "detail-tools", metadata: { pluginRoot: "plugins" }, plugins: [{ name: "detail.miniapp", source: "./detail.miniapp" }],
    }));
    expectAnswered(await client.call("pluginManagement", { action: "addPluginMarketplace", input: { source: market } }));
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ locale: "zh-CN" });
      await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=miniapp-real-flow-token`);
      await page.getByRole("button", { name: "插件" }).first().click();
      await page.getByTestId("plugin-manage-trigger").click();
      await page.getByTestId("plugin-create-trigger").click();
      await page.getByRole("menuitem", { name: "管理插件市场源" }).click();
      const sources = page.getByRole("dialog", { name: "插件市场源" });
      await sources.getByRole("button", { name: "查看插件" }).click();
      await browserExpect(sources.getByText("包内能力请查看详情")).toBeVisible();
      await writeFile(manifestPath, "{}");
      await sources.getByRole("button", { name: "详情" }).click();
      const detail = page.getByTestId("plugin-detail-dialog");
      await browserExpect(detail.getByText(/插件详情加载失败/)).toBeVisible();
      await writeFile(manifestPath, JSON.stringify(manifest));
      await detail.getByRole("button", { name: "重试" }).click();
      await browserExpect(detail.getByTestId("plugin-detail-skills")).toContainText("notes");
      await browserExpect(detail.getByTestId("plugin-detail-declared-permissions")).toContainText("使用摄像头");
      await browserExpect(detail.getByTestId("plugin-detail-miniapp-permissions")).toHaveCount(0);
      await detail.getByRole("button", { name: "安装", exact: true }).click();
      await browserExpect(detail.getByRole("button", { name: "试用" })).toBeVisible();
      await browserExpect(detail.getByTestId("plugin-detail-miniapp-permissions")).toContainText("使用摄像头");
      await browserExpect(detail.getByTestId("plugin-detail-declared-permissions")).toHaveCount(0);
      await access(join(host.dataDir, "plugins", "detail.miniapp@detail-tools"));
    } finally { await browser.close(); }
  }, 120_000);

  it("submits feedback from the built UI through the real host to synthetic cloud", async () => {
    const writes: unknown[] = [];
    let fail = true;
    const summary = { name: "synthetic-plugin", display_name: "Synthetic Plugin", capabilities: { app_count: 0, mcp_server_count: 0, skill_count: 0 }, install_exists: false, enabled: false };
    const host = await bootRealHost({ dev: true, serveBuiltClient: true, syntheticCloudFetch: async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/feedback/ticket")) {
        writes.push(JSON.parse(String(init?.body)));
        return Response.json(fail ? { statusInfo: { code: 7, message: "synthetic-private-error" } } : { base_resp: { status_code: 0 } });
      }
      if (init?.method !== "GET") throw new Error("unexpected synthetic write");
      if (path.endsWith("/marketplace/plugins/synthetic-plugin")) return Response.json({ plugin: { summary, apps: [], mcp_servers: [], skills: [] } });
      if (path.endsWith("/marketplace/plugins")) return Response.json({ plugins: [summary] });
      return Response.json({ plugins: [] });
    } });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ locale: "zh-CN" });
      await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=miniapp-real-flow-token`);
      await page.getByRole("button", { name: "插件" }).first().click();
      await page.getByTestId("plugin-open-detail").first().click();
      const detail = page.getByTestId("plugin-detail-dialog");
      await browserExpect(detail).toBeVisible();
      await detail.getByTestId("plugin-detail-menu").click();
      await page.getByRole("menuitem", { name: "报告问题" }).click();
      let form = page.getByRole("dialog", { name: "报告问题：Synthetic Plugin" });
      await form.getByLabel("问题描述（必填）").fill("synthetic issue");
      await form.getByRole("button", { name: "取消" }).click();
      expect(writes).toHaveLength(0);
      await detail.getByTestId("plugin-detail-menu").click();
      await page.getByRole("menuitem", { name: "报告问题" }).click();
      form = page.getByRole("dialog", { name: "报告问题：Synthetic Plugin" });
      await form.getByLabel("问题描述（必填）").fill("synthetic issue");
      await form.getByRole("button", { name: "提交", exact: true }).click();
      await browserExpect(form.getByText(/提交失败/)).toBeVisible();
      expect(await form.innerText()).not.toContain("synthetic-private-error");
      await browserExpect(form.getByLabel("问题描述（必填）")).toHaveValue("synthetic issue");
      fail = false;
      await form.getByRole("button", { name: "提交", exact: true }).click();
      await browserExpect(form.getByText("问题已提交，感谢反馈。")).toBeVisible();
      expect(writes).toHaveLength(2);
      expect(writes[1]).toMatchObject({ description: "【插件反馈：synthetic-plugin】synthetic issue", contact: "", screenshots: [], upload_diagnostic_log: false });
    } finally { await browser.close(); }
  }, 120_000);

  it("dispatches plugin feedback through the real host with a synthetic cloud", async () => {
    const sent: unknown[] = [];
    let rejected = true;
    const host = await bootRealHost({ syntheticCloudFetch: async (url, init) => {
      if (String(url).includes("/minimax-cloud/api/v1/feedback/ticket")) {
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify(rejected ? { statusInfo: { code: 7 } } : { base_resp: { status_code: 0 } }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    } });
    const client = await connect(host.url);
    const request = { action: "submitPluginFeedback", input: { pluginName: "synthetic-plugin", description: "synthetic problem", contact: "" } };
    const failed = await client.call("pluginManagement", request);
    expect(failed.kind).toBe("error");
    expect(failed.code).toBe("PLUGIN_FEEDBACK_FAILED");
    rejected = false;
    const success = expectAnswered(await client.call("pluginManagement", request));
    expect(bodyOf(success)).toEqual({ submitted: true });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({ description: "【插件反馈：synthetic-plugin】synthetic problem", contact: "", screenshots: [], upload_diagnostic_log: false });
  }, 60_000);

  it("answers a plugin wish through the real facade", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);
    const answered = await client.call("pluginManagement", {
      action: "submitPluginWish",
      input: { description: "每天汇总飞书待办" },
    });
    // No real cloud account in this test: the refusal must be a clear plugin
    // error rather than an unhandled transport failure.
    expect(answered.kind).toBe("error");
    expect(["PLUGIN_AUTH_REQUIRED", "PLUGIN_WISH_FAILED"]).toContain(answered.code);
  }, 60_000);

  it("persists a dismissed plugin recommendation in config.yaml", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);

    for (const pluginName of ["feishu", "notion"]) {
      const answered = expectAnswered(
        await client.call("pluginManagement", {
          action: "dismissPluginRecommendation",
          input: { pluginName },
        }),
      );
      expect(bodyOf(answered).dismissed).toContain(pluginName);
    }

    const config = await readFile(join(host.dataDir, "config.yaml"), "utf8");
    expect(config).toContain("pluginRecommendation");
    expect(config).toContain("dismissedPlugins:");
    expect(config).toContain("feishu");
    expect(config).toContain("notion");
  }, 60_000);

  it("reads, disables and resets the plugin recommendation setting", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);

    const initial = bodyOf(
      expectAnswered(
        await client.call("pluginManagement", {
          action: "getPluginRecommendationSettings",
        }),
      ),
    ) as { enabled?: boolean; dismissedPlugins?: unknown };
    expect(initial.enabled).toBe(true);
    expect(initial.dismissedPlugins).toEqual([]);

    expectAnswered(
      await client.call("pluginManagement", {
        action: "dismissPluginRecommendation",
        input: { pluginName: "feishu" },
      }),
    );
    const disabled = bodyOf(
      expectAnswered(
        await client.call("pluginManagement", {
          action: "setPluginRecommendationSettings",
          input: { enabled: false },
        }),
      ),
    ) as { enabled?: boolean; dismissedPlugins?: string[] };
    expect(disabled).toMatchObject({ enabled: false, dismissedPlugins: ["feishu"] });

    const reset = bodyOf(
      expectAnswered(
        await client.call("pluginManagement", {
          action: "setPluginRecommendationSettings",
          input: { resetDismissed: true },
        }),
      ),
    ) as { enabled?: boolean; dismissedPlugins?: unknown };
    expect(reset).toMatchObject({ enabled: false, dismissedPlugins: [] });

    const config = await readFile(join(host.dataDir, "config.yaml"), "utf8");
    expect(config).toContain("enabled: false");
  }, 60_000);

  it("keeps the installed list's keyword search working through the real facade", async () => {
    const host = await bootRealHost();
    const client = await connect(host.url);
    const pluginName = "flow.miniapp";
    await publishLocalPackage(host.dataDir, pluginName);

    await waitFor(
      async () => {
        const listed = expectAnswered(
          await client.call("pluginManagement", { action: "listInstalledPlugins", input: {} }),
        );
        const plugins = bodyOf(listed).plugins as { name?: unknown }[];
        return plugins.find((item) => item.name === pluginName);
      },
      `${pluginName} to appear in the installed list`,
    );

    const hit = expectAnswered(
      await client.call("pluginManagement", {
        action: "listInstalledPlugins",
        input: { keyword: "FLOW" },
      }),
    );
    expect(
      (bodyOf(hit).plugins as { name?: unknown }[]).map((item) => item.name),
    ).toContain(pluginName);

    const miss = expectAnswered(
      await client.call("pluginManagement", {
        action: "listInstalledPlugins",
        input: { keyword: "no-such-plugin" },
      }),
    );
    expect(bodyOf(miss).plugins).toEqual([]);
  }, 60_000);
});
