import { expect } from "@playwright/test";
import { configureFixture, openApp, test } from "./harness.mjs";

test("extension band renders above the composer and responds to a button", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setExtensionState(
      {
        band: {
          rows: [
            {
              pluginId: "sprint-board",
              title: "Sprint Board",
              tree: {
                type: "Box",
                props: { direction: "row", gap: "s", align: "center" },
                children: [
                  { type: "Tag", props: { label: "sprint", tone: "accent" } },
                  { type: "Text", props: {}, children: ["Count 0"] },
                  {
                    type: "Button",
                    props: {
                      label: "Increment",
                      onPress: { plugin: "sprint-board", handle: 1 },
                    },
                  },
                ],
              },
            },
          ],
        },
        panes: [],
        diagnostics: [],
      },
      {
        band: {
          rows: [
            {
              pluginId: "sprint-board",
              title: "Sprint Board",
              tree: {
                type: "Box",
                props: { direction: "row", gap: "s", align: "center" },
                children: [
                  { type: "Tag", props: { label: "sprint", tone: "accent" } },
                  { type: "Text", props: {}, children: ["Count 1"] },
                  {
                    type: "Button",
                    props: {
                      label: "Increment",
                      onPress: { plugin: "sprint-board", handle: 2 },
                    },
                  },
                ],
              },
            },
          ],
        },
        panes: [],
        diagnostics: [],
      },
    );
  });
  await openApp(page, "#session=A");
  const band = page.getByTestId("extension-above-prompt-band");
  await expect(band).toBeVisible();
  await expect(band.locator('[data-extension-plugin="sprint-board"]')).toContainText("Count 0");
  await band.getByRole("button", { name: "Increment" }).click();
  await expect(band).toContainText("Count 1");
  const press = await page.evaluate(() => window.__fixture.requests.filter((entry) => entry.operation === "extension" && entry.body?.action === "press"));
  expect(press.length).toBeGreaterThan(0);
  expect(press[0].body).toMatchObject({ sessionId: "A", pluginId: "sprint-board", handle: 1 });
});

test("extension side panel shows a pane, switches tabs and closes it", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setExtensionState({
      band: null,
      panes: [
        {
          pluginId: "sprint-board",
          paneId: "board",
          title: "Board",
          tree: { type: "Box", props: { direction: "column", gap: "s" }, children: ["Board content"] },
        },
        {
          pluginId: "sprint-board",
          paneId: "notes",
          title: "Notes",
          tree: { type: "Text", props: {}, children: ["Notes content"] },
        },
      ],
      diagnostics: [],
    });
  });
  await openApp(page, "#session=A");
  const panel = page.getByTestId("extension-side-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Board content");
  await panel.locator('[data-extension-pane-tab="sprint-board:notes"]').click();
  await expect(panel).toContainText("Notes content");
  await panel.getByRole("button", { name: "关闭 Notes" }).click();
  await expect(panel.locator('[data-extension-pane-tab="sprint-board:notes"]')).toHaveCount(0);
  await expect(panel).toContainText("Board content");
  await panel.getByRole("button", { name: "关闭 Board" }).click();
  await expect(panel).toHaveCount(0);
});
