// The scheduled-task panel's projection: wire DTOs in, display rows out.
//
// Pure functions, so the wording of every row is testable without a DOM. The panel renders
// what this module returns and decides nothing itself.
//
// Two honesty rules live here:
//
//   * **The hold label never names a host.** The task's row records no owner, so the panel can say
//     whether *this* client holds the task and that another
//     runtime instance may be running — naming one would be a promise nobody can keep.
//   * **An unknown schedule is shown as it is.** A cron expression this module cannot humanize is
//     printed verbatim rather than guessed at, because a wrong "every day at 09:00" is worse than
//     the expression the person actually typed.
import { decodeCronModel } from "@mavis/shared/cron-model";
import type {
  WebuiCronRun,
  WebuiCronSchedule,
  WebuiCronTask,
  WebuiCronTaskUpdateRequest,
} from "../../../../shared/contracts/cron.js";
import type { WebuiModelSource } from "../../../../shared/contracts/models.js";
import {
  parseWebuiModelSource,
  webuiModelChannelLabel,
  webuiModelSourceOf,
  type WebuiModelSourceFields,
} from "../../models/contracts/model-source.js";

export const WEBUI_SCHEDULING_EMPTY_TEXT = "还没有任何定时任务。";
export const WEBUI_SCHEDULING_LOADING_TEXT = "正在读取定时任务…";
export const WEBUI_SCHEDULING_NOT_HELD_TEXT = "本客户端未接管";
export const WEBUI_SCHEDULING_HELD_TEXT = "本客户端已接管";
export const WEBUI_SCHEDULING_OTHER_HOST_HINT =
  "同一台机器上可能还有另一个运行时实例在运行。";

export interface WebuiSchedulingRow {
  readonly cronId: string;
  readonly name: string;
  readonly scheduleLabel: string;
  readonly nextRunLabel: string;
  readonly enabledLabel: string;
  readonly holdLabel: string;
  readonly heldByThisClient: boolean;
  readonly enabled: boolean;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"] as const;
const MINUTE = 60_000;

const pad = (value: number): string => String(value).padStart(2, "0");

/** `YYYY-MM-DD HH:mm` in the viewer's own time zone, without a locale-sensitive formatter. */
export function webuiTimestampLabel(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * A schedule in words.
 *
 * Only the shapes a person actually writes are translated; anything else is returned with its
 * expression intact and marked as not humanized, which the panel shows as-is.
 */
export function describeWebuiCronSchedule(schedule: WebuiCronSchedule): string {
  if (schedule.kind === "once") return `仅一次，${webuiTimestampLabel(schedule.runAtMs)}`;
  const parts = schedule.expression.trim().split(/\s+/u);
  const zone = schedule.timezone ? `（${schedule.timezone}）` : "";
  if (parts.length !== 5) return `自定义：${schedule.expression}${zone}`;
  const [minute = "", hour = "", dayOfMonth = "", month = "", dayOfWeek = ""] = parts;
  if (minute === "*" && hour === "*" && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return `每分钟${zone}`;
  }
  const stepMinutes = /^\*\/(\d+)$/u.exec(minute);
  if (stepMinutes && hour === "*" && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return `每 ${stepMinutes[1]} 分钟${zone}`;
  }
  if (/^\d{1,2}$/u.test(minute) && hour === "*" && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return `每小时第 ${minute} 分钟${zone}`;
  }
  const stepHours = /^\*\/(\d+)$/u.exec(hour);
  if (/^\d{1,2}$/u.test(minute) && stepHours && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return `每 ${stepHours[1]} 小时${zone}`;
  }
  if (
    /^\d{1,2}$/u.test(minute) &&
    /^\d{1,2}$/u.test(hour) &&
    dayOfMonth === "*" &&
    month === "*" &&
    dayOfWeek === "*"
  ) {
    return `每天 ${pad(Number(hour))}:${pad(Number(minute))}${zone}`;
  }
  if (
    /^\d{1,2}$/u.test(minute) &&
    /^\d{1,2}$/u.test(hour) &&
    dayOfMonth === "*" &&
    month === "*" &&
    /^[0-6]$/u.test(dayOfWeek)
  ) {
    return `每周${WEEKDAYS[Number(dayOfWeek)]} ${pad(Number(hour))}:${pad(Number(minute))}${zone}`;
  }
  return `自定义：${schedule.expression}${zone}`;
}

/** When it next runs, relative to the viewer's clock. */
export function describeWebuiCronNextRun(nextRunAtMs: number | undefined, nowMs: number): string {
  if (nextRunAtMs === undefined) return "未安排下一次执行";
  if (nextRunAtMs <= nowMs) return "即将执行";
  const remainingMs = nextRunAtMs - nowMs;
  if (remainingMs < MINUTE) return `约 ${String(Math.max(1, Math.round(remainingMs / 1000)))} 秒后`;
  if (remainingMs < 60 * MINUTE) {
    return `${webuiTimestampLabel(nextRunAtMs)}（约 ${String(Math.round(remainingMs / MINUTE))} 分钟后）`;
  }
  return webuiTimestampLabel(nextRunAtMs);
}

export function webuiSchedulingRow(task: WebuiCronTask, nowMs: number): WebuiSchedulingRow {
  return {
    cronId: task.cronId,
    name: task.name,
    scheduleLabel: describeWebuiCronSchedule(task.schedule),
    nextRunLabel: describeWebuiCronNextRun(task.nextRunAtMs, nowMs),
    enabledLabel: task.enabled ? "已启用" : "已停用",
    holdLabel: task.heldByThisClient ? WEBUI_SCHEDULING_HELD_TEXT : WEBUI_SCHEDULING_NOT_HELD_TEXT,
    heldByThisClient: task.heldByThisClient,
    enabled: task.enabled,
  };
}

export function webuiSchedulingRows(
  tasks: readonly WebuiCronTask[],
  nowMs: number,
): readonly WebuiSchedulingRow[] {
  return tasks.map((task) => webuiSchedulingRow(task, nowMs));
}

// ---------------------------------------------------------------------------------------------
// The editor's draft, and the schedule a draft stands for.
//
// The presets exist so a person never has to type cron for the four schedules they actually want.
// What they choose is converted here, once, into the schedule the task stores — so the panel
// and the runtime never disagree about what "每天 09:00" means.
// ---------------------------------------------------------------------------------------------

export type WebuiCronSchedulePreset = "daily" | "weekly" | "hourly" | "once" | "custom";

export interface WebuiCronDraft {
  readonly name: string;
  /** The agent that executes the task. Required on create: the runtime keeps no default. */
  readonly agentName: string;
  readonly prompt: string;
  readonly preset: WebuiCronSchedulePreset;
  /** `HH:MM`, for the daily and weekly presets. */
  readonly time: string;
  /** `0`–`6`, Sunday first, for the weekly preset. */
  readonly weekday: string;
  /** `0`–`59`, for the hourly preset. */
  readonly minute: string;
  /** A `datetime-local` value, for the once preset. */
  readonly onceAt: string;
  /** The expression the custom preset stores verbatim. */
  readonly expression: string;
  readonly model: string;
  /**
   * Where an official model's calls are paid for, when the draft carries an
   * explicit source. A draft opened from a legacy task with no confirmed source
   * leaves it absent; the editor asks for a concrete account before saving in
   * multi-account mode.
   */
  readonly modelSource?: WebuiModelSource;
  readonly project: string;
  /** A fresh session per run, or a fixed one the person names. */
  readonly sessionId: string;
  /**
   * The recurring schedule's fields the form does not expose, carried from the
   * task this draft was opened from.
   *
   * `timezone` and `maxRuns` are part of the schedule a task stores, but not
   * part of the four presets a person edits here. Rebuilding a schedule from the
   * draft alone therefore dropped them: changing a task's time silently reset a
   * schedule that had been created elsewhere with an explicit zone or run cap.
   * The draft keeps them so the conversion can put them back; the form still
   * shows only the fields it offers, and a draft for a new task carries none.
   */
  readonly retainedSchedule?: WebuiCronRetainedSchedule;
}

/** The recurring-schedule fields the editor keeps without showing them. */
export interface WebuiCronRetainedSchedule {
  readonly timezone?: string;
  readonly maxRuns?: number;
}

export const WEBUI_CRON_PRESET_LABELS: Readonly<Record<WebuiCronSchedulePreset, string>> = {
  daily: "每天",
  weekly: "每周",
  hourly: "每小时",
  once: "仅一次",
  custom: "自定义",
};

export const WEBUI_CRON_EMPTY_DRAFT: WebuiCronDraft = {
  name: "",
  agentName: "",
  prompt: "",
  preset: "daily",
  time: "09:00",
  weekday: "1",
  minute: "0",
  onceAt: "",
  expression: "",
  model: "",
  project: "",
  sessionId: "",
};


/** One account the scheduler can pin a task to, as the directory names it. */
export interface WebuiCronSourceAccount {
  readonly accountRef: string;
  readonly displayName?: string;
}

/** The catalogue row fields the source projection reads. */
export interface WebuiCronCatalogueRow extends WebuiModelSourceFields {
  readonly modelId?: unknown;
  readonly displayName?: unknown;
}

/**
 * The multi-account facts the panel and editor need to show a task's source and
 * refuse an unconfirmed official task. Absent on a host that predates managed
 * accounts, which keeps the historical single-account behaviour.
 */
export interface WebuiCronSourceContext {
  readonly multiAccount: boolean;
  readonly activeAccountRef?: string;
  readonly expectedAccountRevision?: number;
  readonly accounts?: readonly WebuiCronSourceAccount[];
  readonly models?: readonly WebuiCronCatalogueRow[];
}

export interface WebuiCronSourcePresentation {
  /** The model name the card shows, or "使用默认模型". */
  readonly modelLabel: string;
  /** The source caption, absent when the host has no explicit source to show. */
  readonly sourceLabel?: string;
  readonly kind: "legacy" | "pinned" | "provider-owned" | "follow-active" | "unconfirmed";
  /** Whether the task is bound to a concrete source rather than a follow policy. */
  readonly fixed: boolean;
  /** An official task whose source is absent/follow-active in managed mode. */
  readonly unconfirmed: boolean;
  /** The action the person can take to restore a confirmed source. */
  readonly warning?: string;
  readonly accountRef?: string;
}

export type WebuiCronDraftModelSourceResolution =
  | {
      readonly ok: true;
      readonly modelSource?: WebuiModelSource;
      readonly expectedAccountRevision?: number;
    }
  | { readonly ok: false; readonly message: string };

/** Decode a stored cron model string (plain `provider/model` or the JSON form). */
export function webuiCronModelKey(model?: string | null): string | undefined {
  if (typeof model !== "string") return undefined;
  const trimmed = model.trim();
  if (!trimmed) return undefined;
  try {
    return decodeCronModel(trimmed).modelKey;
  } catch {
    return trimmed;
  }
}

function modelKeyParts(modelKey: string | undefined): {
  readonly providerId?: string;
  readonly modelId?: string;
} {
  if (!modelKey) return {};
  const separator = modelKey.indexOf("/");
  if (separator <= 0) return { modelId: modelKey };
  return {
    providerId: modelKey.slice(0, separator),
    modelId: modelKey.slice(separator + 1),
  };
}

function findCronCatalogueRow(
  models: readonly WebuiCronCatalogueRow[] | undefined,
  modelKey: string | undefined,
  preferred: WebuiModelSource | undefined,
): WebuiCronCatalogueRow | undefined {
  if (!models || models.length === 0 || !modelKey) return undefined;
  const { providerId, modelId } = modelKeyParts(modelKey);
  const candidates = models.filter((row) => {
    if (typeof row.providerId !== "string" || typeof row.modelId !== "string") return false;
    if (providerId !== undefined) return row.providerId === providerId && row.modelId === modelId;
    return row.modelId === modelKey || `${row.providerId}/${row.modelId}` === modelKey;
  });
  if (preferred !== undefined) {
    const exact = candidates.find((row) => {
      const source = webuiModelSourceOf(row);
      if (source.kind !== preferred.kind) return false;
      if (source.kind !== "pinned" || preferred.kind !== "pinned") return true;
      return source.accountRef === preferred.accountRef;
    });
    if (exact) return exact;
  }
  return candidates[0];
}

function localModelSourceLabel(
  row: WebuiCronCatalogueRow | undefined,
  providerId: string | undefined,
): string {
  const channel = row
    ? webuiModelChannelLabel(row)
    : providerId === "minimax_api"
      ? "自有 API Key"
      : providerId?.startsWith("custom_provider:")
        ? "自定义供应商"
        : undefined;
  return channel && channel !== "本地配置" ? `本地配置 · ${channel}` : "本地配置";
}

function isProviderOwnedCronModel(
  row: WebuiCronCatalogueRow | undefined,
  providerId: string | undefined,
): boolean {
  if (row) return webuiModelSourceOf(row).kind === "provider-owned";
  if (!providerId) return false;
  return webuiModelSourceOf({ providerId }).kind === "provider-owned";
}

function accountLabelFor(
  accountRef: string,
  context: WebuiCronSourceContext | undefined,
): string {
  const match = context?.accounts?.find((account) => account.accountRef === accountRef);
  const label = match?.displayName?.trim();
  return label || accountRef;
}

/** How one task's model and payment source read in the panel and editor. */
export function webuiCronModelSourcePresentation(
  task: { readonly model?: string | null; readonly modelSource?: unknown },
  context?: WebuiCronSourceContext,
): WebuiCronSourcePresentation {
  const rawModel = typeof task.model === "string" ? task.model.trim() : "";
  const modelKey = webuiCronModelKey(rawModel);
  const parsedSource = parseWebuiModelSource(task.modelSource);
  const invalidSource = task.modelSource !== undefined && parsedSource === undefined;
  const row = findCronCatalogueRow(context?.models, modelKey, parsedSource);
  const modelLabel = rawModel
    ? (typeof row?.displayName === "string" && row.displayName.trim()) ||
      modelKey ||
      rawModel
    : "使用默认模型";
  const multiAccount = context?.multiAccount === true;
  const providerId = modelKeyParts(modelKey).providerId;
  if (invalidSource) {
    return {
      modelLabel,
      sourceLabel: "来源无效",
      kind: "unconfirmed",
      fixed: false,
      unconfirmed: true,
      warning: "模型来源记录无效，请编辑任务重新选择模型来源。",
    };
  }
  if (parsedSource?.kind === "pinned") {
    const label = accountLabelFor(parsedSource.accountRef, context);
    return {
      modelLabel,
      sourceLabel: `固定账号 · ${label}`,
      kind: "pinned",
      fixed: true,
      unconfirmed: false,
      accountRef: parsedSource.accountRef,
    };
  }
  if (parsedSource?.kind === "provider-owned") {
    return {
      modelLabel,
      sourceLabel: localModelSourceLabel(row, providerId),
      kind: "provider-owned",
      fixed: true,
      unconfirmed: false,
    };
  }
  if (parsedSource?.kind === "follow-active") {
    if (multiAccount) {
      return {
        modelLabel,
        sourceLabel: "跟随当前账号（未固定）",
        kind: "follow-active",
        fixed: false,
        unconfirmed: true,
        warning: "该任务仍跟随当前账号，尚未固定执行账号；请编辑任务选择固定账号。",
      };
    }
    return {
      modelLabel,
      sourceLabel: "跟随当前账号",
      kind: "follow-active",
      fixed: true,
      unconfirmed: false,
    };
  }
  if (isProviderOwnedCronModel(row, providerId)) {
    return {
      modelLabel,
      sourceLabel: localModelSourceLabel(row, providerId),
      kind: "provider-owned",
      fixed: true,
      unconfirmed: false,
    };
  }
  if (multiAccount) {
    return {
      modelLabel,
      sourceLabel: "来源未确认",
      kind: "unconfirmed",
      fixed: false,
      unconfirmed: true,
      warning: "官方模型来源未确认，未绑定执行账号；请编辑任务选择固定账号后再运行。",
    };
  }
  return {
    modelLabel,
    kind: "legacy",
    fixed: true,
    unconfirmed: false,
  };
}

/**
 * The model string after picking a catalogue row. A richer encoded task model
 * that names the same provider/model keeps its variant/thinking/contextLimit
 * when the person is only pinning or changing its source; a different model
 * replaces the string with the row's plain `providerId/modelId`.
 */
export function webuiCronModelAfterSourcePick(currentModel: string, pickedValue: string): string {
  const currentKey = webuiCronModelKey(currentModel);
  const pickedKey = webuiCronModelKey(pickedValue);
  return currentModel.trim().startsWith("{") &&
    currentKey !== undefined &&
    pickedKey !== undefined &&
    currentKey === pickedKey
    ? currentModel
    : pickedValue;
}

/**
 * Resolve the source fields a create/update write must carry.
 *
 * On a host without managed accounts the historical string-only contract is
 * kept unchanged. In multi-account mode the write must fix a concrete source:
 * a pinned account for an official model, or provider-owned for a local
 * provider; the follow-active policy and absent legacy official sources are
 * refused so a background task can never drift to another account.
 */
export function resolveWebuiCronDraftModelSource(
  draft: Pick<WebuiCronDraft, "model" | "modelSource">,
  context?: WebuiCronSourceContext,
): WebuiCronDraftModelSourceResolution {
  const model = draft.model.trim();
  const explicit = parseWebuiModelSource(draft.modelSource);
  if (draft.modelSource !== undefined && explicit === undefined) {
    return { ok: false, message: "模型来源无效，请重新选择模型。" };
  }
  if (context?.multiAccount !== true) {
    return {
      ok: true,
      ...(explicit === undefined ? {} : { modelSource: explicit }),
    };
  }
  const expected =
    context.expectedAccountRevision === undefined
      ? {}
      : { expectedAccountRevision: context.expectedAccountRevision };
  if (explicit?.kind === "follow-active") {
    return { ok: false, message: "定时任务需要固定执行账号，请选择具体账号分组的模型。" };
  }
  if (explicit?.kind === "pinned") {
    const accountRef = explicit.accountRef.trim();
    if (!accountRef) {
      return { ok: false, message: "固定账号引用无效，请重新选择模型。" };
    }
    return {
      ok: true,
      modelSource: { kind: "pinned", accountRef },
      ...expected,
    };
  }
  if (explicit?.kind === "provider-owned") {
    return { ok: true, modelSource: explicit };
  }
  if (!model) {
    // "Default model" stays available in managed-account mode: the server
    // resolves the default route at write time and fixes an official model to
    // the active account (or records provider-owned for a local default). The
    // expected account revision rides the write so a stale tab cannot bind a
    // different active account than the one the person saw.
    return { ok: true, ...expected };
  }
  const modelKey = webuiCronModelKey(model);
  const row = findCronCatalogueRow(context.models, modelKey, undefined);
  const providerId = modelKeyParts(modelKey).providerId;
  if (isProviderOwnedCronModel(row, providerId)) {
    return { ok: true, modelSource: { kind: "provider-owned" } };
  }
  return { ok: false, message: "官方模型来源未确认，请重新选择模型以固定执行账号。" };
}

export type WebuiCronScheduleFromDraft =
  | { readonly ok: true; readonly schedule: WebuiCronSchedule }
  | { readonly ok: false; readonly field: "time" | "weekday" | "onceAt" | "expression"; readonly message: string };

const TIME_PATTERN = /^([01]?\d|2[0-3]):([0-5]\d)$/u;

/**
 * A recurring schedule built from an expression, with the fields the form does
 * not show carried over from the task being edited.
 *
 * Present-but-absent matters here: `timezone` is left out when the source had
 * none, rather than written as `undefined` or `""`, so an edit cannot invent a
 * zone the task never had. `maxRuns` travels when it is a number, including `0`.
 */
function recurringSchedule(
  draft: WebuiCronDraft,
  expression: string,
): WebuiCronSchedule {
  const retained = draft.retainedSchedule;
  const timezone = retained?.timezone;
  const maxRuns = retained?.maxRuns;
  return {
    kind: "recurring",
    expression,
    ...(typeof timezone === "string" && timezone !== "" ? { timezone } : {}),
    ...(typeof maxRuns === "number" ? { maxRuns } : {}),
  };
}

/** The schedule a draft stands for, or the field that stopped it. */
export function webuiCronScheduleFromDraft(
  draft: WebuiCronDraft,
  nowMs: number,
): WebuiCronScheduleFromDraft {
  if (draft.preset === "custom") {
    const expression = draft.expression.trim();
    if (expression.split(/\s+/u).filter(Boolean).length !== 5) {
      return { ok: false, field: "expression", message: "自定义表达式需要五段。" };
    }
    return { ok: true, schedule: recurringSchedule(draft, expression) };
  }
  if (draft.preset === "once") {
    const runAtMs = Date.parse(draft.onceAt);
    if (!Number.isFinite(runAtMs)) {
      return { ok: false, field: "onceAt", message: "请选择执行时间。" };
    }
    if (runAtMs <= nowMs) {
      return { ok: false, field: "onceAt", message: "执行时间需要晚于现在。" };
    }
    // A one-off schedule has no zone or run cap to carry, and inventing one
    // would attach recurring-schedule fields to a schedule that has none.
    return { ok: true, schedule: { kind: "once", runAtMs } };
  }
  if (draft.preset === "hourly") {
    const minute = Number(draft.minute);
    if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
      return { ok: false, field: "time", message: "分钟需要在 0 到 59 之间。" };
    }
    return { ok: true, schedule: recurringSchedule(draft, `${String(minute)} * * * *`) };
  }
  const match = TIME_PATTERN.exec(draft.time.trim());
  if (!match) return { ok: false, field: "time", message: "时间格式需要是 HH:MM。" };
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (draft.preset === "daily") {
    return {
      ok: true,
      schedule: recurringSchedule(draft, `${String(minute)} ${String(hour)} * * *`),
    };
  }
  const weekday = Number(draft.weekday);
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
    return { ok: false, field: "weekday", message: "星期需要在周日到周六之间。" };
  }
  return {
    ok: true,
    schedule: recurringSchedule(draft, `${String(minute)} ${String(hour)} * * ${String(weekday)}`),
  };
}

/** The draft an existing task opens in, so editing does not start from a blank form. */
export function webuiCronDraftFromTask(task: WebuiCronTask): WebuiCronDraft {
  // The recurring schedule's zone and run cap are not edited by this form, but
  // they belong to the schedule: a draft that dropped them would rebuild the
  // schedule without them on the next save.
  const retainedSchedule: WebuiCronRetainedSchedule | undefined =
    task.schedule.kind === "recurring" &&
    (task.schedule.timezone !== undefined || task.schedule.maxRuns !== undefined)
      ? {
          ...(task.schedule.timezone === undefined ? {} : { timezone: task.schedule.timezone }),
          ...(task.schedule.maxRuns === undefined ? {} : { maxRuns: task.schedule.maxRuns }),
        }
      : undefined;
  const draft: WebuiCronDraft = {
    ...WEBUI_CRON_EMPTY_DRAFT,
    ...(retainedSchedule === undefined ? {} : { retainedSchedule }),
    name: task.name,
    agentName: task.agentName,
    prompt: task.prompt,
    model: task.model ?? "",
    ...(task.modelSource === undefined ? {} : { modelSource: task.modelSource }),
    project: task.project ?? "",
    sessionId: task.sessionTarget.mode === "sessionId" ? (task.sessionTarget.sessionId ?? "") : "",
  };
  if (task.schedule.kind === "once") {
    const date = new Date(task.schedule.runAtMs);
    const local = `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return { ...draft, preset: "once", onceAt: local };
  }
  const fields = task.schedule.expression.trim().split(/\s+/u);
  if (fields.length !== 5) return { ...draft, preset: "custom", expression: task.schedule.expression };
  const [minute = "", hour = "", dom = "", month = "", dow = ""] = fields;
  // A step (`*`/`*/5`) has no field in the preset forms, and mapping it onto one would build a draft
  // this module's own converter rejects — so anything but plain digits stays custom.
  const plain = (field: string): boolean => /^\d+$/u.test(field);
  if (dom === "*" && month === "*" && dow === "*" && plain(minute)) {
    if (hour === "*") return { ...draft, preset: "hourly", minute };
    if (plain(hour)) return { ...draft, preset: "daily", time: `${pad(Number(hour))}:${pad(Number(minute))}` };
    return { ...draft, preset: "custom", expression: task.schedule.expression };
  }
  if (dom === "*" && month === "*" && /^[0-6]$/u.test(dow) && plain(minute) && plain(hour)) {
    return {
      ...draft,
      preset: "weekly",
      weekday: dow,
      time: `${pad(Number(hour))}:${pad(Number(minute))}`,
    };
  }
  return { ...draft, preset: "custom", expression: task.schedule.expression };
}

// ---------------------------------------------------------------------------------------------
// Run history rows.
//
// A run says three things the panel must not blur: where it came from, how it ended, and which
// session it produced. A failed run shows its code, because "failed" without the reason is a row a
// person cannot act on.
// ---------------------------------------------------------------------------------------------

export const WEBUI_CRON_RUN_SOURCE_LABELS = { manual: "手动", scheduled: "定时" } as const;
export const WEBUI_CRON_RUN_STATUS_LABELS = {
  pending: "执行中",
  delivered: "已完成",
  failed: "失败",
} as const;

export interface WebuiCronRunRow {
  readonly runId: string;
  readonly sourceLabel: string;
  readonly statusLabel: string;
  readonly whenLabel: string;
  readonly sessionId?: string;
  /** The failure code, when the run failed. */
  readonly failureLabel?: string;
  readonly run: WebuiCronRun;
}

export function webuiCronRunRows(runs: readonly WebuiCronRun[]): readonly WebuiCronRunRow[] {
  return runs.map((run) => ({
    runId: run.runId,
    sourceLabel: WEBUI_CRON_RUN_SOURCE_LABELS[run.triggerSource],
    statusLabel: WEBUI_CRON_RUN_STATUS_LABELS[run.status],
    whenLabel: webuiTimestampLabel(run.createdAtMs),
    ...(run.sessionId === undefined ? {} : { sessionId: run.sessionId }),
    ...(run.errorCode === undefined ? {} : { failureLabel: run.errorCode }),
    run,
  }));
}

/**
 * Whether two drafts describe the same schedule.
 *
 * An update that carries an unchanged schedule still reschedules the job: the runtime bumps the
 * definition's generation and resets its run counter, and a `once` task that already fired stops
 * being editable because its time is no longer in the future. So "did the schedule change" has to be
 * answerable without converting it.
 */
export function webuiCronScheduleUnchanged(
  draft: WebuiCronDraft,
  initial: WebuiCronDraft,
): boolean {
  return (
    draft.preset === initial.preset &&
    draft.time === initial.time &&
    draft.weekday === initial.weekday &&
    draft.minute === initial.minute &&
    draft.onceAt === initial.onceAt &&
    draft.expression === initial.expression
  );
}

/**
 * The update request a draft becomes, or the field that stopped it.
 *
 * `schedule` is present only when the schedule changed. That is the whole reason this lives in the
 * projection rather than in the component: it is a rule about what the wire may carry.
 *
 * `model` and `project` are always carried, as a value or as an explicit `null`. The shared update
 * contract treats an absent field as "leave it" and `null` as "clear it", so omitting a blank field
 * left the old value in place: clearing a task's model or project in this editor did nothing. The
 * editor always saves the whole form it shows, so a blank field is a decision, not an omission.
 */
export function webuiCronUpdateRequest(
  draft: WebuiCronDraft,
  initial: WebuiCronDraft,
  task: WebuiCronTask,
  nowMs: number,
  sourceContext?: WebuiCronSourceContext,
): { readonly ok: true; readonly request: WebuiCronTaskUpdateRequest }
  | { readonly ok: false; readonly message: string } {
  if (draft.name.trim() === "") return { ok: false, message: "名称不能为空。" };
  if (draft.prompt.trim() === "") return { ok: false, message: "请求不能为空。" };
  const unchanged = webuiCronScheduleUnchanged(draft, initial);
  const converted = unchanged ? undefined : webuiCronScheduleFromDraft(draft, nowMs);
  if (converted !== undefined && !converted.ok) {
    return { ok: false, message: converted.message };
  }
  const source = resolveWebuiCronDraftModelSource(draft, sourceContext);
  if (!source.ok) return { ok: false, message: source.message };
  const model = draft.model.trim();
  const project = draft.project.trim();
  return {
    ok: true,
    request: {
      cronId: task.cronId,
      name: draft.name,
      prompt: draft.prompt,
      ...(converted === undefined ? {} : { schedule: converted.schedule }),
      sessionTarget: draft.sessionId.trim()
        ? { mode: "sessionId" as const, sessionId: draft.sessionId.trim() }
        : { mode: "new" as const },
      model: model === "" ? null : model,
      ...(source.modelSource === undefined ? {} : { modelSource: source.modelSource }),
      ...(source.expectedAccountRevision === undefined
        ? {}
        : { expectedAccountRevision: source.expectedAccountRevision }),
      project: project === "" ? null : project,
    },
  };
}
