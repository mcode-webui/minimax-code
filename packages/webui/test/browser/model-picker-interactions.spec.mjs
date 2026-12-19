import { expect } from "@playwright/test";

test("a trailing default opens at the first stop without a high-usage warning", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setModels([{
    providerId: "minimax", modelId: "DeepSeek-Flash-1214", selected: true,
    effortOptions: ["low", "medium", "high", "max", "default"],
  }]));
  await openApp(page, "#session=A");
  await expect(effortTrigger(page)).toHaveAttribute("data-ultra", "false");
  await effortTrigger(page).click();
  const slider = page.locator(".webui-model-effort-range");
  await expect(slider).toHaveValue("0");
  await expect(slider).toHaveAttribute("aria-valuetext", /^默认/u);
  await expect(page.locator(".webui-model-effort-warning")).toHaveCount(0);
  await slider.press("End");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.find(
    request => request.operation === "selectModel",
  )?.body.thinking?.effort)).toBe("max");
});
import { configureFixture, openApp, test } from "./harness.mjs";

const modelTrigger = (page) => page.getByTestId("composer-model-trigger");
const effortTrigger = (page) => page.getByTestId("composer-effort-trigger");
const modelMenu = (page) =>
  page.locator('[data-webui-model-menu-kind="models"]');

function setPickerModels() {
  window.__fixture.setModels([
    {
      providerId: "fixture-provider",
      providerName: "Fixture Provider",
      modelId: "fixture-configurable",
      displayName: "Fixture Configurable",
      selected: true,
      effortOptions: ["default", "low", "high"],
      thinking: { effort: "high" },
      contextWindowOptions: [128_000, 1_000_000],
      contextWindowOptionHints: { "1000000": "higher_usage" },
    },
    {
      providerId: "fixture-provider",
      providerName: "Fixture Provider",
      modelId: "fixture-plain",
      displayName: "Fixture Plain",
    },
    {
      providerId: "other-provider",
      providerName: "Other Provider",
      modelId: "other-model",
      displayName: "Other Model",
    },
  ]);
}

test.beforeEach(async ({ page }) => {
  await configureFixture(page, setPickerModels);
});

test("the model entry names the model in use and the effort entry is separate", async ({ page }) => {
  await openApp(page, "#session=A");
  await expect(modelTrigger(page)).toContainText("Fixture Configurable");
  await expect(modelTrigger(page)).not.toContainText("Model");
  await expect(modelTrigger(page)).not.toContainText("高");
  await expect(effortTrigger(page)).toContainText("高");
  await expect(modelTrigger(page)).toHaveAttribute("aria-label", "选择模型：Fixture Configurable");
  await expect(effortTrigger(page)).toHaveAttribute("aria-label", /思考程度/u);
});

test("clicking a model in a provider folder selects it and closes the model popup", async ({ page }) => {
  await openApp(page, "#session=A");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await modelTrigger(page).click();

  const popup = page.getByRole("dialog");
  await expect(popup).toBeVisible();
  await expect(page.locator('[data-webui-model-view="models"]')).toBeVisible();
  await expect(page.locator('[data-webui-model-folder="fixture-provider"]')).toContainText("2 个模型");
  await expect(page.locator('[data-webui-model-folder="other-provider"]')).toContainText("1 个模型");
  await page.locator('[data-webui-model-folder="other-provider"]').click();
  const folder = page.locator('[data-webui-model-view="provider"]');
  await expect(folder).toBeVisible();
  await expect(folder).toContainText("Other Provider");
  await expect(folder).toContainText("1 个模型");

  const modelRow = page.locator('[data-webui-model-list-row="other-provider/other-model/"]');
  await expect(modelRow).toBeVisible();
  const idleBackground = await modelRow.evaluate((element) => getComputedStyle(element).backgroundColor);
  await modelRow.hover();
  await expect.poll(() => modelRow.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe(idleBackground);
  await modelRow.click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  const writes = await page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "selectModel"),
  );
  expect(writes).toHaveLength(1);
  expect(writes[0].body.modelId).toBe("other-model");
  expect(writes[0].body.providerId).toBe("other-provider");
});

test("opening and closing the model popup leaves the trigger where it was", async ({ page }) => {
  await openApp(page, "#session=A");
  const before = await modelTrigger(page).boundingBox();

  await modelTrigger(page).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const opened = await modelTrigger(page).boundingBox();

  await page.mouse.click(8, 8);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const closed = await modelTrigger(page).boundingBox();

  expect(opened?.x).toBe(before?.x);
  expect(opened?.y).toBe(before?.y);
  expect(closed?.x).toBe(before?.x);
  expect(closed?.y).toBe(before?.y);
});

test("shared provider folders use a caption-sized count over the model name", async ({ page }) => {
  await openApp(page, "#session=A");
  await modelTrigger(page).click();
  const folder = page.locator('[data-webui-model-folder="fixture-provider"]');
  await expect(folder).toBeVisible();
  const count = await folder.locator(".webui-model-catalog-folder-end").evaluate((element) => {
    const style = getComputedStyle(element);
    return { fontSize: Number.parseFloat(style.fontSize), color: style.color };
  });
  const name = await folder.locator(".webui-model-catalog-row-name").evaluate((element) => {
    const style = getComputedStyle(element);
    return { fontSize: Number.parseFloat(style.fontSize), color: style.color };
  });
  expect(count.fontSize).toBeLessThan(name.fontSize);
  expect(count.color).not.toBe(name.color);
});

test("the model trigger closes the popup it opened", async ({ page }) => {
  await openApp(page, "#session=A");
  await modelTrigger(page).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await modelTrigger(page).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("the effort slider sets the level, previews the drag and keeps the range motion", async ({ page }) => {
  await openApp(page, "#session=A");
  await effortTrigger(page).click();

  const panel = page.getByRole("dialog");
  await expect(panel).toBeVisible();
  const slider = page.locator("[data-webui-model-effort-slider]");
  await expect(slider).toBeVisible();
  await expect(slider.locator(".webui-model-effort-dot")).toHaveCount(3);
  await expect(page.locator('[data-webui-model-panel-level="true"]')).toHaveText("高");

  const selectorBox = await effortTrigger(page).boundingBox();
  const sendBox = await page.locator('[data-testid="composer-send"]').boundingBox();
  expect(selectorBox).toBeTruthy();
  expect(sendBox).toBeTruthy();
  expect(sendBox.x - (selectorBox.x + selectorBox.width)).toBeLessThan(40);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const rail = slider.locator(".webui-model-effort-rail");
  const box = await rail.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y + box.height / 2, { steps: 8 });
  await page.waitForTimeout(180);
  await expect(page.locator('[data-webui-model-panel-level="true"]')).toHaveText("默认");
  await page.mouse.up();

  await expect(page.locator('[data-webui-model-panel-level="true"]')).toHaveText("默认");
  await expect(effortTrigger(page)).toContainText("默认");
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "selectModel")?.body,
  )).toMatchObject({ providerId: "fixture-provider", modelId: "fixture-configurable" });

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const thumbStyle = await slider.locator(".webui-model-effort-thumb").evaluate((thumb) => {
    const style = getComputedStyle(thumb);
    return {
      scale: style.scale === "none" ? 1 : Number(style.scale),
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
    };
  });
  expect(thumbStyle.scale).toBeGreaterThan(1);
  expect(thumbStyle.transitionProperty).toContain("scale");
  expect(thumbStyle.transitionDuration).toContain("0.12s");

  const ultraFillStyle = await slider.locator(".webui-model-effort-ultra-fill").evaluate((fill) => {
    const style = getComputedStyle(fill);
    return {
      opacity: style.opacity,
      transitionProperty: style.transitionProperty,
      transitionDuration: style.transitionDuration,
    };
  });
  await expect.poll(() => slider.locator(".webui-model-effort-ultra-fill").evaluate((fill) => getComputedStyle(fill).opacity)).toBe("0");
  expect(ultraFillStyle.transitionProperty).toContain("opacity");
  expect(ultraFillStyle.transitionDuration).toBe("0.34s");
});

test("a binary thinking model stays blue and writes its variant", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setModels([{
    providerId: "custom_provider:local",
    providerName: "Local provider",
    modelId: "local-model",
    displayName: "Local Model",
    selected: true,
    variant: "",
  }]));
  await openApp(page, "#session=A");
  await effortTrigger(page).click();

  const slider = page.locator("[data-webui-model-effort-slider]");
  await expect(slider).toBeVisible();
  await expect(slider).toHaveAttribute("data-binary", "true");
  await expect(slider).toHaveAttribute("data-ultra", "false");
  await expect(slider.locator(".webui-model-effort-dot")).toHaveCount(2);

  const rail = slider.locator(".webui-model-effort-rail");
  const box = await rail.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();

  await expect.poll(() => page.evaluate(() => window.__fixture.requests.find(
    (request) => request.operation === "selectModel",
  )?.body)).toMatchObject({
    providerId: "custom_provider:local",
    modelId: "local-model",
    variant: "thinking",
  });
  await expect(page.locator('[data-webui-model-effort-slider]')).toHaveAttribute("data-ultra", "false");
});

test("the real top level enters Ultra with a purple title, warning and fading stars, then restores", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setModels([{
    providerId: "minimax",
    providerName: "MiniMax",
    modelId: "M3.1",
    displayName: "M3.1",
    selected: true,
    effortOptions: ["default", "low", "medium", "high", "ultra"],
    thinking: { effort: "low" },
  }]));
  await openApp(page, "#session=A");
  await effortTrigger(page).click();
  const panel = page.locator('[data-webui-model-effort-panel="true"]');
  await expect(panel).toBeVisible();
  await expect(panel).toHaveAttribute("data-ultra", "false");
  await expect(panel.locator(".webui-model-effort-model")).toHaveCount(1);
  await expect(panel.locator(".webui-model-effort-warning")).toHaveCount(0);
  await expect(panel.locator(".webui-model-effort-sublevel .webui-motion-feedback")).toHaveCount(1);

  // Keyboard use reaches the same real stop through the native range input.
  await panel.locator(".webui-model-effort-range").focus();
  await page.keyboard.press("End");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.find(
    (request) => request.operation === "selectModel",
  )?.body.thinking?.effort)).toBe("ultra");
  await expect(panel).toHaveAttribute("data-ultra", "true");
  await expect(page.locator('[data-webui-model-panel-level="true"]')).toHaveText("Ultra");
  await expect(panel.locator(".webui-model-effort-warning")).toHaveCount(1);
  await expect(panel.locator(".webui-model-effort-warning")).toHaveText("使用额度消耗更快");
  await expect(panel.locator(".webui-model-effort-model")).toHaveCount(0);
  await expect(panel.locator(".webui-model-effort-model, .webui-model-effort-warning")).toHaveCount(1);
  await expect(page.locator(".webui-model-effort-warning")).toHaveCSS("opacity", "1");
  await expect(page.locator(".webui-model-effort-ultra-fill")).toHaveCSS("opacity", "1");
  await expect(effortTrigger(page)).toHaveAttribute("data-ultra", "true");
  await expect.poll(() => page.locator('[data-webui-model-panel-level="true"]').evaluate(
    (element) => getComputedStyle(element).color,
  )).not.toBe("rgb(24, 29, 41)");
  await expect(page.locator(".webui-model-effort-star")).toHaveCount(19);
  await page.keyboard.press("Escape");
  await expect(effortTrigger(page)).toHaveAttribute("aria-expanded", "false");
  await expect(effortTrigger(page)).toHaveText("Ultra");
  await page.mouse.move(0, 0);
  await expect(effortTrigger(page)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await effortTrigger(page).click();
  await panel.locator(".webui-model-effort-range").focus();
  await expect(panel.locator(".webui-model-effort-dot").first()).toHaveCSS("opacity", "0");
  await expect(panel.locator(".webui-model-effort-thumb")).toHaveCSS("width", "38px");
  const railHeights = await panel.evaluate((el) =>
    [".webui-model-effort-track", ".webui-model-effort-fill"].map(
      (selector) => el.querySelector(selector).getBoundingClientRect().height,
    ));
  expect(railHeights).toEqual([34, 34]);

  await page.keyboard.press("Home");
  await expect(panel).toHaveAttribute("data-ultra", "false");
  await expect(page.locator('[data-webui-model-panel-level="true"]')).toHaveText("默认");
  await expect(panel.locator(".webui-model-effort-model")).toHaveCount(1);
  await expect(panel.locator(".webui-model-effort-warning")).toHaveCount(0);
  await expect(panel.locator(".webui-model-effort-model, .webui-model-effort-warning")).toHaveCount(1);
  await expect.poll(() => page.locator(".webui-model-effort-ultra-fill").evaluate(
    (element) => getComputedStyle(element).opacity,
  )).toBe("0");
  await expect(effortTrigger(page)).toHaveAttribute("data-ultra", "false");
});

test("a model without thinking disables the effort entry", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setModels([{
    providerId: "fixture-provider",
    providerName: "Fixture Provider",
    modelId: "plain",
    displayName: "Plain",
    selected: true,
  }]));
  await openApp(page, "#session=A");
  await expect(effortTrigger(page)).toBeDisabled();
  await expect(effortTrigger(page)).toHaveAttribute("aria-label", "思考程度：无思考");
  await expect(effortTrigger(page)).toHaveAttribute("data-ultra", "false");
});

test("a home-page model and thinking level travel with the first create request without touching the global default", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setModels([{
    providerId: "minimax",
    providerName: "MiniMax",
    modelId: "M3.1",
    displayName: "M3.1",
    selected: true,
    effortOptions: ["default", "low", "medium", "high", "max"],
    thinking: { effort: "high" },
  }]));
  await openApp(page, "#");
  await expect(modelTrigger(page)).toContainText("M3.1");
  await effortTrigger(page).click();
  const rail = page.locator("[data-webui-model-effort-slider] .webui-model-effort-rail");
  const railBox = await rail.boundingBox();
  expect(railBox).toBeTruthy();
  await page.mouse.move(railBox.x + railBox.width * 0.7, railBox.y + railBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(railBox.x + railBox.width - 2, railBox.y + railBox.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-webui-model-effort-panel="true"]')).toHaveAttribute("data-ultra", "true");
  await expect(page.locator('[data-webui-model-panel-level="true"]')).toHaveText("最高");
  await page.keyboard.press("Escape");
  await expect(effortTrigger(page)).toHaveAttribute("aria-expanded", "false");
  await expect(effortTrigger(page)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

  expect(await page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "selectModel").length,
  )).toBe(0);

  await page.getByRole("textbox", { name: "Message" }).fill("hello from a new session");
  await page.locator('[data-testid="composer-send"]').click();

  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some(
    (request) => request.operation === "sendMessage",
  ))).toBe(true);
  const requests = await page.evaluate(() => window.__fixture.requests);
  const createRequest = requests.find((request) => request.operation === "createSession");
  expect(createRequest?.body).toMatchObject({
    model: {
      providerId: "minimax",
      modelId: "M3.1",
      thinking: { effort: "max" },
      modelSource: { kind: "follow-active" },
    },
  });
  const createIndex = requests.findIndex((request) => request.operation === "createSession");
  const sendIndex = requests.findIndex((request) => request.operation === "sendMessage");
  expect(sendIndex).toBeGreaterThan(createIndex);
  expect(await page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "selectModel").length,
  )).toBe(0);
});

test("the picker separates follow-active, pinned accounts and local providers, and an avatar switch keeps pinned B", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setAccounts(
      {
        accounts: [
          { accountRef: "acct-a", displayName: "账号 A", status: "ready" },
          { accountRef: "acct-b", displayName: "账号 B", status: "ready" },
        ],
        activeRef: "acct-a",
      },
      { revision: 3 },
    );
    window.__fixture.setUsageQuotaResult(
      { signedIn: true, hasTokenPlan: true, tokenPlanTier: "Build" },
      "acct-b",
    );
    window.__fixture.setModels([
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        selected: true,
        modelSource: { kind: "follow-active" },
        accountLabel: "账号 A",
        resolvedAccountRef: "acct-a",
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        modelSource: { kind: "pinned", accountRef: "acct-a" },
        accountLabel: "账号 A",
        resolvedAccountRef: "acct-a",
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        modelSource: { kind: "pinned", accountRef: "acct-b" },
        accountLabel: "账号 B",
        resolvedAccountRef: "acct-b",
      },
      {
        providerId: "minimax_api",
        providerName: "自有 API Key",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        modelSource: { kind: "provider-owned" },
      },
    ]);
  });
  await openApp(page, "#session=A");
  await expect(modelTrigger(page)).toContainText("同名模型");
  await expect(modelTrigger(page)).toHaveAccessibleName(/跟随 · 账号 A/u);
  await modelTrigger(page).click();
  const menu = modelMenu(page);
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-webui-model-candidate-note="true"]')).toContainText("仅按登录状态列出");
  await expect(menu.locator('[data-testid="model-source-trigger"]')).toContainText("跟随 · 账号 A");
  await expect(menu.locator('[data-webui-model-folder="minimax_api"]')).toContainText("1 个模型");
  await expect(menu.locator('[data-webui-model-list-row]')).toHaveCount(1);

  await menu.locator('[data-testid="model-source-trigger"]').click();
  await expect(page.locator('[data-webui-model-view="source"]')).toBeVisible();
  await expect(page.locator('[data-webui-model-source-option="follow-active"]')).toBeVisible();
  await expect(page.locator('[data-webui-model-source-option="pinned:acct-a"]')).toBeVisible();
  await expect(page.locator('[data-webui-model-source-option="pinned:acct-b"]')).toBeVisible();
  await page.locator('[data-webui-model-source-option="pinned:acct-b"]').click();

  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((r) => r.operation === "selectModel")?.body,
  )).toMatchObject({
    providerId: "minimax",
    modelId: "X",
    sessionId: "A",
    modelSource: { kind: "pinned", accountRef: "acct-b" },
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(modelTrigger(page)).toContainText("同名模型");
  await expect(modelTrigger(page)).toHaveAccessibleName(/固定 · 账号 B/u);
  await expect(modelTrigger(page)).not.toContainText("固定 · 账号 B");
  await expect(modelTrigger(page).locator(".webui-model-trigger-avatar")).toBeVisible();
  await expect(page.locator('[data-testid="sidebar-user-menu-trigger"]')).toContainText("账号 A");
  expect(await page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "switchAccount").length,
  )).toBe(0);
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.some(
      (request) => request.operation === "getUsageQuota" && request.body?.accountRef === "acct-b",
    ),
  )).toBe(true);

  await modelTrigger(page).click();
  const reopenedMenu = modelMenu(page);
  await expect(reopenedMenu.locator('[data-testid="model-source-trigger"]')).toContainText("固定 · 账号 B");
  await expect(reopenedMenu.locator('[data-webui-model-list-row]')).toHaveAttribute("aria-pressed", "true");
  await expect(reopenedMenu.locator('[data-webui-model-list-row]')).toHaveAttribute("data-webui-model-source", "pinned");
  await reopenedMenu.locator('[data-testid="model-source-trigger"]').click();
  await page.locator('[data-webui-model-source-option="follow-active"]').click();
  await expect.poll(() => page.evaluate(() => {
    const writes = window.__fixture.requests.filter((r) => r.operation === "selectModel");
    return writes[writes.length - 1]?.body;
  })).toMatchObject({
    providerId: "minimax",
    modelId: "X",
    sessionId: "A",
    modelSource: { kind: "follow-active" },
    expectedAccountRevision: 3,
  });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(modelTrigger(page)).toHaveAccessibleName(/跟随 · 账号 A/u);

  await page.locator('[data-testid="sidebar-user-menu-trigger"]').click();
  await page.locator(
    '[data-testid="user-menu-account-switch"][data-account-ref="acct-b"]',
  ).click();
  await expect(page.locator('[data-testid="sidebar-user-menu-trigger"]')).toContainText("账号 B");
  await expect(modelTrigger(page)).toHaveAccessibleName(/跟随 · 账号 B/u);
  expect(await page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "switchAccount"),
  )).toMatchObject([{ body: { accountRef: "acct-b", expectedRevision: 3 } }]);
});

test("a source click commits the same MiniMax model with thinking, context and input preserved, and reopen plus submit keep that account", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setAccounts(
      {
        accounts: [
          { accountRef: "acct-a", displayName: "账号 A", status: "ready" },
          { accountRef: "acct-b", displayName: "账号 B", status: "ready" },
        ],
        activeRef: "acct-a",
      },
      { revision: 5 },
    );
    window.__fixture.setModels([
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        selected: true,
        modelSource: { kind: "follow-active" },
        accountLabel: "账号 A",
        resolvedAccountRef: "acct-a",
        effortOptions: ["default", "low", "high"],
        thinking: { effort: "high" },
        contextWindowOptions: [200_000, 1_000_000],
        contextLimit: 1_000_000,
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        modelSource: { kind: "pinned", accountRef: "acct-b" },
        accountLabel: "账号 B",
        resolvedAccountRef: "acct-b",
        effortOptions: ["default", "low", "high"],
        thinking: { effort: "low" },
        contextWindowOptions: [200_000, 1_000_000],
        contextLimit: 200_000,
      },
    ]);
  });
  await openApp(page, "#session=A");
  await expect(modelTrigger(page)).toHaveAccessibleName(/跟随 · 账号 A/u);
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("keep my draft across the source switch");

  await modelTrigger(page).click();
  const menu = modelMenu(page);
  await menu.locator('[data-testid="model-source-trigger"]').click();
  await page.locator('[data-webui-model-source-option="pinned:acct-b"]').click();

  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "selectModel")?.body,
  )).toMatchObject({
    providerId: "minimax",
    modelId: "X",
    variant: "",
    sessionId: "A",
    modelSource: { kind: "pinned", accountRef: "acct-b" },
    thinking: { effort: "high" },
    contextLimit: 1_000_000,
  });
  await expect(input).toHaveValue("keep my draft across the source switch");
  await expect(modelTrigger(page)).toHaveAccessibleName(/固定 · 账号 B/u);

  await modelTrigger(page).click();
  const reopened = modelMenu(page);
  await expect(reopened.locator('[data-testid="model-source-trigger"]')).toContainText("固定 · 账号 B");
  await expect(reopened.locator('[data-webui-model-list-row]')).toHaveAttribute(
    "data-webui-model-source",
    "pinned",
  );
  await expect(reopened.locator('[data-webui-model-list-row]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.locator('[data-testid="composer-send"]').click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "sendMessage")?.body,
  )).toMatchObject({
    model: {
      providerId: "minimax",
      modelId: "X",
      modelSource: { kind: "pinned", accountRef: "acct-b" },
    },
  });
});

test("a source with no available same model/variant never silently switches; it asks the user to choose a model", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setAccounts(
      {
        accounts: [
          { accountRef: "acct-a", displayName: "账号 A", status: "ready" },
          { accountRef: "acct-b", displayName: "账号 B", status: "ready" },
        ],
        activeRef: "acct-a",
      },
      { revision: 3 },
    );
    window.__fixture.setModels([
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        selected: true,
        modelSource: { kind: "follow-active" },
        accountLabel: "账号 A",
        resolvedAccountRef: "acct-a",
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "thinking",
        modelSource: { kind: "pinned", accountRef: "acct-b" },
        accountLabel: "账号 B",
        resolvedAccountRef: "acct-b",
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "Y",
        displayName: "仅账号 B 模型",
        variant: "",
        modelSource: { kind: "pinned", accountRef: "acct-b" },
        accountLabel: "账号 B",
        resolvedAccountRef: "acct-b",
      },
    ]);
  });
  await openApp(page, "#session=A");
  await expect(modelTrigger(page)).toHaveAccessibleName(/跟随 · 账号 A/u);

  await modelTrigger(page).click();
  const menu = modelMenu(page);
  await menu.locator('[data-testid="model-source-trigger"]').click();
  await page.locator('[data-webui-model-source-option="pinned:acct-b"]').click();

  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator('[data-webui-model-source-notice="true"]')).toContainText("请选择模型");
  await expect(menu.locator('[data-testid="model-source-trigger"]')).toHaveAttribute(
    "data-webui-model-source-pending",
    "true",
  );
  await expect(menu.locator('[data-testid="model-source-trigger"]')).not.toContainText("固定 · 账号 B");
  expect(await page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "selectModel").length,
  )).toBe(0);
  await expect(modelTrigger(page)).toHaveAccessibleName(/跟随 · 账号 A/u);
  await expect(menu.locator('[data-webui-model-list-row]')).toHaveCount(2);

  // The user explicitly chooses a model from the target source; only now does
  // the session write the new source.
  await menu.getByRole("button", { name: /仅账号 B 模型/ }).click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "selectModel")?.body,
  )).toMatchObject({
    providerId: "minimax",
    modelId: "Y",
    variant: "",
    sessionId: "A",
    modelSource: { kind: "pinned", accountRef: "acct-b" },
  });
  await expect(modelTrigger(page)).toHaveAccessibleName(/固定 · 账号 B/u);
});

test("clicking a MiniMax source while using a provider-owned model asks for a model instead of silently replacing the provider", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setAccounts(
      {
        accounts: [
          { accountRef: "acct-a", displayName: "账号 A", status: "ready" },
          { accountRef: "acct-b", displayName: "账号 B", status: "ready" },
        ],
        activeRef: "acct-a",
      },
      { revision: 3 },
    );
    window.__fixture.setModels([
      {
        providerId: "custom_provider:codex",
        providerName: "Codex",
        modelId: "codex-model",
        displayName: "Codex Model",
        modelSource: { kind: "provider-owned" },
        selected: true,
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "X",
        displayName: "同名模型",
        variant: "",
        modelSource: { kind: "follow-active" },
        accountLabel: "账号 A",
        resolvedAccountRef: "acct-a",
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "Y",
        displayName: "账号 B 模型",
        variant: "",
        modelSource: { kind: "pinned", accountRef: "acct-b" },
        accountLabel: "账号 B",
        resolvedAccountRef: "acct-b",
      },
    ]);
  });
  await openApp(page, "#session=A");
  await expect(modelTrigger(page)).toContainText("Codex Model");
  await modelTrigger(page).click();
  const menu = modelMenu(page);
  await expect(menu.locator('[data-testid="model-source-trigger"]')).toHaveAttribute(
    "data-webui-model-source-pending",
    "true",
  );
  await menu.locator('[data-testid="model-source-trigger"]').click();
  await page.locator('[data-webui-model-source-option="pinned:acct-b"]').click();

  await expect(page.locator('[data-webui-model-source-notice="true"]')).toContainText("请选择模型");
  expect(await page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "selectModel").length,
  )).toBe(0);
  await expect(modelTrigger(page)).toContainText("Codex Model");
  await expect(menu.locator('[data-webui-model-source-pending="true"]')).toBeVisible();

  await menu.getByRole("button", { name: /账号 B 模型/ }).click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "selectModel")?.body,
  )).toMatchObject({
    providerId: "minimax",
    modelId: "Y",
    modelSource: { kind: "pinned", accountRef: "acct-b" },
  });
  await expect(modelTrigger(page)).toHaveAccessibleName(/固定 · 账号 B/u);
});

test("shared providers group by real providerId, count models, enter scrollable folders and search same names globally", async ({ page }) => {
  await configureFixture(page, () => {
    const acmeModels = Array.from({ length: 26 }, (_, index) => ({
      providerId: "custom_provider:acme",
      providerName: "Acme",
      modelId: index === 0 ? "shared-model" : `acme-model-${index}`,
      displayName: index === 0 ? "Shared Model" : `Acme Model ${index}`,
      modelSource: { kind: "provider-owned" },
    }));
    window.__fixture.setModels([
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "shared-model",
        displayName: "Shared Model",
        selected: true,
        modelSource: { kind: "follow-active" },
      },
      {
        providerId: "custom_provider:openai-codex",
        providerName: "Codex",
        modelId: "shared-model",
        displayName: "Shared Model",
        modelSource: { kind: "provider-owned" },
      },
      {
        providerId: "custom_provider:openai-codex",
        providerName: "Codex",
        modelId: "codex-2",
        displayName: "Codex Two",
        modelSource: { kind: "provider-owned" },
      },
      ...acmeModels,
    ]);
  });
  await openApp(page, "#session=A");
  await modelTrigger(page).click();
  const menu = modelMenu(page);
  await expect(menu.locator('[data-webui-model-folder="custom_provider:openai-codex"]')).toContainText("2 个模型");
  await expect(menu.locator('[data-webui-model-folder="custom_provider:acme"]')).toContainText("26 个模型");

  await menu.locator('[data-webui-model-folder="custom_provider:acme"]').click();
  const folder = page.locator('[data-webui-model-view="provider"]');
  await expect(folder).toContainText("Acme");
  await expect(folder).toContainText("26 个模型");
  await expect(folder.locator('[data-webui-model-back="true"]')).toBeVisible();
  await expect.poll(() => folder.locator(".webui-model-catalog-scroll").evaluate(
    (element) => element.scrollHeight > element.clientHeight,
  )).toBe(true);
  await folder.locator('[data-webui-model-search="true"]').fill("acme-model-25");
  await expect(folder.locator('[data-webui-model-list-row]')).toHaveCount(1);
  await expect(folder.locator('[data-webui-model-list-row]')).toContainText("Acme Model 25");

  await page.keyboard.press("Escape");
  await expect(menu).toBeVisible();
  await menu.locator('[data-webui-model-search="true"]').fill("shared-model");
  await expect(menu.locator('[data-webui-model-list-group="minimax"]')).toContainText("Shared Model");
  await expect(menu.locator('[data-webui-model-list-group="custom_provider:openai-codex"]')).toContainText("Shared Model");
  await expect(menu.locator('[data-webui-model-list-group="custom_provider:acme"]')).toContainText("Shared Model");
  await menu.locator('[data-webui-model-list-group="custom_provider:openai-codex"] [data-webui-model-list-row]').click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "selectModel")?.body,
  )).toMatchObject({
    providerId: "custom_provider:openai-codex",
    modelId: "shared-model",
    modelSource: { kind: "provider-owned" },
  });
  await expect(modelTrigger(page)).toContainText("Shared Model");
  await expect(modelTrigger(page)).toHaveAccessibleName(/Codex/u);
});

test("context window options keep their usage hints", async ({ page }) => {
  await openApp(page, "#session=A");
  await modelTrigger(page).click();
  const menu = modelMenu(page);
  await expect(menu.locator('[data-webui-model-catalog-context="true"]')).toContainText("上下文窗口");
  await expect(menu.locator('[data-webui-model-context-option="1000000"]')).toContainText("1M");
  await expect(menu.locator('[data-webui-model-context-option="1000000"]')).toContainText("较高用量");
  await expect(menu.locator('[data-webui-model-context-option="128000"]')).not.toContainText("较高用量");
});

test("a narrow viewport keeps both entries and the model popup inside the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, "#session=A");
  await expect(modelTrigger(page)).toBeVisible();
  await expect(effortTrigger(page)).toBeVisible();
  await modelTrigger(page).click();
  const popup = page.getByRole("dialog");
  await expect(popup).toBeVisible();
  const box = await popup.boundingBox();
  expect(box).toBeTruthy();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  expect(box.y).toBeGreaterThanOrEqual(0);
});
