import {
  useMemo,
  useState,
  type DragEvent,
  type MouseEvent,
  type ReactElement,
} from "react";
import { IconPlus } from "@tabler/icons-react";

import {
  WebuiIconContextArchive,
  WebuiIconContextPin,
  WebuiIconFolder,
  WebuiIconMore,
  WebuiIconSession,
  WebuiIconSessionDisclosure,
} from "../../../shell/icons.js";
import type {
  WebuiClientSession,
  WebuiClientSessionPage,
} from "../contracts/session-view.js";
import { sessionHash } from "../../../projection/common/router.js";
import type { WebuiSessionActivityMap } from "../projection/session-activity.js";
import type {
  WebuiProjectGroup,
  WebuiRailDragItem,
  WebuiRailDropTarget,
  WebuiRailPinnedAgent,
  WebuiRailPinnedEntry,
  WebuiRailSectionGroup,
} from "../projection/rail-groups.js";
import {
  PROJECT_SESSION_BATCH_SIZE,
  WEBUI_DEFAULT_PROJECT_KEY,
  WEBUI_RAIL_PINNED_BLOCK_ID,
  orderWebuiRailBlockIds,
  sortWebuiProjectSessionIds,
  sessionLabel,
} from "../projection/rail-groups.js";
import { ProjectExpansion } from "./project-expansion.js";
import { SessionActivityMeta } from "./session-activity-meta.js";
import { WebuiAgentAvatar } from "../../../ui/agent-avatar.js";
import { FeedbackAnnouncement } from "../../../ui/feedback.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import {
  WebuiDisclosure,
  WebuiMotion,
  WebuiMotionSlot,
  WebuiSkeleton,
} from "../../../ui/page.js";

import { FeedbackEmpty } from "../../../ui/feedback.js";
/** Project rows consume rail-owned display state and return named view actions. */
export function ProjectList({
  projects,
  sections,
  pinnedProjectGroups,
  pinnedSessions,
  pinnedItems,
  pinnedAgents,
  activeAgentName,
  pinnedSessionState,
  pinnedProjects,
  catalogLoading,
  catalogLoaded,
  pinnedSectionExpanded,
  projectSectionExpanded,
  projectLoading,
  hasMoreProjects,
  visibleProjectCount,
  onTogglePinnedSection,
  onToggleProjectSection,
  onToggleSectionCollapsed,
  onOpenSectionMenu,
  onOpenPinnedMenu,
  sidebarBlockOrder,
  onDropRailItem,
  onDropBlock,
  onShowMoreProjects,
  page,
  sessionsById,
  childrenByParentId,
  selectedSessionId,
  projectNames,
  activity,
  now,
  expandedProjects,
  expandedSessions,
  visibleProjectSessionCounts,
  onProjectSelect,
  onToggleProject,
  onOpenProjectMenu,
  onCreateTaskInProject,
  onToggleChildren,
  onShowMore,
  onToggleSessionPin,
  onToggleAgentPin,
  onOpenAgent,
  onOpenAgentMenu,
  onArchiveSession,
  onSessionContextMenu,
  onRenameProject,
  onToggleProjectPin,
  onArchiveProject,
  error,
  projectLoadError,
}: {
  readonly projects: readonly WebuiProjectGroup[];
  readonly sections?: readonly WebuiRailSectionGroup[];
  readonly pinnedProjectGroups: readonly WebuiProjectGroup[];
  readonly pinnedSessions: readonly WebuiClientSession[];
  readonly pinnedItems?: readonly WebuiRailPinnedEntry[];
  readonly pinnedAgents?: readonly WebuiRailPinnedAgent[];
  readonly activeAgentName?: string;
  readonly pinnedSessionState?: Readonly<Record<string, boolean>>;
  readonly pinnedProjects?: Readonly<Record<string, boolean>>;
  readonly catalogLoading: boolean;
  /** False only before the first flat page settles; background reads keep the tree. */
  readonly catalogLoaded?: boolean;
  readonly pinnedSectionExpanded: boolean;
  readonly projectSectionExpanded: boolean;
  readonly projectLoading: boolean;
  readonly hasMoreProjects: boolean;
  readonly visibleProjectCount: number;
  readonly onTogglePinnedSection: () => void;
  readonly onToggleProjectSection: () => void;
  readonly onToggleSectionCollapsed?: (sectionId: string, collapsed: boolean) => void;
  readonly onOpenSectionMenu?: (
    event: MouseEvent<HTMLElement>,
    section: WebuiRailSectionGroup,
  ) => void;
  readonly onOpenPinnedMenu?: (event: MouseEvent<HTMLElement>) => void;
  readonly sidebarBlockOrder?: readonly string[];
  readonly onDropRailItem?: (
    item: WebuiRailDragItem,
    target: WebuiRailDropTarget,
  ) => void;
  readonly onDropBlock?: (
    activeId: string,
    targetId: string,
    after: boolean,
  ) => void;
  readonly onShowMoreProjects: () => void;
  readonly page: WebuiClientSessionPage;
  readonly sessionsById: ReadonlyMap<string, WebuiClientSession>;
  readonly childrenByParentId: ReadonlyMap<
    string,
    readonly WebuiClientSession[]
  >;
  readonly selectedSessionId?: string;
  readonly projectNames?: Readonly<Record<string, string>>;
  readonly activity?: WebuiSessionActivityMap;
  readonly now?: number;
  readonly expandedProjects: ReadonlySet<string>;
  readonly expandedSessions: ReadonlySet<string>;
  readonly visibleProjectSessionCounts: Readonly<Record<string, number>>;
  readonly onProjectSelect?: (workspaceDir?: string) => void;
  readonly onToggleProject: (projectKey: string) => void;
  readonly onOpenProjectMenu: (
    event: MouseEvent<HTMLElement>,
    project: WebuiProjectGroup,
  ) => void;
  readonly onCreateTaskInProject?: (project: WebuiProjectGroup) => void;
  readonly onToggleChildren: (sessionId: string) => void;
  readonly onShowMore: (projectKey: string) => void;
  readonly onToggleSessionPin?: (session: WebuiClientSession) => void;
  readonly onToggleAgentPin?: (agent: WebuiRailPinnedAgent) => void;
  readonly onOpenAgent?: (agent: WebuiRailPinnedAgent) => void;
  readonly onOpenAgentMenu?: (
    event: MouseEvent<HTMLElement>,
    agent: WebuiRailPinnedAgent,
  ) => void;
  readonly onArchiveSession?: (session: WebuiClientSession) => void;
  readonly onSessionContextMenu: (
    event: MouseEvent<HTMLElement>,
    session: WebuiClientSession,
    isChild?: boolean,
  ) => void;
  readonly onRenameProject?: (project: WebuiProjectGroup) => void;
  readonly onToggleProjectPin?: (project: WebuiProjectGroup) => void;
  readonly onArchiveProject?: (project: WebuiProjectGroup) => void;
  readonly error?: string;
  readonly projectLoadError?: string;
}): ReactElement {
  const visibleSessionsByProject = useMemo(() => {
    const result = new Map<string, { readonly sessionIds: readonly string[]; readonly hasMore: boolean }>();
    for (const project of [
      ...pinnedProjectGroups,
      ...projects,
      ...(sections ?? []).flatMap((section) => section.projects),
    ]) {
      const orderedSessionIds = sortWebuiProjectSessionIds(
        page.sessions,
        pinnedSessionState ?? {},
        project.sessionIds.filter((sessionId) => !pinnedSessionState?.[sessionId]),
      );
      const visibleSessionCount = visibleProjectSessionCounts[project.key] ?? PROJECT_SESSION_BATCH_SIZE;
      result.set(project.key, {
        sessionIds: orderedSessionIds.slice(0, visibleSessionCount),
        hasMore: orderedSessionIds.length > visibleSessionCount,
      });
    }
    return result;
  }, [page.sessions, pinnedProjectGroups, pinnedSessionState, projects, sections, visibleProjectSessionCounts]);
  const [dragState, setDragState] = useState<
    | { readonly kind: "block"; readonly id: string }
    | { readonly kind: "item"; readonly item: WebuiRailDragItem }
    | undefined
  >(undefined);
  const endDrag = () => setDragState(undefined);
  const startBlockDrag = (event: DragEvent<HTMLElement>, id: string) => {
    if (!onDropBlock) return;
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "move";
    try {
      event.dataTransfer.setData("text/plain", `block:${id}`);
    } catch {
      // Older browsers may reject setData; the React drag state still drives the drop.
    }
    setDragState({ kind: "block", id });
  };
  const startItemDrag = (
    event: DragEvent<HTMLElement>,
    item: WebuiRailDragItem,
  ) => {
    if (!onDropRailItem) return;
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "move";
    try {
      event.dataTransfer.setData(
        "text/plain",
        `${item.kind}:${item.id}`,
      );
    } catch {
      // See startBlockDrag.
    }
    setDragState({ kind: "item", item });
  };
  const blockDragProps = (id: string) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (dragState?.kind !== "block") return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (dragState?.kind !== "block") return;
      event.preventDefault();
      event.stopPropagation();
      if (dragState.id !== id) {
        const rect = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > rect.top + rect.height / 2;
        onDropBlock?.(dragState.id, id, after);
      }
      setDragState(undefined);
    },
  });
  const itemDropProps = (
    target:
      | { readonly kind: "pinned" }
      | { readonly kind: "unsectioned" }
      | { readonly kind: "section"; readonly sectionId: string },
  ) => ({
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (dragState?.kind !== "item") return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (dragState?.kind !== "item") return;
      event.preventDefault();
      event.stopPropagation();
      const item = dragState.item;
      if (target.kind === "section") {
        const rows = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            `[data-webui-section-session-row="${CSS.escape(target.sectionId)}"]`,
          ),
        );
        let index = rows.length;
        for (const [rowIndex, row] of rows.entries()) {
          const rect = row.getBoundingClientRect();
          if (event.clientY < rect.top + rect.height / 2) {
            index = rowIndex;
            break;
          }
        }
        onDropRailItem?.(item, {
          kind: "section",
          sectionId: target.sectionId,
          index,
        });
      } else if (target.kind === "pinned") {
        const rows = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            "[data-webui-pinned-order-item]",
          ),
        );
        let index = rows.length;
        for (const [rowIndex, row] of rows.entries()) {
          const rect = row.getBoundingClientRect();
          if (event.clientY < rect.top + rect.height / 2) {
            index = rowIndex;
            break;
          }
        }
        onDropRailItem?.(item, { kind: "pinned", index });
      } else {
        onDropRailItem?.(item, target);
      }
      setDragState(undefined);
    },
  });
  const blockContainerDropProps = (
    blockId: string,
    itemTarget:
      | { readonly kind: "pinned" }
      | { readonly kind: "section"; readonly sectionId: string },
  ) => {
    const block = blockDragProps(blockId);
    const item = itemDropProps(itemTarget);
    return {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (dragState?.kind === "item") item.onDragOver(event);
        else block.onDragOver(event);
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        if (dragState?.kind === "item") item.onDrop(event);
        else block.onDrop(event);
      },
    };
  };
  // The two load failures are said once each, and they leave the rail's
  // layout alone: the list below is either drawn or empty, and a notice
  // that takes room from it is a state pretending to be a message.
  useWebuiToastError(
    error === undefined ? undefined : `Unable to load projects: ${error}`,
  );
  useWebuiToastError(
    projectLoadError === undefined
      ? undefined
      : `Unable to load project list: ${projectLoadError}`,
  );

  if (catalogLoading && !catalogLoaded) {
    return (
      <>
        <FeedbackAnnouncement message="正在加载项目和会话" />
        <div className="webui-project-list-skeleton" aria-hidden="true">
          {Array.from({ length: 11 }, (_, index) => (
            <WebuiSkeleton key={index} />
          ))}
        </div>
      </>
    );
  }

  const renderProjectRow = (
    project: WebuiProjectGroup,
    context?: { readonly sectionId?: string; readonly pinned?: boolean },
  ) => {
    const expanded = expandedProjects.has(project.key);
    const projectName = projectNames?.[project.key] ?? project.name;
    const visibleSessions = visibleSessionsByProject.get(project.key) ?? { sessionIds: [], hasMore: false };
    const projectSectionId =
      context?.sectionId ??
      sections?.find((section) =>
        section.projects.some((entry) => entry.key === project.key),
      )?.sectionId;
    const projectPinned = Boolean(
      context?.pinned ??
        pinnedProjects?.[project.key] ??
        project.pinned,
    );
    const projectDragId =
      project.workspaceDir ??
      (project.key === WEBUI_DEFAULT_PROJECT_KEY ? project.key : undefined);
    const projectDragItem: WebuiRailDragItem | undefined = projectDragId
      ? {
          kind: "project",
          id: projectDragId,
          pinned: projectPinned,
          ...(projectSectionId ? { sectionId: projectSectionId } : {}),
        }
      : undefined;
    const canOpenProjectMenu = Boolean(
      project.projectId !== undefined || project.workspaceDir || project.key === WEBUI_DEFAULT_PROJECT_KEY,
    );
    return (
      <li
        key={project.key}
        {...(context?.pinned
          ? { "data-webui-pinned-order-item": "project" }
          : {})}
      >
        <div className="webui-project-row group/project">
          <WebuiButton
            variant="selectable-row"
            size="rail"
            aria-expanded={expanded}
            onClick={() => {
              onProjectSelect?.(project.workspaceDir);
              onToggleProject(project.key);
            }}
            onContextMenu={(event) => onOpenProjectMenu(event, project)}
            {...(onDropRailItem && projectDragItem
              ? {
                  draggable: true,
                  onDragStart: (event: DragEvent<HTMLElement>) =>
                    startItemDrag(event, projectDragItem),
                  onDragEnd: endDrag,
                }
              : {})}
            data-webui-project-link={project.key}
            title={project.workspaceDir}
            className="webui-project-card"
          >
            <WebuiIconFolder className="webui-project-folder-icon flex-shrink-0" />
            <span className="min-w-0 flex-1 truncate text-sm leading-5">
              {projectName}
            </span>
          </WebuiButton>
          <WebuiMotionSlot kind="feedback-opacity">
            <div className="webui-project-row-actions" aria-hidden="false">
                {canOpenProjectMenu &&
                (onRenameProject || onToggleProjectPin || onArchiveProject) ? (
                  <WebuiIconButton
                    tone="bare"
                    size="rail"
                    label={`${projectName} 项目操作`}
                    title="项目操作"
                    onClick={(event) => onOpenProjectMenu(event, project)}
                  >
                    <WebuiIconMore />
                  </WebuiIconButton>
                ) : null}
                {onCreateTaskInProject ? (
                  <WebuiIconButton
                    tone="bare"
                    size="rail"
                    label={`在 ${projectName} 中新建任务`}
                    title="新建任务"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onCreateTaskInProject(project);
                    }}
                  >
                    <IconPlus aria-hidden="true" size={18} stroke={1.7} />
                  </WebuiIconButton>
                ) : null}
            </div>
          </WebuiMotionSlot>
        </div>
        <ProjectExpansion
          projectKey={project.key}
          expanded={expanded}
          sessionsById={sessionsById}
          childrenByParentId={childrenByParentId}
          visibleSessionIds={visibleSessions.sessionIds}
          hasMore={visibleSessions.hasMore}
          expandedSessionIds={expandedSessions}
          selectedSessionId={selectedSessionId}
          activity={activity}
          now={now}
          pinnedSessions={pinnedSessionState}
          onToggleChildren={onToggleChildren}
          onShowMore={onShowMore}
          onToggleSessionPin={onToggleSessionPin}
          onArchiveSession={onArchiveSession}
          onSessionContextMenu={onSessionContextMenu}
          {...(onDropRailItem
            ? {
                onSessionDragStart: (
                  event: DragEvent<HTMLElement>,
                  session: WebuiClientSession,
                ) =>
                  startItemDrag(event, {
                    kind: "session",
                    id: session.sessionId,
                    pinned: false,
                  }),
                onSessionDragEnd: endDrag,
              }
            : {})}
        />
      </li>
    );
  };

  const renderProjects = (
    items: readonly WebuiProjectGroup[],
    context?: { readonly sectionId?: string; readonly pinned?: boolean },
  ) => (
    <WebuiStack as="ul" gap="hairline" data-webui-project-list-items="true">
      {items.map((project) => renderProjectRow(project, context))}
    </WebuiStack>
  );

  const runtimeSections = sections ?? [];
  const hasRuntimeSections = runtimeSections.length > 0;
  const orderedBlockIds = orderWebuiRailBlockIds(
    runtimeSections.map((section) => section.sectionId),
    sidebarBlockOrder,
  );
  const sectionById = new Map(
    runtimeSections.map((section) => [section.sectionId, section]),
  );

  const renderSectionBlock = (section: WebuiRailSectionGroup) => (
    <div
      key={section.sectionId}
      className="webui-project-section"
      data-webui-runtime-section={section.sectionId}
      {...blockContainerDropProps(section.sectionId, {
        kind: "section",
        sectionId: section.sectionId,
      })}
    >
      <RailSectionHeader
        label={section.name}
        expanded={!section.collapsed}
        onToggle={() =>
          onToggleSectionCollapsed?.(section.sectionId, !section.collapsed)
        }
        testId={section.sectionId}
        {...(onDropBlock
          ? {
              draggable: true,
              onDragStart: (event: DragEvent<HTMLElement>) =>
                startBlockDrag(event, section.sectionId),
              onDragEnd: endDrag,
            }
          : {})}
        {...(onOpenSectionMenu
          ? {
              onMore: (event: MouseEvent<HTMLElement>) =>
                onOpenSectionMenu(event, section),
            }
          : {})}
      />
      <WebuiDisclosure
        as="div"
        open={!section.collapsed}
        className="webui-project-section-content"
        data-webui-section-expanded={!section.collapsed ? "true" : "false"}
      >
        <div
          className="webui-project-section-content-inner"
          data-webui-runtime-section-content={section.sectionId}
          {...itemDropProps({ kind: "section", sectionId: section.sectionId })}
        >
          {section.sessions.length > 0 ? (
            <WebuiStack
              as="ul"
              gap="hairline"
              data-webui-section-sessions={section.sectionId}
            >
              {section.sessions.map((session) => (
                <li
                  key={session.sessionId}
                  data-webui-section-session-row={section.sectionId}
                >
                  <div
                    className="webui-pinned-session-row group/session"
                    data-webui-session-active={
                      selectedSessionId === session.sessionId
                        ? "true"
                        : "false"
                    }
                    {...(onDropRailItem
                      ? {
                          draggable: true,
                          onDragStart: (event: DragEvent<HTMLElement>) =>
                            startItemDrag(event, {
                              kind: "session",
                              id: session.sessionId,
                              sectionId: section.sectionId,
                              pinned: false,
                            }),
                          onDragEnd: endDrag,
                        }
                      : {})}
                  >
                    <a
                      href={sessionHash(session.sessionId)}
                      data-webui-session-link={session.sessionId}
                      data-webui-session-active={
                        selectedSessionId === session.sessionId
                          ? "true"
                          : "false"
                      }
                      title={session.workspaceDir ?? undefined}
                      onContextMenu={(event) =>
                        onSessionContextMenu(event, session)
                      }
                      className="webui-pinned-session-card"
                    >
                      <WebuiIconSession className="flex-shrink-0" />
                      <WebuiMotionSlot kind="feedback-padding">
                        <span className="min-w-0 flex-1 truncate">
                          {sessionLabel(session)}
                        </span>
                      </WebuiMotionSlot>
                      <SessionActivityMeta
                        session={session}
                        activity={activity}
                        now={now}
                      />
                    </a>
                  </div>
                </li>
              ))}
            </WebuiStack>
          ) : null}
          {renderProjects(section.projects, { sectionId: section.sectionId })}
          {section.sessions.length === 0 && section.projects.length === 0 ? (
            <p className="webui-project-empty">
              <span>此分区暂无会话</span>
            </p>
          ) : null}
        </div>
      </WebuiDisclosure>
    </div>
  );

  const renderPinnedSessionItem = (session: WebuiClientSession) => (
    <li
      key={session.sessionId}
      data-webui-pinned-order-item="session"
    >
      <WebuiMotionSlot kind="feedback">
        <div
          className="webui-pinned-session-row group/session"
          data-webui-session-active={
            selectedSessionId === session.sessionId
              ? "true"
              : "false"
          }
          {...(onDropRailItem
            ? {
                draggable: true,
                onDragStart: (event: DragEvent<HTMLElement>) =>
                  startItemDrag(event, {
                    kind: "session",
                    id: session.sessionId,
                    pinned: true,
                  }),
                onDragEnd: endDrag,
              }
            : {})}
        >
          <a
            href={sessionHash(session.sessionId)}
            data-webui-session-link={session.sessionId}
            data-webui-session-active={
              selectedSessionId === session.sessionId
                ? "true"
                : "false"
            }
            title={session.workspaceDir ?? undefined}
            onContextMenu={(event) =>
              onSessionContextMenu(event, session)
            }
            className="webui-pinned-session-card"
          >
            <WebuiIconSession className="flex-shrink-0" />
            <WebuiMotionSlot kind="feedback-padding">
              <span className="min-w-0 flex-1 truncate">
                {sessionLabel(session)}
              </span>
            </WebuiMotionSlot>
            <SessionActivityMeta
              session={session}
              activity={activity}
              now={now}
            />
          </a>
          <WebuiMotionSlot kind="feedback-opacity">
            <div className="webui-session-row-actions">
              {onToggleSessionPin ? (
                <WebuiIconButton
                  tone="bare"
                  size="rail"
                  label={`取消置顶：${sessionLabel(session)}`}
                  title="取消置顶"
                  data-webui-rail-action="pin"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onToggleSessionPin(session);
                  }}
                >
                  <WebuiIconContextPin pinned />
                </WebuiIconButton>
              ) : null}
              {onArchiveSession ? (
                <WebuiIconButton
                  tone="bare"
                  size="rail"
                  label={`归档：${sessionLabel(session)}`}
                  title="归档"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onArchiveSession(session);
                  }}
                >
                  <WebuiIconContextArchive />
                </WebuiIconButton>
              ) : null}
              <WebuiIconButton
                tone="bare"
                size="rail"
                label={`${sessionLabel(session)} 更多操作`}
                title="更多操作"
                onClick={(event) =>
                  onSessionContextMenu(event, session)
                }
              >
                <WebuiIconMore />
              </WebuiIconButton>
            </div>
          </WebuiMotionSlot>
        </div>
      </WebuiMotionSlot>
    </li>
  );
  const renderPinnedAgentItem = (agent: WebuiRailPinnedAgent) => {
    const label = agent.displayName?.trim() || agent.name;
    const normalize = (value: string) =>
      value.startsWith("agent:")
        ? value.slice("agent:".length)
        : value;
    const active =
      activeAgentName !== undefined &&
      (normalize(activeAgentName) === normalize(agent.id) ||
        normalize(activeAgentName) === normalize(agent.name));
    return (
      <li
        key={`agent:${agent.id}`}
        data-webui-pinned-order-item="agent"
        data-webui-agent-pinned-id={agent.id}
      >
        <WebuiMotionSlot kind="feedback">
          <div
            className="webui-pinned-agent-row group/session"
            data-webui-agent-active={active ? "true" : "false"}
            {...(onDropRailItem
              ? {
                  draggable: true,
                  onDragStart: (event: DragEvent<HTMLElement>) =>
                    startItemDrag(event, {
                      kind: "agent",
                      id: agent.id,
                      pinned: true,
                    }),
                  onDragEnd: endDrag,
                }
              : {})}
          >
            <button
              type="button"
              data-webui-agent-link={agent.id}
              data-webui-agent-active={active ? "true" : "false"}
              aria-current={active ? "true" : undefined}
              title={agent.defaultWorkspaceDir ?? agent.name}
              onContextMenu={(event) =>
                onOpenAgentMenu?.(event, agent)
              }
              onClick={() => onOpenAgent?.(agent)}
              className="webui-pinned-agent-card"
            >
              <WebuiAgentAvatar
                agent={agent}
                agentName={agent.name}
                size="compact"
              />
              <span className="webui-pinned-agent-name min-w-0 flex-1 truncate">
                {label}
              </span>
            </button>
            <WebuiMotionSlot kind="feedback-opacity">
              <div className="webui-session-row-actions">
                {onToggleAgentPin ? (
                  <WebuiIconButton
                    tone="bare"
                    size="rail"
                    label={`取消置顶：${label}`}
                    title="取消置顶"
                    data-webui-rail-action="agent-pin"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onToggleAgentPin(agent);
                    }}
                  >
                    <WebuiIconContextPin pinned />
                  </WebuiIconButton>
                ) : null}
                <WebuiIconButton
                  tone="bare"
                  size="rail"
                  label={`${label} 更多操作`}
                  title="更多操作"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onOpenAgentMenu?.(event, agent);
                  }}
                >
                  <WebuiIconMore />
                </WebuiIconButton>
              </div>
            </WebuiMotionSlot>
          </div>
        </WebuiMotionSlot>
      </li>
    );
  };
  const renderPinnedDisclosure = () => {
    const entries: readonly WebuiRailPinnedEntry[] =
      pinnedItems ?? [
        ...pinnedSessions.map((session) => ({
          kind: "session" as const,
          session,
        })),
        ...pinnedProjectGroups.map((project) => ({
          kind: "project" as const,
          project,
        })),
        ...(pinnedAgents ?? []).map((agent) => ({
          kind: "agent" as const,
          agent,
        })),
      ];
    return (
      <WebuiDisclosure
        as="div"
        open={pinnedSectionExpanded}
        className="webui-project-section-content"
        data-webui-section-expanded={pinnedSectionExpanded ? "true" : "false"}
      >
        <div
          className="webui-project-section-content-inner"
          data-webui-pinned-section="true"
          {...itemDropProps({ kind: "pinned" })}
        >
          {entries.length > 0 ? (
            <WebuiStack
              as="ul"
              gap="hairline"
              data-webui-pinned-sessions="true"
            >
              {entries.map((entry) => {
                if (entry.kind === "session") {
                  return renderPinnedSessionItem(entry.session);
                }
                if (entry.kind === "project") {
                  return renderProjectRow(entry.project, { pinned: true });
                }
                return renderPinnedAgentItem(entry.agent);
              })}
            </WebuiStack>
          ) : null}
        </div>
      </WebuiDisclosure>
    );
  };

  const renderProjectsDisclosure = () => (
    <>
      <RailSectionHeader
        label="项目"
        expanded={projectSectionExpanded}
        onToggle={onToggleProjectSection}
        testId="projects"
      />
      <WebuiDisclosure
        as="div"
        open={projectSectionExpanded}
        className="webui-project-section-content"
        data-webui-section-expanded={projectSectionExpanded ? "true" : "false"}
      >
        <div
          className="webui-project-section-content-inner"
          data-webui-projects-section="true"
          {...itemDropProps({ kind: "unsectioned" })}
        >
          {!error && projects.length === 0 ? (
            <p className="webui-project-empty">
              <WebuiIconFolder aria-hidden="true" />
              <span>
                {pinnedProjectGroups.length > 0
                  ? "项目已全部置顶"
                  : "暂无项目"}
              </span>
            </p>
          ) : (
            <>
              {renderProjects(projects.slice(0, visibleProjectCount))}
              {hasMoreProjects ? (
                <div className="px-1 pt-px">
                  <WebuiButton
                    variant="selectable-row"
                    size="compact"
                    className="webui-project-session-more text-text_default_secondary"
                    onClick={onShowMoreProjects}
                    disabled={projectLoading}
                    aria-label="显示更多项目"
                  >
                    {projectLoading ? "加载中…" : "更多"}
                  </WebuiButton>
                </div>
              ) : null}
            </>
          )}
        </div>
      </WebuiDisclosure>
    </>
  );

  const renderPinnedBlock = () => (
    <div
      key="pinned"
      className="webui-project-sections"
      data-webui-rail-block={
        hasRuntimeSections ? WEBUI_RAIL_PINNED_BLOCK_ID : undefined
      }
      {...(hasRuntimeSections
        ? blockContainerDropProps(WEBUI_RAIL_PINNED_BLOCK_ID, {
            kind: "pinned",
          })
        : {})}
    >
      <RailSectionHeader
        label="置顶"
        expanded={pinnedSectionExpanded}
        onToggle={onTogglePinnedSection}
        testId="pinned"
        {...(hasRuntimeSections && onDropBlock
          ? {
              draggable: true,
              onDragStart: (event: DragEvent<HTMLElement>) =>
                startBlockDrag(event, WEBUI_RAIL_PINNED_BLOCK_ID),
              onDragEnd: endDrag,
            }
          : {})}
        {...(hasRuntimeSections && onOpenPinnedMenu
          ? { onMore: onOpenPinnedMenu }
          : {})}
      />
      {renderPinnedDisclosure()}
      {!hasRuntimeSections ? renderProjectsDisclosure() : null}
    </div>
  );

  return (
    <>
      {hasRuntimeSections
        ? orderedBlockIds.map((blockId) => {
            if (blockId === WEBUI_RAIL_PINNED_BLOCK_ID) return renderPinnedBlock();
            const section = sectionById.get(blockId);
            return section ? renderSectionBlock(section) : null;
          })
        : renderPinnedBlock()}
      {hasRuntimeSections ? (
        <div key="projects" className="webui-project-sections">
          {renderProjectsDisclosure()}
        </div>
      ) : null}
    </>
  );
}

function RailSectionHeader({
  label,
  expanded,
  onToggle,
  testId,
  onMore,
  draggable,
  onDragStart,
  onDragEnd,
}: {
  readonly label: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly testId: string;
  readonly onMore?: (event: MouseEvent<HTMLElement>) => void;
  readonly draggable?: boolean;
  readonly onDragStart?: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd?: () => void;
}): ReactElement {
  const header = (
    <WebuiButton
      variant="quiet-subtle"
      size="rail"
      className="webui-project-section-toggle"
      aria-expanded={expanded}
      data-webui-rail-section-header="true"
      data-webui-rail-section-id={testId}
      onClick={onToggle}
    >
      <span>{label}</span>
      <WebuiMotionSlot kind="disclosure-transform" rotation={expanded ? 90 : 0}>
        <WebuiIconSessionDisclosure />
      </WebuiMotionSlot>
    </WebuiButton>
  );
  if (!onMore && !draggable) return header;
  return (
    <div
      className={onMore ? "webui-project-section-header" : undefined}
      {...(draggable
        ? { draggable: true, onDragStart, onDragEnd }
        : {})}
    >
      {header}
      {onMore ? (
        <WebuiIconButton
          tone="bare"
          size="rail"
          label={`${label} 分区操作`}
          title="分区操作"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onMore(event);
          }}
        >
          <WebuiIconMore />
        </WebuiIconButton>
      ) : null}
    </div>
  );
}
