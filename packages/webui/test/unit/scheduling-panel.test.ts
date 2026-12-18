/**
 * The scheduled-task panel: projection, owner transitions, and the rendered branches.
 *
 * The panel is the first user-visible slice of ADR 0027, so its claims are asserted where they are
 * made rather than through a browser: the rows' wording, the empty state, the not-held label, the
 * refusal a host without a Cron service gets, and the refresh that makes a task created in another
 * client appear. Rendering goes through `renderToStaticMarkup` — this package has no jsdom.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  createWebuiSchedulingOwner,
  WEBUI_SCHEDULING_UNAVAILABLE,
} from "../../src/client/features/scheduling/application/scheduling-owner.js";
import {
  resolveWebuiCronDraftModelSource,
  webuiCronModelAfterSourcePick,
  webuiCronModelKey,
  webuiCronModelSourcePresentation,
  webuiCronRunRows,
  webuiCronUpdateRequest,
  WEBUI_CRON_EMPTY_DRAFT,
  webuiCronDraftFromTask,
  webuiCronScheduleFromDraft,
  type WebuiCronSourceContext,
} from "../../src/client/features/scheduling/projection/scheduling-panel.js";
import { SchedulingEditorView } from "../../src/client/features/scheduling/ui/scheduling-editor.js";
import {
  describeWebuiCronNextRun,
  describeWebuiCronSchedule,
  WEBUI_SCHEDULING_EMPTY_TEXT,
  WEBUI_SCHEDULING_HELD_TEXT,
  WEBUI_SCHEDULING_NOT_HELD_TEXT,
  webuiSchedulingRows,
} from "../../src/client/features/scheduling/projection/scheduling-panel.js";
import { SchedulingPanelView } from "../../src/client/features/scheduling/ui/SchedulingPanel.public.js";
import type { WebuiCronTask } from "../../src/shared/contracts/cron.js";

function task(overrides: Partial<WebuiCronTask> = {}): WebuiCronTask {
  return {
    cronId: "cron-1",
    name: "queue digest",
    agentName: "agent-one",
    prompt: "Summarize the queue.",
    enabled: true,
    heldByThisClient: true,
    schedule: { kind: "recurring", expression: "0 9 * * *" },
    sessionTarget: { mode: "new" },
    project: null,
    model: null,
    nextRunAtMs: Date.UTC(2026, 9, 30, 1, 0),
    createdAtMs: 1,
    updatedAtMs: 2,
    ...overrides,
  };
}

describe("B15 scheduled task pagination", () => {
  it("collects task and run pages through the owner's commands", async () => {
    const taskCursors: Array<string | undefined> = [];
    const runCursors: Array<string | undefined> = [];
    const owner = createWebuiSchedulingOwner({ port: {
      listCronTasks: async ({ cursor } = {}) => {
        taskCursors.push(cursor);
        return { items: [task({ cronId: cursor ? "second" : "first" })], hasMore: !cursor, ...(!cursor ? { nextCursor: "next" } : {}) };
      },
      listCronTaskRuns: async ({ cursor }) => {
        runCursors.push(cursor);
        return { items: [{ runId: cursor ? "run-2" : "run-1" } as never], hasMore: !cursor, ...(!cursor ? { nextCursor: "next" } : {}) };
      },
    } });
    await owner.load();
    expect(owner.getSnapshot().tasks.map((t) => t.cronId)).toEqual(["first", "second"]);
    expect(await owner.loadRuns("first")).toEqual({ ok: true, runs: [{ runId: "run-1" }, { runId: "run-2" }] });
    expect(taskCursors).toEqual([undefined, "next"]); expect(runCursors).toEqual([undefined, "next"]);
  });
  it.each(["missing", "repeated"])("refuses %s task/run continuation without presenting a complete partial list", async (kind) => {
    const owner = createWebuiSchedulingOwner({ port: {
      listCronTasks: async () => ({ items: [task()], hasMore: true, ...(kind === "repeated" ? { nextCursor: "same" } : {}) }),
      listCronTaskRuns: async () => ({ items: [], hasMore: true, ...(kind === "repeated" ? { nextCursor: "same" } : {}) }),
    } });
    await owner.load();
    expect(owner.getSnapshot()).toMatchObject({ status: "error", tasks: [], error: "Scheduled tasks returned an invalid cursor" });
    expect(await owner.loadRuns("first")).toEqual({ ok: false, message: "Scheduled task runs returned an invalid cursor" });
  });
});

describe("the schedule in readable form", () => {
  it("translates the shapes a person writes and prints the rest verbatim", () => {
    expect(describeWebuiCronSchedule({ kind: "recurring", expression: "0 9 * * *" })).toBe(
      "每天 09:00",
    );
    expect(describeWebuiCronSchedule({ kind: "recurring", expression: "*/5 * * * *" })).toBe(
      "每 5 分钟",
    );
    expect(describeWebuiCronSchedule({ kind: "recurring", expression: "* * * * *" })).toBe("每分钟");
    expect(describeWebuiCronSchedule({ kind: "recurring", expression: "0 * * * *" })).toBe(
      "每小时第 0 分钟",
    );
    expect(describeWebuiCronSchedule({ kind: "recurring", expression: "0 9 * * 1" })).toBe(
      "每周一 09:00",
    );
    expect(
      describeWebuiCronSchedule({ kind: "recurring", expression: "0 9 * * *", timezone: "UTC" }),
    ).toBe("每天 09:00（UTC）");
    // An expression this projection cannot humanize is not guessed at.
    expect(describeWebuiCronSchedule({ kind: "recurring", expression: "0 9 1 * *" })).toBe(
      "自定义：0 9 1 * *",
    );
    expect(describeWebuiCronSchedule({ kind: "recurring", expression: "not a cron" })).toBe(
      "自定义：not a cron",
    );
  });

  it("says when it next runs, and says so when it does not", () => {
    const base = Date.UTC(2026, 9, 30, 0, 0);
    expect(describeWebuiCronNextRun(undefined, base)).toBe("未安排下一次执行");
    expect(describeWebuiCronNextRun(base - 1, base)).toBe("即将执行");
    expect(describeWebuiCronNextRun(base + 20_000, base)).toBe("约 20 秒后");
    expect(describeWebuiCronNextRun(base + 5 * 60_000, base)).toContain("约 5 分钟后");
  });
});

describe("the panel's rows", () => {
  it("carries the task, its schedule, its next run and whether this client holds it", () => {
    const rows = webuiSchedulingRows(
      [task(), task({ cronId: "cron-2", name: "paused", enabled: false, heldByThisClient: false })],
      Date.UTC(2026, 9, 30, 0, 0),
    );
    expect(rows[0]).toMatchObject({
      cronId: "cron-1",
      name: "queue digest",
      scheduleLabel: "每天 09:00",
      enabledLabel: "已启用",
      holdLabel: WEBUI_SCHEDULING_HELD_TEXT,
      heldByThisClient: true,
    });
    // "Not held here" is a different statement from "paused", and the row says both.
    expect(rows[1]).toMatchObject({ enabledLabel: "已停用", holdLabel: WEBUI_SCHEDULING_NOT_HELD_TEXT });
  });
});

describe("the rendered panel", () => {
  const render = (
    snapshot: Parameters<typeof SchedulingPanelView>[0]["snapshot"],
    sourceContext?: WebuiCronSourceContext,
  ) =>
    renderToStaticMarkup(
      createElement(SchedulingPanelView, {
        snapshot,
        ...(sourceContext === undefined ? {} : { sourceContext }),
        nowMs: 0,
        onClose: () => undefined,
        onRefresh: () => undefined,
        onCreate: () => undefined,
        onCreateTemplate: () => undefined,
        onSelectTask: () => undefined,
        onEdit: () => undefined,
        onToggle: () => undefined,
        onDelete: () => undefined,
        onRequestDelete: () => undefined,
        onCancelDelete: () => undefined,
        onRunNow: () => undefined,
        onToggleRuns: () => undefined,
        onOpenSession: () => undefined,
      }),
    );

  it("renders one row per task and never names another host", () => {
    const markup = render({ status: "ready", tasks: [task()], loadedAtMs: 1 });
    expect(markup).toContain('data-webui-scheduling-task="cron-1"');
    expect(markup).toContain("queue digest");
    expect(markup).toContain("每天 09:00");
    expect(markup).toContain('data-webui-scheduling-hold="held"');
    expect(markup).toContain("同一台机器上可能还有另一个运行时实例在运行");
    // The panel may say this client holds it; it may not claim who else does.
    expect(markup).not.toContain("Desktop");
    expect(markup).not.toContain("桌面端");
  });

  it("says no task exists yet, rather than showing an empty list", () => {
    const markup = render({ status: "ready", tasks: [], loadedAtMs: 1 });
    expect(markup).toContain('data-webui-scheduling-empty="true"');
    expect(markup).toContain(WEBUI_SCHEDULING_EMPTY_TEXT);
  });

  it("reports a read failure through the notice host instead of pretending the list is empty", () => {
    const markup = render({ status: "error", tasks: [], error: WEBUI_SCHEDULING_UNAVAILABLE });
    // A failure is an event (ADR 0030): it is raised through the shared notice
    // host, which is drawn over the page, so a server render never contains it.
    // What the panel's own markup must not do is claim the list is empty.
    expect(markup).not.toContain('data-webui-scheduling-empty="true"');
    expect(markup).not.toContain(WEBUI_SCHEDULING_EMPTY_TEXT);
    const source = readFileSync(
      new URL("../../src/client/features/scheduling/ui/SchedulingPanel.public.tsx", import.meta.url),
      "utf8",
    );
    expect(source).toContain("useWebuiToastError(snapshotError");
    expect(source).toContain('"data-webui-scheduling-error": "true"');
  });

  it("keeps the last good rows on screen while a refresh is in flight", () => {
    const markup = render({ status: "loading", tasks: [task()], loadedAtMs: 1 });
    expect(markup).toContain('data-webui-scheduling-task="cron-1"');
    expect(markup).not.toContain('data-webui-scheduling-loading="true"');
  });
});

describe("the list owner", () => {
  it("refuses once, in one sentence, when the transport has no list member", async () => {
    const owner = createWebuiSchedulingOwner({ port: {} });
    await owner.load();
    expect(owner.getSnapshot()).toMatchObject({
      status: "error",
      error: WEBUI_SCHEDULING_UNAVAILABLE,
      tasks: [],
    });
  });

  it("reads the list, keeps the rows on a later failure, and refreshes on its interval", async () => {
    const calls: number[] = [];
    let fail = false;
    const bound = task();
    const timers: Array<() => void> = [];
    const owner = createWebuiSchedulingOwner({
      port: {
        listCronTasks: async () => {
          calls.push(1);
          if (fail) throw new Error("runtime said no");
          return { items: [bound], hasMore: false };
        },
      },
      nowMs: () => 7,
      refreshMs: 1_000,
      setIntervalFn: (callback) => {
        timers.push(callback);
        return timers.length;
      },
      clearIntervalFn: () => undefined,
    });

    await owner.load();
    expect(owner.getSnapshot()).toMatchObject({ status: "ready", loadedAtMs: 7, tasks: [bound] });

    // The refresh interval re-reads; a new task from another client shows up without a reload.
    expect(timers).toHaveLength(0);
    const stop = owner.startRefreshing();
    expect(timers).toHaveLength(1);
    fail = false;
    timers[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.length).toBe(2);

    // A failed re-read keeps the rows and reports the failure.
    fail = true;
    await owner.load();
    expect(owner.getSnapshot()).toMatchObject({
      status: "error",
      tasks: [bound],
      error: "runtime said no",
    });
    stop();
  });

  it("shares one request between concurrent loads", async () => {
    let resolveRead: (() => void) | undefined;
    let reads = 0;
    const owner = createWebuiSchedulingOwner({
      port: {
        listCronTasks: () =>
          new Promise((resolve) => {
            reads += 1;
            resolveRead = () => resolve({ items: [], hasMore: false });
          }),
      },
    });
    const first = owner.load();
    const second = owner.load();
    expect(reads).toBe(1);
    resolveRead?.();
    await Promise.all([first, second]);
    expect(owner.getSnapshot().status).toBe("ready");
  });
});

describe("the editor's presets", () => {
  const draft = { ...WEBUI_CRON_EMPTY_DRAFT };

  it("converts each preset into the schedule the task stores", () => {
    expect(webuiCronScheduleFromDraft({ ...draft, preset: "daily", time: "09:00" }, 0)).toEqual({
      ok: true,
      schedule: { kind: "recurring", expression: "0 9 * * *" },
    });
    expect(
      webuiCronScheduleFromDraft({ ...draft, preset: "weekly", time: "18:30", weekday: "5" }, 0),
    ).toEqual({ ok: true, schedule: { kind: "recurring", expression: "30 18 * * 5" } });
    expect(webuiCronScheduleFromDraft({ ...draft, preset: "hourly", minute: "15" }, 0)).toEqual({
      ok: true,
      schedule: { kind: "recurring", expression: "15 * * * *" },
    });
    const once = webuiCronScheduleFromDraft(
      { ...draft, preset: "once", onceAt: "2026-10-30T09:00" },
      Date.UTC(2026, 9, 29),
    );
    expect(once.ok).toBe(true);
    expect(webuiCronScheduleFromDraft(
      { ...draft, preset: "custom", expression: "0 9 1 * *" },
      0,
    )).toEqual({ ok: true, schedule: { kind: "recurring", expression: "0 9 1 * *" } });
  });

  it("names the field that stopped it", () => {
    expect(webuiCronScheduleFromDraft({ ...draft, preset: "daily", time: "9am" }, 0)).toMatchObject({
      ok: false,
      field: "time",
    });
    expect(
      webuiCronScheduleFromDraft({ ...draft, preset: "weekly", time: "09:00", weekday: "9" }, 0),
    ).toMatchObject({ ok: false, field: "weekday" });
    expect(webuiCronScheduleFromDraft({ ...draft, preset: "once", onceAt: "" }, 0)).toMatchObject({
      ok: false,
      field: "onceAt",
    });
    expect(
      webuiCronScheduleFromDraft({ ...draft, preset: "custom", expression: "0 9 *" }, 0),
    ).toMatchObject({ ok: false, field: "expression" });
    expect(
      webuiCronScheduleFromDraft(
        { ...draft, preset: "once", onceAt: "2026-10-29T09:00" },
        Date.UTC(2026, 9, 30),
      ),
    ).toMatchObject({ ok: false, field: "onceAt" });
  });

  it("opens an existing task in the preset it was written with", () => {
    expect(webuiCronDraftFromTask(task())).toMatchObject({
      preset: "daily",
      time: "09:00",
      name: "queue digest",
    });
    expect(
      webuiCronDraftFromTask(task({ schedule: { kind: "recurring", expression: "30 18 * * 5" } })),
    ).toMatchObject({ preset: "weekly", weekday: "5", time: "18:30" });
    expect(
      webuiCronDraftFromTask(task({ schedule: { kind: "recurring", expression: "15 * * * *" } })),
    ).toMatchObject({ preset: "hourly", minute: "15" });
    expect(
      webuiCronDraftFromTask(task({ schedule: { kind: "recurring", expression: "0 9 1 * *" } })),
    ).toMatchObject({ preset: "custom", expression: "0 9 1 * *" });
  });
});

describe("the rendered editor", () => {
  // The editor carries a hook now — its rejection is said through the toast — so it is
  // rendered as a component rather than called as a plain function: a hook outside a
  // render is an invalid hook call. The file is a `.ts` and the package has no JSX
  // transform for one.
  const render = (
    draft: Parameters<typeof SchedulingEditorView>[0]["draft"],
    sourceContext?: WebuiCronSourceContext,
  ) =>
    renderToStaticMarkup(
      createElement(SchedulingEditorView, {
        mode: "create",
        draft,
        ...(sourceContext === undefined ? {} : { sourceContext }),
        busy: false,
        onChange: () => undefined,
        onCancel: () => undefined,
        onSubmit: () => undefined,
      }),
    );

  it("shows only the fields the chosen preset needs", () => {
    expect(render({ ...WEBUI_CRON_EMPTY_DRAFT, preset: "daily" })).toContain(
      'data-webui-scheduling-field="time"',
    );
    expect(render({ ...WEBUI_CRON_EMPTY_DRAFT, preset: "weekly" })).toContain(
      'data-webui-scheduling-field="weekday"',
    );
    const hourly = render({ ...WEBUI_CRON_EMPTY_DRAFT, preset: "hourly" });
    expect(hourly).toContain('data-webui-scheduling-field="minute"');
    expect(hourly).not.toContain('data-webui-scheduling-field="time"');
    expect(render({ ...WEBUI_CRON_EMPTY_DRAFT, preset: "once" })).toContain(
      'data-webui-scheduling-field="onceAt"',
    );
    expect(render({ ...WEBUI_CRON_EMPTY_DRAFT, preset: "custom" })).toContain(
      'data-webui-scheduling-field="expression"',
    );
  });

  it("says the rejection through the toast, and keeps the form", () => {
    const markup = renderToStaticMarkup(
      createElement(SchedulingEditorView, {
        mode: "create",
        draft: WEBUI_CRON_EMPTY_DRAFT,
        busy: false,
        error: "schedule.expression必须是五段的 cron 表达式。",
        onChange: () => undefined,
        onCancel: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    // The rejection is an event, not a state: it is said once, through the shared
    // toast, which is drawn over the page (ADR 0030). A server render never sees it,
    // so the editor's own layout carries no trace of it.
    expect(markup).not.toContain('data-webui-scheduling-editor-error="true"');
    expect(markup).not.toContain("schedule.expression必须是五段的 cron 表达式。");
    // The form and its fields are still there: the draft the person typed survives.
    expect(markup).toContain('data-webui-component="scheduling-editor"');
    expect(markup).toContain('data-webui-scheduling-field="time"');
  });
});

/* The rejection is said through the shared toast (ADR 0030). The toast is raised in
 * an effect and drawn over the page, so a server render never sees it: the editor's
 * own source is what pins that the rejection is reported at all, and not merely
 * hidden. */
describe("the scheduling editor reports its rejection through the toast", () => {
  const source = readFileSync(
    new URL("../../src/client/features/scheduling/ui/scheduling-editor.tsx", import.meta.url),
    "utf8",
  );

  it("raises the rejection through the toast, and draws it nowhere in the form", () => {
    expect(source).toContain("useWebuiToastError(");
    expect(source).toContain("props.error");
    // The form itself draws no failure of its own any more.
    expect(source).not.toContain("FeedbackError");
    expect(source).not.toContain('data-webui-scheduling-editor-error="true"');
  });
});

describe("the run history", () => {
  const run = (overrides: Record<string, unknown> = {}) => ({
    runId: "run-1",
    cronId: "cron-1",
    triggerSource: "manual" as const,
    status: "delivered" as const,
    sessionId: "session-1",
    createdAtMs: Date.UTC(2026, 9, 30, 1, 0),
    deliveredAtMs: Date.UTC(2026, 9, 30, 1, 1),
    ...overrides,
  });

  it("says where a run came from, how it ended and when", () => {
    const rows = webuiCronRunRows([
      run(),
      run({ runId: "run-2", triggerSource: "scheduled", status: "failed", errorCode: "PROCESS_RESTARTED", sessionId: undefined }),
      run({ runId: "run-3", status: "pending", sessionId: undefined }),
    ]);
    expect(rows[0]).toMatchObject({ sourceLabel: "手动", statusLabel: "已完成", sessionId: "session-1" });
    // A failed run carries the code: "failed" without the reason is a row nobody can act on.
    expect(rows[1]).toMatchObject({ sourceLabel: "定时", statusLabel: "失败", failureLabel: "PROCESS_RESTARTED" });
    expect(rows[2]).toMatchObject({ statusLabel: "执行中" });
    expect("sessionId" in rows[2]!).toBe(false);
  });

  it("renders the open history with a way into the session it produced", () => {
    const runs = new Map([["cron-1", [run()]]]);
    const markup = renderToStaticMarkup(
      createElement(SchedulingPanelView, {
        snapshot: { status: "ready", tasks: [task()], loadedAtMs: 1 },
        nowMs: 0,
        onClose: () => undefined,
        onRefresh: () => undefined,
        onCreate: () => undefined,
        onCreateTemplate: () => undefined,
        onSelectTask: () => undefined,
        onEdit: () => undefined,
        onToggle: () => undefined,
        onDelete: () => undefined,
        onRequestDelete: () => undefined,
        onCancelDelete: () => undefined,
        onRunNow: () => undefined,
        onOpenSession: () => undefined,
        onToggleRuns: () => undefined,
        expandedRuns: "cron-1",
        runs,
      }),
    );
    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toContain('data-webui-motion="disclosure"');
    expect(markup).toContain('id="webui-scheduling-runs-cron-1"');
    expect(markup).toContain('data-webui-scheduling-runs="cron-1"');
    expect(markup).toContain("手动");
    expect(markup).toContain("已完成");
    expect(markup).toContain('data-webui-scheduling-run-session="session-1"');
    // The row actions the ticket promises are on the row, not hidden in a menu.
    expect(markup).toContain('data-webui-scheduling-run="cron-1"');
    expect(markup).toContain('data-webui-scheduling-history="cron-1"');
  });
});

describe("what an edit puts on the wire", () => {
  const task = () =>
    ({
      cronId: "cron-1",
      name: "digest",
      agentName: "agent-one",
      prompt: "Write it.",
      enabled: true,
      heldByThisClient: true,
      schedule: { kind: "recurring", expression: "0 9 * * *" },
      sessionTarget: { mode: "new" },
      project: null,
      model: null,
      createdAtMs: 0,
      updatedAtMs: 0,
    }) satisfies Parameters<typeof webuiCronDraftFromTask>[0];

  it("leaves the schedule off when only the name changed", () => {
    const existing = task();
    const initial = webuiCronDraftFromTask(existing);
    const built = webuiCronUpdateRequest(
      { ...initial, name: "renamed" },
      initial,
      existing,
      0,
    );
    expect(built.ok).toBe(true);
    // Resending it would bump the generation and reset the run counter.
    expect(built.ok && "schedule" in built.request).toBe(false);
    expect(built.ok && built.request.name).toBe("renamed");
  });

  it("carries the schedule when the schedule changed", () => {
    const existing = task();
    const initial = webuiCronDraftFromTask(existing);
    const built = webuiCronUpdateRequest(
      { ...initial, preset: "daily", time: "18:30" },
      initial,
      existing,
      0,
    );
    expect(built.ok && built.request.schedule).toEqual({
      kind: "recurring",
      expression: "30 18 * * *",
    });
  });

  it("edits a one-off task that already fired without resending its time", () => {
    const fired = {
      ...task(),
      enabled: false,
      schedule: { kind: "once" as const, runAtMs: Date.UTC(2026, 9, 1, 9, 0) },
    };
    const initial = webuiCronDraftFromTask(fired);
    // The stale time would be rejected as past if it were resent; it is not resent.
    const built = webuiCronUpdateRequest(
      { ...initial, name: "renamed once" },
      initial,
      fired,
      Date.UTC(2026, 9, 30),
    );
    expect(built.ok).toBe(true);
    expect(built.ok && "schedule" in built.request).toBe(false);
  });

  it("reopens a step expression as a custom schedule it can save again", () => {
    const stepped = {
      ...task(),
      schedule: { kind: "recurring" as const, expression: "*/5 * * * *" },
    };
    const draft = webuiCronDraftFromTask(stepped);
    // A step has no preset field, so it must not be mapped onto one that rejects it.
    expect(draft.preset).toBe("custom");
    expect(webuiCronScheduleFromDraft(draft, 0)).toEqual({
      ok: true,
      schedule: { kind: "recurring", expression: "*/5 * * * *" },
    });
  });

  it("keeps a schedule's time zone and run cap when its time changes", () => {
    const existing = {
      ...task(),
      schedule: {
        kind: "recurring" as const,
        expression: "0 9 * * *",
        timezone: "Asia/Shanghai",
        maxRuns: 12,
      },
    };
    const initial = webuiCronDraftFromTask(existing);
    const built = webuiCronUpdateRequest(
      { ...initial, preset: "daily", time: "18:30" },
      initial,
      existing,
      0,
    );

    // The form shows neither field, so rebuilding the schedule from it alone
    // used to drop both: the task silently lost its zone and its run cap.
    expect(built.ok && built.request.schedule).toEqual({
      kind: "recurring",
      expression: "30 18 * * *",
      timezone: "Asia/Shanghai",
      maxRuns: 12,
    });
  });

  it("does not invent a zone for a task that never had one", () => {
    const existing = task();
    const initial = webuiCronDraftFromTask(existing);
    const built = webuiCronUpdateRequest(
      { ...initial, preset: "weekly", weekday: "5", time: "07:15" },
      initial,
      existing,
      0,
    );

    expect(initial.retainedSchedule).toBeUndefined();
    expect(built.ok && built.request.schedule).toEqual({
      kind: "recurring",
      expression: "15 7 * * 5",
    });
  });

  it("clears a populated model and project instead of omitting them", () => {
    const existing = { ...task(), model: "minimax/m3", project: "/work/app" };
    const initial = webuiCronDraftFromTask(existing);
    const built = webuiCronUpdateRequest(
      { ...initial, model: "", project: "  " },
      initial,
      existing,
      0,
    );

    // An omitted field means "leave it" on this wire, so a blank field that was
    // dropped left the old model and project in place: clearing did nothing.
    expect(built.ok && built.request.model).toBeNull();
    expect(built.ok && built.request.project).toBeNull();
  });

  it("sends the model and project it still shows", () => {
    const existing = { ...task(), model: "minimax/m3", project: "/work/app" };
    const initial = webuiCronDraftFromTask(existing);
    const built = webuiCronUpdateRequest(
      { ...initial, model: " minimax/m2 ", project: "/work/other" },
      initial,
      existing,
      0,
    );

    expect(built.ok && built.request.model).toBe("minimax/m2");
    expect(built.ok && built.request.project).toBe("/work/other");
  });
});


describe("scheduled-task model sources", () => {
  const sourceContext: WebuiCronSourceContext = {
    multiAccount: true,
    activeAccountRef: "acct-a",
    expectedAccountRevision: 5,
    accounts: [
      { accountRef: "acct-a", displayName: "账号 A" },
      { accountRef: "acct-b", displayName: "账号 B" },
    ],
    models: [
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "M3",
        displayName: "M3 官方",
        modelSource: { kind: "pinned", accountRef: "acct-a" },
        accountLabel: "账号 A",
      },
      {
        providerId: "minimax",
        providerName: "MiniMax",
        modelId: "M3",
        displayName: "M3 官方",
        modelSource: { kind: "pinned", accountRef: "acct-b" },
        accountLabel: "账号 B",
      },
      {
        providerId: "minimax_api",
        providerName: "自有 API Key",
        providerSource: "minimax_api",
        modelId: "M3",
        displayName: "M3 本地",
        modelSource: { kind: "provider-owned" },
      },
    ],
  };

  it("decodes plain and versioned cron model strings", () => {
    expect(webuiCronModelKey("minimax/M3")).toBe("minimax/M3");
    expect(
      webuiCronModelKey(JSON.stringify({ version: 1, providerID: "minimax", modelID: "M3", variant: "high" })),
    ).toBe("minimax/M3");
    expect(webuiCronModelKey(null)).toBeUndefined();
    expect(webuiCronModelKey("  ")).toBeUndefined();
  });

  it("keeps encoded model parameters when only the source is confirmed, and replaces them for another model", () => {
    const encoded = JSON.stringify({
      version: 1,
      providerID: "minimax",
      modelID: "M3",
      variant: "high",
      thinking: { effort: "high" },
      contextLimit: 128_000,
    });
    expect(webuiCronModelAfterSourcePick(encoded, "minimax/M3")).toBe(encoded);
    expect(webuiCronModelAfterSourcePick(encoded, "minimax_api/M3")).toBe("minimax_api/M3");
    expect(webuiCronModelAfterSourcePick("minimax/M3", "minimax/M3")).toBe("minimax/M3");
  });

  it("shows a pinned account, a local provider, a follow policy and an unconfirmed legacy task", () => {
    expect(
      webuiCronModelSourcePresentation(
        { ...task(), model: "minimax/M3", modelSource: { kind: "pinned", accountRef: "acct-b" } },
        sourceContext,
      ),
    ).toMatchObject({
      modelLabel: "M3 官方",
      sourceLabel: "固定账号 · 账号 B",
      kind: "pinned",
      fixed: true,
      unconfirmed: false,
    });
    expect(
      webuiCronModelSourcePresentation(
        { ...task(), model: "minimax_api/M3", modelSource: { kind: "provider-owned" } },
        sourceContext,
      ),
    ).toMatchObject({
      modelLabel: "M3 本地",
      sourceLabel: "本地配置 · 自有 API Key",
      kind: "provider-owned",
      fixed: true,
      unconfirmed: false,
    });
    // A legacy local model is provider-owned by its route, so it needs no
    // account confirmation.
    expect(
      webuiCronModelSourcePresentation({ ...task(), model: "minimax_api/M3" }, sourceContext),
    ).toMatchObject({
      sourceLabel: "本地配置 · 自有 API Key",
      kind: "provider-owned",
      fixed: true,
      unconfirmed: false,
    });
    // A legacy official model in managed-account mode has no confirmed payer:
    // it is labelled and warned, not silently treated as follow-active.
    expect(
      webuiCronModelSourcePresentation({ ...task(), model: "minimax/M3" }, sourceContext),
    ).toMatchObject({
      modelLabel: "M3 官方",
      sourceLabel: "来源未确认",
      kind: "unconfirmed",
      fixed: false,
      unconfirmed: true,
    });
    expect(
      webuiCronModelSourcePresentation({ ...task(), model: "minimax/M3" }, sourceContext).warning,
    ).toContain("请编辑任务选择固定账号后再运行");
    expect(
      webuiCronModelSourcePresentation(
        { ...task(), model: "minimax/M3", modelSource: { kind: "follow-active" } },
        sourceContext,
      ),
    ).toMatchObject({
      sourceLabel: "跟随当前账号（未固定）",
      kind: "follow-active",
      fixed: false,
      unconfirmed: true,
    });
    // On a host without managed accounts the historical single-account reading
    // stays untouched.
    expect(
      webuiCronModelSourcePresentation(
        { ...task(), model: "minimax/M3", modelSource: { kind: "follow-active" } },
        { multiAccount: false },
      ),
    ).toMatchObject({ kind: "follow-active", fixed: true, unconfirmed: false });
    expect(
      webuiCronModelSourcePresentation({ ...task(), model: "minimax/M3" }, undefined),
    ).toMatchObject({ kind: "legacy", fixed: true, unconfirmed: false });
  });

  it("resolves the write source for fixed, local, legacy and unconfirmed drafts", () => {
    expect(
      resolveWebuiCronDraftModelSource(
        { model: "minimax/M3", modelSource: { kind: "pinned", accountRef: "acct-b" } },
        sourceContext,
      ),
    ).toEqual({
      ok: true,
      modelSource: { kind: "pinned", accountRef: "acct-b" },
      expectedAccountRevision: 5,
    });
    expect(
      resolveWebuiCronDraftModelSource({ model: "minimax_api/M3" }, sourceContext),
    ).toEqual({ ok: true, modelSource: { kind: "provider-owned" } });
    expect(resolveWebuiCronDraftModelSource({ model: "" }, sourceContext)).toEqual({
      ok: true,
      expectedAccountRevision: 5,
    });
    expect(
      resolveWebuiCronDraftModelSource({ model: "minimax/M3" }, sourceContext),
    ).toMatchObject({ ok: false });
    expect(
      resolveWebuiCronDraftModelSource(
        { model: "minimax/M3", modelSource: { kind: "follow-active" } },
        sourceContext,
      ),
    ).toMatchObject({ ok: false });
    // The single-account/legacy host keeps the string-only request body.
    expect(resolveWebuiCronDraftModelSource({ model: "minimax/M3" }, undefined)).toEqual({ ok: true });
  });

  it("writes the source and expected revision on update, and refuses unconfirmed official edits", () => {
    const existing = { ...task(), model: "minimax/M3" };
    expect(webuiCronDraftFromTask(existing).modelSource).toBeUndefined();
    expect(
      webuiCronDraftFromTask({
        ...existing,
        modelSource: { kind: "pinned", accountRef: "acct-a" },
      }).modelSource,
    ).toEqual({ kind: "pinned", accountRef: "acct-a" });
    const initial = webuiCronDraftFromTask(existing);
    const built = webuiCronUpdateRequest(
      { ...initial, modelSource: { kind: "pinned", accountRef: "acct-b" } },
      initial,
      existing,
      0,
      sourceContext,
    );
    expect(built.ok && built.request).toMatchObject({
      model: "minimax/M3",
      modelSource: { kind: "pinned", accountRef: "acct-b" },
      expectedAccountRevision: 5,
    });
    expect(
      webuiCronUpdateRequest(initial, initial, existing, 0, sourceContext),
    ).toEqual({ ok: false, message: "官方模型来源未确认，请重新选择模型以固定执行账号。" });
  });

  it("renders unconfirmed warnings and fixed account captions in the panel and editor", () => {
    const unconfirmedTask = { ...task(), model: "minimax/M3" };
    const legacyMarkup = renderToStaticMarkup(
      createElement(SchedulingPanelView, {
        snapshot: { status: "ready", tasks: [unconfirmedTask], loadedAtMs: 1 },
        sourceContext,
        nowMs: 0,
        onClose: () => undefined,
        onRefresh: () => undefined,
        onCreate: () => undefined,
        onCreateTemplate: () => undefined,
        onSelectTask: () => undefined,
        onEdit: () => undefined,
        onToggle: () => undefined,
        onDelete: () => undefined,
        onRequestDelete: () => undefined,
        onCancelDelete: () => undefined,
        onRunNow: () => undefined,
        onToggleRuns: () => undefined,
        onOpenSession: () => undefined,
      }),
    );
    expect(legacyMarkup).toContain('data-webui-scheduling-row-source="unconfirmed"');
    expect(legacyMarkup).toContain('data-webui-scheduling-model-source="unconfirmed"');
    expect(legacyMarkup).toContain('data-webui-scheduling-source-warning="true"');
    expect(legacyMarkup).toMatch(/data-webui-scheduling-run="cron-1"[^>]*disabled/u);

    const pinnedMarkup = renderToStaticMarkup(
      createElement(SchedulingPanelView, {
        snapshot: {
          status: "ready",
          tasks: [{ ...unconfirmedTask, modelSource: { kind: "pinned", accountRef: "acct-b" } }],
          loadedAtMs: 1,
        },
        sourceContext,
        nowMs: 0,
        onClose: () => undefined,
        onRefresh: () => undefined,
        onCreate: () => undefined,
        onCreateTemplate: () => undefined,
        onSelectTask: () => undefined,
        onEdit: () => undefined,
        onToggle: () => undefined,
        onDelete: () => undefined,
        onRequestDelete: () => undefined,
        onCancelDelete: () => undefined,
        onRunNow: () => undefined,
        onToggleRuns: () => undefined,
        onOpenSession: () => undefined,
      }),
    );
    expect(pinnedMarkup).toContain("固定账号 · 账号 B");
    expect(pinnedMarkup).toContain('data-webui-scheduling-model-source="pinned"');
    expect(pinnedMarkup).not.toContain('data-webui-scheduling-source-warning="true"');
    expect(pinnedMarkup).not.toMatch(/data-webui-scheduling-run="cron-1"[^>]*disabled/u);

    const editorWithWarning = renderToStaticMarkup(
      createElement(SchedulingEditorView, {
        mode: "edit",
        draft: { ...WEBUI_CRON_EMPTY_DRAFT, model: "minimax/M3" },
        sourceContext,
        busy: false,
        onChange: () => undefined,
        onCancel: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    expect(editorWithWarning).toContain('data-webui-scheduling-model-source="unconfirmed"');
    expect(editorWithWarning).toContain("官方模型来源未确认");
    expect(editorWithWarning).toContain("请编辑任务选择固定账号后再运行");

    const editorFixed = renderToStaticMarkup(
      createElement(SchedulingEditorView, {
        mode: "edit",
        draft: {
          ...WEBUI_CRON_EMPTY_DRAFT,
          model: "minimax/M3",
          modelSource: { kind: "pinned", accountRef: "acct-b" },
        },
        sourceContext,
        busy: false,
        onChange: () => undefined,
        onCancel: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    expect(editorFixed).toContain("执行来源：固定账号 · 账号 B");
    expect(editorFixed).not.toContain("官方模型来源未确认");
  });

  it("maps a stale routing refusal and notifies the account owner", async () => {
    const conflicts: string[] = [];
    const owner = createWebuiSchedulingOwner({
      port: {
        createCronTask: async () => {
          throw { code: "runtime_rejected", reasonCode: "ACTIVE_ACCOUNT_CHANGED", message: "stale" };
        },
      },
      onAccountConflict: (code) => conflicts.push(code),
    });
    const result = await owner.createTask({
      name: "digest",
      agentName: "agent-one",
      prompt: "Write it.",
      schedule: { kind: "recurring", expression: "0 9 * * *" },
      sessionTarget: { mode: "new" },
      model: "minimax/M3",
      modelSource: { kind: "pinned", accountRef: "acct-b" },
      expectedAccountRevision: 5,
    });
    expect(result).toEqual({
      ok: false,
      message: "当前账号已发生变化，请刷新来源后确认再试。",
    });
    expect(conflicts).toEqual(["ACTIVE_ACCOUNT_CHANGED"]);
  });
});
