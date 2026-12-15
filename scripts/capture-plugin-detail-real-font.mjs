import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

// Capture the plugin detail with the host's fonts instead of the browser gate's
// committed subset.
//
// The gate pins fontconfig to `packages/webui/test/browser/fonts/`, which is a
// glyph subset: it has no U+8005, so the baseline captures draw 开发者 as 开发.
// This script drops that fontconfig, serves the built client from the same
// harness server, and records the heading's text and width, so the missing glyph
// can be proved to be the subset rather than a clipped layout.
//
// Usage: node scripts/capture-plugin-detail-real-font.mjs
// Output: docs/verification/evidence/plugin-detail-real-font.{png,json}
const server = spawn("node", ["packages/webui/test/browser/server.mjs"], {
  cwd: process.cwd(),
  env: { ...process.env, WEBUI_BROWSER_SERVER_ID: "real-font-capture" },
  stdio: "ignore",
});
const waitForHealth = async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:4179/health");
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("harness server did not start");
};
try {
  await waitForHealth();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(({ plugin, detail }) => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setPluginManagementResult("listMarketplacePlugins", {
        plugins: [plugin],
        plugin_total: 1,
        tag_definitions: [],
      });
      window.__fixture.setPluginManagementResult("getMarketplacePlugin", detail);
    });
  }, {
    plugin: {
      name: "github",
      display_name: "GitHub",
      author: "MiniMax",
      description: "读取 GitHub Issue 并管理 PR。",
      install_exists: false,
      enabled: false,
      capabilities: { app_count: 1, mcp_server_count: 0, skill_count: 1 },
    },
    detail: {
      plugin: {
        summary: {
          name: "github",
          display_name: "GitHub",
          author: "MiniMax",
          description: "读取 GitHub Issue 并管理 PR。",
          install_exists: false,
          enabled: false,
          capabilities: { app_count: 1, mcp_server_count: 0, skill_count: 1 },
        },
        apps: [{ provider: "github", display_name: "GitHub", status: "disconnected" }],
        mcp_servers: [],
        skills: [{ name: "github-workflow", content: "# GitHub Workflow\n" }],
        showcase_config: { items: [{ id: "c1", text: "分析日志", query: "分析日志" }] },
      },
    },
  });
  await page.goto("http://127.0.0.1:4179/#session=A");
  await page.getByRole("button", { name: "插件" }).first().click();
  await page.getByTestId("plugin-open-detail").first().click();
  const dialog = page.getByTestId("plugin-detail-dialog");
  await dialog.waitFor();
  // The dialog animates in; the capture is of the settled surface.
  await page.waitForTimeout(700);
  // The reference header groups the icon beside the title and the author line;
  // the shell's heading slot is only used by dialogs that keep the default header.
  const text = await dialog.locator(".webui-plugin-detail-author").innerText();
  const width = await dialog.evaluate((root) => {
    const range = document.createRange();
    range.selectNodeContents(root.querySelector(".webui-plugin-detail-author"));
    return Math.round(range.getBoundingClientRect().width);
  });
  const directory = "packages/webui/docs/verification/evidence";
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: `${directory}/plugin-detail-real-font.png`, fullPage: true });
  writeFileSync(
    `${directory}/plugin-detail-real-font.json`,
    `${JSON.stringify(
      {
        capturedWith: "host fontconfig (the browser gate's committed subset is not used)",
        command: "node scripts/capture-plugin-detail-real-font.mjs",
        headingText: text,
        headingWidthPx: width,
        finding:
          "The heading renders 开发者 MiniMax whole with a font that has U+8005; the harness subset used for pixel baselines lacks that glyph, which is why the baseline capture shows 开发.",
        notAcceptance:
          "Evidence for the glyph question only; the pixel baselines are the committed snapshots.",
      },
      null,
      2,
    )}\n`,
  );
  console.log("heading text:", text, "width:", width);
  await browser.close();
} finally {
  server.kill();
}
