// Slash palette for the composer hinting model.
//
// Uses three data pools (built-in commands, the plugin
// registry, and the skills resolver), sectioning, and ranked filtering (exact,
// prefix, substring, then a subsequence pass so a shortened query still finds
// its row).
// The built-in list covers the composer modes plus every name the harness
// port's `runCommand` accepts; behavior fields keep the same record shape.
//
// See `packages/webui/docs/design/design-language.md` for the visual language.
// The shared vocabulary lives in `../contracts/slash-command.ts`.

import type { ReactElement } from "react";
import {
  applyWebuiSlashLiteMode,
  sectionWebuiSlashPalette,
  type SlashDirectAction,
  type SlashSendIntent,
  type WebuiSlashPaletteFields,
} from "../contracts/slash-command.js";
import {
  WebuiIconCommandCompact,
  WebuiIconCommandGoal,
  WebuiIconCommandHelp,
  WebuiIconCommandPlan,
  WebuiIconCommandStatus,
  WebuiIconCommandUsage,
  WebuiIconModel,
  WebuiIconNewTask,
  WebuiIconSites,
  WebuiIconSkillGeneric,
} from "../../../shell/icons.js";

/**
 * Three states a slash command can be in at runtime. Distinct from the
 * static `supported` flag (a boolean capability declaration):
 *   - `runnable`            — `supported: true` AND the name is in
 *                             `WEBUI_RUN_COMMAND_NAMES`. Submit dispatches
 *                             the host's `runCommand` capability.
 *   - `inert-wired`         — `supported: true` BUT the name is NOT in
 *                             `WEBUI_RUN_COMMAND_NAMES` (skills, for example).
 *                             Click inserts `/<name> ` into the composer; the
 *                             submit path treats the slash as a user message
 *                             the user can edit before sending — the same as the
 *                             default behaviour for entries without
 *                             `composerMode` / `sendIntent` / `directAction`.
 *   - `inert-unsupported`   — `supported: false`. The host port is not
 *                             wired. The row renders inert (aria-disabled,
 *                             no click, no hover tint, dimmed icon + label +
 *                             description); clicking is a no-op.
 *
 * The boolean `supported` flag stays the wire shape; the classification is
 * the runtime decision `classifyWebuiSlashCommand` makes on top of it. No
 * `supported: "fallback"` literal was added — runtime classification is the
 * same as the original capability check, just spelled out as three states
 * for the submit pipeline to dispatch on without renaming `supported`.
 */
/**
 * One row in the slash palette. Keeps the same record shape so a future
 * `listSkills` RPC can be slotted into `resolveWebuiSkills` without renaming.
 *
 * `supported` is the WebUI-specific capability flag — entries where the
 * harness port is not wired render as inert rows (`aria-disabled`, no click,
 * no hover tint, dimmed icon + label + description). The runtime
 * classification (see `WebuiCommandClassification`) extends this with the
 * `inert-wired` state for supported-but-not-runnable entries (skills).
 */
export interface SlashCommandEntry extends WebuiSlashPaletteFields {
  readonly icon: (props: { className?: string }) => ReactElement;
  readonly sendIntent?: SlashSendIntent;
  readonly directAction?: SlashDirectAction;
  readonly slashPrompt?: string;
  readonly paletteDescriptionClassName?: string;
  readonly source_kind?: string;
  /** A `/` command registered by a plugin extension for this session. */
  readonly extensionCommand?: boolean;
  /**
   * WebUI-specific capability flag — three states described above:
   *   - `true`  → host port wired; dispatch as runnable if the name is in
   *               WEBUI_RUN_COMMAND_NAMES, otherwise inert-wired.
   *   - `false` → host port not wired; render inert-unsupported.
   */
}

/**
 * Built-in commands. The sectioning pass places registered plugin commands
 * after these entries, then the dynamically resolved skills.
 *
 * Capability gating today is the static `supported` flag. Goal is backed by
 * the goal operations, plan entry is backed by the send-message
 * `plan-entry` intent, and every name in `WEBUI_RUN_COMMAND_NAMES` is backed
 * by the harness port's `runCommand` — `runtime/commands/runner.ts` routes
 * `help` to the descriptor list, `new` to `createSession`, `compact` to
 * `requestCompaction`, `status` to `getAccountStatus`/`getSession`, `usage`
 * to `getSessionUsage`, and `model` to `listModels`/`selectModel`; the
 * operation is registered in `server/operation/operations.ts`. Commands
 * without a WebUI path remain inert until their transport is wired.
 *
 * The run-command rows sit after the composer modes and keep the `/help`
 * order of `WEBUI_RUN_COMMAND_NAMES`, so the palette and `/help` list the
 * same vocabulary in the same order.
 */
export const WEBUI_BUILTIN_COMMANDS: readonly SlashCommandEntry[] = [
  {
    name: "goal",
    displayName: "goal",
    label: "目标",
    description: "为当前会话设置或更新目标",
    source_type: -1,
    composerMode: "goal",
    icon: WebuiIconCommandGoal,
    supported: true,
  },
  {
    name: "plan",
    displayName: "plan",
    label: "计划",
    description: "执行前先梳理复杂任务",
    source_type: -1,
    composerMode: "plan",
    icon: WebuiIconCommandPlan,
    supported: true,
  },
  {
    name: "help",
    displayName: "help",
    label: "帮助",
    description: "查看可用斜杠命令列表",
    source_type: -1,
    icon: WebuiIconCommandHelp,
    supported: true,
  },
  {
    name: "new",
    displayName: "new",
    label: "新会话",
    description: "在当前工作区新建一个会话",
    source_type: -1,
    icon: WebuiIconNewTask,
    supported: true,
  },
  {
    name: "compact",
    displayName: "compact",
    label: "压缩",
    description: "压缩当前会话上下文；可附带说明，如 /compact 保留代码变更",
    source_type: -1,
    icon: WebuiIconCommandCompact,
    supported: true,
  },
  {
    name: "status",
    displayName: "status",
    label: "状态",
    description: "查看当前会话的账号、模型与工作区状态",
    source_type: -1,
    icon: WebuiIconCommandStatus,
    supported: true,
  },
  {
    name: "usage",
    displayName: "usage",
    label: "用量",
    description: "查看当前会话的用量统计",
    source_type: -1,
    icon: WebuiIconCommandUsage,
    supported: true,
  },
  {
    name: "model",
    displayName: "model",
    label: "模型",
    description: "查看模型列表；可附带名称切换模型，如 /model provider/model",
    source_type: -1,
    icon: WebuiIconModel,
    supported: true,
  },
];

/**
 * Plugin registry: a fixed name → metadata
 * table for entries that should sit between the built-in commands and the
 * skills section. Exactly one is registered — deploy-website.
 *
 * The WebUI's harness port has no deploy path today, so the entry renders
 * inert; the row is present, just non-functional.
 */
export const WEBUI_PLUGIN_REGISTRY: Record<
  string,
  Pick<
    SlashCommandEntry,
    | "name"
    | "displayName"
    | "label"
    | "description"
    | "source_type"
    | "icon"
    | "paletteSection"
    | "supported"
  >
> = {
  "deploy-website": {
    name: "deploy-website",
    displayName: "deploy-website",
    label: "网站部署",
    description:
      "支持静态网站部署，适合前端网站分享、作品展示和快速发布。",
    source_type: -1,
    icon: WebuiIconSites,
    paletteSection: "special",
    supported: false,
  },
};

/**
 * Static skill catalogue (fallback). The harness port now exposes a
 * `listSkills(agentName, ...)` RPC, so `resolveWebuiSlashSkills` prefers
 * the harness-supplied registry when available. The four `mavis-*`
 * fixtures below (descriptions quoted verbatim from the local
 * `~/.hermes/skills` registry) ship as the fallback path: when the
 * harness port rejects, returns an empty list, or is not wired at all,
 * the resolver returns these fixtures so the popover stays usable.
 *
 * Skills are `supported: true` so the popover row is clickable in 1:1 with
 * a live row. Clicking inserts `/<skill-name> ` into the composer; the
 * submit path doesn't dispatch `runCommand` for skill names (they're not
 * in `WEBUI_RUN_COMMAND_NAMES`), so the slash becomes a user message that
 * the user can edit before sending — the same default
 * behaviour for entries without `composerMode` / `sendIntent` /
 * `directAction`.
 */
export const WEBUI_SKILL_FIXTURES: readonly SlashCommandEntry[] = [
  {
    name: "ask-matt",
    displayName: "ask-matt",
    label: "ask-matt",
    description: "Ask which skill or flow fits your situation.",
    source_type: 1,
    source_kind: "plugin",
    icon: WebuiIconSkillGeneric,
    paletteSection: "skills",
    supported: true,
  },
  {
    name: "code-review",
    displayName: "code-review",
    label: "code-review",
    description:
      "Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards and Spec.",
    source_type: 1,
    source_kind: "plugin",
    icon: WebuiIconSkillGeneric,
    paletteSection: "skills",
    supported: true,
  },
  {
    name: "codebase-design",
    displayName: "codebase-design",
    label: "codebase-design",
    description:
      "Shared vocabulary for designing deep modules. Use when the user wants to introduce, redesign, or reshape a module's interface.",
    source_type: 1,
    source_kind: "plugin",
    icon: WebuiIconSkillGeneric,
    paletteSection: "skills",
    supported: true,
  },
  {
    name: "diagnosing-bugs",
    displayName: "diagnosing-bugs",
    label: "diagnosing-bugs",
    description:
      "Diagnosis loop for hard bugs and performance regressions. Use when the user reports something broken, throwing, or slow.",
    source_type: 1,
    source_kind: "plugin",
    icon: WebuiIconSkillGeneric,
    paletteSection: "skills",
    supported: true,
  },
];

/**
 * Minimal projection of the runtime roster's `SkillInfo` the slash palette
 * needs. The roster ships only these fields, so the popover can render without
 * dragging the full `SkillInfo` shape across the websocket.
 *
 * `sourceKind` and `sourceType` are the runtime's own: they say where the
 * skill came from, and the palette's display rules read them. `enabled` says
 * whether the skill is turned off — a turned-off skill is not offered.
 */
export interface WebuiSlashSkillSummary {
  readonly name: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly enabled?: boolean;
  readonly sourceKind?: string;
  readonly sourceType?: number;
}

/**
 * Skills resolver outcome — the three states the resolver can land in.
 *
 *   - `harness`           — the harness port returned one or more skills.
 *                          The popover shows the live registry.
 *   - `harness-empty`     — the harness port returned successfully with
 *                          an empty list. We keep the fixtures so the
 *                          popover still surfaces the local skill
 *                          catalogue, but the caller can tell the harness
 *                          was reachable. UI may show a "harness had no
 *                          skills" hint.
 *   - `fixtures-fallback` — the harness port was unavailable (no fetcher
 *                          supplied, or the call rejected). The fixtures
 *                          carry the popover, and the caller should pin
 *                          the fallback path with diagnostics.
 *
 * The `source` tag is the production consumer of the three-state
 * classification: callers gate features (icons, support flags, harness
 * diagnostics) on it; the popover rendering stays unchanged.
 */
export type WebuiSlashResolveSource =
  | "harness"
  | "harness-empty"
  | "fixtures-fallback";

export interface WebuiSlashSkillsResult {
  readonly source: WebuiSlashResolveSource;
  readonly skills: readonly SlashCommandEntry[];
}

/**
 * Skills resolver. Follows the `listSkillHub` (signed-out web) /
 * `listSkills(agentName, ...)` split.
 *
 * The harness port now exposes a `listSkills` RPC, so the preferred path
 * is `fetcher()` — the returned skills replace the fixture set above. If
 * the call rejects (port unavailable, RPC error, network drop) we keep the
 * fixtures so the popover stays usable rather than going empty.
 *
 * `WEBUI_PLUGIN_REGISTRY` is always merged in regardless of the fetcher
 * outcome; its entries sit in the `special` section so the sectioning pass
 * routes them to the default row, not under the `技能` divider.
 *
 * Returns a tagged result so callers can react to the three resolution
 * outcomes (harness / harness-empty / fixtures-fallback) — see
 * `WebuiSlashResolveSource`.
 */
export async function resolveWebuiSlashSkills(options?: {
  readonly fetcher?: () => Promise<readonly WebuiSlashSkillSummary[]>;
}): Promise<WebuiSlashSkillsResult> {
  const pluginEntries = Object.values(WEBUI_PLUGIN_REGISTRY).map((entry) => ({
    ...entry,
    display_name: entry.label,
    display_description: entry.description,
    source_kind: "plugin",
  }));
  const resolved = await resolveSkillEntries(options?.fetcher);
  return {
    source: resolved.source,
    skills: [...pluginEntries, ...resolved.skills],
  };
}

async function resolveSkillEntries(
  fetcher?: () => Promise<readonly WebuiSlashSkillSummary[]>,
): Promise<{ source: WebuiSlashResolveSource; skills: SlashCommandEntry[] }> {
  if (fetcher) {
    try {
      const skills = await fetcher();
      const fromHarness = skills.map(slashSkillSummaryToEntry);
      if (fromHarness.length > 0) {
        return { source: "harness", skills: fromHarness };
      }
      // Harness returned successfully but with no skills. Don't substitute
      // the fixtures silently — surface the empty result so callers can
      // distinguish it from a port failure.
      return { source: "harness-empty", skills: [] };
    } catch {
      // Swallow and fall through to fixtures so a malformed probe entry stays
      // a recoverable problem rather than an empty popover.
    }
  }
  return { source: "fixtures-fallback", skills: [...WEBUI_SKILL_FIXTURES] };
}

/**
 * Converts a single harness skill summary into the popover's row shape. The
 * mapping is intentionally tiny: name → name, displayName → label /
 * displayName, description → description. Everything else (icon, palette
 * section, supported) is filled in here so callers don't have to repeat the
 * wiring. Exported so the composer can re-section the palette from the live
 * registry without going through the async resolver twice.
 */
export function slashSkillSummaryToEntry(
  skill: WebuiSlashSkillSummary,
): SlashCommandEntry {
  const name = skill.name;
  // The palette shows the skill's NAME — the token the user types — and not
  // the runtime's display name. A built-in
  // skill the runtime prefixes with the agent's own name loses that prefix
  // ("mavis-doctor" reads as "doctor"), because the prefix names the owner and
  // not the skill. A plugin skill keeps its namespaced name: that is the token
  // its plugin answers to.
  const displayName =
    skill.sourceKind !== "plugin" &&
    skill.sourceType === 1 &&
    name.startsWith("mavis-")
      ? name.slice("mavis-".length)
      : name;
  return {
    name,
    displayName,
    label: displayName,
    description: skill.description ?? "",
    source_type: 1,
    ...(skill.sourceKind ? { source_kind: skill.sourceKind } : {}),
    // One icon for every skill: the palette is a list of commands, and a
    // per-name glyph says "this one is special" about whichever four names the
    // table happened to know. A skill's identity is its name, which the row
    // already shows.
    icon: WebuiIconSkillGeneric,
    paletteSection: "skills",
    supported: true,
  };
}

/**
 * The default section holds built-ins plus entries whose `paletteSection` is
 * `"special"` (currently `deploy-website`); the skills section holds
 * everything else. The order is preserved within each section.
 */
/**
 * Composed API: section + lite-mode filter. Returns the static slice; the
 * caller resolves the skills pool first (`resolveWebuiSlashSkills`), because
 * the skills come from a runtime IPC call.
 */
export function buildWebuiSlashPalette(options: {
  readonly skills?: readonly SlashCommandEntry[];
  readonly lite?: boolean;
}): SlashCommandEntry[] {
  const skills = options.skills ?? [];
  const sectioned = sectionWebuiSlashPalette(WEBUI_BUILTIN_COMMANDS, skills);
  return applyWebuiSlashLiteMode(sectioned, !!options.lite);
}

/**
 * Names the harness port's `runCommand` accepts. Mirrors the server-side
 * validation list in `packages/webui/src/server/operations.ts`; the
 * `WebuiRunCommandName` literal union is the single source of truth on the
 * client side. `isWebuiRunnableCommand` narrows a `SlashCommandEntry` so
 * the submit handler can pass `command.name` to `runCommand` without an
 * unsafe cast.
 */
/**
 * Pure three-state classification of a slash command. Pairs with
 * `isWebuiRunnableCommand` (a boolean narrowing predicate); the
 * classification is the broader decision the popover / submit pipeline
 * dispatches on.
 *
 * Behaviour table:
 *
 *   | entry.supported | name ∈ WEBUI_RUN_COMMAND_NAMES | classification        |
 *   |------------------|-------------------------------|----------------------|
 *   | true             | yes                           | runnable             |
 *   | true             | no                            | inert-wired          |
 *   | false            | yes                           | inert-unsupported    |
 *   | false            | no                            | inert-unsupported    |
 *
 * The split between `inert-wired` and `inert-unsupported` matters because
 * the submit path treats `inert-wired` rows as editable user messages (the
 * slash becomes the start of the draft the user keeps typing) while
 * `inert-unsupported` rows render as inert UI (no click, no hover tint).
 * `resolveWebuiSubmissionIntent` already implements the runtime version of
 * this table; this function exists to give the tests a typed handle on the
 * classification without going through the React component.
 */
