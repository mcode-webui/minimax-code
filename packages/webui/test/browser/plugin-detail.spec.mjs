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

test("the clicked catalogue summary is visible while the detail request is pending", async ({ page }) => {
  await page.addInitScript(() => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() =>
      window.__fixture.delayEvery("pluginManagement", { action: "getMarketplacePlugin" }));
  });
  const dialog = await openDetail(page, DETAIL);
  await expect(dialog.getByRole("heading", { name: "GitHub" }).first()).toBeVisible();
  await expect(dialog.getByText(MARKET_ROW.description)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "安装" })).toHaveCount(0);
  expect(await page.evaluate(payload => window.__fixture.resolveAllPending(
    "pluginManagement", { action: "getMarketplacePlugin" }, payload), DETAIL)).toBe(1);
  await expect(dialog.getByTestId("plugin-detail-skills")).toBeVisible();
});

test("image examples fit one slide with a compact reference strip", async ({ page }) => {
  await page.route("https://showcase.example.invalid/**", route => route.fulfill({
    contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540"><rect width="960" height="540" fill="#3f68ef"/></svg>',
  }));
  const items = ["one", "two"].map(id => ({
    id, text: id, query: id, media: { type: "image", url: "https://showcase.example.invalid/" + id },
    reference_images: [{ url: "https://showcase.example.invalid/ref" }],
  }));
  const dialog = await openDetail(page, { plugin: { ...DETAIL.plugin, showcase_config: { items } } });
  const track = dialog.locator(".webui-plugin-showcase-carousel");
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(track).toBeVisible();
    const first = track.locator(".webui-plugin-showcase-card").first();
    expect((await first.boundingBox()).width).toBeCloseTo((await track.boundingBox()).width, 0);
    expect((await first.getByAltText("参考图片").boundingBox()).height).toBeLessThanOrEqual(40);
  }
  await dialog.getByRole("button", { name: "下一例" }).click();
  await expect(track.locator(".webui-plugin-showcase-card").nth(1)).toBeInViewport({ ratio: 0.95 });
});
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { openApp, test } from "./harness.mjs";

/**
 * The comparison capture and measured geometry, written only when a directory is
 * named.
 *
 * The dialog's geometry is the shell's (`wide`), not the reference's 687×680, so a
 * person still has to look at the two. What this records is the ported surface at
 * the states a comparison needs, plus the numbers under it: a screenshot shows a
 * difference, the computed values say which rule produced it.
 */
async function capture(page, name, dialog) {
  const directory = process.env.WEBUI_PLUGIN_DETAIL_SCREENSHOT_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
  if (!dialog) return;
  const metrics = await dialog.evaluate((root) => {
    const measure = (selector) => {
      const element = root.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        className: element.className,
        parentClass: element.parentElement?.className ?? "",
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
        borderRadius: style.borderRadius,
        padding: style.padding,
        color: style.color,
        background: style.backgroundColor,
      };
    };
    const own = root.getBoundingClientRect();
    return {
      dialog: {
        width: Math.round(own.width),
        height: Math.round(own.height),
        fontSize: getComputedStyle(root).fontSize,
        lineHeight: getComputedStyle(root).lineHeight,
        borderRadius: getComputedStyle(root).borderRadius,
        padding: getComputedStyle(root).padding,
        color: "",
        background: getComputedStyle(root).backgroundColor,
      },
      headerIcon: measure(".webui-plugin-detail-icon"),
      title: measure(".webui-plugin-detail-name"),
      description: measure(".webui-plugin-detail-description"),
      showcase: measure(".webui-plugin-detail-showcase"),
      pill: measure(".webui-plugin-showcase-pill"),
      sectionTitle: measure(".webui-plugin-detail-section-title"),
      row: measure(".webui-plugin-detail-row"),
      status: measure(".webui-plugin-detail-status"),
      primary: measure(".webui-plugin-detail-primary"),
    };
  });
  writeFileSync(join(directory, `${name}.json`), `${JSON.stringify(metrics, null, 2)}\n`);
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

/**
 * The shape the user's screenshot shows: three showcase cases, one App, one Skill
 * and no MCP server. Geometry is only comparable like for like.
 */
const REFERENCE_SHAPE = {
  plugin: {
    summary: {
      name: "github",
      display_name: "GitHub",
      author: "MiniMax",
      description: "读取 GitHub Issue、通过 MCP 提交修复并管理 PR，分析已有 Actions 日志。",
      install_exists: false,
      enabled: false,
      capabilities: { app_count: 1, mcp_server_count: 0, skill_count: 1 },
    },
    apps: [{ provider: "github", display_name: "GitHub", status: "disconnected" }],
    mcp_servers: [],
    skills: [{ name: "github-workflow", description: "PR flow", content: "# GitHub Workflow\n" }],
    example_queries: ["分析这次失败的 GitHub Actions 日志"],
    showcase_config: {
      items: [
        { id: "c1", text: "分析这次失败的 GitHub Actions 日志", query: "分析这次失败的 GitHub Actions 日志" },
        { id: "c2", text: "根据这个 GitHub Issue 提交最小修复并创建 PR", query: "根据这个 GitHub Issue 提交最小修复并创建 PR" },
        { id: "c3", text: "根据已合并 PR 起草发布说明", query: "根据已合并 PR 起草发布说明" },
      ],
    },
  },
};

/** A detail that ships an installed, enabled Mini App, which gives it a permission section. */
const MINIAPP_DETAIL = {
  plugin: {
    ...DETAIL.plugin,
    summary: { ...DETAIL.plugin.summary, install_exists: true, enabled: true },
    miniapp: { plugin_id: "github" },
  },
};

/** The runtime's official detail shape: camelCase summary, identity and capability counts. */
const OFFICIAL_MINIAPP_DETAIL = {
  plugin: {
    summary: {
      name: "minimax-bot",
      displayName: "MiniMax Bot",
      author: "MiniMax Code",
      description: "把 MiniMax Code 变成一支长期在线的 Bot 团队。",
      version: "0.7.44",
      installExists: true,
      enabled: true,
      capabilities: { appCount: 0, mcpServerCount: 1, skillCount: 0, hookCount: 0, agentCount: 0 },
    },
    miniapp: { pluginId: "minimax-bot" },
    apps: [],
    mcpServers: [{ name: "minimax-bot", transport: "streamable-http", configJson: "{}" }],
    skills: [],
    exampleQueries: [],
  },
};

const OFFICIAL_MINIAPP_ROW = {
  name: "minimax-bot",
  display_name: "MiniMax Bot",
  description: "把 MiniMax Code 变成一支长期在线的 Bot 团队。",
  author: "MiniMax Code",
  install_exists: true,
  enabled: true,
  capabilities: { app_count: 0, mcp_server_count: 1, skill_count: 0 },
};

/** Seed one catalogue row and its detail, then open the plugin detail. */
async function openDetail(page, detail, permissions) {
  await page.addInitScript(
    ({ row, payload, declared }) => {
      window.__WEBUI_FIXTURE_SETUP__ ??= [];
      window.__WEBUI_FIXTURE_SETUP__.push(() => {
        window.__fixture.setPluginManagementResult("listMarketplacePlugins", {
          plugins: [row],
          plugin_total: 1,
          tag_definitions: [],
        });
        window.__fixture.setPluginManagementResult("getMarketplacePlugin", payload);
        if (declared !== undefined) {
          window.__fixture.setMiniAppPermissions("github", declared);
        }
      });
    },
    { row: MARKET_ROW, payload: detail, declared: permissions },
  );
  await openApp(page, "#session=A");
  // The rail opens the catalogue; the page's own tabs come after it exists.
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  // The entry's name is the control, as the reference opens on the card.
  await panel.getByTestId("plugin-open-detail").first().click();
  return page.getByTestId("plugin-detail-dialog");
}

test("a pending App never disables the install action", async ({ page }) => {
  const dialog = await openDetail(page, DETAIL);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("开发者 MiniMax")).toBeVisible();
  await expect(dialog.getByText("待连接")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "安装" })).toBeEnabled();
  await expect(dialog.getByTestId("plugin-detail-apps")).toBeVisible();
  await expect(dialog.getByTestId("plugin-detail-skills")).toBeVisible();
  // The band already shows the cases, so the 案例 list section is not repeated.
  await expect(dialog.getByTestId("plugin-detail-examples")).toHaveCount(0);
  // The shell supplied the conversation route, so the case is a live control.
  await expect(dialog.getByRole("button", { name: /分析这次失败的 GitHub Actions 日志/ })).toBeEnabled();
  await capture(page, "plugin-detail-uninstalled", dialog);
});

test("a click anywhere on the card opens the entry, not only its name", async ({ page }) => {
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
    { row: MARKET_ROW, payload: DETAIL },
  );
  await openApp(page, "#session=A");
  // The rail opens the catalogue; the panel exists after that.
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  // The description is inside the card but outside the name and the action. Its
  // name's overlay is what receives the click, which is the point: a coordinate
  // click (not an actionability-checked locator click) proves the card is covered.
  const description = panel.getByText("读取 GitHub Issue、通过 MCP 提交修复并管理 PR。").first();
  const box = await description.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByTestId("plugin-detail-dialog")).toBeVisible();
});

test("the shared dialog's own size recipes are unchanged", async ({ page }) => {
  await page.addInitScript(() => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
  });
  await openApp(page, "#session=A");
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  // Management view, then the create menu: the import dialog asks for no exact
  // width, so it must keep the shell's own recipe with no inline override.
  await panel.getByTestId("plugin-manage-trigger").click();
  await panel.getByTestId("plugin-create-trigger").click();
  await page.getByRole("menuitem", { name: "从 Git 仓库导入插件" }).click();
  const surface = page.locator("[data-webui-dialog-shell='true']").filter({ hasText: "从 Git 仓库导入插件" }).first();
  await expect(surface).toBeVisible();
  const inline = await surface.evaluate((element) => (element).getAttribute("style") ?? "");
  expect(inline).not.toContain("width");
  const widthPx = await surface.evaluate((element) => Math.round(element.getBoundingClientRect().width));
  // The shell's `standard` recipe decides this box; it is not the detail's 687.
  expect(widthPx).toBeLessThan(687);
});

test("an uninstalled official entry's menu holds only the feedback item", async ({ page }) => {
  // The official source supplies a real feedback handler, so the menu has the one
  // actionable item it can offer before install; reinstall and uninstall belong to
  // the installed state only.
  const dialog = await openDetail(page, DETAIL);
  // Wait for the loaded detail so the assertions cannot run while the answer is
  // still in flight.
  await expect(dialog.getByText("开发者 MiniMax")).toBeVisible();
  await expect(dialog.getByTestId("plugin-detail-apps")).toBeVisible();
  await expect(dialog.getByTestId("plugin-detail-menu")).toBeVisible();
  await dialog.getByTestId("plugin-detail-menu").click();
  await expect(page.getByRole("menuitem", { name: "报告问题" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "重新安装" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "卸载" })).toHaveCount(0);
});

test("the reference-shaped detail is measured against 687×680", async ({ page }) => {
  const dialog = await openDetail(page, REFERENCE_SHAPE);
  await expect(dialog).toBeVisible();
  await capture(page, "plugin-detail-reference-shape", dialog);
  const geometry = await dialog.evaluate((root) => {
    const box = root.getBoundingClientRect();
    const part = (selector) => Math.round(root.querySelector(selector)?.getBoundingClientRect().height ?? 0);
    return {
      width: Math.round(box.width),
      height: Math.round(box.height),
      band: Math.round((root.querySelector(".webui-plugin-detail-showcase")?.getBoundingClientRect().height ?? 0)),
      header: part(".webui-dialog-header"),
      body: part(".webui-dialog-body"),
      footer: part(".webui-dialog-footer"),
      intro: part(".webui-plugin-detail-intro"),
      apps: part("[data-testid=plugin-detail-apps]"),
      skills: part("[data-testid=plugin-detail-skills]"),
      headerPad: getComputedStyle(root.querySelector(".webui-dialog-header")).padding,
      icon: (() => {
        const box = root.querySelector(".webui-plugin-detail-icon")?.getBoundingClientRect();
        return box ? { x: Math.round(box.x - root.getBoundingClientRect().x), y: Math.round(box.y - root.getBoundingClientRect().y), w: Math.round(box.width) } : null;
      })(),
      titleBox: (() => {
        const box = root.querySelector(".webui-plugin-detail-name")?.getBoundingClientRect();
        return box ? { x: Math.round(box.x - root.getBoundingClientRect().x), y: Math.round(box.y - root.getBoundingClientRect().y) } : null;
      })(),
      authorBox: (() => {
        const box = root.querySelector(".webui-plugin-detail-author")?.getBoundingClientRect();
        return box ? { x: Math.round(box.x - root.getBoundingClientRect().x), y: Math.round(box.y - root.getBoundingClientRect().y) } : null;
      })(),
      bandBox: (() => {
        const box = root.querySelector(".webui-plugin-detail-showcase")?.getBoundingClientRect();
        return box ? { x: Math.round(box.x - root.getBoundingClientRect().x), y: Math.round(box.y - root.getBoundingClientRect().y), w: Math.round(box.width) } : null;
      })(),
      descriptionBox: (() => {
        const box = root.querySelector(".webui-plugin-detail-description")?.getBoundingClientRect();
        return box ? { y: Math.round(box.y - root.getBoundingClientRect().y) } : null;
      })(),
      heading: Math.round((root.querySelector(".webui-dialog-heading")?.getBoundingClientRect().height ?? 0)),
      h2: Math.round((root.querySelector(".webui-dialog-heading h2")?.getBoundingClientRect().height ?? 0)),
      author: Math.round((root.querySelector(".webui-dialog-heading p")?.getBoundingClientRect().height ?? 0)),
      bodyPad: getComputedStyle(root.querySelector(".webui-dialog-body")).padding,
      footerPad: getComputedStyle(root.querySelector(".webui-dialog-footer")).padding,
    };
  });
  // The reference markup is a 600-wide surface; the user's screenshot is that
  // surface at a ~1.145 device scale (600 × 1.145 ≈ 687).
  expect(geometry.width).toBe(600);
  // Height is `h-auto` between the reference's 60vh and 75vh bounds. Desktop
  // shows the 详情 card for the author even without a version, so the
  // reference-shaped content now lands at 711.
  expect(geometry.height).toBeGreaterThanOrEqual(700);
  expect(geometry.height).toBeLessThanOrEqual(720);
  // The reference header: a 46 icon and an 18/26 title.
  expect(geometry.icon?.w).toBe(46);
  // Desktop's case band: 24/16 padding, 16 between three 34px cases.
  expect(geometry.band).toBe(182);
  // The evidence a person compares against the user's capture, recorded with the
  // same numbers in docs/verification/evidence/plugin-detail-vs-reference.md.
  const directory = process.env.WEBUI_PLUGIN_DETAIL_SCREENSHOT_DIR;
  if (directory) {
    writeFileSync(join(directory, "plugin-detail-reference-shape.json"), `${JSON.stringify(geometry, null, 2)}\n`);
  }
  // And the rendered surface is kept as a baseline next to the spec, so the
  // comparison the user asked for is reviewable in the repository rather than in
  // a temporary directory nobody keeps.
  await expect(dialog).toHaveScreenshot("plugin-detail-reference-shape.png", {
    maxDiffPixels: 8,
  });
});

test("plugin feedback requires a click, retains failed text, and retries on success", async ({ page }) => {
  const detail = await openDetail(page, DETAIL);
  const count = () => page.evaluate(() => window.__fixture.requests.filter((r) => r.operation === "pluginManagement" && r.body?.action === "submitPluginFeedback").length);
  await detail.getByTestId("plugin-detail-menu").click();
  await page.getByRole("menuitem", { name: "报告问题" }).click();
  let form = page.getByRole("dialog", { name: "报告问题：GitHub" });
  await form.getByLabel("问题描述（必填）").fill("合成问题");
  await form.getByRole("button", { name: "取消" }).click();
  expect(await count()).toBe(0);
  await detail.getByTestId("plugin-detail-menu").click();
  await page.getByRole("menuitem", { name: "报告问题" }).click();
  form = page.getByRole("dialog", { name: "报告问题：GitHub" });
  // Desktop keeps the unsent draft for the same plugin after cancel/reopen.
  await expect(form.getByLabel("问题描述（必填）")).toHaveValue("合成问题");
  await form.getByLabel("问题描述（必填）").fill("合成问题");
  await page.evaluate(() => window.__fixture.refuseOperation("pluginManagement", "PLUGIN_FEEDBACK_FAILED", "synthetic failure"));
  await form.getByRole("button", { name: "提交", exact: true }).click();
  await expect(page.getByText(/提交失败/)).toBeVisible();
  await expect(form.getByLabel("问题描述（必填）")).toHaveValue("合成问题");
  expect(await count()).toBe(1);
  await page.evaluate(() => { window.__fixture.allowOperation("pluginManagement"); window.__fixture.setPluginManagementResult("submitPluginFeedback", { submitted: true }); });
  await form.getByRole("button", { name: "提交", exact: true }).click();
  await expect(page.getByText("问题已提交，感谢反馈。")).toBeVisible();
  expect(await count()).toBe(2);
  const last = await page.evaluate(() => window.__fixture.requests.filter((r) => r.body?.action === "submitPluginFeedback").at(-1).body.input);
  expect(last).toEqual({ pluginName: "github", description: "合成问题", contact: "" });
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
  await capture(page, "plugin-detail-installed", dialog);
});

test("uninstalling with an unfinished Connector side effect shows a warning, not plain success", async ({
  page,
}) => {
  const installed = {
    plugin: {
      ...DETAIL.plugin,
      summary: { ...DETAIL.plugin.summary, install_exists: true, enabled: true },
    },
  };
  const dialog = await openDetail(page, installed);
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    window.__fixture.setPluginManagementResult("uninstallPlugin", {
      source: 2,
      installExists: false,
      enabled: false,
      uninstallWarning: "uninstall_app_disconnect_failed",
    });
  });
  await dialog.getByTestId("plugin-detail-menu").click();
  await page.getByRole("menuitem", { name: "卸载" }).click();
  await expect(page.getByText(/应用连接未能断开/)).toBeVisible();
  await expect(page.getByText(/已卸载，但应用连接未能断开/)).toBeVisible();
});

test("uninstalling with a completed Connector side effect stays successful without a warning", async ({
  page,
}) => {
  const installed = {
    plugin: {
      ...DETAIL.plugin,
      summary: { ...DETAIL.plugin.summary, install_exists: true, enabled: true },
    },
  };
  const dialog = await openDetail(page, installed);
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    window.__fixture.setPluginManagementResult("uninstallPlugin", {
      source: 2,
      installExists: false,
      enabled: false,
    });
  });
  await dialog.getByTestId("plugin-detail-menu").click();
  await page.getByRole("menuitem", { name: "卸载" }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__fixture.requests.some(
          (request) =>
            request.operation === "pluginManagement" && request.body?.action === "uninstallPlugin",
        ),
      ),
    )
    .toBe(true);
  await expect(page.getByText(/应用连接未能断开/)).toHaveCount(0);
});

test("an answer that carries no detail says so", async ({ page }) => {
  const dialog = await openDetail(page, {});
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("该插件暂无详情")).toBeVisible();
});

test("a Mini App's declared permissions are the switches the detail shows", async ({ page }) => {
  const dialog = await openDetail(page, MINIAPP_DETAIL, {
    // Desktop's own permission ids, so the labels are the ones it shows.
    items: [{ id: "device:microphone", enabled: true }, { id: "device:camera", enabled: false }],
  });
  const section = dialog.getByTestId("plugin-detail-miniapp-permissions");
  await expect(section).toBeVisible();
  // The rows are the package's own declarations, not an empty-by-default list.
  await expect(section.getByRole("switch", { name: "使用麦克风" })).toBeVisible();
  await expect(section.getByRole("switch", { name: "使用摄像头" })).toBeVisible();
  await expect(section.getByText("这个 Mini App 没有声明额外权限")).toHaveCount(0);
});

test("the detail follows Desktop's section order and permission presentation", async ({ page }) => {
  const ordered = {
    plugin: {
      summary: {
        name: "github",
        display_name: "GitHub",
        author: "MiniMax",
        description: "读取 GitHub Issue、通过 MCP 提交修复并管理 PR。",
        version: "0.7.44",
        marketplace: "official",
        install_exists: true,
        enabled: true,
      },
      showcase_config: { items: [{ id: "c1", text: "示例一", query: "示例一" }] },
      miniapp: { plugin_id: "github" },
      apps: [{ provider: "github", display_name: "GitHub", status: "disconnected" }],
      mcp_servers: [{ name: "github", transport: "streamable-http", config_json: "{}" }],
      skills: [{ name: "github-workflow", description: "PR flow", content: "# GitHub Workflow\n" }],
      example_queries: [],
    },
  };
  const dialog = await openDetail(page, ordered, {
    items: [
      { id: "device:notifications", enabled: true },
      { id: "session:read", enabled: true },
      { id: "agent:run", enabled: true },
    ],
  });
  const section = dialog.getByTestId("plugin-detail-miniapp-permissions");
  await expect(section).toBeVisible();
  // Desktop's order: intro band, 轻应用权限, 应用, MCP, 技能, 详情.
  const orderedIds = await dialog.evaluate((root) => {
    const ids = [
      "plugin-detail-showcase",
      "plugin-detail-miniapp-permissions",
      "plugin-detail-apps",
      "plugin-detail-mcp",
      "plugin-detail-skills",
      "plugin-detail-meta",
    ];
    const nodes = [...root.querySelectorAll("*")];
    return ids.map((id) => {
      const element = root.querySelector(`[data-testid="${id}"]`);
      return element ? nodes.indexOf(element) : -1;
    });
  });
  expect(orderedIds.every((index) => index >= 0)).toBe(true);
  expect(orderedIds).toEqual([...orderedIds].sort((left, right) => left - right));

  // Explained permissions lead; the rest keep the package's order.
  const rows = section.locator("[data-permission-id]");
  await expect(rows.nth(0)).toHaveAttribute("data-permission-id", "session:read");
  await expect(rows.nth(1)).toHaveAttribute("data-permission-id", "device:notifications");
  await expect(rows.nth(2)).toHaveAttribute("data-permission-id", "agent:run");
  await expect(section.getByText("读取你的对话")).toBeVisible();
  await expect(
    section.getByText("可以读取你所有对话的标题和最终回复，并实时看到进度。"),
  ).toBeVisible();
  await expect(section.getByText("发送浏览器通知")).toBeVisible();
  await expect(
    section.getByText(
      "由 WebUI 宿主通过浏览器通知通道投递，需要浏览器允许通知权限；Mini App 页面不能直接申请该权限。",
    ),
  ).toBeVisible();
  await expect(section.getByText("发送系统通知")).toHaveCount(0);
  const info = section.getByTestId("plugin-detail-permissions-info");
  await expect(info).toHaveAttribute("title", "修改立即生效，无需重启");
  await expect(info).toHaveAttribute("aria-label", "修改立即生效，无需重启");
  await info.click();
  await expect(section.getByText("修改立即生效，无需重启")).toBeVisible();

  const details = dialog.getByTestId("plugin-detail-meta");
  await expect(details).toContainText("详情");
  await expect(details).toContainText("版本");
  await expect(details).toContainText("0.7.44");
  await expect(details).toContainText("作者");
  await expect(details).toContainText("MiniMax");
  await expect(dialog.getByTestId("plugin-detail-mcp")).toContainText("github");
  await expect(dialog.getByTestId("plugin-detail-mcp")).not.toContainText("streamable-http");
  await capture(page, "plugin-detail-permissions", dialog);
});

test("toggling a 轻应用权限 switch writes the Host and persists across reopening", async ({ page }) => {
  const dialog = await openDetail(page, MINIAPP_DETAIL, {
    items: [
      { id: "agent:run", enabled: true },
      { id: "device:microphone", enabled: true },
    ],
  });
  const section = dialog.getByTestId("plugin-detail-miniapp-permissions");
  const agentSwitch = section.getByRole("switch", { name: "发起 Agent 任务" });
  await expect(agentSwitch).toHaveAttribute("aria-checked", "true");
  await agentSwitch.click();
  await expect(agentSwitch).toHaveAttribute("aria-checked", "false");
  const writes = await page.evaluate(() =>
    window.__fixture.requests
      .filter((request) => request.operation === "setMiniAppPermission")
      .map((request) => request.body),
  );
  expect(writes).toContainEqual({
    pluginId: "github",
    permission: "agent:run",
    enabled: false,
  });

  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
  await page.getByTestId("plugin-management").getByTestId("plugin-open-detail").first().click();
  const reopened = page.getByTestId("plugin-detail-dialog");
  await expect(
    reopened
      .getByTestId("plugin-detail-miniapp-permissions")
      .getByRole("switch", { name: "发起 Agent 任务" }),
  ).toHaveAttribute("aria-checked", "false");
});

test("an installed official plugin's camelCase runtime detail renders the 轻应用权限 switches and persists writes", async ({ page }) => {
  await page.addInitScript(
    ({ row, payload, permissions }) => {
      window.__WEBUI_FIXTURE_SETUP__ ??= [];
      window.__WEBUI_FIXTURE_SETUP__.push(() => {
        window.__fixture.setPluginManagementResult("listMarketplacePlugins", {
          plugins: [row],
          plugin_total: 1,
          tag_definitions: [],
        });
        window.__fixture.setPluginManagementResult("getMarketplacePlugin", payload);
        window.__fixture.setMiniAppPermissions("minimax-bot", permissions);
      });
    },
    {
      row: OFFICIAL_MINIAPP_ROW,
      payload: OFFICIAL_MINIAPP_DETAIL,
      permissions: {
        pluginId: "minimax-bot",
        source: "official",
        items: [{ id: "agent:run", enabled: true }],
      },
    },
  );
  await openApp(page, "#session=A");
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  await panel.getByTestId("plugin-open-detail").first().click();
  const dialog = page.getByTestId("plugin-detail-dialog");
  const section = dialog.getByTestId("plugin-detail-miniapp-permissions");
  await expect(section).toBeVisible();
  expect(OFFICIAL_MINIAPP_DETAIL.plugin.miniapp).toEqual({ pluginId: "minimax-bot" });
  const agentSwitch = section.getByRole("switch", { name: "发起 Agent 任务" });
  await expect(agentSwitch).toHaveAttribute("aria-checked", "true");
  await agentSwitch.click();
  await expect(agentSwitch).toHaveAttribute("aria-checked", "false");
  const writes = await page.evaluate(() =>
    window.__fixture.requests
      .filter((request) => request.operation === "setMiniAppPermission")
      .map((request) => request.body),
  );
  expect(writes).toContainEqual({
    pluginId: "minimax-bot",
    permission: "agent:run",
    enabled: false,
  });

  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
  await panel.getByTestId("plugin-open-detail").first().click();
  const reopened = page.getByTestId("plugin-detail-dialog");
  await expect(
    reopened
      .getByTestId("plugin-detail-miniapp-permissions")
      .getByRole("switch", { name: "发起 Agent 任务" }),
  ).toHaveAttribute("aria-checked", "false");
});

test("a failed permission read on an official Mini App detail stays an error with a retry", async ({ page }) => {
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
        window.__fixture.refuseOperation(
          "listMiniAppPermissions",
          "harness_error",
          "Mini App permission read failed",
        );
      });
    },
    { row: OFFICIAL_MINIAPP_ROW, payload: OFFICIAL_MINIAPP_DETAIL },
  );
  await openApp(page, "#session=A");
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  await panel.getByTestId("plugin-open-detail").first().click();
  const section = page.getByTestId("plugin-detail-dialog").getByTestId(
    "plugin-detail-miniapp-permissions",
  );
  await expect(section).toBeVisible();
  await expect(section.getByText(/无法读取轻应用权限/)).toBeVisible();
  await expect(section.getByTestId("plugin-detail-permissions-retry")).toBeVisible();
  await expect(section.getByText("这个 Mini App 没有声明额外权限")).toHaveCount(0);
});

test("a Mini App that declares nothing says exactly that", async ({ page }) => {
  const dialog = await openDetail(page, MINIAPP_DETAIL, { items: [] });
  const section = dialog.getByTestId("plugin-detail-miniapp-permissions");
  await expect(section).toBeVisible();
  await expect(section.getByText("这个 Mini App 没有声明额外权限")).toBeVisible();
  await expect(section.getByRole("switch")).toHaveCount(0);
});

test("a failed permission read is an error with a retry, not an empty list", async ({ page }) => {
  // A refusal frame is how the fixture answers a failing operation; a thrown
  // fixture would leave the request unanswered, which is a different case.
  await page.addInitScript(() => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.refuseOperation(
        "listMiniAppPermissions",
        "harness_error",
        "Mini App permission read failed",
      );
    });
  });
  const dialog = await openDetail(page, MINIAPP_DETAIL, undefined);
  const section = dialog.getByTestId("plugin-detail-miniapp-permissions");
  await expect(section).toBeVisible();
  await expect(section.getByText(/无法读取轻应用权限/)).toBeVisible();
  await expect(section.getByTestId("plugin-detail-permissions-retry")).toBeVisible();
  // The one thing it must never say is that the package declares nothing.
  await expect(section.getByText("这个 Mini App 没有声明额外权限")).toHaveCount(0);
});

test("a failed permission read recovers when the retry succeeds", async ({ page }) => {
  // The refusal is lifted after the first read, so the retry's answer is a real
  // list: the error has to be gone and the switches have to appear.
  await page.addInitScript(() => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setMiniAppPermissions("github", {
        items: [{ id: "device:microphone", enabled: true }],
      });
      window.__fixture.refuseOperation(
        "listMiniAppPermissions",
        "harness_error",
        "Mini App permission read failed",
      );
      // One refusal only: the next read is allowed.
      const original = window.__fixture.allowOperation;
      window.__fixture.allowOperationOnce = () => original("listMiniAppPermissions");
    });
  });
  const dialog = await openDetail(page, MINIAPP_DETAIL);
  const section = dialog.getByTestId("plugin-detail-miniapp-permissions");
  await expect(section.getByText(/无法读取轻应用权限/)).toBeVisible();
  await page.evaluate(() => window.__fixture.allowOperationOnce());
  await section.getByTestId("plugin-detail-permissions-retry").click();
  await expect(section.getByRole("switch", { name: "使用麦克风" })).toBeVisible();
  await expect(section.getByText(/无法读取轻应用权限/)).toHaveCount(0);
});

test("showcase renders media, reference images and page controls", async ({ page }) => {
  await page.route("https://showcase.example.invalid/**", (route) => route.abort());
  const detail = { plugin: { ...DETAIL.plugin, showcase_config: { items: [
    { id: "one", text: "Slides", query: "Try slides", media: { type: "image", url: "https://showcase.example.invalid/first.png", page_urls: ["https://showcase.example.invalid/first.png", "https://showcase.example.invalid/second.png"] }, reference_images: [{ url: "https://showcase.example.invalid/ref.png", file_name: "Reference" }] },
    { id: "two", text: "Video", query: "Try video", media: { type: "video", url: "https://showcase.example.invalid/video.mp4" } },
  ] } } };
  const dialog = await openDetail(page, detail);
  const cards = dialog.getByTestId("plugin-showcase-media");
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0).getByText("示例媒体加载失败")).toBeVisible();
  await cards.nth(0).getByRole("button", { name: "下一页" }).click();
  await expect(cards.nth(0)).toContainText("2 / 2");
  await expect(cards.nth(0).getByAltText("Reference")).toBeAttached();
  await dialog.getByRole("button", { name: "下一例" }).click();
  await expect(cards.nth(1).locator("video")).toHaveAttribute("controls", "");
  await expect(cards.nth(1).getByText("示例媒体加载失败")).toBeVisible();
  await cards.nth(1).getByRole("button", { name: "查看完整视频" }).click();
  const preview = page.getByTestId("plugin-showcase-video-preview");
  await expect(preview).toBeVisible();
  await expect(preview.locator("video")).toHaveAttribute("controls", "");
  await expect(preview.getByText("视频加载失败")).toBeVisible();
  await preview.getByRole("button", { name: "关闭" }).click();
  await expect(preview).toBeHidden();
  await dialog.getByRole("button", { name: "上一例" }).click();
  await expect(dialog.getByText("1 / 2").first()).toBeVisible();
});

for (const state of [true, false, undefined]) {
  test(`detail local-change badge reflects ${state}`, async ({ page }) => {
    const detail = { plugin: { ...DETAIL.plugin, summary: { ...DETAIL.plugin.summary, ...(state === undefined ? {} : { hasLocalChanges: state }) } } };
    const dialog = await openDetail(page, detail);
    await expect(dialog.getByText("本地已修改")).toHaveCount(state === true ? 1 : 0);
  });
}

test("closing a skill detail opened from plugin detail leaves the page operable", async ({ page }) => {
  const dialog = await openDetail(page, REFERENCE_SHAPE);
  await dialog.getByRole("button", { name: "github-workflow" }).click();
  const skill = page.getByTestId("plugin-skill-detail-dialog");
  await expect(skill).toBeVisible();
  await skill.getByRole("button", { name: "关闭" }).click();
  await expect(skill).toBeHidden();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
  const search = page.getByLabel("搜索插件");
  await search.fill("git");
  await expect(search).toHaveValue("git");
  await page.getByTestId("plugin-open-detail").first().click();
  const reopened = page.getByTestId("plugin-detail-dialog");
  await expect(reopened).toBeVisible();
  await reopened.getByRole("button", { name: "github-workflow" }).click();
  const skillAgain = page.getByTestId("plugin-skill-detail-dialog");
  await expect(skillAgain).toBeVisible();
  await expect(skillAgain.getByText("作者")).toBeVisible();
  await expect(skillAgain.getByText("MiniMax")).toBeVisible();
  await expect(skillAgain.getByText("位置")).toBeVisible();
  await expect(skillAgain.getByText("创建")).toBeVisible();
});

test("Escape closes the detail", async ({ page }) => {
  const dialog = await openDetail(page, DETAIL);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("the exact width clamps on a narrow screen and keeps focus inside", async ({ page }) => {
  const dialog = await openDetail(page, REFERENCE_SHAPE);
  await expect(dialog).toBeVisible();
  // Resize after opening: at 360 the rail is a drawer and would need opening first.
  await page.setViewportSize({ width: 360, height: 720 });
  const geometry = await dialog.evaluate((root) => {
    const box = root.getBoundingClientRect();
    return { width: Math.round(box.width), viewport: window.innerWidth };
  });
  // The shell's clamp is what a ported width must not defeat.
  expect(geometry.width).toBeLessThanOrEqual(geometry.viewport - 32);
  // The first Tab lands inside the dialog rather than behind it.
  await page.keyboard.press("Tab");
  const focusedInside = await page.evaluate(() => {
    const active = document.activeElement;
    const surface = document.querySelector('[data-webui-dialog-shell="true"]');
    return !!active && !!surface && surface.contains(active);
  });
  expect(focusedInside).toBe(true);
});

test("plugin feedback sends only retained synthetic screenshots on submit and keeps them on failure", async ({ page }) => {
  const sent = []; let fail = true;
  await page.route("**/*", (route) => new URL(route.request().url()).hostname === "127.0.0.1" ? route.continue() : route.abort());
  await page.route("**/plugin-feedback/submit", async (route) => { sent.push(route.request().postDataJSON()); await route.fulfill({ status: fail ? 502 : 200, contentType: "application/json", body: JSON.stringify(fail ? { error: "synthetic" } : { submitted: true }) }); });
  const detail = await openDetail(page, DETAIL);
  await detail.getByTestId("plugin-detail-menu").click(); await page.getByRole("menuitem", { name: "报告问题" }).click();
  let form = page.getByRole("dialog", { name: "报告问题：GitHub" });
  await form.getByLabel("问题描述（必填）").fill("合成问题");
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64");
  await form.locator("input[type=file]").setInputFiles([{ name: "keep.png", mimeType: "image/png", buffer: png }, { name: "remove.png", mimeType: "image/png", buffer: png }]);
  await form.getByText("remove.png").getByRole("button", { name: "移除" }).click();
  await form.getByLabel("问题描述（必填）").evaluate((element) => { const data = new DataTransfer(); data.items.add(new File([new Uint8Array([137, 80, 78, 71])], "pasted.png", { type: "image/png" })); element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); });
  await expect(form.getByText("pasted.png")).toBeVisible();
  await form.getByRole("button", { name: "取消" }).click(); expect(sent).toHaveLength(0);
  await detail.getByTestId("plugin-detail-menu").click(); await page.getByRole("menuitem", { name: "报告问题" }).click();
  form = page.getByRole("dialog", { name: "报告问题：GitHub" });
  // Desktop restores the unsent draft (description and screenshots) per plugin.
  await expect(form.getByLabel("问题描述（必填）")).toHaveValue("合成问题");
  await expect(form.getByText("keep.png")).toBeVisible();
  await expect(form.getByText("pasted.png")).toBeVisible();
  await form.getByText("keep.png").getByRole("button", { name: "移除" }).click();
  await form.getByText("pasted.png").getByRole("button", { name: "移除" }).click();
  await form.getByLabel("问题描述（必填）").fill("合成问题");
  await form.locator("input[type=file]").setInputFiles([{ name: "keep.png", mimeType: "image/png", buffer: png }, { name: "remove.png", mimeType: "image/png", buffer: png }]);
  await form.getByText("remove.png").getByRole("button", { name: "移除" }).click();
  expect(sent).toHaveLength(0);
  await form.getByRole("button", { name: "提交", exact: true }).click();
  await expect(page.getByText(/提交失败/)).toBeVisible(); await expect(form.getByText("keep.png")).toBeVisible();
  expect(sent).toHaveLength(1); expect(sent[0].input.attachments.map((item) => item.name)).toEqual(["keep.png"]);
  fail = false; await form.getByRole("button", { name: "提交", exact: true }).click();
  await expect(page.getByText("问题已提交，感谢反馈。")).toBeVisible(); expect(sent).toHaveLength(2);
});
