// The scheduled-task panel in the built client (ADR 0027, #276).
//
// What this spec proves that the unit tests cannot: the rail row is really there and really opens
// the panel, the rows the transport answers with really render with their labels, and the panel's
// own surface really replaces the conversation rather than stacking on it. The screenshot baseline
// is the reviewable part — the three rows carry three different states on purpose, so a change to
// any of the three labels changes the picture.
//
// The panel is not session-scoped, so `openApp` lands on a session first: that is the state a person
// is in when they click the rail.
import { expect } from "@playwright/test";

import {
  configureFixture,
  openApp,
  screenshotOptions,
  test,
  waitForLocalImages,
} from "./harness.mjs";

test.describe("the scheduled-task panel", () => {
  test("opens from the rail and lists what is scheduled", async ({ page }) => {
    await openApp(page);

    // The rail row exists and is operable before anything is clicked — the surface has no other
    // entrance, so an inert row is an unreachable feature.
    const railEntry = page.locator('[data-webui-nav-item="定时任务"]');
    await expect(railEntry).toBeVisible();
    await railEntry.click();

    const panel = page.locator('[data-webui-component="scheduling-panel"]');
    await expect(panel).toBeVisible();

    // One row per definition the transport answered with, each with its own labels.
    await expect(panel.locator("[data-webui-scheduling-task]")).toHaveCount(3);
    const held = panel.locator('[data-webui-scheduling-task="cron-fixture-held"]');
    await expect(held).toContainText("队列摘要");
    await panel.locator('[data-webui-scheduling-select="cron-fixture-held"]').click();
    // The row says when the task runs next; the schedule itself is the detail
    // pane's, which is what selecting the row opens.
    await expect(panel.locator("[data-webui-scheduling-main]")).toContainText("每天 09:00");
    await expect(panel.locator('[data-webui-scheduling-hold="held"]')).toContainText("本客户端已接管");

    const unheld = panel.locator('[data-webui-scheduling-task="cron-fixture-unheld"]');
    await panel.locator('[data-webui-scheduling-select="cron-fixture-unheld"]').click();
    await expect(panel.locator("[data-webui-scheduling-main]")).toContainText("每 30 分钟");
    await expect(panel.locator('[data-webui-scheduling-hold="unheld"]')).toContainText("本客户端未接管");

    const paused = panel.locator('[data-webui-scheduling-task="cron-fixture-paused"]');
    await panel.locator('[data-webui-scheduling-select="cron-fixture-paused"]').click();
    await expect(panel.locator('[data-webui-scheduling-enabled="false"]')).toContainText("已停用");

    // The panel is a surface, not an overlay: the transcript is gone while it is open.
    await expect(page.locator('[data-webui-component="composer"]')).toHaveCount(0);

    await waitForLocalImages(page);
    await expect(panel).toHaveScreenshot("scheduling-panel.png", screenshotOptions);

    // Closing returns to the conversation, and the panel's own control is what does it — the rail
    // row re-opens the surface it already shows, the same way the plugin row does.
    await panel.locator('[data-webui-scheduling-close="true"]').click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator('[data-webui-component="composer"]')).toHaveCount(1);
  });

  test("creates a task from a preset, turns one off, and deletes one", async ({ page }) => {
    await configureFixture(page, () => {
      window.__fixture.setPluginManagementResult("listAgents", {
        agents: [
          { name: "synthetic-A", displayName: "Synthetic A" },
          { name: "synthetic-B", displayName: "Synthetic B" },
        ],
      });
      window.__fixture.setModels([
        { providerId: "fixture", providerName: "Fixture Provider", modelId: "stub-model", displayName: "Stub Model" },
      ]);
    });
    await openApp(page);
    await page.locator('[data-webui-nav-item="定时任务"]').click();
    const panel = page.locator('[data-webui-component="scheduling-panel"]');
    await expect(panel).toBeVisible();

    // Create, from the daily preset the form opens on.
    await panel.locator('[data-webui-scheduling-new="true"]').click();
    const editor = page.locator('[data-webui-component="scheduling-editor"]');
    await expect(editor).toBeVisible();
    await editor.locator('[data-webui-scheduling-field="name"]').fill("每日摘要");
    // The panel is opened from the rail, so no session is selected and this client has no agent to
    // default to: the field is empty and the person names the agent the task runs as — from the
    // catalogue, so a task cannot name an agent the runtime does not have.
    const agentField = editor.locator('[data-webui-scheduling-field="agentName"]');
    await expect(agentField).toContainText("选择要执行任务的 agent");
    await agentField.locator("button").click();
    await page.locator('[data-webui-agent-list-row="synthetic-A"]').click();
    await expect(agentField).toContainText("Synthetic A");
    // The model is the catalogue's list too, and its empty value is the default model.
    const modelField = editor.locator('[data-webui-scheduling-field="model"]');
    await modelField.locator("button").click();
    await page.locator('[data-webui-model-folder="fixture"]').click();
    await page.locator('[data-webui-model-list-row="fixture/stub-model/"]').click();
    await expect(modelField).toContainText("Stub Model");
    await editor.locator('[data-webui-scheduling-field="prompt"]').fill("Summarize the day.");
    await waitForLocalImages(page);
    await expect(editor).toHaveScreenshot("scheduling-editor.png", screenshotOptions);
    // The editor's submit control is the dialog footer's, so it is not inside the
    // editor's own element.
    await page.locator('[data-webui-scheduling-submit="true"]').click();
    await expect(editor).toHaveCount(0);
    const created = panel.locator('[data-webui-scheduling-task="cron-fixture-new-1"]');
    await expect(created).toContainText("每日摘要");
    // What the preset means reached the runtime: daily at 09:00 is `0 9 * * *`.
    // The row shows when the task runs next; the schedule is the detail pane's.
    await created.locator('[data-webui-scheduling-select="cron-fixture-new-1"]').click();
    await expect(panel.locator("[data-webui-scheduling-main]")).toContainText("每天 09:00");

    // Turn one off: the action belongs to the selected task's own pane, so the
    // row is selected first — the same way a person reaches it.
    await panel.locator('[data-webui-scheduling-select="cron-fixture-held"]').click();
    await panel.locator('[data-webui-scheduling-toggle="cron-fixture-held"]').click();
    await expect(panel.locator('[data-webui-scheduling-enabled="false"]')).toContainText("已停用");
    // And back on again.
    await panel.locator('[data-webui-scheduling-toggle="cron-fixture-held"]').click();
    await expect(panel.locator('[data-webui-scheduling-enabled="true"]')).toContainText("已启用");

    // Delete takes two clicks, and the row goes.
    const doomed = panel.locator('[data-webui-scheduling-task="cron-fixture-paused"]');
    await panel.locator('[data-webui-scheduling-select="cron-fixture-paused"]').click();
    await panel.locator('[data-webui-scheduling-delete="cron-fixture-paused"]').click();
    await panel.locator('[data-webui-scheduling-delete-confirm="cron-fixture-paused"]').click();
    await expect(doomed).toHaveCount(0);
  });

  test("runs a task now and shows the run, with a way into its session", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await openApp(page, "#session=B");
    await page.locator('[data-webui-nav-item="定时任务"]').click();
    const panel = page.locator('[data-webui-component="scheduling-panel"]');
    await expect(panel).toBeVisible();

    // The history holds the run the schedule produced, labelled as such.
    const heldRow = panel.locator('[data-webui-scheduling-task="cron-fixture-held"]');
    const historyToggle = panel.locator('[data-webui-scheduling-history="cron-fixture-held"]');
    await expect(historyToggle).toHaveAttribute("aria-expanded", "false");
    await historyToggle.click();
    await expect(historyToggle).toHaveAttribute("aria-expanded", "true");
    const disclosure = panel.locator('[data-webui-scheduling-runs="cron-fixture-held"]');
    await expect(disclosure).toHaveAttribute("data-webui-motion-state", "expand");
    await expect.poll(() => disclosure.evaluate((element) => getComputedStyle(element).transitionDuration))
      .toBe("0.16s");
    const seeded = panel.locator('[data-webui-scheduling-run-row="run-fixture-scheduled"]');
    await expect(seeded).toContainText("定时");
    await expect(seeded).toContainText("已完成");

    await historyToggle.click();
    await expect(historyToggle).toHaveAttribute("aria-expanded", "false");
    await expect(disclosure).toHaveAttribute("data-webui-motion-state", "collapse");
    await expect.poll(() => disclosure.evaluate((element) => element.getBoundingClientRect().height))
      .toBe(0);
    await historyToggle.click();

    // Run now: the run appears in the history with its source, its outcome and its session.
    await panel.locator('[data-webui-scheduling-run="cron-fixture-held"]').click();
    const runs = panel.locator('[data-webui-scheduling-runs="cron-fixture-held"]');
    await expect(runs).toContainText("手动");
    // Two runs now: the scheduled one and the manual one.
    await expect(runs.locator("[data-webui-scheduling-run-row]")).toHaveCount(2);
    await expect(runs).toContainText("已完成");
    await expect(
      runs.locator('[data-webui-scheduling-run-session="A"]').first(),
    ).toContainText("打开会话");

    await waitForLocalImages(page);
    await expect(panel).toHaveScreenshot("scheduling-panel-runs.png", screenshotOptions);

    // Opening the session a run produced leaves the panel and lands on that session.
    await page.evaluate(() => window.__fixture.delayEvery("getMessages", { id: "A" }));
    await runs.locator('[data-webui-scheduling-run-session="A"]').first().click();
    await expect(panel).toHaveCount(0);
    await expect(page).toHaveURL(/#session=A/u);
    await expect(page.locator('[data-webui-transcript="A"]')).toBeVisible();
    await expect(page.locator('[data-webui-transcript="B"]')).toHaveCount(0);
    await expect(page.locator('[data-webui-session-link="A"]').first()).toHaveAttribute("data-webui-session-active", "true");
    await expect.poll(() => page.evaluate(() => window.__fixture.pending.some((request) => request.operation === "getMessages" && request.body.id === "A"))).toBe(true);
    await page.locator('[data-webui-session-link="B"]').first().click({ position: { x: 12, y: 12 } });
    await expect(page.locator('[data-webui-transcript="B"]')).toBeVisible();
    await page.evaluate(() => window.__fixture.resolve("getMessages", { id: "A" }, { messages: [{ msgId: "late-A", role: "assistant", msgContent: "Late A history" }], hasMore: false }));
    await expect(page).toHaveURL(/#session=B/u);
    await expect(page.locator('[data-webui-transcript="B"]')).toBeVisible();
    await expect(page.locator('[data-webui-session-link="B"]').first()).toHaveAttribute("data-webui-session-active", "true");
  });

  test("pins a scheduled task's model source and recovers an unconfirmed official task by editing", async ({ page }) => {
    await configureFixture(page, () => {
      window.__fixture.setAccounts(
        {
          accounts: [
            { accountRef: "acct-a", displayName: "账号 A", status: "ready" },
            { accountRef: "acct-b", displayName: "账号 B", status: "ready" },
          ],
          activeRef: "acct-a",
        },
        { revision: 4 },
      );
      window.__fixture.setPluginManagementResult("listAgents", {
        agents: [{ name: "synthetic-A", displayName: "Synthetic A" }],
      });
      window.__fixture.setModels([
        {
          providerId: "minimax",
          providerName: "MiniMax",
          modelId: "M3",
          displayName: "M3 官方",
          variant: "",
          selected: true,
          modelSource: { kind: "follow-active" },
          accountLabel: "账号 A",
          resolvedAccountRef: "acct-a",
        },
        {
          providerId: "minimax",
          providerName: "MiniMax",
          modelId: "M3",
          displayName: "M3 官方",
          variant: "",
          modelSource: { kind: "pinned", accountRef: "acct-a" },
          accountLabel: "账号 A",
          resolvedAccountRef: "acct-a",
        },
        {
          providerId: "minimax",
          providerName: "MiniMax",
          modelId: "M3",
          displayName: "M3 官方",
          variant: "",
          modelSource: { kind: "pinned", accountRef: "acct-b" },
          accountLabel: "账号 B",
          resolvedAccountRef: "acct-b",
        },
        {
          providerId: "minimax_api",
          providerName: "自有 API Key",
          providerSource: "minimax_api",
          modelId: "M3",
          displayName: "M3 本地",
          variant: "",
          modelSource: { kind: "provider-owned" },
        },
      ]);
      window.__fixture.setCronTasks([
        {
          cronId: "cron-legacy-official",
          name: "旧官方任务",
          agentName: "synthetic-A",
          prompt: "Summarize the day.",
          enabled: true,
          heldByThisClient: true,
          schedule: { kind: "recurring", expression: "0 9 * * *" },
          sessionTarget: { mode: "new" },
          project: null,
          model: "minimax/M3",
          nextRunAtMs: 1_700_003_600_000,
          createdAtMs: 1_700_000_000_000,
          updatedAtMs: 1_700_000_000_000,
        },
      ]);
    });
    await openApp(page, "#session=A");
    await expect(page.locator('[data-testid="sidebar-user-menu-trigger"]')).toContainText("账号 A");
    await page.locator('[data-webui-nav-item="定时任务"]').click();
    const panel = page.locator('[data-webui-component="scheduling-panel"]');
    await expect(panel).toBeVisible();

    // The legacy official task has no confirmed payer: it is labelled unconfirmed,
    // its immediate run is disabled, and the warning names the edit recovery.
    const detail = panel.locator('[data-webui-scheduling-detail="cron-legacy-official"]');
    await expect(detail).toContainText("来源未确认");
    await expect(detail.locator('[data-webui-scheduling-source-warning="true"]')).toContainText(
      "请编辑任务选择固定账号后再运行",
    );
    await expect(panel.locator('[data-webui-scheduling-run="cron-legacy-official"]')).toBeDisabled();

    // Editing it opens the shared source-aware selector: the follow policy is not
    // offered, while each account and the local provider are distinct groups.
    await panel.locator('[data-webui-scheduling-edit="cron-legacy-official"]').click();
    const editor = page.locator('[data-webui-component="scheduling-editor"]');
    const modelField = editor.locator('[data-webui-scheduling-field="model"]');
    await modelField.locator("button").first().click();
    const modelMenu = page.locator('[data-webui-model-menu-kind="models"]');
    await expect(modelMenu.locator('[data-webui-model-list-group="minimax"]')).toBeVisible();
    await expect(modelMenu.locator('[data-webui-model-folder="minimax_api"]')).toBeVisible();
    await modelMenu.locator('[data-testid="model-source-trigger"]').click();
    await expect(modelMenu.locator('[data-webui-model-source-option="follow-active"]')).toHaveCount(0);
    await modelMenu.locator('[data-webui-model-source-option="pinned:acct-b"]').click();
    await expect(modelMenu.locator('[data-webui-model-list-group="minimax"]')).toContainText("账号 B");
    await page
      .locator('[data-webui-model-menu-kind="models"] [data-webui-model-list-group="minimax"] [data-webui-model-list-row]')
      .click();
    await expect(modelField).toContainText("M3 官方 · 账号 B");
    await expect(editor).toContainText("执行来源：固定账号 · 账号 B");

    await page.locator('[data-webui-scheduling-submit="true"]').click();
    await expect(editor).toHaveCount(0);
    await expect.poll(() =>
      page.evaluate(() =>
        window.__fixture.requests.find((request) => request.operation === "updateCronTask")?.body,
      ),
    ).toMatchObject({
      cronId: "cron-legacy-official",
      model: "minimax/M3",
      modelSource: { kind: "pinned", accountRef: "acct-b" },
      expectedAccountRevision: 4,
    });
    await expect(detail).toContainText("固定账号 · 账号 B");
    await expect(detail.locator('[data-webui-scheduling-source-warning="true"]')).toHaveCount(0);
    await expect(panel.locator('[data-webui-scheduling-run="cron-legacy-official"]')).toBeEnabled();

    // A new task carries its pinned source at create time too.
    await panel.locator('[data-webui-scheduling-new="true"]').click();
    const createEditor = page.locator('[data-webui-component="scheduling-editor"]');
    await createEditor.locator('[data-webui-scheduling-field="name"]').fill("新摘要");
    const agentField = createEditor.locator('[data-webui-scheduling-field="agentName"]');
    await agentField.locator("button").click();
    await page.locator('[data-webui-agent-list-row="synthetic-A"]').click();
    const createModelField = createEditor.locator('[data-webui-scheduling-field="model"]');
    await createModelField.locator("button").click();
    await page
      .locator('[data-webui-model-menu-kind="models"] [data-webui-model-list-group="minimax"] [data-webui-model-list-row]')
      .click();
    await createEditor.locator('[data-webui-scheduling-field="prompt"]').fill("Summarize the queue.");
    await page.locator('[data-webui-scheduling-submit="true"]').click();
    await expect(createEditor).toHaveCount(0);
    await expect.poll(() =>
      page.evaluate(() =>
        window.__fixture.requests.find((request) => request.operation === "createCronTask")?.body,
      ),
    ).toMatchObject({
      name: "新摘要",
      model: "minimax/M3",
      modelSource: { kind: "pinned", accountRef: "acct-a" },
      expectedAccountRevision: 4,
    });
    const created = panel.locator('[data-webui-scheduling-task="cron-fixture-new-1"]');
    await expect(created).toContainText("新摘要");
    await panel.locator('[data-webui-scheduling-select="cron-fixture-new-1"]').click();
    await expect(panel.locator('[data-webui-scheduling-detail="cron-fixture-new-1"]')).toContainText(
      "固定账号 · 账号 A",
    );
  });
});
