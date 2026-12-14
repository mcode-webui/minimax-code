// The skill detail, opened from the marketplace in a built browser.
//
// The unit suite can only read this dialog's source (this package has no DOM), so
// the claims the review cared about are checked here, in the real client:
//
//   * a marketplace row's own `content` is what the preview shows — the body is not
//     thrown away and re-read from a source that does not have it;
//   * the code tab shows the same string verbatim;
//   * a row with no body offers the package read, and a failed read states itself
//     with a retry rather than an empty preview;
//   * a skill with nowhere to install from disables the action and says why.

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect } from "@playwright/test";

import { openApp, test } from "./harness.mjs";

/** The comparison capture, written only when a directory is named. */
async function capture(page, name) {
  const directory = process.env.WEBUI_PLUGIN_DETAIL_SCREENSHOT_DIR;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), fullPage: true });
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
  await expect(dialog.getByText("12 次")).toBeVisible();
  await capture(page, "plugin-skill-detail-preview");
});

test("the code tab shows the same file verbatim", async ({ page }) => {
  const dialog = await openSkill(page, SKILL_ROW());
  await expect(dialog.getByTestId("plugin-skill-detail-preview")).toBeVisible();
  await dialog.getByRole("button", { name: "代码" }).click();
  const code = dialog.getByTestId("plugin-skill-detail-code");
  await expect(code).toBeVisible();
  await expect(code).toContainText("# GitHub Workflow");
  await expect(code).toContainText("处理 issue 并提交 PR。");
  await capture(page, "plugin-skill-detail-code");
});

test("a row with no body offers the package read, and a failure can be retried", async ({ page }) => {
  const dialog = await openSkill(page, SKILL_ROW({ content: undefined }));
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("暂无内容")).toBeVisible();
  const read = dialog.getByTestId("plugin-skill-detail-download");
  await expect(read).toBeVisible();
  await expect(read).toHaveText("读取 SKILL.md");
  // The fixture serves no package reader, so the failure is stated and retryable.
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
