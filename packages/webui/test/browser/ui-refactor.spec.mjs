// Reusable synthetic browser entry for the fifth UI refactor.
//
// Run against the real built client and the synthetic fixture:
//   pnpm build:webui
//   pnpm exec playwright test packages/webui/test/browser/ui-refactor.spec.mjs
//
// Set UI_REFACTOR_SHOTS to a directory to save the visual artifacts there;
// otherwise they follow Playwright's test output path. Everything here is
// synthetic: eight accounts, Codex OAuth states, several providers sharing a
// model name, a long catalogue and real pointer/keyboard slider gestures.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";

import { configureFixture, openApp, test } from "./harness.mjs";

function seedRichCatalogue() {
  const accounts = [
    { accountRef: "acct-1", displayName: "林小满", status: "ready" },
    { accountRef: "acct-2", displayName: "MiniMax 887", status: "ready" },
    { accountRef: "acct-3", displayName: "陈一", status: "ready" },
    { accountRef: "acct-4", displayName: "Alex", status: "ready" },
    { accountRef: "acct-5", displayName: "阿澄", status: "ready" },
    { accountRef: "acct-6", displayName: "苏可", status: "ready" },
    { accountRef: "acct-7", displayName: "小周", status: "ready" },
    { accountRef: "acct-8", displayName: "Robin", status: "ready" },
  ];
  window.__fixture.setAccounts({ accounts, activeRef: "acct-1" }, { revision: 9 });
  const official = ["M2.7", "M2.5"];
  const pinned = accounts.flatMap((account) =>
    official.map((modelId) => ({
      providerId: "minimax",
      providerName: "MiniMax",
      modelId,
      displayName: `MiniMax ${modelId}`,
      modelSource: { kind: "pinned", accountRef: account.accountRef },
      accountLabel: account.displayName,
      resolvedAccountRef: account.accountRef,
      available: account.status === "ready",
      ...(modelId === "M2.7"
        ? {
            effortOptions: ["default", "low", "medium", "high", "max", "ultra"],
            thinking: { effort: "low" },
            contextWindowOptions: [200_000, 1_000_000],
            contextWindowOptionHints: { "1000000": "higher_usage" },
          }
        : {}),
    })),
  );
  const longProvider = Array.from({ length: 34 }, (_, index) => ({
    providerId: "custom_provider:ollama",
    providerName: "Ollama",
    modelId: index === 0 ? "shared-qwen" : `qwen-long-${index}`,
    displayName: index === 0 ? "共享模型" : `Qwen Long ${index}`,
    modelSource: { kind: "provider-owned" },
  }));
  window.__fixture.setModels([
    {
      providerId: "minimax",
      providerName: "MiniMax",
      modelId: "M2.7",
      displayName: "MiniMax M2.7",
      selected: true,
      effortOptions: ["default", "low", "medium", "high", "max", "ultra"],
      thinking: { effort: "low" },
      contextWindowOptions: [200_000, 1_000_000],
      contextWindowOptionHints: { "1000000": "higher_usage" },
      modelSource: { kind: "follow-active" },
      accountLabel: "林小满",
      resolvedAccountRef: "acct-1",
    },
    {
      providerId: "minimax",
      providerName: "MiniMax",
      modelId: "M2.5",
      displayName: "MiniMax M2.5",
      modelSource: { kind: "follow-active" },
      accountLabel: "林小满",
      resolvedAccountRef: "acct-1",
    },
    ...pinned,
    {
      providerId: "custom_provider:openai-codex",
      providerName: "Codex",
      modelId: "gpt-5.4",
      displayName: "GPT-5.4",
      modelSource: { kind: "provider-owned" },
    },
    {
      providerId: "custom_provider:openai-codex",
      providerName: "Codex",
      modelId: "shared-qwen",
      displayName: "共享模型",
      modelSource: { kind: "provider-owned" },
    },
    ...Array.from({ length: 14 }, (_, index) => ({
      providerId: "custom_provider:openrouter",
      providerName: "OpenRouter",
      modelId: index === 0 ? "minimax-m2-7" : `router-model-${index}`,
      displayName: index === 0 ? "MiniMax M2.7" : `Router Model ${index}`,
      modelSource: { kind: "provider-owned" },
    })),
    {
      providerId: "custom_provider:siliconflow",
      providerName: "硅基流动",
      modelId: "shared-qwen",
      displayName: "共享模型",
      modelSource: { kind: "provider-owned" },
    },
    ...longProvider,
  ]);
}

function createScreenshot(page, testInfo, name) {
  const dir = process.env.UI_REFACTOR_SHOTS;
  const target = dir
    ? path.join(dir, name)
    : testInfo.outputPath(name);
  if (dir) mkdirSync(dir, { recursive: true });
  return page.screenshot({ path: target });
}

test("the account page renders eight accounts and the Codex extra authorization card at desktop and mobile widths", async ({ page }, testInfo) => {
  await configureFixture(page, () => {
    window.__fixture.setAccounts(
      {
        accounts: [
          { accountRef: "acct-1", displayName: "林小满", status: "ready" },
          { accountRef: "acct-2", displayName: "MiniMax 887", status: "ready" },
          { accountRef: "acct-3", displayName: "陈一", status: "ready" },
          { accountRef: "acct-4", displayName: "Alex", status: "reauth" },
          { accountRef: "acct-5", displayName: "阿澄", status: "ready" },
          { accountRef: "acct-6", displayName: "苏可", status: "ready" },
          { accountRef: "acct-7", displayName: "小周", status: "unverified" },
          { accountRef: "acct-8", displayName: "Robin", status: "ready" },
        ],
        activeRef: "acct-1",
      },
      { revision: 7 },
    );
    window.__fixture.setCodexOAuth({ state: "connected", providerId: "openai-codex" });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await openApp(page, "#session=A");
  await page.getByTestId("sidebar-user-menu-trigger").click();
  await page.getByTestId("user-menu-account-login").click();
  const login = page.getByTestId("account-login-page");
  await expect(login).toBeVisible();
  await expect(page.locator('[data-testid="account-directory-row"]')).toHaveCount(8);
  await expect(page.getByTestId("account-codex-card")).toHaveAttribute("data-codex-state", "connected");
  await expect(page.getByTestId("account-codex-status")).toContainText("已连接");
  await expect(page.getByTestId("account-login-hero").locator("img")).toHaveAttribute(
    "src",
    "/assets/img/minimax-octopus-account.png",
  );
  await createScreenshot(page, testInfo, "account-8-light.png");

  await page.getByTestId("account-directory-manage").click();
  const dialog = page.getByTestId("account-manage-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-testid="account-directory-row"]')).toHaveCount(8);
  await expect(dialog).toContainText("需要重新授权");
  await expect(dialog).toContainText("待验证");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(login).toBeVisible();

  await page.getByTestId("account-codex-refresh").click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "refreshModels").length,
  )).toBe(1);
  await page
    .locator('[data-testid="account-directory-row"][data-account-ref="acct-2"] [data-testid="account-directory-switch"]')
    .click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "switchAccount")?.body,
  )).toMatchObject({ accountRef: "acct-2", expectedRevision: 7 });

  await page.setViewportSize({ width: 390, height: 844 });
  await createScreenshot(page, testInfo, "account-8-mobile.png");
  expect(await page.locator('[data-testid="account-login-page"]').evaluate(
    (element) => element.scrollWidth <= element.clientWidth + 1,
  )).toBe(true);
});

test("the dark account page keeps the wave field and eight-account grid readable", async ({ page }, testInfo) => {
  await page.addInitScript(() => window.localStorage.setItem("webui-theme", "dark"));
  await configureFixture(page, () => {
    window.__fixture.setAccounts(
      {
        accounts: [
          { accountRef: "acct-1", displayName: "林小满", status: "ready" },
          { accountRef: "acct-2", displayName: "MiniMax 887", status: "ready" },
          { accountRef: "acct-3", displayName: "陈一", status: "ready" },
          { accountRef: "acct-4", displayName: "Alex", status: "reauth" },
          { accountRef: "acct-5", displayName: "阿澄", status: "ready" },
          { accountRef: "acct-6", displayName: "苏可", status: "ready" },
          { accountRef: "acct-7", displayName: "小周", status: "unverified" },
          { accountRef: "acct-8", displayName: "Robin", status: "ready" },
        ],
        activeRef: "acct-1",
      },
      { revision: 7 },
    );
    window.__fixture.setCodexOAuth({ state: "connected", providerId: "openai-codex" });
  });
  await page.setViewportSize({ width: 1240, height: 760 });
  await openApp(page, "#session=A");
  await page.getByTestId("sidebar-user-menu-trigger").click();
  await page.getByTestId("user-menu-account-login").click();
  await expect(page.getByTestId("account-login-page")).toBeVisible();
  await expect(page.locator('[data-testid="account-directory-row"]')).toHaveCount(8);
  await createScreenshot(page, testInfo, "account-8-dark.png");
});

test("Codex authorization runs on the account page independently of the MiniMax account switch", async ({ page }) => {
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
    window.__fixture.setCodexOAuth({ state: "disconnected", providerId: "openai-codex" });
  });
  await page.context().route("https://auth.example.invalid/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "Synthetic Codex authorization" }),
  );
  await openApp(page, "#session=A");
  await page.getByTestId("sidebar-user-menu-trigger").click();
  await page.getByTestId("user-menu-account-login").click();
  const login = page.getByTestId("account-login-page");
  await expect(login).toBeVisible();
  const card = page.getByTestId("account-codex-card");
  await expect(card).toHaveAttribute("data-codex-state", "disconnected");

  // Device-code method: the user code and link appear, and copying/opening
  // share the same pending state without starting another authorization.
  await page.getByTestId("account-codex-device-code").click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "startCodexOAuthLogin")?.body,
  )).toMatchObject({ method: "device_code" });
  await expect(card).toHaveAttribute("data-codex-state", "pending");
  await expect(page.getByTestId("account-codex-user-code")).toHaveText("CODEX-1234");
  await expect(page.getByTestId("account-codex-open-link")).toHaveAttribute(
    "href",
    "https://auth.example.invalid/codex/device",
  );

  // Switching MiniMax accounts leaves the pending Codex authorization alone.
  await page
    .locator('[data-testid="account-directory-row"][data-account-ref="acct-b"] [data-testid="account-directory-switch"]')
    .click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "switchAccount").length,
  )).toBe(1);
  await expect(card).toHaveAttribute("data-codex-state", "pending");

  await page.getByTestId("account-codex-cancel").click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "cancelCodexOAuthLogin").length,
  )).toBe(1);
  await expect(card).toHaveAttribute("data-codex-state", "disconnected");

  // Browser method opens the authorization link; once connected, refreshing
  // models is the only action on the card.
  const popupPromise = page.waitForEvent("popup");
  await page.getByTestId("account-codex-connect").click();
  const popup = await popupPromise;
  await expect.poll(() => page.evaluate(() => {
    const starts = window.__fixture.requests.filter((request) => request.operation === "startCodexOAuthLogin");
    return starts[starts.length - 1]?.body;
  })).toMatchObject({ method: "browser" });
  await expect(card).toHaveAttribute("data-codex-state", "pending");
  await expect(page.getByTestId("account-codex-open-link")).toHaveAttribute(
    "href",
    "https://auth.example.invalid/codex",
  );
  await popup.close();

  await page.evaluate(() => {
    window.__fixture.setCodexOAuth({ state: "connected", providerId: "openai-codex" });
  });
  await expect(card).toHaveAttribute("data-codex-state", "connected", { timeout: 6_000 });
  await expect(page.getByTestId("account-codex-status")).toContainText("已连接");
  await page.getByTestId("account-codex-refresh").click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "refreshModels").length,
  )).toBe(1);
});

test("rich synthetic fixture: eight accounts, Codex, shared provider names, long list and slider drag", async ({ page }, testInfo) => {
  await configureFixture(page, seedRichCatalogue);
  await openApp(page, "#session=A");
  await expect(page.getByTestId("composer-model-trigger")).toContainText("MiniMax M2.7");
  await page.getByTestId("composer-model-trigger").click();
  const menu = page.locator('[data-webui-model-menu-kind="models"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-testid="model-source-trigger"]')).toContainText("跟随 · 林小满");
  await expect(menu.locator("[data-webui-model-list-row] [data-model-brand]")).toHaveCount(0);
  await expect(menu.locator('[data-webui-model-folder="custom_provider:openai-codex"] [data-model-brand]')).toBeVisible();
  await expect(menu.locator('[data-webui-model-folder="custom_provider:openai-codex"]')).toContainText("2 个模型");
  await expect(menu.locator('[data-webui-model-folder="custom_provider:openrouter"]')).toContainText("14 个模型");
  await expect(menu.locator('[data-webui-model-folder="custom_provider:ollama"]')).toContainText("34 个模型");
  await createScreenshot(page, testInfo, "catalogue-root.png");

  await menu.locator('[data-testid="model-source-trigger"]').click();
  await expect(page.locator('[data-webui-model-source-option="pinned:acct-8"]')).toContainText("Robin");
  await page.locator('[data-webui-model-source-option="pinned:acct-2"]').click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "selectModel")?.body,
  )).toMatchObject({
    providerId: "minimax",
    modelId: "M2.7",
    sessionId: "A",
    modelSource: { kind: "pinned", accountRef: "acct-2" },
  });
  await expect(page.getByTestId("composer-model-trigger")).toHaveAccessibleName(/固定 · MiniMax 887/u);
  await expect(page.getByTestId("composer-model-trigger")).not.toContainText("固定 · MiniMax 887");
  await page.getByTestId("composer-model-trigger").click();
  const reopenedMenu = page.locator('[data-webui-model-menu-kind="models"]');
  await expect(reopenedMenu.locator('[data-testid="model-source-trigger"]')).toContainText("固定 · MiniMax 887");
  await expect(reopenedMenu.locator("[data-webui-model-list-row] [data-model-brand]")).toHaveCount(0);
  await expect(reopenedMenu.locator('[data-webui-model-list-row]')).toHaveCount(2);
  await createScreenshot(page, testInfo, "catalogue-pinned-source.png");

  await reopenedMenu.locator('[data-webui-model-folder="custom_provider:ollama"]').click();
  const folder = page.locator('[data-webui-model-view="provider"]');
  await expect(folder).toContainText("Ollama");
  await expect(folder).toContainText("34 个模型");
  await expect(folder.locator("[data-webui-model-list-row] [data-model-brand]")).toHaveCount(0);
  await expect.poll(() => folder.locator(".webui-model-catalog-scroll").evaluate(
    (element) => element.scrollHeight > element.clientHeight,
  )).toBe(true);
  await createScreenshot(page, testInfo, "catalogue-long-folder.png");
  await page.keyboard.press("Escape");
  await reopenedMenu.locator('[data-webui-model-search="true"]').fill("MiniMax M2.7");
  await expect(reopenedMenu.locator('[data-webui-model-list-group="minimax"]')).toContainText("MiniMax M2.7");
  await expect(reopenedMenu.locator('[data-webui-model-list-group="custom_provider:openrouter"]')).toContainText("MiniMax M2.7");
  await createScreenshot(page, testInfo, "catalogue-global-search.png");
  await page.keyboard.press("Escape");
  await expect(reopenedMenu).toHaveCount(0);

  await page.getByTestId("composer-effort-trigger").click();
  const slider = page.locator("[data-webui-model-effort-slider]");
  await expect(slider).toBeVisible();
  await expect(slider.locator(".webui-model-effort-dot")).toHaveCount(6);
  const rail = slider.locator(".webui-model-effort-rail");
  const box = await rail.boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('[data-webui-model-effort-panel="true"]')).toHaveAttribute("data-ultra", "true");
  await expect(page.locator('[data-webui-model-panel-level="true"]')).toHaveText("Ultra");
  await expect(page.locator(".webui-model-effort-warning")).toHaveCSS("opacity", "1");
  await expect(page.getByTestId("composer-effort-trigger")).toHaveAttribute("data-ultra", "true");
  await createScreenshot(page, testInfo, "effort-ultra.png");

  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-webui-model-effort-panel="true"]')).toHaveAttribute("data-ultra", "false");
  await expect.poll(() => page.locator(".webui-model-effort-ultra-fill").evaluate(
    (element) => getComputedStyle(element).opacity,
  )).toBe("0");
});
