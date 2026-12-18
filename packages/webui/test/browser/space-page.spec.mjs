import { expect } from "@playwright/test";
import { configureFixture, openApp, test } from "./harness.mjs";

const NOTES = {
  nodeId: "file-notes",
  path: "/notes.txt",
  name: "notes.txt",
  type: "file",
  sizeBytes: 11,
  mimeType: "text/plain",
  updatedAt: 1_700_000_000_100,
  readonly: false,
  favorited: false,
};

const FOLDER = {
  nodeId: "folder-docs",
  path: "/Docs/",
  name: "Docs",
  type: "folder",
  updatedAt: 1_700_000_000_200,
  readonly: false,
  favorited: false,
};

const REPORT = {
  nodeId: "file-report",
  path: "/Docs/report.txt",
  name: "report.txt",
  type: "file",
  sizeBytes: 5,
  mimeType: "text/plain",
  updatedAt: 1_700_000_000_300,
  readonly: false,
  favorited: false,
};

const QUOTA = {
  usedBytes: 1000,
  quotaBytes: 2000,
  availableBytes: 1000,
  maxFileBytes: 20 * 1024 * 1024,
};

async function openSpace(page) {
  await openApp(page, "#session=A");
  await page.locator('[data-webui-nav-item="资料空间"]').click();
  await expect(page.getByTestId("space-page")).toBeVisible();
  await expect(page.locator('[data-webui-space-list]')).toBeVisible();
}

test("资料空间 lists files and folders, previews, navigates and writes", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSpaceState({
      folders: {
        "/": [
          {
            nodeId: "folder-docs",
            path: "/Docs/",
            name: "Docs",
            type: "folder",
            updatedAt: 1_700_000_000_200,
            readonly: false,
            favorited: false,
          },
          {
            nodeId: "file-notes",
            path: "/notes.txt",
            name: "notes.txt",
            type: "file",
            sizeBytes: 11,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_100,
            readonly: false,
            favorited: false,
          },
          {
            nodeId: "file-image",
            path: "/photo.png",
            name: "photo.png",
            type: "file",
            sizeBytes: 4,
            mimeType: "image/png",
            updatedAt: 1_700_000_000_050,
            readonly: false,
            favorited: false,
          },
        ],
        "/Docs/": [
          {
            nodeId: "file-report",
            path: "/Docs/report.txt",
            name: "report.txt",
            type: "file",
            sizeBytes: 5,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_300,
            readonly: false,
            favorited: false,
          },
        ],
      },
      quota: {
        usedBytes: 1000,
        quotaBytes: 2000,
        availableBytes: 1000,
        maxFileBytes: 20 * 1024 * 1024,
      },
      contents: {
        "file-notes": "hello space",
        "file-report": "report",
        "file-image": [137, 80, 78, 71],
      },
    });
  });

  await openSpace(page);
  await expect(page.locator('[data-webui-space-quota]')).toContainText("1000 B / 2.0 KB");
  await expect(page.locator('[data-webui-space-item="folder-docs"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toBeVisible();

  const downloadHref = await page
    .locator('[data-webui-space-download="file-notes"]')
    .getAttribute("href");
  expect(downloadHref).toContain("/space-content");
  expect(downloadHref).toContain("nodeId=file-notes");
  expect(downloadHref).toContain("download=notes.txt");
  expect(downloadHref).toContain("token=synthetic-token");

  // Preview reads the bounded text range through the content route.
  await page.locator('[data-webui-space-open="file-notes"]').click();
  const previewDialog = page.locator('[data-testid="webui-space-preview-dialog"]');
  await expect(previewDialog).toBeVisible();
  await expect(previewDialog.locator('[data-webui-space-preview-text]')).toHaveText("hello space");
  await previewDialog.getByRole("button", { name: "关闭文件预览" }).click();
  await expect(previewDialog).toHaveCount(0);

  // Image preview exists as an authenticated content URL.
  await page.locator('[data-webui-space-open="file-image"]').click();
  await expect(page.locator('[data-webui-space-preview-image]')).toBeVisible();
  await page
    .locator('[data-testid="webui-space-preview-dialog"]')
    .getByRole("button", { name: "关闭文件预览" })
    .click();

  // Folder navigation and breadcrumb back to root.
  await page.locator('[data-webui-space-open="folder-docs"]').click();
  await expect(page.locator('[data-webui-space-crumb="/Docs/"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator('[data-webui-space-item="file-report"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toHaveCount(0);
  await page.locator('[data-webui-space-crumb="/"]').click();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();

  // Favorite and the favorites view.
  await page.locator('[data-webui-space-favorite="file-notes"]').click();
  await expect(page.locator('[data-webui-space-favorite="file-notes"]')).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "favorite").at(-1)?.body)).toEqual({
    action: "favorite",
    nodeId: "file-notes",
    favorited: true,
  });
  await page.locator('[data-webui-space-favorites-filter]').click();
  await expect(page.locator('[data-webui-space-mode="favorites"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toHaveCount(0);
  await page.locator('[data-webui-space-favorites-filter]').click();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toBeVisible();

  // New folder writes through the space operation.
  await page.locator('[data-webui-space-new-folder]').click();
  const nameDialog = page.getByTestId("webui-space-name-dialog");
  await expect(nameDialog).toBeVisible();
  await nameDialog.locator('[data-webui-space-name-input]').fill("New");
  await nameDialog.locator('[data-webui-space-name-submit]').click();
  await expect(nameDialog).toHaveCount(0);
  await expect(page.getByText("New", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "mkdir").at(-1)?.body)).toEqual({
    action: "mkdir",
    spacePath: "/New",
  });

  // Rename writes and updates the list.
  await page.locator('[data-webui-space-rename="file-notes"]').click();
  const renameDialog = page.getByTestId("webui-space-name-dialog");
  await renameDialog.locator('[data-webui-space-name-input]').fill("renamed.txt");
  await renameDialog.locator('[data-webui-space-name-submit]').click();
  await expect(renameDialog).toHaveCount(0);
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toContainText("renamed.txt");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "rename").at(-1)?.body)).toEqual({
    action: "rename",
    nodeId: "file-notes",
    newName: "renamed.txt",
  });

  // Delete preview then confirmation; the row disappears after confirmation.
  await page.locator('[data-webui-space-delete="file-notes"]').click();
  const deleteDialog = page.getByTestId("webui-space-delete-dialog");
  await expect(deleteDialog).toBeVisible();
  await expect(deleteDialog.locator('[data-webui-space-delete-impact]')).toContainText("将删除 1 个文件");
  await deleteDialog.locator('[data-webui-space-delete-confirm]').click();
  await expect(deleteDialog).toHaveCount(0);
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toHaveCount(0);
  await expect(page.locator("[data-webui-toast-host] [data-webui-toast]")).toContainText("已删除。");
  await expect.poll(() => page.evaluate(() => {
    const body = window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "deleteConfirm").at(-1)?.body;
    return {
      action: body?.action,
      nodeId: body?.nodeId,
      hasToken: typeof body?.confirmToken === "string" && body.confirmToken.length > 0,
    };
  })).toEqual({ action: "deleteConfirm", nodeId: "file-notes", hasToken: true });

  // Search.
  const search = page.locator('[data-webui-space-search-input]');
  await search.fill("report");
  await search.press("Enter");
  await expect(page.locator('[data-webui-space-mode="search"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-report"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toHaveCount(0);
  await page.locator('[data-webui-space-search-clear]').click();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toBeVisible();
});

test("资料空间 uploads through the visible entry, handles conflicts and previews the upload", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSpaceState({
      folders: {
        "/": [
          {
            nodeId: "file-existing",
            path: "/report.txt",
            name: "report.txt",
            type: "file",
            sizeBytes: 4,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_500,
            readonly: false,
            favorited: false,
          },
        ],
      },
      contents: { "file-existing": "seed" },
    });
  });

  await openSpace(page);
  const input = page.locator('[data-webui-space-upload-input]');

  // A new file uploads and appears in the list.
  await input.setInputFiles({
    name: "fresh.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("fresh content"),
  });
  await expect(page.locator('[data-webui-space-uploads]')).toBeVisible();
  await expect(page.locator('[data-webui-space-upload-status="done"]')).toHaveText("已上传");
  const fresh = page.locator('[data-webui-space-item]', { hasText: "fresh.txt" });
  await expect(fresh).toBeVisible();

  // The uploaded bytes are previewable through the same content route.
  await fresh.locator('[data-webui-space-open]').click();
  const preview = page.locator('[data-testid="webui-space-preview-dialog"]');
  await expect(preview.locator('[data-webui-space-preview-text]')).toHaveText("fresh content");
  await preview.getByRole("button", { name: "关闭文件预览" }).click();

  // A same-name upload reports the conflict and offers "keep both".
  await input.setInputFiles({
    name: "report.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("conflict content"),
  });
  await expect(page.locator('[data-webui-space-upload-row]').last()).toContainText("同名文件或文件夹已存在");
  await page.locator('[data-webui-space-upload-rename]').click();
  await expect(page.locator('[data-webui-space-upload-row]').last().locator('[data-webui-space-upload-status]')).toHaveText("已上传");
  await expect(page.locator('[data-webui-space-item]', { hasText: "report (1).txt" })).toBeVisible();

  // Empty files are rejected before any request; the panel explains why.
  await input.setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.from("") });
  await expect(page.locator('[data-webui-space-upload-row]').last()).toContainText("文件为空，无法上传");
});

test("资料空间 explains sign-in and permission errors and retries", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSpaceState({
      folders: {
        "/": [
          {
            nodeId: "file-notes",
            path: "/notes.txt",
            name: "notes.txt",
            type: "file",
            sizeBytes: 11,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_100,
            readonly: false,
            favorited: false,
          },
        ],
      },
      contents: { "file-notes": "hello" },
    });
    window.__fixture.refuseOperation("space", "UNAUTHORIZED", "Not signed in to MiniMax Code.");
  });

  await openSpace(page);
  const error = page.locator('[data-webui-space-error="UNAUTHORIZED"]');
  await expect(error).toBeVisible();
  await expect(error).toContainText("未登录 MiniMax Code，请先登录后重试。");

  await page.evaluate(() => {
    window.__fixture.allowOperation("space");
    window.__fixture.refuseOperation("space", "FORBIDDEN", "Forbidden");
  });
  await page.locator('[data-webui-space-retry]').click();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toHaveCount(0);

  // The initial retry was refused as FORBIDDEN; allow the read and retry again.
  await expect(page.locator('[data-webui-space-error="FORBIDDEN"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-error="FORBIDDEN"]')).toContainText("当前账号没有权限执行这个操作。");
  await page.evaluate(() => window.__fixture.allowOperation("space"));
  await page.locator('[data-webui-space-retry]').click();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();

  // A write denied by the host stays next to the form.
  await page.evaluate(() => window.__fixture.refuseOperation("space", "FORBIDDEN", "Forbidden"));
  await page.locator('[data-webui-space-new-folder]').click();
  const dialog = page.getByTestId("webui-space-name-dialog");
  await dialog.locator('[data-webui-space-name-input]').fill("Denied");
  await dialog.locator('[data-webui-space-name-submit]').click();
  await expect(dialog).toContainText("当前账号没有权限执行这个操作。");
  await dialog.locator('[data-webui-space-name-cancel]').click();
});
