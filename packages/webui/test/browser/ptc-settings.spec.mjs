// The PTC switch in Settings › 个性化, against the built client.
//
// The unit suite can prove `ptcSwitchStateLabel` and the port mapping. It
// cannot prove the part a person relies on: the card renders inside the real
// settings modal, the switch reads the runtime's answer on mount, and a click
// writes `{enabled:true}` and then shows the runtime's committed state rather
// than leaving the optimistic flip on screen. That round trip is the feature,
// so it is driven here through the same user menu path the other settings
// specs use.
//
// The fixture answers the read with `{mode:"native", source:"build"}`: the
// switch must be off and the description must say it is following the default,
// not that the user chose native. The write answers `{mode:"ptc",
// source:"user", explicit:true}` so the test can distinguish the read answer
// from the committed one.

import { expect } from "@playwright/test";

import { configureFixture, openApp, test } from "./harness.mjs";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text()); });
});

function settingsDialog(page) {
  return page.locator('[role="dialog"][aria-label="设置"]');
}

/** Opens settings the way a user does: user menu, then 设置. */
async function openSettings(page) {
  await page.locator('[data-testid="sidebar-user-menu-trigger"]').click();
  await page.locator('[data-testid="user-menu-settings"]').click();
  await expect(settingsDialog(page)).toBeVisible();
}

test("the PTC card reads the default, writes the explicit choice, and shows the committed answer", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setResponse("getPtcSwitch", { mode: "native", source: "build" });
    window.__fixture.setResponse("setPtcSwitch", { mode: "ptc", source: "user", explicit: true });
  });
  await openApp(page, "#session=A");
  await openSettings(page);

  // The PTC card lives on the 个性化 page, not 通用: a test that only opened
  // settings would never mount the component and could not tell "absent"
  // from "on another tab".
  await page.locator('.webui-settings-nav [data-menu-key="custom-instructions"]').click();
  await expect(page.locator(".webui-settings-content-header h2")).toHaveText("个性化");

  await expect(page.locator('[data-testid="ptc-section"]')).toBeVisible();
  const row = page.locator('[data-testid="ptc-switch-row"]');
  await expect(row).toBeVisible();
  // `source:"build"` is the default, so the description must name the default
  // and the current value instead of presenting it as the user's choice.
  await expect(row).toContainText("跟随默认（当前关闭）");

  const toggle = page.locator('[data-testid="ptc-switch"]');
  await expect(toggle).toBeVisible();
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveAttribute("aria-checked", "false");

  await toggle.click();

  // The request is the contract with the runtime; the body is asserted rather
  // than only the operation, because a switch that sent `{enabled:false}`
  // would still pass a "setPtcSwitch was called" check.
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some(
    (request) => request.operation === "setPtcSwitch",
  ))).toBe(true);
  const write = await page.evaluate(() =>
    window.__fixture.requests.find((request) => request.operation === "setPtcSwitch"),
  );
  expect(write.body).toEqual({ enabled: true });

  // The switch settles on the runtime's committed answer, so the assertion
  // fails if the panel only keeps the optimistic state or only re-renders the
  // old `native` read.
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(row).toContainText("已显式开启");
});
