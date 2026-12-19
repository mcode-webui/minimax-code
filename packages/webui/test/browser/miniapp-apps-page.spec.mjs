// The unified 应用 page in the built client: stack and grid presentations over
// the same real Mini App listing and Launchpad commands.
//
// The fixture stands in for the host, so this proves the assembled client's
// rendering, navigation and command wiring; the real host chain is covered by
// the miniapp integration suites.

import { expect } from "@playwright/test";

import { configureFixture, openApp, test } from "./harness.mjs";

const APPS = [
  {
    pluginId: "demo.nodes",
    displayName: "节点画布",
    description: "在画布上连接文本、图片和视频工作流",
    iconUrl: "/mavis/api/file/preview?path=%2Fplugins%2Fnodes%2Ficon.svg",
    source: "local",
    runtime: { kind: "process", status: "stopped" },
  },
  {
    pluginId: "demo.cutline",
    displayName: "Cutline",
    description: "剪辑视频，添加字幕、动效与调色",
    source: "official",
    runtime: { kind: "process", status: "running" },
  },
  {
    pluginId: "demo.disk",
    displayName: "磁盘透视",
    description: "查找大文件、重复文件和磁盘占用",
    runtime: { kind: "process", status: "stopped" },
  },
  {
    pluginId: "demo.mail",
    displayName: "邮箱工作台",
    description: "集中阅读邮件，管理草稿与附件",
    runtime: { kind: "process", status: "stopped" },
  },
  {
    pluginId: "demo.bot",
    displayName: "MiniMax Bot",
    description: "组建团队，让多个 Bot 协作完成任务",
    runtime: { kind: "process", status: "stopped" },
  },
];

async function openAppsPage(page, hash = "#session=A") {
  await openApp(page, hash);
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await expect(page.getByTestId("miniapp-apps-page")).toBeVisible();
}

async function switchMode(page, mode) {
  await page.getByTestId(`miniapp-mode-${mode}`).click();
  await expect(page.getByTestId("miniapp-apps-page")).toHaveAttribute("data-mode", mode);
}

test("the unified apps page switches between stack and grid while keeping the selected app", async ({ page }) => {
  await page.route("**/workspace-file?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#3d6bf5"/></svg>',
    }),
  );
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [{'pluginId': 'demo.nodes', 'displayName': '节点画布', 'description': '在画布上连接文本、图片和视频工作流', 'iconUrl': '/mavis/api/file/preview?path=%2Fplugins%2Fnodes%2Ficon.svg', 'source': 'local', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.cutline', 'displayName': 'Cutline', 'description': '剪辑视频，添加字幕、动效与调色', 'source': 'official', 'runtime': {'kind': 'process', 'status': 'running'}}, {'pluginId': 'demo.disk', 'displayName': '磁盘透视', 'description': '查找大文件、重复文件和磁盘占用', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.mail', 'displayName': '邮箱工作台', 'description': '集中阅读邮件，管理草稿与附件', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.bot', 'displayName': 'MiniMax Bot', 'description': '组建团队，让多个 Bot 协作完成任务', 'runtime': {'kind': 'process', 'status': 'stopped'}}] });
    });
  });
  await openAppsPage(page);

  // The default presentation is the five-card stack, in real catalogue order.
  await expect(page.getByTestId("miniapp-apps-page")).toHaveAttribute("data-mode", "stack");
  await expect(page.getByTestId("miniapp-stack-layout")).toBeVisible();
  await expect(page.locator('[data-testid^="miniapp-stack-card-"]')).toHaveCount(5);
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("节点画布");
  const center = page.getByTestId("miniapp-stack-card-demo.nodes");
  await expect(center).toHaveAttribute("data-offset", "0");
  await expect(center).toContainText("节点画布");
  await expect(page.getByTestId("miniapp-app-icon-cover-demo.nodes")).toBeVisible();
  await expect(page.getByTestId("miniapp-stack-dock")).toBeVisible();
  // The reference window at 125% scale has only ~640 CSS pixels of
  // height. Shrink the stage, not the controls; clipping cannot pass.
  for (const viewport of [{ width: 1280, height: 640 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByTestId("miniapp-stack-open")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("miniapp-stack-dock")).toBeInViewport({ ratio: 1 });
    const layout = page.getByTestId("miniapp-stack-layout");
    await expect.poll(() => layout.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await expect.poll(() => center.evaluate((card) =>
      card.getBoundingClientRect().bottom <= document.querySelector(".webui-miniapp-stack-meta").getBoundingClientRect().top,
    )).toBe(true);
  }
  // Selection changes move the same card node, so the shared disclosure
  // contract can animate its transform rather than swapping nodes in place.
  const transition = await center.evaluate((element) => getComputedStyle(element).transitionProperty);
  expect(transition).toContain("transform");

  const checkLift = async (card, zoom) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.mouse.move(1, 1);
    const top = async () => (await card.boundingBox()).y;
    const { x, y: rest, width, height } = await card.boundingBox();
    await page.mouse.move(x + width / 2, rest + height - 1);
    await expect.poll(async () => (await card.boundingBox()).width).toBeCloseTo(width * zoom, 0);
    expect(await top()).toBeLessThan(rest);
    await card.hover();
    await expect.poll(async () => (await card.boundingBox()).width).toBeCloseTo(width * zoom, 0);
    await card.locator('button[aria-haspopup="menu"]').hover();
    await expect.poll(top).toBeCloseTo(rest, 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await card.hover();
    expect(await top()).toBeCloseTo(rest, 0);
    await page.mouse.move(1, 1);
  };
  await checkLift(center, 1.032);

  // The side card click and the arrow share one selection; the fan rotates.
  const [sideTab] = await Promise.all([
    page.waitForEvent("popup"), page.getByTestId("miniapp-stack-card-demo.cutline").click(),
  ]);
  await expect(sideTab).toHaveURL(/\/miniapp\?.*plugin=demo\.cutline&session=A/);
  await sideTab.close();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("Cutline");
  await expect(page.getByTestId("miniapp-stack-card-demo.cutline")).toHaveAttribute("data-offset", "0");
  await page.getByTestId("miniapp-stack-next").click();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("磁盘透视");
  await page.getByTestId("miniapp-dock-demo.mail").click();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("邮箱工作台");

  // Switching to grid keeps the selection; switching back shows it again.
  await switchMode(page, "grid");
  await expect(page.getByTestId("miniapp-grid-layout")).toBeVisible();
  await expect(page.locator(".webui-miniapp-card-item")).toHaveCount(5);
  await checkLift(page.getByTestId("miniapp-app-demo.mail").locator("article"), 1.018);
  await expect(page.getByTestId("miniapp-app-demo.mail")).toContainText("邮箱工作台");
  await switchMode(page, "stack");
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("邮箱工作台");
  await expect(page.getByTestId("miniapp-stack-card-demo.mail")).toHaveAttribute("data-offset", "0");

  // The page does not scroll sideways at the desktop viewport.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("empty, single and many apps render honestly, and themes and narrow viewports adapt", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [] });
      window.__fixture.setResponse("listMiniAppLaunchpad", { creations: [] });
    });
  });
  await openAppsPage(page);
  await expect(page.getByTestId("miniapp-stack-empty")).toContainText("暂无已安装的 Mini App");
  await switchMode(page, "grid");
  await expect(page.getByTestId("miniapp-grid-empty")).toContainText("暂无已安装的 Mini App");
  await expect(page.getByTestId("miniapp-create-composer")).toBeVisible();

  // One app: the centre card is alone and the arrows have nothing to cycle.
  const single = [{ pluginId: "demo.only", displayName: "唯一应用", description: "只有一个应用", source: "local", runtime: { kind: "process", status: "stopped" } }];
  await page.evaluate((miniApps) => window.__fixture.setResponse("listMiniApps", { miniApps }), single);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await switchMode(page, "stack");
  await expect(page.locator('[data-testid^="miniapp-stack-card-"]')).toHaveCount(1);
  await expect(page.getByTestId("miniapp-stack-next")).toBeDisabled();
  await expect(page.getByTestId("miniapp-stack-prev")).toBeDisabled();

  // Many apps: five cards are visible in the fan while the dock names them all.
  const many = Array.from({ length: 8 }, (_, index) => ({
    pluginId: `demo.many${index}`,
    displayName: `应用 ${index}`,
    description: `第 ${index} 个应用`,
    runtime: { kind: "process", status: index === 0 ? "running" : "stopped" },
  }));
  await page.evaluate((miniApps) => window.__fixture.setResponse("listMiniApps", { miniApps }), many);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => page.locator('[data-testid^="miniapp-stack-card-"]').count()).toBe(8);
  const visibleOffsets = await page.locator('[data-testid^="miniapp-stack-card-"]').evaluateAll((cards) =>
    cards.filter((card) => getComputedStyle(card).opacity !== "0").map((card) => card.getAttribute("data-offset")),
  );
  expect(visibleOffsets.sort((left, right) => Number(left) - Number(right))).toEqual(["-2", "-1", "0", "1", "2"]);
  await expect(page.locator('[data-testid^="miniapp-dock-"]')).toHaveCount(8);
  const stackFocusability = await page.locator('[data-testid^="miniapp-stack-card-"]').evaluateAll((cards) =>
    cards.map((card) => ({
      hidden: card.getAttribute("aria-hidden") === "true",
      pickTabIndex: card.querySelector(".webui-miniapp-stack-card-pick")?.tabIndex ?? null,
    })),
  );
  expect(stackFocusability.filter((card) => card.hidden).length).toBeGreaterThan(0);
  expect(stackFocusability.filter((card) => card.hidden).every((card) => card.pickTabIndex === -1)).toBe(true);
  expect(stackFocusability.filter((card) => !card.hidden && card.pickTabIndex !== null).every((card) => card.pickTabIndex === 0)).toBe(true);

  // Dark theme keeps the surface painted and the grid readable.
  await page.evaluate(() => {
    localStorage.setItem("webui-theme", "dark");
    document.documentElement.classList.remove("light");
    document.documentElement.classList.add("dark");
  });
  await switchMode(page, "grid");
  await expect(page.locator(".webui-miniapp-card-item")).toHaveCount(8);
  const darkBackground = await page.getByTestId("miniapp-apps-page").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(darkBackground).not.toBe("rgba(0, 0, 0, 0)");

  // Narrow viewport: one grid column and no horizontal overflow in either mode.
  await page.setViewportSize({ width: 390, height: 800 });
  const narrowGrid = await page.getByTestId("miniapp-grid-layout").evaluate((element) => ({
    columns: getComputedStyle(element.querySelector(".webui-miniapp-grid")).gridTemplateColumns.split(" ").filter(Boolean).length,
    overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
  }));
  expect(narrowGrid.columns).toBe(1);
  const scroller = page.getByTestId("miniapp-grid-layout");
  await expect(scroller).toHaveCSS("scrollbar-width", "none");
  await scroller.hover();
  await page.mouse.wheel(0, 350);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await switchMode(page, "stack");
  const narrowOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(narrowOverflow).toBe(true);
});

test("the grid composer creates an app, suggests ideas and maintains creation records", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [{'pluginId': 'demo.nodes', 'displayName': '节点画布', 'description': '在画布上连接文本、图片和视频工作流', 'source': 'local', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.cutline', 'displayName': 'Cutline', 'description': '剪辑视频，添加字幕、动效与调色', 'source': 'official', 'runtime': {'kind': 'process', 'status': 'running'}}] });
      window.__fixture.setResponse("listMiniAppLaunchpad", { creations: [] });
      window.__fixture.setResponse("startMiniAppCreation", {
        id: "creation-1",
        pluginId: "created.weekly",
        requirements: "把会议记录整理成周报",
        status: "building",
        createdAt: 1_700_000_000_000,
      });
      window.__fixture.setResponse("suggestMiniAppCreationIdeas", {
        ideas: [
          {
            title: "周报整理",
            subtitle: "从会议记录生成周报",
            requirements: "把会议记录整理成周报",
            sourceSessionId: "A",
            sourceTitle: "Synthetic session A",
          },
        ],
      });
      window.__fixture.setResponse("stopMiniAppCreation", { success: true });
    });
  });
  await openAppsPage(page);

  // The stack header's create action lands on the grid's direct composer.
  await page.getByTestId("miniapp-launchpad-open").click();
  await expect(page.getByTestId("miniapp-apps-page")).toHaveAttribute("data-mode", "grid");
  await expect(page.getByRole("heading", { name: "想做一个什么应用？" })).toBeVisible();
  const textarea = page.getByTestId("miniapp-launchpad-requirements");
  await textarea.fill("把会议记录整理成周报");
  await page.getByTestId("miniapp-launchpad-create").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "startMiniAppCreation").length))
    .toBe(1);
  const creationBody = await page.evaluate(
    () => window.__fixture.requests.find((request) => request.operation === "startMiniAppCreation")?.body,
  );
  expect(creationBody.requirements).toBe("把会议记录整理成周报");
  await expect(page.getByTestId("miniapp-creation-records")).toBeVisible();
  await expect(page.getByTestId("miniapp-launchpad-item-creation-1")).toContainText("把会议记录整理成周报");
  await expect(page.getByTestId("miniapp-launchpad-item-creation-1")).toContainText("创建中");

  // Stop the creation record from its own action.
  await page.getByTestId("miniapp-launchpad-stop-creation-1").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "stopMiniAppCreation").length))
    .toBe(1);

  // Ideas come from recent conversations, and one idea starts a creation.
  await page.getByTestId("miniapp-launchpad-suggest-ideas").click();
  await expect(page.getByTestId("miniapp-launchpad-ideas")).toContainText("周报整理");
  await expect(page.getByTestId("miniapp-launchpad-ideas")).toContainText("Synthetic session A");
  await page.getByTestId("miniapp-launchpad-idea-create-0").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "startMiniAppCreation").length))
    .toBe(2);
  const ideaBody = await page.evaluate(
    () => window.__fixture.requests.filter((request) => request.operation === "startMiniAppCreation")[1]?.body,
  );
  expect(ideaBody.sourceSessionId).toBe("A");
  await expect(page.getByTestId("miniapp-launchpad-publish")).toBeVisible();
});

test("app actions open, stop, update, enable, disable and uninstall with other-client protection", async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.alpha",
            displayName: "Alpha",
            description: "可打开的应用",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
          {
            pluginId: "demo.shared",
            displayName: "共享应用",
            description: "另一个客户端正在运行",
            runtime: { kind: "process", status: "stopped", ownership: "other-client", ownerClient: "electron" },
          },
          {
            pluginId: "demo.update",
            displayName: "可更新应用",
            description: "有可用更新",
            source: "official",
            updateAvailable: true,
            runtime: { kind: "process", status: "stopped" },
          },
          {
            pluginId: "demo.off",
            displayName: "已停用应用",
            description: "已停用的应用",
            source: "local",
            enabled: false,
            runtime: { kind: "process", status: "stopped" },
          },
        ],
      });
      window.__fixture.setResponse("openMiniApp", {
        pluginId: "demo.alpha",
        viewUrl: window.location.origin + "/__miniapp-apps-stub",
      });
      window.__fixture.setResponse("restartMiniApp", {
        pluginId: "demo.alpha",
        viewUrl: window.location.origin + "/__miniapp-apps-stub",
      });
    });
  });
  await page.route("**/__miniapp-apps-stub*", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<p>Apps page mini app</p>" }),
  );
  await openAppsPage(page);
  await switchMode(page, "grid");

  // Another client's ownership is reported before open and disables the open
  // action, while the stop command that ends it stays reachable.
  const shared = page.getByTestId("miniapp-app-demo.shared");
  await expect(shared).toContainText("其他客户端运行中");
  await expect(shared.getByTestId("miniapp-app-primary-demo.shared")).toBeDisabled();
  await shared.locator('button[aria-haspopup="menu"]').click();
  await expect(page.getByRole("menuitem", { name: "其他客户端运行中" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "停止" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "stopMiniApp" && request.body.pluginId === "demo.shared")))
    .toBe(true);

  // Update asks for confirmation and reaches the update operation.
  const updatable = page.getByTestId("miniapp-app-demo.update");
  await updatable.locator('button[aria-haspopup="menu"]').click();
  await page.getByRole("menuitem", { name: "更新" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "updateMiniApp" && request.body.pluginId === "demo.update")))
    .toBe(true);

  // Restart is reachable from the same menu and its result is accepted.
  const alphaForRestart = page.getByTestId("miniapp-app-demo.alpha");
  await alphaForRestart.locator('button[aria-haspopup="menu"]').click();
  await page.getByTestId("miniapp-app-restart-demo.alpha").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "restartMiniApp" && request.body.pluginId === "demo.alpha")))
    .toBe(true);

  // Disabled apps explain themselves and the switch enables them on the local path.
  const disabled = page.getByTestId("miniapp-app-demo.off");
  await expect(disabled.getByTestId("miniapp-app-status-demo.off")).toHaveAttribute("data-status", "disabled");
  await expect(disabled).toContainText("已停用");
  await disabled.getByRole("switch", { name: /^启用/u }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "pluginManagement" && request.body?.action === "enablePlugin" && request.body?.input?.pluginName === "demo.off")))
    .toBe(true);

  // The grid's explicit action keeps the catalogue open.
  const [tab] = await Promise.all([
    page.waitForEvent("popup"), page.getByTestId("miniapp-app-primary-demo.alpha").click(),
  ]);
  await expect(tab).toHaveURL(/\/miniapp\?.*plugin=demo\.alpha&session=A/);
  await tab.close();
  await expect(page.getByTestId("miniapp-grid-layout")).toBeVisible();
  const alphaAgain = page.getByTestId("miniapp-app-demo.alpha");
  await alphaAgain.locator('button[aria-haspopup="menu"]').click();
  await page.getByRole("menuitem", { name: "卸载" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "pluginManagement" && request.body?.action === "uninstallPlugin" && request.body?.input?.pluginName === "demo.alpha")))
    .toBe(true);
});
