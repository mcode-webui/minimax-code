// PTC (Programmatic Tool Calling) transcript projection.
//
// In a PTC turn the model calls one outer `run_code` tool whose QuickJS program
// dispatches ordinary tools as child calls. The runtime sends each child as a
// normal tool call carrying `parent_tool_call_id` (streaming chunks) or
// `parentToolCallId` (normalised records), so the client's job is presentational:
// hide the outer container, show its child calls where the program ran, and
// surface the program row only when it failed without child rows to show.
//
// This mirrors Desktop 3.1.24's transcript flattening (`archon` chunk PTC parts
// projection). A native transcript is returned unchanged — the same array — so
// the non-PTC path pays nothing.
//
// The parent field is deliberately read from both spellings: the live stream
// carries the runtime's snake_case event payload while a normalised record may
// be camelCase. Reading only one would make PTC grouping work on exactly one of
// the two paths.
//
// Both paths carry the field now: the history view (`SessionToolCallView`)
// carries `toolCallId` on every call and `parentToolCallId` on a child, and the
// projection matches on the call id so a reloaded session groups exactly like
// the live one. The module never invents a parent.

import {
  toolCallInputText,
  toolCallName,
  toolCallResultText,
  toolCallStatus,
} from "./tool-projection.js";

const OUTER_TOOL_NAME = "run_code";
const PTC_ERROR_TAG = /<ptc_error[^>]*>([\s\S]*?)<\/ptc_error>/g;

/** The part shape this projection reads. Kept structural so the caller's own
 *  part union survives the round trip. */
export interface WebuiPtcPart {
  readonly id: string;
  readonly type: string;
}

/** A transcript part as this module reads it: the caller's own part union is
 *  assignable, so the same array type is returned after flattening. */
export interface WebuiPtcToolPart extends WebuiPtcPart {
  readonly content?: string;
  readonly toolCall?: Record<string, unknown>;
  /** The runtime's persisted spelling (`parts[].tool_call`). */
  readonly tool_call?: Record<string, unknown>;
}

interface WithToolCall {
  readonly toolCall?: Record<string, unknown>;
  readonly tool_call?: Record<string, unknown>;
}

function toolOf(part: WebuiPtcPart & WithToolCall): Record<string, unknown> | undefined {
  if (part.type !== "tool_call") return undefined;
  return part.toolCall ?? part.tool_call;
}

/** The call's own id: the normalised history view spells it `toolCallId`, the
 *  live payload may carry `id`/`tool_call_id`, and the client's own part id is
 *  only a fallback. Parent ids always reference this call id, never a part id. */
export function ptcToolCallId(tool: Record<string, unknown>): string | undefined {
  const value = tool.toolCallId ?? tool.id ?? tool.tool_call_id;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** The parent call id of a PTC child call, in either wire spelling. */
export function ptcParentToolCallId(
  tool: Record<string, unknown>,
): string | undefined {
  const value = tool.parentToolCallId ?? tool.parent_tool_call_id;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function hasPluginProvenances(tool: Record<string, unknown>): boolean {
  const value = tool.pluginProvenances ?? tool.plugin_provenances;
  return Array.isArray(value) && value.length > 0;
}

/**
 * The outer program call: `run_code`, not itself a child, and not a plugin's
 * own provenance-bearing call. Desktop's rule is exactly these three clauses;
 * a plugin call that happens to be named `run_code` keeps its normal row.
 */
export function isPtcOuterCall(tool: Record<string, unknown>): boolean {
  return (
    toolCallName(tool).toLowerCase() === OUTER_TOOL_NAME &&
    ptcParentToolCallId(tool) === undefined &&
    !hasPluginProvenances(tool)
  );
}

/** The program's own title: the model's `description` argument, or `undefined`
 *  so the caller falls back to the 「运行代码」 label. */
export function ptcRunCodeTitle(
  tool: Record<string, unknown>,
): string | undefined {
  if (!isPtcOuterCall(tool)) return undefined;
  const raw = toolCallInputText(tool);
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const description = (parsed as Record<string, unknown>).description;
      if (typeof description === "string" && description.trim())
        return description.trim();
    }
  } catch {
    // A non-JSON argument string carries no description field.
  }
  return undefined;
}

/**
 * The program's error text, cleaned the way Desktop cleans it: the structured
 * `error`, otherwise every `<ptc_error>` fragment, otherwise the result text
 * before the argument echo the runtime appends to an unknown-tool error.
 */
export function ptcErrorText(
  tool: Record<string, unknown>,
): string | undefined {
  const direct = tool.error ?? tool.tool_call_error ?? tool.toolCallError;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const result = toolCallResultText(tool);
  if (!result) return undefined;
  const fragments: string[] = [];
  PTC_ERROR_TAG.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PTC_ERROR_TAG.exec(result)) !== null) {
    const fragment = match[1]?.trim();
    if (fragment) fragments.push(fragment);
  }
  if (fragments.length > 0) return fragments.join("\n\n");
  const echo = result.indexOf("\n\nReceived arguments:");
  if (echo >= 0) {
    const cut = result.slice(0, echo).trim();
    return cut || undefined;
  }
  return undefined;
}

export interface WebuiFlattenedPtcParts<T extends WebuiPtcPart> {
  readonly parts: readonly T[];
  /**
   * True when a running outer program has no visible row of its own.
   *
   * The transcript's live-turn activity indicator is the loader for this state
   * in the WebUI: it already renders while the turn is live, so the hidden row
   * does not need a second animation of its own.
   */
  readonly hasHiddenRunningProgram: boolean;
}

/**
 * Merge a streamed call's chunks by id before flattening.
 *
 * The live stream carries the same call several times: an early chunk with the
 * name and arguments, a later one with the result. Desktop merges those chunks
 * (later field values win) and emits the call from its first position; dropping
 * the later chunk instead would lose the result. Returns the original array when
 * no outer call exists, so a native transcript pays nothing.
 */
function mergePartsById<T extends WebuiPtcPart>(parts: readonly T[]): Map<string, T> {
  const merged = new Map<string, T>();
  for (const part of parts) {
    const tool = toolOf(part as T & WithToolCall);
    if (!tool) continue;
    // Chunks of one call merge by the call id when the wire has one: a live
    // frame's part id is not guaranteed to be stable across chunks, while the
    // tool call id is.
    const key = ptcToolCallId(tool) ?? part.id;
    if (!key) continue;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, part);
      continue;
    }
    const existingTool = toolOf(existing as T & WithToolCall) ?? {};
    merged.set(key, { ...existing, toolCall: { ...existingTool, ...tool } });
  }
  return merged;
}

/**
 * Replace each outer `run_code` part with its child calls in the same position.
 *
 * Matching uses the call id, not the part id: the normalised history view
 * (`SessionToolCallView`) carries `toolCallId` and children carry
 * `parentToolCallId`, while a streamed part may use its own part id. Keying the
 * outer set on the call id makes the same projection work on both paths.
 *
 * - no outer call: the input array is returned as-is;
 * - an outer call with children: children take its place, the container row is
 *   dropped (and so are the children's own later positions);
 * - an outer call that failed with no child row: the container row stays, so
 *   the failure is readable;
 * - an outer call that produced no child and no error: dropped.
 */
export function flattenPtcParts<T extends WebuiPtcPart>(
  parts: readonly T[],
): WebuiFlattenedPtcParts<T> {
  const merged = mergePartsById(parts);
  const outerPartIds = new Set<string>();
  const outerCallIds = new Set<string>();
  for (const part of parts) {
    const tool = toolOf(part as T & WithToolCall);
    if (!tool || !isPtcOuterCall(tool)) continue;
    outerPartIds.add(part.id);
    const callId = ptcToolCallId(tool);
    if (callId) outerCallIds.add(callId);
  }
  if (outerPartIds.size === 0 && outerCallIds.size === 0)
    return { parts, hasHiddenRunningProgram: false };

  const isOuterParent = (id: string): boolean =>
    outerPartIds.has(id) || outerCallIds.has(id);

  const childrenByParent = new Map<string, T[]>();
  for (const [key, part] of merged) {
    const tool = toolOf(part as T & WithToolCall);
    if (!tool) continue;
    const parent = ptcParentToolCallId(tool);
    if (!parent || !isOuterParent(parent)) continue;
    const children = childrenByParent.get(parent) ?? [];
    children.push(part);
    childrenByParent.set(parent, children);
  }

  const flattened: T[] = [];
  const emittedOuters = new Set<string>();
  let hasHiddenRunningProgram = false;
  for (const part of parts) {
    const tool = toolOf(part as T & WithToolCall);
    if (!tool) {
      flattened.push(part);
      continue;
    }
    const callId = ptcToolCallId(tool);
    const outerKey = callId ?? part.id;
    if (outerPartIds.has(part.id) || (callId !== undefined && outerCallIds.has(callId))) {
      if (emittedOuters.has(outerKey)) continue;
      emittedOuters.add(outerKey);
      const call = merged.get(outerKey) ?? merged.get(part.id) ?? part;
      const callTool = toolOf(call as T & WithToolCall) ?? tool;
      const status = toolCallStatus(callTool);
      if (status === "running" || status === "pending")
        hasHiddenRunningProgram = true;
      const children =
        childrenByParent.get(callId ?? part.id) ??
        childrenByParent.get(part.id) ??
        [];
      if (children.length > 0) {
        flattened.push(...children);
        continue;
      }
      if (status === "error" || ptcErrorText(callTool) !== undefined)
        flattened.push(call);
      continue;
    }
    const parent = ptcParentToolCallId(tool);
    if (parent && isOuterParent(parent)) continue;
    flattened.push(part);
  }
  return { parts: flattened, hasHiddenRunningProgram };
}

/**
 * Whether a message contains a running PTC program whose own row is hidden.
 *
 * The transcript's live-turn loader is what shows this state to the reader, so
 * the view model reads this flag for the message it is about to project instead
 * of getting an empty part list and no indication at all.
 */
export function hasHiddenRunningPtcProgram(parts: readonly WebuiPtcToolPart[]): boolean {
  return flattenPtcParts(parts).hasHiddenRunningProgram;
}
