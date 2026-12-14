// The 应用 tab: Desktop's connector-applications page, read-only.
//
// What a unit test cannot show is the real client at its real entry: the tab
// inside the management view, the row the account's answer produced, and the
// dialog that opens from it. The assertions here are the observable claims —
//
//   * the tab lists the connected applications with their own status;
//   * an answer that states no status renders 状态未知, not 已连接;
//   * a row opens its read-only detail with the status, the tools it reports,
//     and the explicit note that connecting is not available yet;
//   * an account with no connections says so instead of showing an empty list.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { openApp, test } from "./harness.mjs";

/** Write a capture only when a directory is named, as the other specs do. */
async function capture(page, name) {
  const directory = process.env.WEBUI_CONNECTOR_APPS_SCREENSHOT_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
}

/** Open the plugin management view and switch to the 应用 tab. */
async function openConnectorApps(page) {
  await openApp(page, "#session=A");
  await page.getByRole("button", { name: "插件" }).first().click();
  await page.getByTestId("plugin-manage-trigger").click();
  await page
    .locator('.webui-plugin-category-filter[aria-label="插件管理分类"]')
    .getByRole("button", { name: "应用" })
    .click();
  return page.getByTestId("connector-apps-page");
}

async function stageConnectors(page, results) {
  await page.addInitScript((answers) => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      for (const [action, result] of Object.entries(answers)) {
        window.__fixture.setConnectorAppsResult(action, result);
      }
    });
  }, results);
}

const CONNECTED_LIST = {
  apps: [
    {
      provider: "github",
      displayName: "GitHub",
      description: "读取 Issue 并管理 PR。",
      status: "connected",
      connection: { status: "connected" },
      authType: "oauth_mcp",
    },
    {
      provider: "notion",
      displayName: "Notion",
      // No status: the cloud answered nothing about this connection. The row
      // must say 状态未知 rather than claim a connection.
    },
  ],
};

test("lists connected applications and keeps an unstated status unknown", async ({ page }) => {
  await stageConnectors(page, { listConnected: CONNECTED_LIST });
  const apps = await openConnectorApps(page);
  await expect(apps).toBeVisible();
  await expect(apps.locator(".webui-plugin-row")).toHaveCount(2);
  await expect(apps.getByText("GitHub")).toBeVisible();
  await expect(apps.getByText("已连接")).toBeVisible();
  await expect(apps.getByText("Notion")).toBeVisible();
  const unknownRow = apps.locator(".webui-plugin-row", { hasText: "Notion" });
  await expect(unknownRow.getByText("状态未知")).toBeVisible();
  await capture(page, "connector-apps-list");
});

test("a row opens the read-only detail with its tools", async ({ page }) => {
  await stageConnectors(page, {
    listConnected: CONNECTED_LIST,
    // The real cloud envelope is `{connector}` (Desktop module 39444); the
    // browser test stages that shape so the wrapper is exercised end to end.
    getDetail: {
      connector: {
        provider: "github",
        display_name: "GitHub",
        auth_type: "oauth_mcp",
        permissions: ["repo:read"],
      },
    },
    getStatus: { status: "connected", connection: { status: "connected" } },
    listTools: {
      tools: [
        { name: "search_issues", description: "Search issues" },
        { name: "create_pull_request", description: "Open a PR" },
      ],
    },
  });
  const apps = await openConnectorApps(page);
  await apps.getByRole("button", { name: "查看" }).first().click();
  const dialog = page.getByTestId("connector-app-detail");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("connector-app-detail-status")).toHaveAttribute(
    "data-status",
    "connected",
  );
  await expect(dialog.getByTestId("connector-app-detail-status")).toContainText("已连接");
  const tools = dialog.getByTestId("connector-app-detail-tools");
  await expect(tools).toContainText("工具 2");
  await expect(tools).toContainText("search_issues");
  // The write half is not wired, and the dialog says so rather than offering a
  // button that could not finish.
  await expect(dialog.getByText("当前版本只读：连接、断开与凭据提交尚未开放。")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "连接" })).toHaveCount(0);
  await capture(page, "connector-app-detail");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a failed tool read says so with a retry, not 'no tools'", async ({ page }) => {
  await stageConnectors(page, {
    listConnected: CONNECTED_LIST,
    getDetail: { connector: { provider: "github", display_name: "GitHub" } },
    getStatus: { status: "connected" },
    listTools: "fail",
  });
  const apps = await openConnectorApps(page);
  await apps.getByRole("button", { name: "查看" }).first().click();
  const dialog = page.getByTestId("connector-app-detail");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("connector-app-detail-status")).toContainText("已连接");
  await expect(dialog.getByTestId("connector-app-detail-tools-error")).toBeVisible();
  await expect(dialog.getByTestId("connector-app-detail-tools-error")).toContainText(/failed|失败/u);
  await expect(dialog.getByRole("button", { name: "重试" })).toBeVisible();
  await expect(dialog.getByText("该应用没有报告可用的工具。")).toHaveCount(0);
  // The retry re-reads the tools and replaces the failure with the tool list.
  await page.evaluate(() => {
    window.__fixture.setConnectorAppsResult("listTools", {
      tools: [{ name: "search_issues", description: "Search issues" }],
    });
  });
  await dialog.getByRole("button", { name: "重试" }).click();
  await expect(dialog.getByTestId("connector-app-detail-tools")).toContainText("search_issues");
  await expect(dialog.getByTestId("connector-app-detail-tools-error")).toHaveCount(0);
});

test("the plugin detail's App row opens the live Connector detail", async ({ page }) => {
  await page.addInitScript(() => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setPluginManagementResult("listMarketplacePlugins", {
        plugins: [
          {
            name: "github",
            display_name: "GitHub",
            description: "读取 GitHub Issue。",
            tags: [],
          },
        ],
        plugin_total: 1,
        tag_definitions: [],
      });
      window.__fixture.setPluginManagementResult("getMarketplacePlugin", {
        plugin: {
          summary: {
            name: "github",
            display_name: "GitHub",
            description: "读取 GitHub Issue。",
            install_exists: false,
            enabled: false,
            capabilities: { app_count: 1, mcp_server_count: 0, skill_count: 0 },
          },
          apps: [{ provider: "github", display_name: "GitHub", status: "disconnected" }],
          mcp_servers: [],
          skills: [],
        },
      });
      window.__fixture.setConnectorAppsResult("getDetail", {
        connector: { provider: "github", display_name: "GitHub", auth_type: "oauth_mcp" },
      });
      window.__fixture.setConnectorAppsResult("getStatus", { status: "needs_reconnect" });
      window.__fixture.setConnectorAppsResult("listTools", {
        tools: [{ name: "search_issues", description: "Search issues" }],
      });
    });
  });
  await openApp(page, "#session=A");
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  await panel.getByTestId("plugin-open-detail").first().click();
  const pluginDetail = page.getByTestId("plugin-detail-dialog");
  await expect(pluginDetail).toBeVisible();
  await expect(pluginDetail.getByText("待连接")).toBeVisible();
  await pluginDetail.getByTestId("plugin-detail-app-open").click();
  const dialog = page.getByTestId("connector-app-detail");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("connector-app-detail-status")).toHaveAttribute(
    "data-status",
    "needs_reconnect",
  );
  await expect(dialog.getByTestId("connector-app-detail-tools")).toContainText("search_issues");
});

test("an account with no connections says so", async ({ page }) => {
  await stageConnectors(page, { listConnected: { apps: [] } });
  const apps = await openConnectorApps(page);
  await expect(apps.getByTestId("connector-apps-empty")).toBeVisible();
  await expect(apps.locator(".webui-plugin-row")).toHaveCount(0);
});
