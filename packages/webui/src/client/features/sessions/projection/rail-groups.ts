// The rail's grouping, labelling and search rules.
//
// These are the decisions about *which* sessions and projects the rail shows and
// in what order, with no React in them: the project grouping the rail
// is built on, the pin-then-recency order inside a group, the label a row
// renders, and the two search predicates (a session, and a project row).
//
// They were declared inside `SessionRail.tsx` — a presentation module —
// so the rules could only be exercised through a component that has to be
// rendered to run at all. They are the same bodies, moved; the rail imports them
// from here and `session-rail-search.test.ts` drives them directly.

import type { WebuiClientSession } from "../contracts/session-view.js";
import { workspaceProjectName } from "../../workspace/projection/workspace-name.public.js";
import type { WebuiSidebarSectionsState } from "../../../../shared/contracts/session.js";

export const PROJECT_SESSION_BATCH_SIZE = 6;
export const PROJECT_GROUP_BATCH_SIZE = 6;

export interface WebuiProjectGroup {
  readonly key: string;
  readonly name: string;
  readonly workspaceDir?: string;
  readonly latestSessionId: string;
  readonly sessionIds: readonly string[];
  readonly updatedAt: number;
  readonly pinned?: boolean;
}

/**
 * The home rail is project-first, even though its source data is a
 * session history. Keep the grouping deterministic so paging and a refresh do
 * not reshuffle a project while the user is looking at it.
 */
export function groupWebuiSessionsByWorkspace(
  sessions: readonly WebuiClientSession[],
): WebuiProjectGroup[] {
  const ordered = [...sessions].sort(
    (left, right) => right.updatedAt - left.updatedAt,
  );
  const groups = new Map<string, WebuiProjectGroup>();
  for (const session of ordered) {
    const workspaceDir = session.workspaceDir?.trim() || undefined;
    const key = workspaceDir ?? "__webui_unassigned_project__";
    const current = groups.get(key);
    if (current) {
      groups.set(key, {
        ...current,
        sessionIds: [...current.sessionIds, session.sessionId],
      });
      continue;
    }
    groups.set(key, {
      key,
      name: workspaceProjectName(workspaceDir),
      ...(workspaceDir ? { workspaceDir } : {}),
      latestSessionId: session.sessionId,
      sessionIds: [session.sessionId],
      updatedAt: session.updatedAt,
    });
  }
  return [...groups.values()];
}

export function sortWebuiProjectSessionIds(
  sessions: readonly Pick<WebuiClientSession, "sessionId" | "updatedAt">[],
  pinnedSessions: Readonly<Record<string, boolean>>,
  sessionIds: readonly string[],
): string[] {
  const byId = new Map(sessions.map((session) => [session.sessionId, session]));
  return [...sessionIds].sort((left, right) => {
    const pinDelta = Number(Boolean(pinnedSessions[right])) - Number(Boolean(pinnedSessions[left]));
    if (pinDelta) return pinDelta;
    return (byId.get(right)?.updatedAt ?? 0) - (byId.get(left)?.updatedAt ?? 0);
  });
}

export function sessionLabel(session: WebuiClientSession): string {
  return session.title?.trim() || session.agentName || session.sessionId;
}

/**
 * Whether a session matches a rail search query.
 *
 * Matching is a case-insensitive substring over the label the rail already
 * renders (`sessionLabel`) plus the workspace directory, so a project path is
 * findable even when no session title inside it contains the query. An empty
 * or whitespace-only query matches everything, so callers can hand the raw
 * input value straight through without guarding.
 */
export function matchesWebuiSessionQuery(session: WebuiClientSession, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (sessionLabel(session).toLowerCase().includes(needle)) return true;
  return (session.workspaceDir ?? "").toLowerCase().includes(needle);
}

/**
 * The sessions matching `query`, in the caller's order. Returns the input
 * unchanged for an empty query so the unfiltered rail keeps its identity.
 */
export function filterWebuiSessionsByQuery(
  sessions: readonly WebuiClientSession[],
  query: string,
): readonly WebuiClientSession[] {
  if (!query.trim()) return sessions;
  return sessions.filter((session) => matchesWebuiSessionQuery(session, query));
}

/**
 * 没有选中会话时默认展开的项目 key。
 * 有选中会话、用户已手动切换过展开状态，或没有任何项目时返回 undefined。
 */
export function resolveDefaultExpandedProjectKey(
  projects: readonly WebuiProjectGroup[],
  selectedSessionId: string | undefined,
  expansionTouched: boolean,
): string | undefined {
  if (selectedSessionId) return undefined;
  if (expansionTouched) return undefined;
  return projects[0]?.key;
}

/** One runtime sidebar section projected into the rail's own groups. */
export interface WebuiRailSectionGroup {
  readonly sectionId: string;
  readonly name: string;
  readonly collapsed: boolean;
  readonly projects: readonly WebuiProjectGroup[];
  readonly sessions: readonly WebuiClientSession[];
}

export interface WebuiRailSectionPartition {
  readonly sections: readonly WebuiRailSectionGroup[];
  /** Projects not assigned to a section (their session lists drop section chats). */
  readonly projects: readonly WebuiProjectGroup[];
}

export const WEBUI_RAIL_PINNED_BLOCK_ID = "pinned";

/**
 * The rail's block order: `pinned` plus every runtime section, honoring the
 * runtime `blockOrder` while keeping unknown/omitted blocks visible.
 */
export function orderWebuiRailBlockIds(
  sectionIds: readonly string[],
  blockOrder?: readonly string[],
): string[] {
  const known = new Set([WEBUI_RAIL_PINNED_BLOCK_ID, ...sectionIds]);
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const id of blockOrder ?? []) {
    if (!known.has(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  if (!seen.has(WEBUI_RAIL_PINNED_BLOCK_ID)) {
    ordered.unshift(WEBUI_RAIL_PINNED_BLOCK_ID);
  }
  for (const id of sectionIds) {
    if (!seen.has(id)) ordered.push(id);
  }
  return ordered;
}

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) return length;
  return Math.max(0, Math.min(Math.trunc(index), length));
}

function movedOrder(
  order: readonly string[],
  activeId: string,
  targetId: string,
  after: boolean,
): string[] | undefined {
  if (activeId === targetId) return undefined;
  if (!order.includes(activeId) || !order.includes(targetId)) return undefined;
  const rest = order.filter((id) => id !== activeId);
  const targetIndex = rest.indexOf(targetId);
  if (targetIndex < 0) return undefined;
  const insertAt = after ? targetIndex + 1 : targetIndex;
  const next = [...rest.slice(0, insertAt), activeId, ...rest.slice(insertAt)];
  return next.every((id, index) => id === order[index]) ? undefined : next;
}

/**
 * Plan a drag reorder of two rail blocks (`pinned` or section ids). Returns
 * the complete new block order, or undefined when the drop changes nothing.
 */
export function planWebuiRailBlockReorder(input: {
  readonly sectionIds: readonly string[];
  readonly blockOrder?: readonly string[];
  readonly activeId: string;
  readonly targetId: string;
  readonly after: boolean;
}): string[] | undefined {
  const order = orderWebuiRailBlockIds(input.sectionIds, input.blockOrder);
  return movedOrder(order, input.activeId, input.targetId, input.after);
}

/** Plan an accessible one-step move of a rail block (up is -1). */
export function planWebuiRailBlockStep(input: {
  readonly sectionIds: readonly string[];
  readonly blockOrder?: readonly string[];
  readonly id: string;
  readonly direction: -1 | 1;
}): string[] | undefined {
  const order = orderWebuiRailBlockIds(input.sectionIds, input.blockOrder);
  const index = order.indexOf(input.id);
  if (index < 0) return undefined;
  const nextIndex = index + input.direction;
  if (nextIndex < 0 || nextIndex >= order.length) return undefined;
  const next = [...order];
  const [moved] = next.splice(index, 1);
  if (moved === undefined) return undefined;
  next.splice(nextIndex, 0, moved);
  return next;
}

export function webuiBlockMoveAvailability(input: {
  readonly sectionIds: readonly string[];
  readonly blockOrder?: readonly string[];
  readonly id: string;
}): { readonly canMoveUp: boolean; readonly canMoveDown: boolean } {
  const order = orderWebuiRailBlockIds(input.sectionIds, input.blockOrder);
  const index = order.indexOf(input.id);
  return {
    canMoveUp: index > 0,
    canMoveDown: index >= 0 && index < order.length - 1,
  };
}

export interface WebuiRailDragItem {
  readonly kind: "session" | "project";
  readonly id: string;
  readonly sectionId?: string;
  readonly pinned: boolean;
}

export interface WebuiRailPinnedOrderRef {
  readonly item_type: "session" | "project";
  readonly id: string;
  readonly project_key?: string;
}

export type WebuiRailPinnedOrder = readonly WebuiRailPinnedOrderRef[];

export type WebuiRailDropTarget =
  | { readonly kind: "pinned"; readonly index?: number }
  | { readonly kind: "section"; readonly sectionId: string; readonly index: number }
  | { readonly kind: "unsectioned" };

export type WebuiRailOrderPlan =
  | {
      readonly action: "pin";
      readonly itemType: "session" | "project";
      readonly id: string;
      readonly pinned: boolean;
    }
  | {
      readonly action: "move";
      readonly itemType: "session" | "project";
      readonly id: string;
      readonly sectionId: string | null;
      readonly position?: number;
      readonly sessionOrder?: readonly string[];
    }
  | {
      readonly action: "order-session";
      readonly sectionId: string;
      readonly sessionIds: readonly string[];
    }
  | {
      readonly action: "order-pinned";
      readonly items: WebuiRailPinnedOrder;
    };

function samePinnedItem(
  ref: WebuiRailPinnedOrderRef,
  itemType: "session" | "project",
  id: string,
): boolean {
  if (ref.item_type !== itemType) return false;
  if (itemType === "session") return ref.id === id;
  const expected = normalizedWorkspaceKey(id.startsWith("workspace:") ? id.slice("workspace:".length) : id);
  const refKey = ref.project_key?.startsWith("workspace:")
    ? ref.project_key.slice("workspace:".length)
    : undefined;
  return (
    normalizedWorkspaceKey(ref.id) === expected ||
    (refKey !== undefined && normalizedWorkspaceKey(refKey) === expected)
  );
}

export function webuiPinnedMoveAvailability(
  order: WebuiRailPinnedOrder,
  itemType: "session" | "project",
  id: string,
): { readonly canMoveUp: boolean; readonly canMoveDown: boolean } {
  const items = order.filter((entry) => entry.item_type === itemType);
  const index = items.findIndex((entry) => samePinnedItem(entry, itemType, id));
  return {
    canMoveUp: index > 0,
    canMoveDown: index >= 0 && index < items.length - 1,
  };
}

/**
 * Plan a move of one pinned item within its own pinned list (sessions and
 * projects keep their relative slots; other pins such as agents are untouched).
 * `targetIndex` is the insertion index measured in the whole pinned list of
 * that type before the active row is removed.
 */
export function planWebuiRailPinnedOrderMove(input: {
  readonly order: WebuiRailPinnedOrder;
  readonly itemType: "session" | "project";
  readonly id: string;
  readonly targetIndex?: number;
  readonly direction?: -1 | 1;
}): WebuiRailPinnedOrder | undefined {
  const { order, itemType, id } = input;
  const positions: number[] = [];
  for (const [index, entry] of order.entries()) {
    if (entry.item_type === itemType) positions.push(index);
  }
  const items = positions.map((position) => order[position]!);
  const activeIndex = items.findIndex((entry) => samePinnedItem(entry, itemType, id));
  if (activeIndex < 0) return undefined;
  const rest = items.filter((_, index) => index !== activeIndex);
  let at: number;
  if (input.direction !== undefined) {
    const nextIndex = activeIndex + input.direction;
    if (nextIndex < 0 || nextIndex >= items.length) return undefined;
    at = nextIndex;
  } else if (input.targetIndex !== undefined) {
    const requested = Number.isFinite(input.targetIndex) ? Math.trunc(input.targetIndex) : rest.length;
    at = activeIndex < requested ? requested - 1 : requested;
  } else {
    return undefined;
  }
  const bounded = Math.max(0, Math.min(at, rest.length));
  const active = items[activeIndex]!;
  const next = [...rest.slice(0, bounded), active, ...rest.slice(bounded)];
  if (next.every((entry, index) => entry === items[index])) return undefined;
  const result = [...order];
  for (const [slot, position] of positions.entries()) {
    result[position] = next[slot]!;
  }
  return result;
}

/** Preserve runtime pin membership while applying a stored fallback order. */
export function mergeWebuiRailPinnedOrder(
  runtimeOrder: WebuiRailPinnedOrder,
  storedOrder: WebuiRailPinnedOrder,
): WebuiRailPinnedOrder {
  const remaining = [...runtimeOrder];
  const merged: WebuiRailPinnedOrderRef[] = [];
  for (const stored of storedOrder) {
    const index = remaining.findIndex((entry) =>
      samePinnedItem(entry, stored.item_type, stored.id),
    );
    if (index < 0) continue;
    merged.push(remaining[index]!);
    remaining.splice(index, 1);
  }
  return [...merged, ...remaining];
}

export function pinnedOrderOfState(state: {
  readonly pins: readonly {
    readonly item_type: "session" | "project" | "agent";
    readonly id: string;
    readonly project_key?: string;
  }[];
}): WebuiRailPinnedOrder {
  return state.pins.flatMap((pin) =>
    pin.item_type === "agent"
      ? []
      : [
          {
            item_type: pin.item_type,
            id: pin.id,
            ...(pin.project_key ? { project_key: pin.project_key } : {}),
          },
        ],
  );
}

export function orderWebuiRailPinnedSessions<T extends { readonly sessionId: string }>(
  sessions: readonly T[],
  order: WebuiRailPinnedOrder,
): T[] {
  const indexed = new Map<string, number>();
  let index = 0;
  for (const ref of order) {
    if (ref.item_type !== "session") continue;
    if (!indexed.has(ref.id)) indexed.set(ref.id, index);
    index += 1;
  }
  return [...sessions].sort((left, right) => {
    const leftIndex = indexed.get(left.sessionId);
    const rightIndex = indexed.get(right.sessionId);
    if (leftIndex === undefined && rightIndex === undefined) return 0;
    if (leftIndex === undefined) return 1;
    if (rightIndex === undefined) return -1;
    return leftIndex - rightIndex;
  });
}

export function orderWebuiRailPinnedProjects<T extends { readonly key: string }>(
  projects: readonly T[],
  order: WebuiRailPinnedOrder,
): T[] {
  const indexed = new Map<string, number>();
  let index = 0;
  for (const ref of order) {
    if (ref.item_type !== "project") continue;
    for (const candidate of [
      normalizedWorkspaceKey(ref.id),
      ...(ref.project_key?.startsWith("workspace:")
        ? [normalizedWorkspaceKey(ref.project_key.slice("workspace:".length))]
        : []),
    ]) {
      if (!indexed.has(candidate)) indexed.set(candidate, index);
    }
    index += 1;
  }
  return [...projects].sort((left, right) => {
    const leftIndex = indexed.get(normalizedWorkspaceKey(left.key));
    const rightIndex = indexed.get(normalizedWorkspaceKey(right.key));
    if (leftIndex === undefined && rightIndex === undefined) return 0;
    if (leftIndex === undefined) return 1;
    if (rightIndex === undefined) return -1;
    return leftIndex - rightIndex;
  });
}

function insertSession(
  current: readonly string[],
  sessionId: string,
  index: number,
): string[] {
  const rest = current.filter((id) => id !== sessionId);
  const at = clampIndex(index, rest.length);
  return [...rest.slice(0, at), sessionId, ...rest.slice(at)];
}

/**
 * Plan what a dropped chat/project does in the rail:
 * - onto 置顶 -> pin it (or unpin when dropped out of 置顶 to the project list);
 * - into a section -> move (unpinning a pinned item) and, for chats, persist
 *   the section's manual order so the drop position sticks;
 * - within the same section -> only rewrite that section's chat order.
 */
export function planWebuiRailItemDrop(input: {
  readonly sections: readonly WebuiRailSectionGroup[];
  readonly pinnedOrder?: WebuiRailPinnedOrder;
  readonly item: WebuiRailDragItem;
  readonly target: WebuiRailDropTarget;
}): WebuiRailOrderPlan | undefined {
  const { item, target } = input;
  if (target.kind === "pinned") {
    if (item.pinned) {
      if (!input.pinnedOrder || target.index === undefined) return undefined;
      const items = planWebuiRailPinnedOrderMove({
        order: input.pinnedOrder,
        itemType: item.kind,
        id: item.id,
        targetIndex: target.index,
      });
      return items ? { action: "order-pinned", items } : undefined;
    }
    return { action: "pin", itemType: item.kind, id: item.id, pinned: true };
  }
  if (target.kind === "unsectioned") {
    if (item.sectionId && !item.pinned) {
      return { action: "move", itemType: item.kind, id: item.id, sectionId: null };
    }
    if (item.pinned && !item.sectionId) {
      return { action: "pin", itemType: item.kind, id: item.id, pinned: false };
    }
    return undefined;
  }
  const section = input.sections.find((entry) => entry.sectionId === target.sectionId);
  if (!section) return undefined;
  const currentIds = section.sessions.map((session) => session.sessionId);
  if (item.kind === "project") {
    if (item.sectionId === target.sectionId && !item.pinned) return undefined;
    return {
      action: "move",
      itemType: "project",
      id: item.id,
      sectionId: target.sectionId,
    };
  }
  if (item.sectionId === target.sectionId && !item.pinned) {
    const activeIndex = currentIds.indexOf(item.id);
    const requested =
      activeIndex >= 0 && activeIndex < target.index
        ? target.index - 1
        : target.index;
    const next = insertSession(currentIds, item.id, requested);
    if (next.every((id, index) => id === currentIds[index])) return undefined;
    return {
      action: "order-session",
      sectionId: target.sectionId,
      sessionIds: next,
    };
  }
  const next = insertSession(currentIds, item.id, target.index);
  const at = clampIndex(target.index, currentIds.filter((id) => id !== item.id).length);
  return {
    action: "move",
    itemType: "session",
    id: item.id,
    sectionId: target.sectionId,
    position: at,
    sessionOrder: next,
  };
}

/** Plan an accessible one-step move of a chat inside its section. */
export function planWebuiRailSessionStep(input: {
  readonly sections: readonly WebuiRailSectionGroup[];
  readonly sessionId: string;
  readonly direction: -1 | 1;
}): { readonly sectionId: string; readonly sessionIds: readonly string[] } | undefined {
  for (const section of input.sections) {
    const ids = section.sessions.map((session) => session.sessionId);
    const index = ids.indexOf(input.sessionId);
    if (index < 0) continue;
    const nextIndex = index + input.direction;
    if (nextIndex < 0 || nextIndex >= ids.length) return undefined;
    const next = [...ids];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return undefined;
    next.splice(nextIndex, 0, moved);
    return { sectionId: section.sectionId, sessionIds: next };
  }
  return undefined;
}

export function webuiSessionStepAvailability(
  sections: readonly WebuiRailSectionGroup[],
  sessionId: string,
): { readonly canMoveUp: boolean; readonly canMoveDown: boolean } {
  for (const section of sections) {
    const index = section.sessions.findIndex(
      (session) => session.sessionId === sessionId,
    );
    if (index < 0) continue;
    return {
      canMoveUp: index > 0,
      canMoveDown: index < section.sessions.length - 1,
    };
  }
  return { canMoveUp: false, canMoveDown: false };
}

function normalizedWorkspaceKey(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 1 ? trimmed.replace(/\/+$/u, "") : trimmed;
}

/**
 * Project the runtime sidebar-sections state onto the rail.
 *
 * Pinned items win over a section membership (the runtime keeps the two
 * exclusive, and a stale assignment must not hide a pinned row). Chats and
 * projects assigned to a section are removed from the ordinary project list so
 * they appear once, under their section; a project in a section keeps its
 * project row, while chats assigned directly to the section render as section
 * session rows.
 */
export function buildWebuiRailSections(input: {
  readonly sections?: WebuiSidebarSectionsState;
  readonly projects: readonly WebuiProjectGroup[];
  readonly sessions: readonly WebuiClientSession[];
  readonly pinnedSessions?: Readonly<Record<string, boolean>>;
  readonly pinnedProjects?: Readonly<Record<string, boolean>>;
}): WebuiRailSectionPartition {
  const state = input.sections;
  if (!state || state.sections.length === 0) {
    return { sections: [], projects: input.projects };
  }
  const sessionById = new Map(
    input.sessions.map((session) => [session.sessionId, session]),
  );
  const sectionById = new Map(
    state.sections.map((section) => [section.id, section]),
  );
  const pinnedSession = (id: string): boolean =>
    Boolean(input.pinnedSessions?.[id]);
  const pinnedProject = (project: WebuiProjectGroup): boolean =>
    Boolean(input.pinnedProjects?.[project.key] ?? project.pinned);
  // Section-assigned session ids (pinned ones excluded): removed from project
  // rows so they render once, in their section.
  const assignedSessionIds = new Set<string>();
  const projectByNormalizedKey = new Map(
    input.projects.map((project) => [
      normalizedWorkspaceKey(project.key),
      project,
    ]),
  );
  const assignedProjectKeys = new Set<string>();
  const sectionIdByProjectKey = new Map<string, string>();
  for (const [sessionId, sectionId] of Object.entries(state.assignments)) {
    if (sectionById.has(sectionId) && !pinnedSession(sessionId)) {
      assignedSessionIds.add(sessionId);
    }
  }
  for (const [projectKey, sectionId] of Object.entries(state.projectAssignments)) {
    const project = projectByNormalizedKey.get(normalizedWorkspaceKey(projectKey));
    if (project && sectionById.has(sectionId) && !pinnedProject(project)) {
      assignedProjectKeys.add(project.key);
      sectionIdByProjectKey.set(project.key, sectionId);
    }
  }
  const orderedSectionIds = [
    ...state.blockOrder.filter((id) => id !== "pinned" && sectionById.has(id)),
    ...state.sections.map((section) => section.id).filter((id) => !state.blockOrder.includes(id)),
  ];
  const sections: WebuiRailSectionGroup[] = [];
  for (const sectionId of orderedSectionIds) {
    const section = sectionById.get(sectionId);
    if (!section) continue;
    const projectsInSection = input.projects.filter(
      (project) => sectionIdByProjectKey.get(project.key) === sectionId,
    );
    const assignedIds = Object.entries(state.assignments)
      .filter(
        ([sessionId, assigned]) =>
          assigned === sectionId && !pinnedSession(sessionId),
      )
      .map(([sessionId]) => sessionId);
    const recordedOrder = state.sessionOrder[sectionId] ?? [];
    const orderedIds = [
      ...recordedOrder.filter((id) => assignedIds.includes(id)),
      ...assignedIds.filter((id) => !recordedOrder.includes(id)),
    ];
    const sessionsInSection = orderedIds.flatMap((sessionId) => {
      const session = sessionById.get(sessionId);
      return session ? [session] : [];
    });
    sections.push({
      sectionId,
      name: section.name,
      collapsed: state.collapsed[sectionId] === true,
      projects: projectsInSection,
      sessions: sessionsInSection,
    });
  }
  const projects = input.projects
    .filter((project) => !assignedProjectKeys.has(project.key))
    .map((project) => ({
      ...project,
      sessionIds: project.sessionIds.filter(
        (sessionId) => !assignedSessionIds.has(sessionId),
      ),
    }));
  return { sections, projects };
}

/**
 * Whether a rail search query names the project row itself, rather than one of
 * the sessions under it. Callers pair this with a "still has a matching
 * session" check, because projects are rendered from `projectRecords`, not
 * from the session list: without the pairing, every non-hidden project would
 * survive a query that matched none of its sessions, and the rail would fill
 * with empty project rows that look like unfiltered results.
 */
export function matchesWebuiProjectQuery(project: WebuiProjectGroup, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if (project.name.toLowerCase().includes(needle)) return true;
  return (project.workspaceDir ?? "").toLowerCase().includes(needle);
}

/**
 * The project rows that survive a rail search, in the caller's order.
 *
 * A project survives when it still holds at least one matching session, or
 * when the query names the row itself. Both clauses are load-bearing:
 *
 * - Without the session clause, every non-hidden project would render on
 *   every query. `projects` is built from `projectRecords` (the whole
 *   workspace) while the sessions under each project come from the filtered
 *   page, so projects with nothing left to show came through as empty rows
 *   that read as unfiltered results.
 * - Without the name clause, a project would be unsearchable until its
 *   sessions happened to page in — `page.sessions` is one page, and a
 *   project's row exists long before its sessions are loaded.
 *
 * An empty query returns the input array by identity, so the unfiltered rail
 * keeps its referential stability across renders.
 */
export function filterWebuiProjectsByQuery(
  projects: readonly WebuiProjectGroup[],
  query: string,
): readonly WebuiProjectGroup[] {
  if (!query.trim()) return projects;
  return projects.filter(
    (project) => project.sessionIds.length > 0 || matchesWebuiProjectQuery(project, query),
  );
}
