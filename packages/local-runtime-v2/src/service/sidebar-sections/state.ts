import { canonicalProjectWorkspaceDir } from '../session-system/shared/workspace.js';
import {
  SIDEBAR_PINNED_BLOCK_ID,
  SIDEBAR_SECTION_NAME_MAX_LENGTH,
  type SidebarSectionsState,
} from './contracts.js';

/**
 * Cleaning and ordering rules for the sections state. Every read and every
 * write goes through `sanitizeState`, so hand-edited JSON, a half-written
 * Runtime row and a fresh state all behave the same way.
 */
const EMPTY_SECTIONS_STATE: SidebarSectionsState = {
  sections: [],
  assignments: {},
  projectAssignments: {},
  collapsed: {},
  sessionOrder: {},
  pinnedFrom: { sessions: {}, projects: {} },
  blockOrder: [],
};

export function normalizeSectionName(name: string): string {
  return name.replace(/\s+/gu, ' ').trim().slice(0, SIDEBAR_SECTION_NAME_MAX_LENGTH);
}

/**
 * The comparison key for desktop projects: the canonical Runtime project
 * folder, so a trailing slash or worktree subdirectory keys the same project.
 */
export function projectKey(dir: string): string {
  const trimmed = dir.trim();
  return canonicalProjectWorkspaceDir(trimmed) ?? trimmed;
}

/**
 * Whether a section key names something an SSH project owns. The local
 * Runtime holds no SSH project rows, so nothing here is SSH-owned.
 */
export function isSshOwnedKey(key: string): boolean {
  return key.startsWith('ssh-project:') || key.includes('\u0000');
}

/** Ids currently assigned to `sectionId`. */
export function assignedIdsOf(
  assignments: Readonly<Record<string, string>>,
  sectionId: string,
): string[] {
  return Object.keys(assignments).filter((id) => assignments[id] === sectionId);
}

/**
 * Keep `orderedIds` as `sectionId`'s record, but only for chats that really
 * belong to it, and never lose an assigned chat the caller omitted.
 */
export function normalizeOrderRecord(
  orderedIds: readonly string[],
  assignedIds: readonly string[],
): string[] {
  const assigned = new Set(assignedIds);
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const id of orderedIds) {
    if (!assigned.has(id) || seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  for (const id of assignedIds) {
    if (!seen.has(id)) kept.push(id);
  }
  return kept;
}

/** Remove `sessionId` from every section's order record. */
export function withoutSessionInOrders(
  sessionOrder: Readonly<Record<string, readonly string[]>>,
  sessionId: string,
): Record<string, string[]> {
  let changed = false;
  const next: Record<string, string[]> = {};
  for (const [sectionId, ids] of Object.entries(sessionOrder)) {
    if (!ids.includes(sessionId)) {
      next[sectionId] = [...ids];
      continue;
    }
    changed = true;
    const filtered = ids.filter((id) => id !== sessionId);
    if (filtered.length > 0) next[sectionId] = filtered;
  }
  if (!changed) {
    for (const [sectionId, ids] of Object.entries(sessionOrder)) next[sectionId] = [...ids];
  }
  return next;
}

/** Put `sessionId` at the head of `sectionId`'s record, as a right-click move does. */
export function prependSession(
  sessionOrder: Readonly<Record<string, readonly string[]>>,
  sectionId: string,
  sessionId: string,
  assignments: Readonly<Record<string, string>>,
): Record<string, string[]> {
  const rest = (sessionOrder[sectionId] ?? []).filter((id) => id !== sessionId);
  const next: Record<string, string[]> = {};
  for (const [id, ids] of Object.entries(sessionOrder)) next[id] = [...ids];
  next[sectionId] = normalizeOrderRecord(
    [sessionId, ...rest],
    assignedIdsOf(assignments, sectionId),
  );
  return next;
}

/**
 * Order one section's chats: recorded ids first, everything else after them in
 * the caller's fallback order.
 */
export function orderIdsByRecord(
  fallbackIds: readonly string[],
  orderedIds: readonly string[] | undefined,
): string[] {
  if (!orderedIds || orderedIds.length === 0) return [...fallbackIds];
  const known = new Set(fallbackIds);
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const id of orderedIds) {
    if (!known.has(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  return [...ordered, ...fallbackIds.filter((id) => !seen.has(id))];
}

/**
 * Top-to-bottom order of the sidebar blocks (置顶 + sections). Recorded ids come
 * first; 置顶 without a record stays on top, and sections without a record
 * follow in creation order. Unknown ids are dropped.
 */
export function orderSidebarBlocks(
  sectionIds: readonly string[],
  blockOrder: readonly string[],
): string[] {
  const known = new Set([SIDEBAR_PINNED_BLOCK_ID, ...sectionIds]);
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const id of blockOrder ?? []) {
    if (!known.has(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
  }
  if (!seen.has(SIDEBAR_PINNED_BLOCK_ID)) ordered.unshift(SIDEBAR_PINNED_BLOCK_ID);
  for (const id of sectionIds) {
    if (!seen.has(id)) ordered.push(id);
  }
  return ordered;
}

/**
 * Reorder only the blocks `named`, inside the slots they already occupy.
 * Blocks left out never move.
 */
export function applyNamedBlockOrder(
  current: readonly string[],
  named: readonly string[],
): string[] {
  const known = new Set(current);
  const seen = new Set<string>();
  const wanted: string[] = [];
  for (const id of named) {
    if (seen.has(id) || !known.has(id)) continue;
    seen.add(id);
    wanted.push(id);
  }
  const next = [...current];
  let slot = 0;
  for (const [index, id] of current.entries()) {
    if (!seen.has(id)) continue;
    const replacement = wanted[slot];
    if (replacement === undefined) break;
    next[index] = replacement;
    slot += 1;
  }
  return next;
}

/** Drop every reference to `sectionId` from a section-keyed map. */
export function releaseSection(
  map: Readonly<Record<string, string>>,
  sectionId: string,
): Record<string, string> {
  return Object.fromEntries(Object.entries(map).filter(([, id]) => id !== sectionId));
}

/** Drop `sectionId`'s own entry from a section-keyed map. */
export function withoutSection<T>(
  map: Readonly<Record<string, T>>,
  sectionId: string,
): Record<string, T> {
  const { [sectionId]: _removed, ...rest } = map;
  void _removed;
  return rest;
}

/**
 * A whole state from untrusted JSON. Invalid entries are dropped rather than
 * failing the read, and section names stay unique.
 */
export function sanitizeState(value: unknown): SidebarSectionsState {
  if (!value || typeof value !== 'object') return EMPTY_SECTIONS_STATE;
  const raw = value as Record<string, unknown>;
  const { sections, ids } = sanitizeSections(raw.sections);
  const assignments = sanitizeAssignments(raw.assignments, ids);
  const pinnedFrom = asRecord(raw.pinnedFrom);
  return {
    sections,
    assignments,
    projectAssignments: sanitizeAssignments(raw.projectAssignments, ids),
    collapsed: sanitizeCollapsed(raw.collapsed, ids),
    sessionOrder: sanitizeSessionOrder(raw.sessionOrder, ids, assignments),
    pinnedFrom: {
      sessions: sanitizeAssignments(pinnedFrom.sessions, ids),
      projects: sanitizeAssignments(pinnedFrom.projects, ids),
    },
    blockOrder: sanitizeBlockOrder(raw.blockOrder, ids),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function parseSection(item: unknown): { id: string; name: string } | null {
  if (!item || typeof item !== 'object') return null;
  const { id, name } = item as { id?: unknown; name?: unknown };
  if (typeof id !== 'string' || !id) return null;
  if (typeof name !== 'string') return null;
  const normalized = normalizeSectionName(name);
  return normalized ? { id, name: normalized } : null;
}

function sanitizeSections(value: unknown): {
  sections: { id: string; name: string; createdAt: number }[];
  ids: Set<string>;
} {
  if (!Array.isArray(value)) return { sections: [], ids: new Set() };
  const seenNames = new Set<string>();
  const seenIds = new Set<string>();
  const sections: { id: string; name: string; createdAt: number }[] = [];
  for (const item of value) {
    const parsed = parseSection(item);
    if (!parsed || seenNames.has(parsed.name) || seenIds.has(parsed.id)) continue;
    seenNames.add(parsed.name);
    seenIds.add(parsed.id);
    const createdAt = (item as { createdAt?: unknown }).createdAt;
    sections.push({
      ...parsed,
      createdAt: typeof createdAt === 'number' ? createdAt : 0,
    });
  }
  return { sections, ids: new Set(sections.map((section) => section.id)) };
}

function sanitizeAssignments(
  value: unknown,
  ids: ReadonlySet<string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [key, sectionId] of Object.entries(value)) {
    if (key && typeof sectionId === 'string' && ids.has(sectionId)) out[key] = sectionId;
  }
  return out;
}

function sanitizeCollapsed(value: unknown, ids: ReadonlySet<string>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [id, flag] of Object.entries(value)) {
    if (flag === true && ids.has(id)) out[id] = true;
  }
  return out;
}

function sanitizeSessionOrder(
  value: unknown,
  ids: ReadonlySet<string>,
  assignments: Readonly<Record<string, string>>,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!value || typeof value !== 'object') return out;
  for (const [id, raw] of Object.entries(value)) {
    if (!ids.has(id) || !Array.isArray(raw)) continue;
    const record = normalizeOrderRecord(
      raw.filter((entry): entry is string => typeof entry === 'string'),
      assignedIdsOf(assignments, id),
    );
    if (record.length > 0) out[id] = record;
  }
  return out;
}

function sanitizeBlockOrder(value: unknown, ids: ReadonlySet<string>): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of value) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    if (id !== SIDEBAR_PINNED_BLOCK_ID && !ids.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
