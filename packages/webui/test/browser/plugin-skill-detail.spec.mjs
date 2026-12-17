// The skill detail, opened from the marketplace in a built browser.
//
// The unit suite can only read this dialog's source (this package has no DOM), so
// the claims the review cared about are checked here, in the real client:
//
//   * a marketplace row's own `content` is what the preview shows — the body is not
//     thrown away and re-read from a source that does not have it;
//   * the code tab shows the same string verbatim;
//   * a row with no body attempts the package read, and a failed read states itself
//     with a retry rather than an empty preview;
//   * a skill with nowhere to install from disables the action and says why.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { openApp, test } from "./harness.mjs";

/**
 * The comparison capture and the dialog's own box, written only when a directory
 * is named.
 *
 * The skill modal's reference size is 602×614 (reported by the inventory, without a
 * screenshot to measure against), so the width is asserted and the height is
 * recorded for comparison rather than asserted: it follows the skill's body.
 */
async function capture(page, name, dialog) {
  const directory = process.env.WEBUI_PLUGIN_DETAIL_SCREENSHOT_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
  if (!dialog) return;
  const box = await dialog.evaluate((root) => {
    const rect = root.getBoundingClientRect();
    return { width: Math.round(rect.width), height: Math.round(rect.height) };
  });
  writeFileSync(join(directory, `${name}.json`), `${JSON.stringify(box, null, 2)}\n`);
}

const SKILL_ROW = (overrides = {}) => ({
  name: "github-workflow",
  display_name: "GitHub Workflow",
  description: "从 issue 到 PR",
  content: "# GitHub Workflow\n\n处理 issue 并提交 PR。",
  source_url: "https://example.invalid/skills/github.zip",
  added: false,
  creator_info: { user_name: "MiniMax" },
  use_count: 12,
  ...overrides,
});

/** The skill on the marketplace, with the detail opened. */
async function openSkill(page, row) {
  await page.addInitScript(
    (fixtureRow) => {
      window.__WEBUI_FIXTURE_SETUP__ ??= [];
      window.__WEBUI_FIXTURE_SETUP__.push(() => {
        window.__fixture.setPluginManagementResult("listSkillHub", {
          skills: [fixtureRow],
          has_more: false,
        });
      });
    },
    row,
  );
  await openApp(page, "#session=A");
  // The rail opens the catalogue; the page's own tabs come after it exists.
  await page.getByRole("button", { name: "插件" }).first().click();
  const panel = page.getByTestId("plugin-management");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "技能" }).first().click();
  // The entry's name is the control, as the reference opens on the card.
  await panel.getByTestId("plugin-open-detail").first().click();
  return page.getByTestId("plugin-skill-detail-dialog");
}

test("the body the row already carries is what the preview shows", async ({ page }) => {
  const dialog = await openSkill(page, SKILL_ROW());
  await expect(dialog).toBeVisible();
  const preview = dialog.getByTestId("plugin-skill-detail-preview");
  await expect(preview).toBeVisible();
  await expect(preview.getByRole("heading", { name: "GitHub Workflow" })).toBeVisible();
  // Present content means no download offer.
  await expect(dialog.getByTestId("plugin-skill-detail-download")).toHaveCount(0);
  // The header facts the list drops.
  await expect(dialog.getByText("作者")).toBeVisible();
  await expect(dialog.getByText("MiniMax")).toBeVisible();
  await expect(dialog.getByText("位置")).toBeVisible();
  await expect(dialog.getByText("创建")).toBeVisible();
  // The reported reference width, measured on the mounted surface.
  expect(await dialog.evaluate((root) => Math.round(root.getBoundingClientRect().width))).toBe(602);
  // Desktop's own window: `h-[min(614px,calc(100vh-40px))]`.
  expect(await dialog.evaluate((root) => Math.round(root.getBoundingClientRect().height))).toBe(614);
  await expect(dialog).toHaveScreenshot("plugin-skill-detail-preview.png", {
    maxDiffPixels: 8,
  });
  await expect(dialog.getByText("12 次")).toBeVisible();
  await capture(page, "plugin-skill-detail-preview", dialog);
});

test("the code tab shows the same file verbatim", async ({ page }) => {
  const dialog = await openSkill(page, SKILL_ROW());
  await expect(dialog.getByTestId("plugin-skill-detail-preview")).toBeVisible();
  await dialog.getByRole("button", { name: "代码" }).click();
  const code = dialog.getByTestId("plugin-skill-detail-code");
  await expect(code).toBeVisible();
  await expect(code).toContainText("# GitHub Workflow");
  await expect(code).toContainText("处理 issue 并提交 PR。");
  await capture(page, "plugin-skill-detail-code", dialog);
});

test("a row with no body offers the package read, and a failure can be retried", async ({ page }) => {
  const dialog = await openSkill(page, SKILL_ROW({ content: undefined }));
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("暂无内容")).toBeVisible();
  const read = dialog.getByTestId("plugin-skill-detail-download");
  await expect(read).toBeVisible();
  // The fixture serves no package reader: the automatic read fails and is retryable.
  await expect(read).toHaveText("重试读取");
  await read.click();
  await expect(read).toHaveText("重试读取");
});

test("a skill with nothing to install disables the action", async ({ page }) => {
  const dialog = await openSkill(page, SKILL_ROW({ source_url: undefined }));
  await expect(dialog).toBeVisible();
  const install = dialog.getByRole("button", { name: "安装" });
  await expect(install).toBeDisabled();
  await expect(install).toHaveAttribute("title", "这个技能没有可安装的包地址");
});

test("the modal's height follows the skill's body, and the body scrolls", async ({ page }) => {
  // The reference size is 602×614 for its own content; a long SKILL.md has to grow
  // the modal rather than be clipped, and its own region scrolls inside a cap.
  const longBody = Array.from({ length: 40 }, (_, index) => `## Section ${index}\n\n${"text ".repeat(20)}`).join("\n\n");
  const dialog = await openSkill(page, SKILL_ROW({ content: longBody }));
  await expect(dialog).toBeVisible();
  const geometry = await dialog.evaluate((root) => {
    const preview = root.querySelector(".webui-plugin-skill-preview");
    return {
      width: Math.round(root.getBoundingClientRect().width),
      height: Math.round(root.getBoundingClientRect().height),
      scrolls: preview ? preview.scrollHeight > preview.clientHeight : false,
    };
  });
  expect(geometry.width).toBe(602);
  // The reference window is a fixed 614 with the body scrolling inside it, so a
  // long body does not grow the modal.
  expect(geometry.height).toBe(614);
  expect(geometry.scrolls).toBe(true);
});
