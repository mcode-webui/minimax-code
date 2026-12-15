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
  const press = await page.evaluate(() =>
    window.__fixture.requests.filter(
      (entry) => entry.operation === "extension" && entry.body?.action === "press",
    ),
  );
  expect(press.length).toBeGreaterThan(0);
  expect(press[0].body).toMatchObject({
    sessionId: "A",
    pluginId: "sprint-board",
    handle: 1,
    gesture: "press",
  });
});

test("extension panes open as workspace panel tabs, switch, and close back to the host", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setExtensionState({
      band: null,
      panes: [
        {
          pluginId: "sprint-board",
          paneId: "board",
          title: "Board",
          tree: {
            type: "Box",
            props: { direction: "column", gap: "s" },
            children: ["Board content"],
          },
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
  const panel = page.getByTestId("workspace-panel");
  await expect(panel).toBeVisible();
  const paneTab = page.getByTestId("workspace-extension-pane-tab");
  await page.getByRole("tab", { name: "Board", exact: true }).click();
  await expect(paneTab).toContainText("Board content");
  await expect(page.getByRole("button", { name: "Board 关闭" })).toBeVisible();
  await page.getByRole("tab", { name: "Notes", exact: true }).click();
  await expect(paneTab).toContainText("Notes content");
  await page.getByRole("button", { name: "Notes 关闭" }).click();
  const closeNotes = await page.evaluate(() =>
    window.__fixture.requests.filter(
      (entry) =>
        entry.operation === "extension" &&
        entry.body?.action === "closePane" &&
        entry.body?.paneId === "notes",
    ),
  );
  expect(closeNotes.length).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Notes 关闭" })).toHaveCount(0);
  await expect(paneTab).toContainText("Board content");
  await page.getByRole("button", { name: "Board 关闭" }).click();
  await expect(panel).toHaveCount(0);
});

test("extension pane controls send typed gestures for input, select, switch and draw SVG safely", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setExtensionState({
      band: null,
      panes: [
        {
          pluginId: "sprint-board",
          paneId: "board",
          title: "Board",
          tree: {
            type: "Box",
            props: { direction: "column", gap: "s" },
            children: [
              {
                type: "Input",
                props: {
                  label: "Name",
                  value: "",
                  placeholder: "Your name",
                  onInput: { plugin: "sprint-board", handle: 1 },
                },
              },
              {
                type: "Select",
                props: {
                  label: "Pick",
                  value: "a",
                  options: [
                    { value: "a", label: "A" },
                    { value: "b", label: "B" },
                  ],
                  onSelect: { plugin: "sprint-board", handle: 2 },
                },
              },
              {
                type: "Switch",
                props: {
                  label: "Active",
                  checked: false,
                  onChange: { plugin: "sprint-board", handle: 3 },
                },
              },
              {
                type: "Svg",
                props: {
                  source:
                    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"></rect></svg>',
                  alt: "swatch",
                },
              },
            ],
          },
        },
      ],
      diagnostics: [],
    });
    window.__fixture.setExtensionPressHandler((body, view) => {
      const walk = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        if (node.type === "Input" && body.gesture === "input") node.props.value = body.value;
        if (node.type === "Select" && body.gesture === "select") node.props.value = body.value;
        if (node.type === "Switch" && body.gesture === "change") node.props.checked = body.value;
        (node.children ?? []).forEach(walk);
      };
      walk(view.panes[0].tree);
      return view;
    });
  });
  await openApp(page, "#session=A");
  const paneTab = page.getByTestId("workspace-extension-pane-tab");
  await expect(paneTab).toBeVisible();
  await page.getByLabel("Name").fill("Grace");
  await page.getByRole("combobox", { name: "Pick" }).click();
  await page.getByRole("option", { name: "B" }).click();
  await page.getByRole("switch", { name: "Active" }).click();
  const svg = page.getByTestId("extension-svg");
  await expect(svg).toBeVisible();
  expect(await svg.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,/u);
  const presses = await page.evaluate(() =>
    window.__fixture.requests
      .filter((entry) => entry.operation === "extension" && entry.body?.action === "press")
      .map((entry) => entry.body),
  );
  expect(presses).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ handle: 1, gesture: "input", value: "Grace" }),
      expect.objectContaining({ handle: 2, gesture: "select", value: "b" }),
      expect.objectContaining({ handle: 3, gesture: "change", value: true }),
    ]),
  );
  await expect(page.getByRole("combobox", { name: "Pick" })).toContainText("B");
  await expect(page.getByRole("switch", { name: "Active" })).toHaveAttribute("aria-checked", "true");
});
