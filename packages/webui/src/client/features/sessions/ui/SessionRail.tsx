// SessionRail — the rail listing projects + recent sessions.
//
// The grouping/labelling/search rules live in
// `features/sessions/projection/rail-groups.ts`; a project's expansion and
// the row context menu (`rail-context-menu.tsx`) and the activity meta line
// (`session-activity-meta.tsx`). What stays here is the two list surfaces and
// the state they own.

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
} from "react";
import {
  WebuiIconContextArchive,
  WebuiIconContextCopy,
  WebuiIconContextExport,
  WebuiIconContextFeedback,
  WebuiIconContextFork,
  WebuiIconContextPin,
  WebuiIconContextRename,
  WebuiIconContextTrash,
  WebuiIconFolder,
} from "../../../shell/icons.js";
import { type WebuiContextMenuItem } from "../../../ui/ContextMenu.js";
import type {
  WebuiClientSession,
  WebuiClientSessionPage,
  WebuiClientSessionTreePage,
  WebuiClientProject,
} from "../contracts/session-view.js";
import { workspaceProjectName } from "../../workspace/projection/workspace-name.public.js";
import { ProjectList } from "./ProjectList.js";
import { RailContextMenu } from "./rail-context-menu.js";
import { RailRow } from "./RailRow.js";
import {
  PROJECT_SESSION_BATCH_SIZE,
  PROJECT_GROUP_BATCH_SIZE,
  WEBUI_DEFAULT_PROJECT_KEY,
  filterWebuiRailPinnedAgentsByQuery,
  filterWebuiSessionsByQuery,
  filterWebuiProjectsByQuery,
  groupWebuiSessionsByWorkspace,
  webuiRailProjectKey,
  buildWebuiRailSections,
  orderWebuiRailPinnedEntries,
  orderWebuiRailBlockIds,
  pinnedOrderOfEntries,
  planWebuiRailBlockReorder,
  planWebuiRailBlockStep,
  webuiBlockMoveAvailability,
  planWebuiRailItemDrop,
  planWebuiRailSessionStep,
  planWebuiRailPinnedOrderMove,
  orderWebuiRailPinnedProjects,
  orderWebuiRailPinnedSessions,
  webuiSessionStepAvailability,
  webuiPinnedMoveAvailability,
  resolveDefaultExpandedProjectKey,
  type WebuiProjectGroup,
  type WebuiRailDragItem,
  type WebuiRailDropTarget,
  type WebuiRailOrderPlan,
  type WebuiRailPinnedAgent,
  type WebuiRailPinnedOrder,
  type WebuiRailSectionGroup,
} from "../projection/rail-groups.js";
import type { WebuiSidebarSectionsState } from "../../../../shared/contracts/session.js";
import {
  webuiRailMenuFor,
  type WebuiRailMenuEntry,
  type WebuiRailMenuSubject,
} from "../projection/rail-menu.js";
import { type WebuiSessionActivityMap } from "../projection/session-activity.js";
import { useRailContextMenu } from "../bindings/use-rail-context-menu.js";

/**
 * What the rail-menu wiring needs, gathered from the component's props and the
 * subject being opened for. `session` and `project` are optional because the two
 * menus use disjoint halves of it; each wiring entry reads the one its subject
 * supplies.
 */
interface RailMenuHandlers {
  readonly session?: WebuiClientSession;
  readonly project?: WebuiProjectGroup;
  readonly agent?: WebuiRailPinnedAgent;
  readonly section?: WebuiRailSectionGroup;
  readonly pinned: boolean;
  readonly archived: boolean;
  readonly hasWorkspaceDir: boolean;
  readonly currentSectionId?: string;
  readonly onToggleSessionPin?: (session: WebuiClientSession) => void;
  readonly onRenameSession?: (session: WebuiClientSession) => void;
  readonly onArchiveSession?: (session: WebuiClientSession) => void;
  readonly onForkSession?: (
    session: WebuiClientSession,
    worktree: boolean,
  ) => void;
  readonly onCopySession?: (
    session: WebuiClientSession,
    kind: "sessionId" | "workspaceDir",
  ) => void;
  readonly onExportSession?: (session: WebuiClientSession) => void;
  readonly onDeleteSession?: (session: WebuiClientSession) => void;
  readonly onRenameProject?: (project: WebuiProjectGroup) => void;
  readonly onToggleProjectPin?: (project: WebuiProjectGroup) => void;
  readonly onMoveToSection?: (sectionId: string) => void;
  readonly onMoveToNewSection?: () => void;
  readonly onMoveOutOfSection?: () => void;
  readonly onCreateSection?: () => void;
  readonly onRenameSection?: (section: WebuiRailSectionGroup) => void;
  readonly onDeleteSection?: (section: WebuiRailSectionGroup) => void;
  readonly canMoveBlockUp?: boolean;
  readonly canMoveBlockDown?: boolean;
  readonly onMoveBlockUp?: () => void;
  readonly onMoveBlockDown?: () => void;
  readonly canMoveSessionUp?: boolean;
  readonly canMoveSessionDown?: boolean;
  readonly onMoveSessionUp?: () => void;
  readonly onMoveSessionDown?: () => void;
  readonly canMoveProjectUp?: boolean;
  readonly canMoveProjectDown?: boolean;
  readonly onMoveProjectUp?: () => void;
  readonly onMoveProjectDown?: () => void;
  readonly canMoveAgentUp?: boolean;
  readonly canMoveAgentDown?: boolean;
  readonly onMoveAgentUp?: () => void;
  readonly onMoveAgentDown?: () => void;
  readonly onUnpinAgent?: () => void;
  readonly onArchiveProject?: (project: WebuiProjectGroup) => void;
}

function WebuiProjectListView({
  page,
  treePage,
  projectRecords,
  query,
  loading,
  onLoadMore,
  selectedSessionId,
  onProjectSelect,
  onCreateTaskInProject,
  error,
  projectLoadError,
  pinnedSessions,
  pinnedProjects,
  pinnedAgents,
  sidebarSections,
  projectNames,
  teamModeLabel,
  onRenameProject,
  onToggleProjectPin,
  onToggleSectionCollapsed,
  onCreateSection,
  onRenameSection,
  onDeleteSection,
  onMoveSessionToSection,
  onMoveSessionToNewSection,
  onMoveProjectToSection,
  onMoveProjectToNewSection,
  onApplyRailDropPlan,
  onSetRailBlockOrder,
  pinnedOrder,
  activeAgentName,
  onOpenAgent,
  onToggleAgentPin,
  onArchiveProject,
  onRenameSession,
  onToggleSessionPin,
  onArchiveSession,
  onForkSession,
  onCopySession,
  onExportSession,
  onDeleteSession,
  activity,
  now,
}: {
  readonly page: WebuiClientSessionPage;
  readonly treePage?: WebuiClientSessionTreePage;
  readonly projectRecords?: readonly WebuiClientProject[];
  readonly query?: string;
  readonly loading: boolean;
  readonly onLoadMore?: () => void;
  readonly selectedSessionId?: string;
  readonly onProjectSelect?: (workspaceDir?: string) => void;
  readonly onCreateTaskInProject?: (project: WebuiProjectGroup) => void;
  readonly error?: string;
  readonly projectLoadError?: string;
  readonly pinnedSessions?: Readonly<Record<string, boolean>>;
  readonly pinnedProjects?: Readonly<Record<string, boolean>>;
  readonly pinnedAgents?: Readonly<Record<string, WebuiRailPinnedAgent>>;
  readonly sidebarSections?: WebuiSidebarSectionsState;
  readonly projectNames?: Readonly<Record<string, string>>;
  readonly onRenameProject?: (project: WebuiProjectGroup) => void;
  readonly onToggleProjectPin?: (project: WebuiProjectGroup) => void;
  readonly onToggleSectionCollapsed?: (sectionId: string, collapsed: boolean) => void;
  readonly onCreateSection?: () => void;
  readonly onRenameSection?: (section: WebuiRailSectionGroup) => void;
  readonly onDeleteSection?: (section: WebuiRailSectionGroup) => void;
  readonly onMoveSessionToSection?: (
    session: WebuiClientSession,
    sectionId: string | null,
  ) => void;
  readonly onMoveSessionToNewSection?: (session: WebuiClientSession) => void;
  readonly onMoveProjectToSection?: (
    project: WebuiProjectGroup,
    sectionId: string | null,
  ) => void;
  readonly onMoveProjectToNewSection?: (project: WebuiProjectGroup) => void;
  readonly onApplyRailDropPlan?: (plan: WebuiRailOrderPlan) => void;
  readonly onSetRailBlockOrder?: (order: readonly string[]) => void;
  readonly pinnedOrder?: WebuiRailPinnedOrder;
  readonly activeAgentName?: string;
  readonly onOpenAgent?: (agent: WebuiRailPinnedAgent) => void;
  readonly onToggleAgentPin?: (agent: WebuiRailPinnedAgent) => void;
  readonly onArchiveProject?: (project: WebuiProjectGroup) => void;
  readonly onRenameSession?: (session: WebuiClientSession) => void;
  readonly onToggleSessionPin?: (session: WebuiClientSession) => void;
  readonly onArchiveSession?: (session: WebuiClientSession) => void;
  readonly onForkSession?: (
    session: WebuiClientSession,
    createIsolatedWorktree: boolean,
  ) => void;
  readonly onCopySession?: (
    session: WebuiClientSession,
    value: "workspaceDir" | "sessionId",
  ) => void;
  readonly onExportSession?: (session: WebuiClientSession) => void;
  readonly onDeleteSession?: (session: WebuiClientSession) => void;
  /** Per-session running state and last-activity, for the row's right-hand end. */
  readonly activity?: WebuiSessionActivityMap;
  readonly now?: number;
  /**
   * The Agent Team badge's tooltip, injected by the composition root. A view may
   * not read the platform adapter that holds the team-mode choice, so whoever
   * renders the rail passes the label in.
   */
  readonly teamModeLabel?: string;
}): ReactElement {
  // Build a lookup from parent session id to its child sessions. When
  // `treePage` is provided, this lets the rail render child sessions under
  // each root.
  const childrenByParentId = useMemo(() => {
    const map = new Map<string, readonly WebuiClientSession[]>();
    if (!treePage) return map;
    for (const node of treePage.sessions) {
      if (node.childSessions.length > 0) {
        map.set(node.session.sessionId, node.childSessions);
      }
    }
    return map;
  }, [treePage]);
  const projects = useMemo(() => {
    const grouped = projectRecords
      ? (() => {
          const sessionsByWorkspace = new Map<string, WebuiClientSession[]>();
          for (const session of page.sessions) {
            const key = webuiRailProjectKey({
              ...(session.isDefaultWorkspace !== undefined
                ? { isDefaultWorkspace: session.isDefaultWorkspace }
                : {}),
              ...(session.workspaceDir ? { workspaceDir: session.workspaceDir } : {}),
            });
            const values = sessionsByWorkspace.get(key) ?? [];
            values.push(session);
            sessionsByWorkspace.set(key, values);
          }
          return projectRecords
            .filter((project) => !project.hidden)
            .map((project) => {
              const key = webuiRailProjectKey({
                ...(project.projectKind === "default"
                  ? { isDefaultWorkspace: true }
                  : {}),
                ...(project.workspaceDir ? { workspaceDir: project.workspaceDir } : {}),
              });
              const sessions = sessionsByWorkspace.get(key) ?? [];
              return {
                key,
                name:
                  projectNames?.[key]?.trim() ||
                  project.displayName?.trim() ||
                  workspaceProjectName(
                    key === WEBUI_DEFAULT_PROJECT_KEY
                      ? undefined
                      : project.workspaceDir ?? undefined,
                  ),
                ...(key !== WEBUI_DEFAULT_PROJECT_KEY && project.workspaceDir
                  ? { workspaceDir: project.workspaceDir }
                  : {}),
                latestSessionId: sessions[0]?.sessionId ?? "",
                sessionIds: sessions.map(({ sessionId }) => sessionId),
                updatedAt: project.recentAtMs ?? project.latestActivityAtMs,
                pinned: project.pinned,
              };
            });
        })()
      : groupWebuiSessionsByWorkspace(page.sessions);
    return [...filterWebuiProjectsByQuery(grouped, query ?? "")].sort(
      (left, right) => right.updatedAt - left.updatedAt,
    );
  }, [page.sessions, projectRecords, projectNames, query]);
  const { sections: railSections, projects: remainingProjects } = useMemo(
    () =>
      buildWebuiRailSections({
        ...(sidebarSections ? { sections: sidebarSections } : {}),
        projects,
        sessions: page.sessions,
        ...(pinnedSessions ? { pinnedSessions } : {}),
        ...(pinnedProjects ? { pinnedProjects } : {}),
      }),
    [sidebarSections, projects, page.sessions, pinnedSessions, pinnedProjects],
  );
  const sectionSessionIds = useMemo(
    () => new Set(railSections.flatMap((section) => section.sessions.map((session) => session.sessionId))),
    [railSections],
  );
  const pinnedProjectGroups = useMemo(
    () =>
      orderWebuiRailPinnedProjects(
        remainingProjects.filter((project) =>
          Boolean(pinnedProjects?.[project.key] ?? project.pinned),
        ),
        pinnedOrder ?? [],
      ),
    [remainingProjects, pinnedProjects, pinnedOrder],
  );
  const regularProjectGroups = useMemo(
    () => remainingProjects.filter((project) => !Boolean(pinnedProjects?.[project.key] ?? project.pinned)),
    [remainingProjects, pinnedProjects],
  );
  const pinnedSessionRows = useMemo(
    () =>
      orderWebuiRailPinnedSessions(
        [...filterWebuiSessionsByQuery(
        page.sessions.filter((session) => Boolean(pinnedSessions?.[session.sessionId]) && !sectionSessionIds.has(session.sessionId)),
        query ?? "",
        )].sort((left, right) => right.updatedAt - left.updatedAt),
        pinnedOrder ?? [],
      ),
    [page.sessions, pinnedSessions, query, sectionSessionIds, pinnedOrder],
  );
  const pinnedAgentRows = useMemo(
    () =>
      filterWebuiRailPinnedAgentsByQuery(
        Object.values(pinnedAgents ?? {}),
        query ?? "",
      ),
    [pinnedAgents, query],
  );
  const pinnedEntries = useMemo(
    () =>
      orderWebuiRailPinnedEntries({
        sessions: pinnedSessionRows,
        projects: pinnedProjectGroups,
        agents: pinnedAgentRows,
        order: pinnedOrder ?? [],
      }),
    [pinnedSessionRows, pinnedProjectGroups, pinnedAgentRows, pinnedOrder],
  );
  const visiblePinnedOrder = useMemo(
    () => pinnedOrderOfEntries(pinnedEntries),
    [pinnedEntries],
  );
  const [pinnedSectionExpanded, setPinnedSectionExpanded] = useState(true);
  const [projectSectionExpanded, setProjectSectionExpanded] = useState(true);
  const [expandedProjects, setExpandedProjects] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // 用户手动折叠过项目后，不再自动展开首个项目。
  const projectExpansionTouched = useRef(false);
  const [expandedSessions, setExpandedSessions] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const sessionExpansionTouched = useRef(false);
  const [visibleProjectSessionCounts, setVisibleProjectSessionCounts] =
    useState<Readonly<Record<string, number>>>({});
  const [visibleProjectCount, setVisibleProjectCount] = useState(PROJECT_GROUP_BATCH_SIZE);
  const [requestedProjects, setRequestedProjects] = useState<ReadonlySet<string>>(() => new Set());
  const requestedCursor = useRef<string | undefined>(undefined);
  const retriedCursor = useRef<string | undefined>(undefined);
  const toggleProjectExpansion = useCallback((projectKey: string) => {
    projectExpansionTouched.current = true;
    requestedCursor.current = undefined;
    setRequestedProjects((current) => new Set(current).add(projectKey));
    setExpandedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectKey)) next.delete(projectKey);
      else next.add(projectKey);
      return next;
    });
  }, []);
  const toggleSessionExpansion = useCallback((sessionId: string) => {
    sessionExpansionTouched.current = true;
    setExpandedSessions((current) => {
      const next = new Set(current);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  }, []);
  const showMoreProjectSessions = useCallback((projectKey: string) => {
    setVisibleProjectSessionCounts((current) => ({
      ...current,
      [projectKey]: (current[projectKey] ?? PROJECT_SESSION_BATCH_SIZE) + PROJECT_SESSION_BATCH_SIZE,
    }));
  }, []);
  const menuAttachment = useRailContextMenu();
  const sessionsById = useMemo(
    () => new Map(page.sessions.map((session) => [session.sessionId, session])),
    [page.sessions],
  );

  const contextMenu = menuAttachment.menu;

  /**
   * The host render branch for the rail's context menu. What the menu *is* lives
   * in `projection/rail-menu.ts`; what each declared key *does* — its icon,
   * whether it is enabled, and what it calls — is this one table. A second place
   * that enumerates the items is forbidden, so the two builders below read the
   * registry and nothing here lists a label.
   */
  const railMenuWiring: Readonly<
    Record<
      string,
      {
        readonly icon: (handlers: RailMenuHandlers) => ReactElement;
        readonly enabled: (handlers: RailMenuHandlers) => boolean;
        readonly select?: (handlers: RailMenuHandlers) => () => void;
      }
    >
  > = {
    rename: {
      icon: () => <WebuiIconContextRename />,
      enabled: (h) => Boolean(h.onRenameSession),
      select: (h) => () => h.onRenameSession?.(h.session as WebuiClientSession),
    },
    archive: {
      icon: () => <WebuiIconContextArchive />,
      enabled: (h) => Boolean(h.onArchiveSession),
      select: (h) => () =>
        h.onArchiveSession?.(h.session as WebuiClientSession),
    },
    "fork-current": {
      icon: () => <WebuiIconContextFork />,
      enabled: (h) => Boolean(h.onForkSession),
      select: (h) => () =>
        h.onForkSession?.(h.session as WebuiClientSession, false),
    },
    "fork-worktree": {
      icon: () => <WebuiIconContextFork />,
      enabled: (h) => Boolean(h.onForkSession),
      select: (h) => () =>
        h.onForkSession?.(h.session as WebuiClientSession, true),
    },
    "show-folder": { icon: () => <WebuiIconFolder />, enabled: () => false },
    copy: { icon: () => <WebuiIconContextCopy />, enabled: () => true },
    "copy-workspace-dir": {
      icon: () => <WebuiIconContextCopy />,
      enabled: (h) => h.hasWorkspaceDir && Boolean(h.onCopySession),
      select: (h) => () =>
        h.onCopySession?.(h.session as WebuiClientSession, "workspaceDir"),
    },
    "copy-session-id": {
      icon: () => <WebuiIconContextCopy />,
      enabled: (h) => Boolean(h.onCopySession),
      select: (h) => () =>
        h.onCopySession?.(h.session as WebuiClientSession, "sessionId"),
    },
    export: {
      icon: () => <WebuiIconContextExport />,
      enabled: (h) => Boolean(h.onExportSession),
      select: (h) => () => h.onExportSession?.(h.session as WebuiClientSession),
    },
    feedback: {
      icon: () => <WebuiIconContextFeedback />,
      enabled: () => false,
    },
    delete: {
      icon: () => <WebuiIconContextTrash />,
      enabled: (h) => Boolean(h.onDeleteSession),
      select: (h) => () => h.onDeleteSession?.(h.session as WebuiClientSession),
    },
    "rename-project": {
      icon: () => <WebuiIconContextRename />,
      enabled: (h) => Boolean(h.onRenameProject),
      select: (h) => () => h.onRenameProject?.(h.project as WebuiProjectGroup),
    },
    "toggle-pin-project": {
      icon: (h) => <WebuiIconContextPin pinned={h.pinned} />,
      enabled: (h) => Boolean(h.onToggleProjectPin),
      select: (h) => () =>
        h.onToggleProjectPin?.(h.project as WebuiProjectGroup),
    },
    "show-project-in-folder": {
      icon: () => <WebuiIconFolder />,
      enabled: () => false,
    },
    "archive-project-sessions": {
      icon: () => <WebuiIconContextArchive />,
      enabled: (h) => Boolean(h.onArchiveProject),
      select: (h) => () => h.onArchiveProject?.(h.project as WebuiProjectGroup),
    },
    "remove-project": {
      icon: () => <WebuiIconContextTrash />,
      enabled: () => false,
    },
    "move-to-section": {
      icon: () => <WebuiIconFolder />,
      enabled: (h) => Boolean(h.onMoveToSection || h.onMoveToNewSection),
    },
    "create-section": {
      icon: () => <WebuiIconFolder />,
      enabled: (h) => Boolean(h.onCreateSection),
      select: (h) => () => h.onCreateSection?.(),
    },
    "rename-section": {
      icon: () => <WebuiIconContextRename />,
      enabled: (h) => Boolean(h.onRenameSection && h.section),
      select: (h) => () => h.section && h.onRenameSection?.(h.section),
    },
    "delete-section": {
      icon: () => <WebuiIconContextTrash />,
      enabled: (h) => Boolean(h.onDeleteSection && h.section),
      select: (h) => () => h.section && h.onDeleteSection?.(h.section),
    },
    "new-section": {
      icon: () => <WebuiIconFolder />,
      enabled: (h) => Boolean(h.onMoveToNewSection),
      select: (h) => () => h.onMoveToNewSection?.(),
    },
    "remove-from-section": {
      icon: () => <WebuiIconFolder />,
      enabled: (h) => Boolean(h.currentSectionId && h.onMoveOutOfSection),
      select: (h) => () => h.onMoveOutOfSection?.(),
    },
    "move-session-up": {
      icon: () => <span aria-hidden="true">↑</span>,
      enabled: (h) => Boolean(h.canMoveSessionUp && h.onMoveSessionUp),
      select: (h) => () => h.onMoveSessionUp?.(),
    },
    "move-session-down": {
      icon: () => <span aria-hidden="true">↓</span>,
      enabled: (h) => Boolean(h.canMoveSessionDown && h.onMoveSessionDown),
      select: (h) => () => h.onMoveSessionDown?.(),
    },
    "move-project-up": {
      icon: () => <span aria-hidden="true">↑</span>,
      enabled: (h) => Boolean(h.canMoveProjectUp && h.onMoveProjectUp),
      select: (h) => () => h.onMoveProjectUp?.(),
    },
    "move-project-down": {
      icon: () => <span aria-hidden="true">↓</span>,
      enabled: (h) => Boolean(h.canMoveProjectDown && h.onMoveProjectDown),
      select: (h) => () => h.onMoveProjectDown?.(),
    },
    "move-block-up": {
      icon: () => <span aria-hidden="true">↑</span>,
      enabled: (h) => Boolean(h.canMoveBlockUp && h.onMoveBlockUp),
      select: (h) => () => h.onMoveBlockUp?.(),
    },
    "move-block-down": {
      icon: () => <span aria-hidden="true">↓</span>,
      enabled: (h) => Boolean(h.canMoveBlockDown && h.onMoveBlockDown),
      select: (h) => () => h.onMoveBlockDown?.(),
    },
    "move-agent-up": {
      icon: () => <span aria-hidden="true">↑</span>,
      enabled: (h) => Boolean(h.canMoveAgentUp && h.onMoveAgentUp),
      select: (h) => () => h.onMoveAgentUp?.(),
    },
    "move-agent-down": {
      icon: () => <span aria-hidden="true">↓</span>,
      enabled: (h) => Boolean(h.canMoveAgentDown && h.onMoveAgentDown),
      select: (h) => () => h.onMoveAgentDown?.(),
    },
    "unpin-agent": {
      icon: () => <WebuiIconContextPin pinned />,
      enabled: (h) => Boolean(h.agent && h.onUnpinAgent),
      select: (h) => () => h.onUnpinAgent?.(),
    },
  };

  const buildRailMenu = (
    subject: WebuiRailMenuSubject,
    handlers: RailMenuHandlers,
  ): readonly WebuiContextMenuItem[] => {
    const render = (entry: WebuiRailMenuEntry): WebuiContextMenuItem => {
      if (entry.kind === "divider") return { kind: "divider", key: entry.key };
      const wiring = railMenuWiring[entry.key];
      const enabled =
        entry.unwired !== true &&
        wiring !== undefined &&
        wiring.enabled(handlers);
      if (entry.key === "move-to-section") {
        const sectionItems: WebuiContextMenuItem[] = (sidebarSections?.sections ?? []).map(
          (section) => ({
            kind: "item",
            key: `move-to-section:${section.id}`,
            label: section.name,
            icon: <WebuiIconFolder />,
            ...(handlers.currentSectionId === section.id
              ? { disabled: true }
              : handlers.onMoveToSection
                ? { onSelect: () => handlers.onMoveToSection?.(section.id) }
                : { disabled: true }),
          }),
        );
        const staticItems = webuiRailMenuFor("section-move", {
          pinned: handlers.pinned,
          archived: handlers.archived,
        }).map(render);
        return {
          kind: "item",
          key: entry.key,
          label:
            typeof entry.label === "string"
              ? entry.label
              : (entry.label?.({
                  pinned: handlers.pinned,
                  archived: handlers.archived,
                }) ?? entry.key),
          ...(wiring ? { icon: wiring.icon(handlers) } : {}),
          disabled: !enabled || sectionItems.length + staticItems.length === 0,
          submenu: [...sectionItems, ...staticItems],
        };
      }
      return {
        kind: "item",
        key: entry.key,
        label:
          typeof entry.label === "string"
            ? entry.label
            : (entry.label?.({
                pinned: handlers.pinned,
                archived: handlers.archived,
              }) ?? entry.key),
        ...(wiring ? { icon: wiring.icon(handlers) } : {}),
        ...(entry.danger ? { danger: true } : {}),
        ...(enabled ? {} : { disabled: true }),
        ...(enabled && wiring?.select
          ? { onSelect: wiring.select(handlers) }
          : {}),
        ...(entry.submenu ? { submenu: entry.submenu.map(render) } : {}),
      };
    };
    return webuiRailMenuFor(subject, {
      pinned: handlers.pinned,
      archived: handlers.archived,
    }).map(render);
  };

  const railMenuContext = useRef({
    menuAttachment, buildRailMenu, pinnedSessions, pinnedProjects,
    onToggleAgentPin,
    onToggleSessionPin, onRenameSession, onArchiveSession, onForkSession,
    onCopySession, onExportSession, onDeleteSession, onRenameProject,
    onToggleProjectPin, onArchiveProject,
    onCreateSection, onRenameSection, onDeleteSection,
    onMoveSessionToSection, onMoveSessionToNewSection,
    onMoveProjectToSection, onMoveProjectToNewSection,
    onApplyRailDropPlan, onSetRailBlockOrder,
    pinnedOrder,
  });
  railMenuContext.current = {
    menuAttachment, buildRailMenu, pinnedSessions, pinnedProjects,
    onToggleAgentPin,
    onToggleSessionPin, onRenameSession, onArchiveSession, onForkSession,
    onCopySession, onExportSession, onDeleteSession, onRenameProject,
    onToggleProjectPin, onArchiveProject,
    onCreateSection, onRenameSection, onDeleteSection,
    onMoveSessionToSection, onMoveSessionToNewSection,
    onMoveProjectToSection, onMoveProjectToNewSection,
    onApplyRailDropPlan, onSetRailBlockOrder,
    pinnedOrder,
  };
  const railSectionIds = () => railSections.map((section) => section.sectionId);
  const moveRailBlockStep = (blockId: string, direction: -1 | 1) => {
    const next = planWebuiRailBlockStep({
      sectionIds: railSectionIds(),
      ...(sidebarSections?.blockOrder ? { blockOrder: sidebarSections.blockOrder } : {}),
      id: blockId,
      direction,
    });
    if (next) onSetRailBlockOrder?.(next);
  };
  const dropRailBlock = (activeId: string, targetId: string, after: boolean) => {
    const next = planWebuiRailBlockReorder({
      sectionIds: railSectionIds(),
      ...(sidebarSections?.blockOrder ? { blockOrder: sidebarSections.blockOrder } : {}),
      activeId,
      targetId,
      after,
    });
    if (next) onSetRailBlockOrder?.(next);
  };
  const dropRailItem = (item: WebuiRailDragItem, target: WebuiRailDropTarget) => {
    const plan = planWebuiRailItemDrop({
      sections: railSections,
      ...(pinnedOrder ? { pinnedOrder } : {}),
      visiblePinnedOrder,
      item,
      target,
    });
    if (plan) onApplyRailDropPlan?.(plan);
  };
  const sectionIdForProject = (
    project: WebuiProjectGroup,
  ): string | undefined => {
    const target = project.workspaceDir?.trim().replace(/\/+$/u, "");
    if (!target || !sidebarSections) return undefined;
    for (const [key, sectionId] of Object.entries(
      sidebarSections.projectAssignments,
    )) {
      if (key.trim().replace(/\/+$/u, "") === target) return sectionId;
    }
    return undefined;
  };
  const openSessionMenu = useCallback((
    event: MouseEvent<HTMLElement>,
    session: WebuiClientSession,
    isChild = false,
  ) => {
    const context = railMenuContext.current;
    const pinned = Boolean(context.pinnedSessions?.[session.sessionId]);
    const currentSectionId = sidebarSections?.assignments[session.sessionId];
    const sectionStep = currentSectionId && !pinned
      ? webuiSessionStepAvailability(railSections, session.sessionId)
      : { canMoveUp: false, canMoveDown: false };
    const pinnedStep = pinned
      ? webuiPinnedMoveAvailability(
          pinnedOrder ?? [],
          "session",
          session.sessionId,
          visiblePinnedOrder,
        )
      : { canMoveUp: false, canMoveDown: false };
    const sessionStep = pinned ? pinnedStep : sectionStep;
    const moveSession = (direction: -1 | 1) => {
      if (!context.onApplyRailDropPlan) return;
      if (pinned) {
        const items = planWebuiRailPinnedOrderMove({
          order: pinnedOrder ?? [],
          visible: visiblePinnedOrder,
          itemType: "session",
          id: session.sessionId,
          direction,
        });
        if (items) {
          context.onApplyRailDropPlan({ action: "order-pinned", items });
        }
        return;
      }
      const plan = planWebuiRailSessionStep({
        sections: railSections,
        sessionId: session.sessionId,
        direction,
      });
      if (plan) {
        context.onApplyRailDropPlan({
          action: "order-session",
          sectionId: plan.sectionId,
          sessionIds: plan.sessionIds,
        });
      }
    };
    context.menuAttachment.open(
      event,
      context.buildRailMenu(isChild ? "child-session" : "session", {
        session,
        pinned,
        archived: Boolean(session.archived),
        hasWorkspaceDir: Boolean(session.workspaceDir),
        ...(currentSectionId && !pinned ? { currentSectionId } : {}),
        ...(pinned || currentSectionId
          ? {
              canMoveSessionUp: sessionStep.canMoveUp,
              canMoveSessionDown: sessionStep.canMoveDown,
              ...(context.onApplyRailDropPlan
                ? {
                    onMoveSessionUp: () => moveSession(-1),
                    onMoveSessionDown: () => moveSession(1),
                  }
                : {}),
            }
          : {}),
        ...(sidebarSections && context.onMoveSessionToSection
          ? { onMoveToSection: (sectionId: string) => context.onMoveSessionToSection?.(session, sectionId) }
          : {}),
        ...(sidebarSections && context.onMoveSessionToNewSection
          ? { onMoveToNewSection: () => context.onMoveSessionToNewSection?.(session) }
          : {}),
        ...(sidebarSections && context.onMoveSessionToSection
          ? { onMoveOutOfSection: () => context.onMoveSessionToSection?.(session, null) }
          : {}),
        onToggleSessionPin: context.onToggleSessionPin,
        onRenameSession: context.onRenameSession,
        onArchiveSession: context.onArchiveSession,
        onForkSession: context.onForkSession,
        onCopySession: context.onCopySession,
        onExportSession: context.onExportSession,
        onDeleteSession: context.onDeleteSession,
      }),
    );
  }, [sidebarSections, railSections, pinnedOrder, visiblePinnedOrder]);
  const openProjectMenu = useCallback((
    event: MouseEvent<HTMLElement>,
    project: WebuiProjectGroup,
  ) => {
    const context = railMenuContext.current;
    const hasWorkspace = Boolean(project.workspaceDir);
    if (!hasWorkspace && project.key !== WEBUI_DEFAULT_PROJECT_KEY) return;
    const pinned = Boolean(context.pinnedProjects?.[project.key] ?? project.pinned);
    const pinnedStep = pinned
      ? webuiPinnedMoveAvailability(
          pinnedOrder ?? [],
          "project",
          project.key,
          visiblePinnedOrder,
        )
      : { canMoveUp: false, canMoveDown: false };
    context.menuAttachment.open(
      event,
      context.buildRailMenu("project", {
        project,
        pinned,
        archived: false,
        hasWorkspaceDir: hasWorkspace,
        ...(hasWorkspace && context.onRenameProject
          ? { onRenameProject: context.onRenameProject }
          : {}),
        ...(context.onToggleProjectPin
          ? { onToggleProjectPin: context.onToggleProjectPin }
          : {}),
        ...(hasWorkspace && context.onArchiveProject
          ? { onArchiveProject: context.onArchiveProject }
          : {}),
        ...(hasWorkspace && sectionIdForProject(project)
          ? { currentSectionId: sectionIdForProject(project) }
          : {}),
        ...(hasWorkspace && sidebarSections && context.onMoveProjectToSection
          ? { onMoveToSection: (sectionId: string) => context.onMoveProjectToSection?.(project, sectionId) }
          : {}),
        ...(hasWorkspace && sidebarSections && context.onMoveProjectToNewSection
          ? { onMoveToNewSection: () => context.onMoveProjectToNewSection?.(project) }
          : {}),
        ...(hasWorkspace && sidebarSections && context.onMoveProjectToSection
          ? { onMoveOutOfSection: () => context.onMoveProjectToSection?.(project, null) }
          : {}),
        ...(pinned && context.onApplyRailDropPlan
          ? {
              canMoveProjectUp: pinnedStep.canMoveUp,
              canMoveProjectDown: pinnedStep.canMoveDown,
              onMoveProjectUp: () => {
                const items = planWebuiRailPinnedOrderMove({
                  order: pinnedOrder ?? [],
                  visible: visiblePinnedOrder,
                  itemType: "project",
                  id: project.key,
                  direction: -1,
                });
                if (items) {
                  context.onApplyRailDropPlan?.({ action: "order-pinned", items });
                }
              },
              onMoveProjectDown: () => {
                const items = planWebuiRailPinnedOrderMove({
                  order: pinnedOrder ?? [],
                  visible: visiblePinnedOrder,
                  itemType: "project",
                  id: project.key,
                  direction: 1,
                });
                if (items) {
                  context.onApplyRailDropPlan?.({ action: "order-pinned", items });
                }
              },
            }
          : {}),
      }),
    );
  }, [sidebarSections, pinnedOrder, visiblePinnedOrder]);
  const openAgentMenu = useCallback(
    (event: MouseEvent<HTMLElement>, agent: WebuiRailPinnedAgent) => {
      const context = railMenuContext.current;
      const avail = webuiPinnedMoveAvailability(
        pinnedOrder ?? [],
        "agent",
        agent.id,
        visiblePinnedOrder,
      );
      const moveAgent = (direction: -1 | 1) => {
        const items = planWebuiRailPinnedOrderMove({
          order: pinnedOrder ?? [],
          visible: visiblePinnedOrder,
          itemType: "agent",
          id: agent.id,
          direction,
        });
        if (items) {
          context.onApplyRailDropPlan?.({ action: "order-pinned", items });
        }
      };
      context.menuAttachment.open(
        event,
        context.buildRailMenu("agent", {
          agent,
          pinned: true,
          archived: false,
          hasWorkspaceDir: Boolean(agent.defaultWorkspaceDir),
          canMoveAgentUp: avail.canMoveUp,
          canMoveAgentDown: avail.canMoveDown,
          ...(context.onApplyRailDropPlan
            ? {
                onMoveAgentUp: () => moveAgent(-1),
                onMoveAgentDown: () => moveAgent(1),
              }
            : {}),
          ...(context.onToggleAgentPin
            ? {
                onUnpinAgent: () =>
                  context.onToggleAgentPin?.(agent),
              }
            : {}),
        }),
      );
    },
    [pinnedOrder, visiblePinnedOrder],
  );
  const openSectionMenu = useCallback((
    event: MouseEvent<HTMLElement>,
    section: WebuiRailSectionGroup,
  ) => {
    const context = railMenuContext.current;
    const avail = webuiBlockMoveAvailability({
      sectionIds: railSections.map((entry) => entry.sectionId),
      ...(sidebarSections?.blockOrder ? { blockOrder: sidebarSections.blockOrder } : {}),
      id: section.sectionId,
    });
    context.menuAttachment.open(
      event,
      context.buildRailMenu("section", {
        section,
        pinned: false,
        archived: false,
        hasWorkspaceDir: true,
        onCreateSection: context.onCreateSection,
        onRenameSection: context.onRenameSection,
        onDeleteSection: context.onDeleteSection,
        canMoveBlockUp: avail.canMoveUp,
        canMoveBlockDown: avail.canMoveDown,
        ...(context.onSetRailBlockOrder
          ? {
              onMoveBlockUp: () => moveRailBlockStep(section.sectionId, -1),
              onMoveBlockDown: () => moveRailBlockStep(section.sectionId, 1),
            }
          : {}),
      }),
    );
  }, [railSections, sidebarSections, onSetRailBlockOrder]);
  const openPinnedMenu = useCallback((event: MouseEvent<HTMLElement>) => {
    const context = railMenuContext.current;
    const avail = webuiBlockMoveAvailability({
      sectionIds: railSections.map((entry) => entry.sectionId),
      ...(sidebarSections?.blockOrder ? { blockOrder: sidebarSections.blockOrder } : {}),
      id: "pinned",
    });
    context.menuAttachment.open(
      event,
      context.buildRailMenu("block", {
        pinned: true,
        archived: false,
        hasWorkspaceDir: true,
        canMoveBlockUp: avail.canMoveUp,
        canMoveBlockDown: avail.canMoveDown,
        ...(context.onSetRailBlockOrder
          ? {
              onMoveBlockUp: () => moveRailBlockStep("pinned", -1),
              onMoveBlockDown: () => moveRailBlockStep("pinned", 1),
            }
          : {}),
      }),
    );
  }, [railSections, sidebarSections, onSetRailBlockOrder]);

  useEffect(() => {
    const key = resolveDefaultExpandedProjectKey(
      remainingProjects,
      selectedSessionId,
      projectExpansionTouched.current,
    );
    if (!key) return;
    setExpandedProjects((current) => {
      if (current.has(key)) return current;
      return new Set(current).add(key);
    });
  }, [remainingProjects, selectedSessionId]);

  useEffect(() => {
    if (!selectedSessionId) return;
    const activeProject = remainingProjects.find((project) =>
      project.sessionIds.includes(selectedSessionId),
    );
    if (!activeProject) return;
    setExpandedProjects((current) => {
      if (current.has(activeProject.key)) return current;
      return new Set(current).add(activeProject.key);
    });
  }, [remainingProjects, selectedSessionId]);

  useEffect(() => {
    if (!selectedSessionId || !treePage) return;
    const parent = treePage.sessions.find((node) =>
      node.childSessions.some((child) => child.sessionId === selectedSessionId),
    );
    if (!parent) return;
    setExpandedSessions((current) =>
      current.has(parent.session.sessionId)
        ? current
        : new Set(current).add(parent.session.sessionId),
    );
  }, [selectedSessionId, treePage]);

  // Render the automatic initial expansion in the same pass as the project
  // rows. Waiting for the effects below paints the project closed first, then
  // opens it on the next frame, which looks like a flash during rail startup.
  const autoExpandedProjectKey = selectedSessionId
    ? remainingProjects.find((project) => project.sessionIds.includes(selectedSessionId))?.key
    : resolveDefaultExpandedProjectKey(remainingProjects, undefined, projectExpansionTouched.current);
  const expandedProjectsForRender =
    !projectExpansionTouched.current &&
    autoExpandedProjectKey &&
    !expandedProjects.has(autoExpandedProjectKey)
      ? new Set(expandedProjects).add(autoExpandedProjectKey)
      : expandedProjects;
  // Project records cover the whole catalog, while page.sessions is paginated
  // globally. An explicitly opened project can therefore be empty until later
  // pages arrive. Continue only until it has its first visible batch; remember
  // the cursor so a failed request does not cause an automatic retry loop.
  useEffect(() => {
    if (loading || !page.hasMore || !page.nextCursor || !onLoadMore || query?.trim()) return;
    const needsPage = remainingProjects.some((project) =>
      requestedProjects.has(project.key) && expandedProjects.has(project.key) &&
      project.sessionIds.filter((id) => !pinnedSessions?.[id]).length < PROJECT_SESSION_BATCH_SIZE,
    );
    if (!needsPage) return;
    const cursor = page.nextCursor;
    if (requestedCursor.current === cursor) {
      // This cursor was already asked for and the request failed. The failure
      // is on screen now, so one retry is allowed: a user who opened a
      // project must not be left with a silently half-loaded list. A second
      // failure waits for the next expand.
      if (error === undefined || retriedCursor.current === cursor) return;
      retriedCursor.current = cursor;
    } else {
      retriedCursor.current = undefined;
    }
    requestedCursor.current = cursor;
    onLoadMore();
  }, [error, expandedProjects, loading, onLoadMore, page.hasMore, page.nextCursor, pinnedSessions, remainingProjects, query, requestedProjects]);
  const selectedChildParentId = selectedSessionId && treePage
    ? treePage.sessions.find((node) =>
        node.childSessions.some((child) => child.sessionId === selectedSessionId),
      )?.session.sessionId
    : undefined;
  const expandedSessionsForRender =
    !sessionExpansionTouched.current &&
    selectedChildParentId &&
    !expandedSessions.has(selectedChildParentId)
      ? new Set(expandedSessions).add(selectedChildParentId)
      : expandedSessions;

  return (
    <section data-webui-project-list="true" aria-busy={loading || undefined}>
      <ProjectList
        projects={regularProjectGroups}
        sections={railSections}
        pinnedProjectGroups={pinnedProjectGroups}
        pinnedSessions={pinnedSessionRows}
        pinnedItems={pinnedEntries}
        pinnedAgents={pinnedAgentRows}
        activeAgentName={activeAgentName}
        pinnedSectionExpanded={pinnedSectionExpanded}
        projectSectionExpanded={projectSectionExpanded}
        projectLoading={loading}
        hasMoreProjects={
          regularProjectGroups.length > visibleProjectCount ||
          (page.hasMore && Boolean(onLoadMore))
        }
        visibleProjectCount={visibleProjectCount}
        onTogglePinnedSection={() => setPinnedSectionExpanded((expanded) => !expanded)}
        onToggleProjectSection={() => setProjectSectionExpanded((expanded) => !expanded)}
        onToggleSectionCollapsed={onToggleSectionCollapsed}
        onOpenSectionMenu={openSectionMenu}
        onOpenPinnedMenu={openPinnedMenu}
        sidebarBlockOrder={sidebarSections?.blockOrder}
        {...(sidebarSections
          ? { onDropRailItem: dropRailItem, onDropBlock: dropRailBlock }
          : {})}
        onShowMoreProjects={() => {
          setVisibleProjectCount((current) => current + PROJECT_GROUP_BATCH_SIZE);
          if (page.hasMore) onLoadMore?.();
        }}
        page={page}
        sessionsById={sessionsById}
        childrenByParentId={childrenByParentId}
        selectedSessionId={selectedSessionId}
        projectNames={projectNames}
        pinnedSessionState={pinnedSessions}
        pinnedProjects={pinnedProjects}
        catalogLoading={loading}
        activity={activity}
        now={now}
        expandedProjects={expandedProjectsForRender}
        expandedSessions={expandedSessionsForRender}
        visibleProjectSessionCounts={visibleProjectSessionCounts}
        onProjectSelect={onProjectSelect}
        onToggleProject={toggleProjectExpansion}
        onOpenProjectMenu={openProjectMenu}
        onCreateTaskInProject={onCreateTaskInProject}
        onToggleChildren={toggleSessionExpansion}
        onShowMore={showMoreProjectSessions}
        onToggleSessionPin={onToggleSessionPin}
        onToggleAgentPin={onToggleAgentPin}
        onOpenAgent={onOpenAgent}
        onOpenAgentMenu={openAgentMenu}
        onArchiveSession={onArchiveSession}
        onSessionContextMenu={openSessionMenu}
        onRenameProject={onRenameProject}
        onToggleProjectPin={onToggleProjectPin}
        onArchiveProject={onArchiveProject}
        error={error}
        projectLoadError={projectLoadError}
      />
      {contextMenu ? (
        <RailContextMenu menu={contextMenu} onClose={menuAttachment.close} />
      ) : null}
    </section>
  );
}

export const WebuiProjectList = memo(WebuiProjectListView);
