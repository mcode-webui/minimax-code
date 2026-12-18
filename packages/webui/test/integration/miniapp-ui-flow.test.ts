// The Mini App buttons a person actually clicks, against the real host.
//
// `miniapp-real-flow.test.ts` proves the flow at the wire. This file proves
// the surface: the built client, in a real browser, against the same real host,
// with the real Mini App installed and the real runner starting it.
//
// The browser specs that exist today cover the Mini App panel against a
// fixture transport and a stub page — a paragraph of HTML that cannot fail to
// render. So the buttons, the states they produce and the page behind them
// were never exercised against a product that could actually fail.
//
// What this file pins:
//
//   * the row a person sees appears, with the state the runtime reports;
//   * 打开 starts the Mini App and the row says so;
//   * 查看 opens the standalone tab, and the Mini App's own page renders there;
//   * 停止 stops it;
//   * 停用, 启用 and 卸载 never do nothing silently: whatever they answer is
//     visible on the surface.
//
// The data directory is temporary, so a run can never reach the operator's own
// `~/.minimax`.

import { afterEach, describe, expect, it } from "vitest";
import { chromium, expect as browserExpect, type Page } from "@playwright/test";

import {
  LOCAL_SOURCE,
  PAGE_MARKER,
  bootRealHost,
  closeAllBootedHosts,
  connect,
  publishLocalPackage,
} from "./miniapp-real-flow-support.js";

const PLUGIN = "surface.miniapp";

afterEach(async () => {
  await closeAllBootedHosts();
});

/**
 * Opens the unified applications page in its grid presentation.
 *
 * The path is the person's own: the single 应用 row in the sidebar, then the
 * page's own grid mode switch.
 */
async function openApplications(page: Page): Promise<void> {
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await browserExpect(page.getByTestId("miniapp-apps-page")).toBeVisible();
  const grid = page.getByTestId("miniapp-mode-grid");
  if ((await grid.getAttribute("aria-pressed")) !== "true") await grid.click();
  await browserExpect(page.getByTestId(`miniapp-app-${PLUGIN}`)).toBeVisible();
}

/**
 * Runs one action from a row's own menu.
 *
 * A row's actions are a dropdown now: the trigger is the row's `更多操作` button
 * and the popup is portal-rendered, so the item is looked up on the page rather
 * than inside the row. Each action closes the menu it ran from.
 */
async function runRowAction(page: Page, plugin: string, name: string): Promise<void> {
  // The trigger is the row's only menu button; its accessible name is the app's
  // display name, which is not the package id this helper is given.
  await page.getByTestId(`miniapp-app-${plugin}`)
    .locator('button[aria-haspopup="menu"]')
    .click();
  await page.getByRole("menuitem", { name }).click();
}

describe("the Mini App management surface against the real host", () => {
  it("the full-access apps page loads installed icons through the real file route", async () => {
    const host = await bootRealHost({ fullAccess: true, serveBuiltClient: true });
    const client = await connect(host.url);
    await publishLocalPackage(host.dataDir, PLUGIN);
    await client.call("pluginManagement", {
      action: "enablePlugin", input: { pluginName: PLUGIN, source: LOCAL_SOURCE },
    });
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ locale: "zh-CN" });
      await page.goto(`http://127.0.0.1:${host.tcpPort}/`);
      expect(await page.evaluate(() => (window as Window & { __WEBUI_CONFIG__?: { token: string } }).__WEBUI_CONFIG__?.token)).toBe("");
      await page.getByRole("button", { name: "应用", exact: true }).click();
      await browserExpect(page.getByTestId("miniapp-apps-page")).toBeVisible();
      const icon = page.getByTestId(`miniapp-app-icon-cover-${PLUGIN}`).locator("img");
      await browserExpect(icon).toBeVisible();
      await browserExpect.poll(() => icon.evaluate((image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0)).toBe(true);
      const source = new URL(await icon.getAttribute("src") ?? "", page.url());
      expect(source.pathname).toBe("/workspace-file");
      expect(source.searchParams.has("token")).toBe(false);
      const image = await page.request.get(source.toString());
      expect(image.status()).toBe(200);
      expect(image.headers()["content-type"]).toContain("image/png");
    } finally {
      await browser.close();
    }
  }, 60_000);

  for (const scenario of ["home", "return", "stop"] as const) {
    it(`the apps page handles ${scenario} without reloading the main document`, async () => {
      const host = await bootRealHost({ dev: true, serveBuiltClient: true });
      const client = await connect(host.url);
      await publishLocalPackage(host.dataDir, PLUGIN);
      await client.call("pluginManagement", {
        action: "enablePlugin",
        input: { pluginName: PLUGIN, source: LOCAL_SOURCE },
      });
      let hash = "";
      if (scenario !== "home") {
        const created = await client.call("createSession", { name: "main", workspaceDir: host.dataDir });
        expect(created.kind, JSON.stringify(created)).toBe("response");
        const sessionId = (created.body as { session: { sessionId: string } }).session.sessionId;
        hash = `#session=${sessionId}`;
      }
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage({ locale: "zh-CN", viewport: { width: 1440, height: 900 } });
        await page.goto(`http://127.0.0.1:${host.tcpPort}/?token=miniapp-real-flow-token${hash}`);
        await browserExpect(page.locator("#webui-root")).toBeVisible();
        await page.getByRole("button", { name: "应用", exact: true }).click();
        const status = page.getByTestId(`miniapp-app-status-${PLUGIN}`);
        await browserExpect(status).toHaveAttribute("data-status", "stopped");
        const open = page.getByTestId("miniapp-stack-open");
        if (scenario === "home") {
          const popupPromise = page.waitForEvent("popup");
          await open.click();
          const popup = await popupPromise;
          await browserExpect(popup.frameLocator("iframe").getByText(PAGE_MARKER).first()).toBeVisible();
          await browserExpect(popup.getByTestId("miniapp-standalone-session-ended")).toHaveCount(0);
          const sessions = await client.call("listSessions", { name: "main" });
          expect(sessions.kind, JSON.stringify(sessions)).toBe("response");
          expect(sessions.body).toMatchObject({ sessions: [] });
          await popup.close();
        } else {
          await open.click();
          await browserExpect(page.getByTestId("miniapp-view-frame")).toBeVisible();
          if (scenario === "return") {
            await page.getByRole("button", { name: "应用", exact: true }).click();
            await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toHaveAttribute(
              "data-status",
              "running",
              { timeout: 8_000 },
            );
          } else {
            await page.getByRole("button", { name: "应用", exact: true }).click();
            const card = page.getByTestId(`miniapp-stack-card-${PLUGIN}`);
            await card.getByRole("button", { name: /的更多操作/u }).click();
            await page.getByRole("menuitem", { name: "停止" }).click();
            await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toHaveAttribute(
              "data-status",
              "stopped",
              { timeout: 8_000 },
            );
          }
        }
      } finally {
        await browser.close();
      }
    }, 60_000);
  }

  it("starts, shows, stops, disables, enables and uninstalls a Mini App", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    await publishLocalPackage(host.dataDir, PLUGIN);
    await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: PLUGIN, source: LOCAL_SOURCE },
    });
    // A session, so the catalogue can offer the standalone tab: its deep link
    // names the session the Mini App belongs to.
    const created = await client.call("createSession", {
      name: "main",
      workspaceDir: host.dataDir,
    });
    const sessionId = (
      created.body as { session?: { sessionId?: string } } | undefined
    )?.session?.sessionId;
    expect(typeof sessionId).toBe("string");

    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({
        locale: "zh-CN",
        viewport: { width: 1440, height: 900 },
      });
      // The uninstall button asks for confirmation; a browser that dismisses it
      // would silently skip the step this gate is about.
      page.on("dialog", (dialog) => void dialog.accept());

      await page.goto(
        `http://127.0.0.1:${host.tcpPort}/?token=miniapp-real-flow-token#session=${sessionId}`,
      );
      await browserExpect(page.locator("#webui-root")).toBeVisible();

      await openApplications(page);
      await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toHaveAttribute(
        "data-status",
        "stopped",
      );

      // 打开 — the Mini App starts and opens in the session's workspace panel.
      await runRowAction(page, PLUGIN, "打开");
      await browserExpect(page.getByTestId("miniapp-view-frame")).toBeVisible();
      await openApplications(page);
      await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toHaveAttribute(
        "data-status",
        "running",
      );

      // 查看 — the standalone tab opens, and the Mini App's own page renders in
      // it. This is the deep link a person shares, so the page behind it has to
      // be the Mini App and not an empty frame.
      const standalone = browser.contexts()[0]?.waitForEvent("page");
      await runRowAction(page, PLUGIN, "查看");
      const standalonePage = await standalone;
      expect(standalonePage).toBeTruthy();
      await standalonePage.waitForLoadState("domcontentloaded");
      // The standalone document is the shell, and the Mini App is framed inside
      // it — so the page the person sees is one level down.
      await browserExpect(
        standalonePage.frameLocator("iframe").getByText(PAGE_MARKER).first(),
      ).toBeVisible();
      await standalonePage.close();

      // 停止 — the Mini App stops, and the row says so.
      await runRowAction(page, PLUGIN, "停止");
      await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toHaveAttribute(
        "data-status",
        "stopped",
      );

      // 停用 — the Mini App leaves the startable set. This is a local
      // package, so the surface has to say which path the runtime should take;
      // when it did not, the change was read as an official one, refused with
      // an authentication error, and the row stayed exactly as it was.
      const row = page.getByTestId(`miniapp-app-${PLUGIN}`);
      const toggle = row.getByRole("switch");
      await toggle.click();
      await browserExpect(toggle).toHaveAttribute("aria-checked", "false");
      await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toContainText("已停用");

      // 启用 — the same contract on the way back.
      await toggle.click();
      await browserExpect(toggle).toHaveAttribute("aria-checked", "true");

      // 卸载 — and the row leaves the catalogue.
      await runRowAction(page, PLUGIN, "卸载");
      await browserExpect(page.getByTestId(`miniapp-app-${PLUGIN}`)).toHaveCount(0);
    } finally {
      await browser.close();
    }
  }, 180_000);

  it("reports a Mini App that cannot start instead of leaving the person waiting", async () => {
    const host = await bootRealHost({ dev: true, serveBuiltClient: true });
    const client = await connect(host.url);
    await publishLocalPackage(host.dataDir, PLUGIN, { broken: true });
    await client.call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: PLUGIN, source: LOCAL_SOURCE },
    });
    const created = await client.call("createSession", {
      name: "main",
      workspaceDir: host.dataDir,
    });
    const sessionId = (
      created.body as { session?: { sessionId?: string } } | undefined
    )?.session?.sessionId;
    expect(typeof sessionId).toBe("string");

    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({
        locale: "zh-CN",
        viewport: { width: 1440, height: 900 },
      });
      page.on("dialog", (dialog) => void dialog.accept());

      await page.goto(
        `http://127.0.0.1:${host.tcpPort}/?token=miniapp-real-flow-token#session=${sessionId}`,
      );
      await browserExpect(page.locator("#webui-root")).toBeVisible();
      await openApplications(page);

      await runRowAction(page, PLUGIN, "打开");
      // The refusal is shown on the row, and it names the failure rather than
      // leaving an empty state.
      const refusal = page.getByTestId(`miniapp-app-refusal-${PLUGIN}`);
      await browserExpect(refusal).toBeVisible();
      await browserExpect(refusal).not.toBeEmpty();
      // The row says the start failed. It used to keep saying "已停止", which
      // reads as a Mini App that ran and was stopped — and hides the reason
      // the person needs.
      await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toHaveAttribute(
        "data-status",
        "failed",
      );
      await browserExpect(page.getByTestId(`miniapp-app-status-${PLUGIN}`)).toContainText("启动失败");
    } finally {
      await browser.close();
    }
  }, 180_000);
});
