// The plugin detail, opened from the marketplace in a built browser.
//
// The review could not accept the detail from unit tests alone: this package's
// unit environment has no DOM, so what it proves is source structure. Here the
// real client renders, the dialog mounts through its portal, and the assertions are
// the acceptance claims —
//
//   * a catalogue row opens the detail, and the sections the answer carries render;
//   * a pending App ("待连接") beside an enabled 安装, which is the reference
//     screenshot's whole point;
//   * the install action sends the install command for that row;
//   * an installed entry offers 试用 as its primary action and keeps 重新安装 in
//     the header menu (the case that used to be a second install button);
//   * the showcase pill is live, because the shell supplies the conversation route;
//   * an answer that carries no detail says so instead of rendering half a dialog;
//   * Escape closes it.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { openApp, test } from "./harness.mjs";

/**
 * The comparison capture, written only when a directory is named.
 *
 * The dialog's geometry is the shell's (`wide`), not the reference's 687×680, so a
 * person still has to look at the two. What this records is the ported surface at
 * the three states a comparison needs: not installed, installed, and a skill.
 */
async function capture(page, name) {
  const directory = process.env.WEBUI_PLUGIN_DETAIL_SCREENSHOT_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
}

const MARKET_ROW = {
  name: "github",
  display_name: "GitHub",
  description: "读取 GitHub Issue、通过 MCP 提交修复并管理 PR。",
  author: "MiniMax",
  install_exists: false,
  enabled: false,
  capabilities: { app_count: 1, mcp_server_count: 1, skill_count: 1 },
};

const DETAIL = {
  plugin: {
    summary: {
      name: "github",
      display_name: "GitHub",
      author: "MiniMax",
      description: "读取 GitHub Issue、通过 MCP 提交修复并管理 PR。",
      install_exists: false,
      enabled: false,
      capabilities: { app_count: 1, mcp_server_count: 1, skill_count: 1 },
    },
    apps: [{ provider: "github", display_name: "GitHub", status: "disconnected" }],
    mcp_servers: [{ name: "github", transport: "http", config_json: "{}" }],
    skills: [{ name: "github-workflow", description: "PR flow", content: "# GitHub Workflow\n" }],
    example_queries: ["分析这次失败的 GitHub Actions 日志"],
    showcase_config: {
      items: [
        {
          id: "case-1",
          text: "分析这次失败的 GitHub Actions 日志",
          query: "分析这次失败的 GitHub Actions 日志",
        },
      ],
    },
  },
};

/** Seed one catalogue row and its detail, then open the plugin detail. */
async function openDetail(page, detail) {
  await page.addInitScript(
    ({ row, payload }) => {
      window.__WEBUI_FIXTURE_SETUP__ ??= [];
      window.__WEBUI_FIXTURE_SETUP__.push(() => {
        window.__fixture.setPluginManagementResult("listMarketplacePlugins", {
          plugins: [row],
          plugin_total: 1,
          tag_definitions: [],
        });
        window.__fixture.setPluginManagementResult("getMarketplacePlugin", payload);
      });
    },
    { row: MARKET_ROW, payload: detail },
  );
  await openApp(page, "#session=A");
  // The rail opens the catalogue; the page's own tabs come after it exists.
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "详情" }).first().click();
  return page.getByTestId("plugin-detail-dialog");
}

test("a pending App never disables the install action", async ({ page }) => {
  const dialog = await openDetail(page, DETAIL);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("待连接")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "安装" })).toBeEnabled();
  await expect(dialog.getByTestId("plugin-detail-apps")).toBeVisible();
  await expect(dialog.getByTestId("plugin-detail-skills")).toBeVisible();
  await expect(dialog.getByTestId("plugin-detail-examples")).toBeVisible();
  // The shell supplied the conversation route, so the case is a live control.
  await expect(dialog.getByRole("button", { name: /分析这次失败的 GitHub Actions 日志/ })).toBeEnabled();
  await capture(page, "plugin-detail-uninstalled");
});

test("installing sends the install command for that row", async ({ page }) => {
  const dialog = await openDetail(page, DETAIL);
  await dialog.getByRole("button", { name: "安装" }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__fixture.requests.filter(
          (request) =>
            request.operation === "pluginManagement" &&
            request.body?.action === "installPlugin" &&
            request.body?.input?.pluginName === "github",
        ).length,
      ),
    )
    .toBe(1);
});

test("an installed entry offers 试用 and keeps 重新安装 in the header menu", async ({ page }) => {
  const installed = {
    plugin: {
      ...DETAIL.plugin,
      summary: { ...DETAIL.plugin.summary, install_exists: true, enabled: true },
    },
  };
  const dialog = await openDetail(page, installed);
  await expect(dialog.getByRole("button", { name: "试用" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "安装" })).toHaveCount(0);

  await dialog.getByTestId("plugin-detail-menu").click();
  await expect(page.getByRole("menuitem", { name: "重新安装" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "卸载" })).toBeVisible();
  await page.keyboard.press("Escape");
  await capture(page, "plugin-detail-installed");
});

test("an answer that carries no detail says so", async ({ page }) => {
  const dialog = await openDetail(page, {});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("该插件暂无详情")).toBeVisible();
});

test("Escape closes the detail", async ({ page }) => {
  const dialog = await openDetail(page, DETAIL);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
