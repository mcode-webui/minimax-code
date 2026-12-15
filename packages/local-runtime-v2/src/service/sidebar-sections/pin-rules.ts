import type {
  SidebarSectionPinnedFrom,
  SidebarSectionTarget,
  SidebarSectionsState,
} from './contracts.js';
import {
  prependSession,
  releaseSection,
  withoutSection,
  withoutSessionInOrders,
} from './state.js';

/**
 * 置顶 and 分区 are mutually exclusive: one item lives in exactly one place.
 * Every function here is pure: it takes a state and returns the next one.
 */
function isSession(target: SidebarSectionTarget): target is { readonly sessionId: string } {
  return 'sessionId' in target;
}

function targetKey(target: SidebarSectionTarget): string {
  return isSession(target) ? target.sessionId : target.projectKey;
}

function assignmentsOf(
  state: SidebarSectionsState,
  target: SidebarSectionTarget,
): Readonly<Record<string, string>> {
  return isSession(target) ? state.assignments : state.projectAssignments;
}

/** The section `target` sits in right now; read it before any pin update. */
export function sectionOf(
  state: SidebarSectionsState,
  target: SidebarSectionTarget,
): string | undefined {
  return assignmentsOf(state, target)[targetKey(target)];
}

/** Moving an item into a collapsed section reveals it, as the sidebar does. */
function expand(
  collapsed: Readonly<Record<string, boolean>>,
  sectionId: string,
): Record<string, boolean> {
  return collapsed[sectionId] ? withoutSection(collapsed, sectionId) : { ...collapsed };
}

/**
 * Move a chat / project into a section, or out of every section when
 * `sectionId` is null. Unpinning the item first is the caller's job.
 */
export function assignTarget(
  state: SidebarSectionsState,
  target: SidebarSectionTarget,
  sectionId: string | null,
): SidebarSectionsState {
  if (sectionId === null) {
    if (!(targetKey(target) in assignmentsOf(state, target))) return state;
    if (isSession(target)) {
      return {
        ...state,
        assignments: withoutSection(state.assignments, target.sessionId),
        sessionOrder: withoutSessionInOrders(state.sessionOrder, target.sessionId),
      };
    }
    return {
      ...state,
      projectAssignments: withoutSection(state.projectAssignments, target.projectKey),
    };
  }
  if (!state.sections.some((section) => section.id === sectionId)) return state;
  const previous = sectionOf(state, target);
  if (isSession(target)) {
    const assignments = { ...state.assignments, [target.sessionId]: sectionId };
    return {
      ...state,
      assignments,
      collapsed: expand(state.collapsed, sectionId),
      sessionOrder:
        previous === sectionId
          ? state.sessionOrder
          : prependSession(
              withoutSessionInOrders(state.sessionOrder, target.sessionId),
              sectionId,
              target.sessionId,
              assignments,
            ),
    };
  }
  return {
    ...state,
    projectAssignments: { ...state.projectAssignments, [target.projectKey]: sectionId },
    collapsed: expand(state.collapsed, sectionId),
  };
}

/** Drop the section membership of items that are pinned. */
export function releasePinned(
  state: SidebarSectionsState,
  targets: readonly SidebarSectionTarget[],
): SidebarSectionsState {
  const sessions = new Set(
    targets.filter(isSession).map((target) => target.sessionId),
  );
  const projects = new Set(
    targets
      .filter((target): target is { readonly projectKey: string } => !isSession(target))
      .map((target) => target.projectKey),
  );
  if (sessions.size === 0 && projects.size === 0) return state;
  const assignments = Object.fromEntries(
    Object.entries(state.assignments).filter(([id]) => !sessions.has(id)),
  );
  const projectAssignments = Object.fromEntries(
    Object.entries(state.projectAssignments).filter(([key]) => !projects.has(key)),
  );
  if (
    Object.keys(assignments).length === Object.keys(state.assignments).length &&
    Object.keys(projectAssignments).length === Object.keys(state.projectAssignments).length
  ) {
    return state;
  }
  let sessionOrder = state.sessionOrder;
  for (const sessionId of sessions) {
    sessionOrder = withoutSessionInOrders(sessionOrder, sessionId);
  }
  return { ...state, assignments, projectAssignments, sessionOrder };
}

/** Record (or, with `null`, forget) the section the item sat in before a pin. */
export function setPinnedFrom(
  state: SidebarSectionsState,
  target: SidebarSectionTarget,
  sectionId: string | undefined,
): SidebarSectionsState {
  const key = targetKey(target);
  const bucket = isSession(target) ? state.pinnedFrom.sessions : state.pinnedFrom.projects;
  const next =
    sectionId && state.sections.some((section) => section.id === sectionId) ? sectionId : null;
  if ((bucket[key] ?? null) === next) return state;
  const nextBucket: Record<string, string> = { ...bucket };
  if (next) nextBucket[key] = next;
  else delete nextBucket[key];
  return {
    ...state,
    pinnedFrom: isSession(target)
      ? { ...state.pinnedFrom, sessions: nextBucket }
      : { ...state.pinnedFrom, projects: nextBucket },
  };
}

/**
 * After an unpin succeeds, move the item back into the section it left when it
 * was pinned, if that section still exists and the item was not placed
 * elsewhere meanwhile.
 */
export function restoreUnpinned(
  state: SidebarSectionsState,
  targets: readonly SidebarSectionTarget[],
  restore = true,
): SidebarSectionsState {
  let next = state;
  for (const target of targets) {
    const key = targetKey(target);
    const bucket = isSession(target) ? next.pinnedFrom.sessions : next.pinnedFrom.projects;
    if (!(key in bucket)) continue;
    const sectionId = bucket[key];
    next = setPinnedFrom(next, target, undefined);
    if (!restore || !sectionId || sectionOf(next, target) !== undefined) continue;
    next = assignTarget(next, target, sectionId);
  }
  return next;
}

/** A pin request succeeded: remember the section before pinning, or restore on unpin. */
export function commitPin(
  state: SidebarSectionsState,
  target: SidebarSectionTarget,
  input: {
    readonly pinned: boolean;
    readonly sectionBefore?: string | null;
    readonly restore?: boolean;
  },
): SidebarSectionsState {
  if (!input.pinned) return restoreUnpinned(state, [target], input.restore ?? true);
  const recorded =
    input.sectionBefore === undefined
      ? state
      : setPinnedFrom(state, target, input.sectionBefore ?? undefined);
  return releasePinned(recorded, [target]);
}

/** A pin request failed; undo an optimistic section change. */
export function rollbackPin(
  state: SidebarSectionsState,
  target: SidebarSectionTarget,
  sectionBefore: string | null | undefined,
): SidebarSectionsState {
  const next = setPinnedFrom(state, target, undefined);
  if (!sectionBefore || sectionOf(next, target) !== undefined) return next;
  if (!next.sections.some((section) => section.id === sectionBefore)) return next;
  return assignTarget(next, target, sectionBefore);
}

/** Everything a delete must also clean: assignments, collapse, order and restore targets. */
export function deleteSection(
  state: SidebarSectionsState,
  sectionId: string,
): SidebarSectionsState {
  const pinnedFrom: SidebarSectionPinnedFrom = {
    sessions: releaseSection(state.pinnedFrom.sessions, sectionId),
    projects: releaseSection(state.pinnedFrom.projects, sectionId),
  };
  return {
    sections: state.sections.filter((section) => section.id !== sectionId),
    assignments: releaseSection(state.assignments, sectionId),
    projectAssignments: releaseSection(state.projectAssignments, sectionId),
    collapsed: withoutSection(state.collapsed, sectionId),
    sessionOrder: withoutSection(state.sessionOrder, sectionId),
    pinnedFrom,
    blockOrder: state.blockOrder.filter((id) => id !== sectionId),
  };
}
