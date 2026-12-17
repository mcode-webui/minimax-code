import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { InstalledPluginSource, type InstalledPluginSummary } from '@mavis/protocol/local';

import type {
  LocalAppManageAdapter,
  LocalPluginMutationResult,
  LocalPluginSummary,
  LocalSessionForkOptions,
  LocalSessionForkResult,
  LocalSessionManageAdapter,
  LocalSessionWaitOutcome,
  LocalSessionWaitResult,
  LocalSidebarArchiveResult,
  LocalSidebarManageAdapter,
  LocalSidebarPinResult,
  LocalSidebarProjectPage,
  LocalSidebarProjectView,
  LocalSidebarSectionCreateResult,
  LocalSidebarSectionDeleteResult,
  LocalSidebarSectionMoveResult,
  LocalSidebarSectionRef,
  LocalSidebarSectionReorderResult,
  LocalSidebarSectionsListView,
  LocalSidebarSectionUpdateResult,
  LocalSidebarToolsAdapter,
  LocalSidebarViewPage,
} from '@mavis/agent-tools/desktop';
import type { GlobalEvent } from '@mavis/shared/global-events';

import type { AppDb } from '../../infra/db/client.js';
import type { LocalRuntimeApplication } from '../../application/session/process-local-application-contract.js';
import type { RuntimeApplications } from '../../application/initialize.js';
import type { LocalAgentService } from '../agent/index.js';
import type { ContentSafetyChecker } from '../content-safety/index.js';
import { reviewProjectName } from '../content-safety/index.js';
import type { PinService } from '../pin/index.js';
import type {
  ProjectRecord,
  ProjectService,
  SessionSystemOwner,
} from '../session-system/index.js';
import { DEFAULT_PROJECT_KEY, projectSessionFilter } from '../session-system/index.js';
import {
  SidebarSectionError,
  SidebarSectionsService,
  isSshOwnedKey,
  normalizeSectionName,
  projectKey,
  type SidebarSectionTarget,
} from '../sidebar-sections/index.js';
import { DesktopAgentToolError, mapToolError, toProjectId } from './errors.js';

export interface WebuiDesktopToolAdapterDependencies {
  readonly db: AppDb;
  readonly sessionSystem: SessionSystemOwner;
  readonly pinService: PinService;
  readonly applications: RuntimeApplications;
  readonly application: Pick<LocalRuntimeApplication, 'plugins'>;
  readonly agentService: LocalAgentService;
  readonly safety?: { readonly review: ContentSafetyChecker };
  readonly publishGlobalEvent: (event: {
    readonly type: 'sidebar.changed';
    readonly payload: { readonly scope: 'projects' | 'pins' | 'sections' | 'sessions' };
  }) => void;
  readonly subscribeGlobalEvents: (
    subscriber: (event: GlobalEvent) => void,
  ) => () => void;
  readonly logger?: { warn(fields: Record<string, unknown>, message: string): void };
  /** Shared with the runtime facade so the sidebar UI and tools read one copy. */
  readonly sidebarSections?: SidebarSectionsService;
}

export interface WebuiDesktopToolAdapters {
  readonly sidebarToolsAdapter: LocalSidebarToolsAdapter;
  readonly sidebarManageAdapter: LocalSidebarManageAdapter;
  readonly appManageAdapter: LocalAppManageAdapter;
  readonly sessionManageAdapter: LocalSessionManageAdapter;
}

const PLUGIN_PAGE_LIMIT = 100;

/**
 * The WebUI's own desktop namespace adapters. Every one drives a capability the
 * Runtime already owns; none of them adds product state of its own.
 */
export function createWebuiDesktopToolAdapters(
  deps: WebuiDesktopToolAdapterDependencies,
): WebuiDesktopToolAdapters {
  const projects = deps.sessionSystem.projects.service;
  const sections =
    deps.sidebarSections ??
    createWebuiSidebarSectionsService({
      db: deps.db,
      sessionSystem: deps.sessionSystem,
      pinService: deps.pinService,
    });
  const publish = (
    scopes: readonly ('projects' | 'pins' | 'sections' | 'sessions')[],
  ): void => {
    for (const scope of scopes) {
      try {
        deps.publishGlobalEvent({ type: 'sidebar.changed', payload: { scope } });
      } catch (error) {
        deps.logger?.warn(
          { scope, err: error instanceof Error ? error.message : String(error) },
          '[local-runtime-v2] sidebar.changed publish failed',
        );
      }
    }
  };
  const sectionsService = new SidebarSectionsToolsService(sections, publish);
  const sidebarToolsAdapter: LocalSidebarToolsAdapter = {
    async listProjects(req, signal) {
      try {
        const page = await projects.list({
          sessionFilter: {
            archived: false,
            includeHidden: false,
            excludeInternalTreeSessions: true,
          },
          includeHiddenProjects: false,
          limit: req.limit,
          sessionLimit: 1,
          ...(req.cursor ? { cursor: req.cursor } : {}),
        });
        const refs = sectionRefs(sections.read());
        return {
          projects: page.projects.map(({ project }) => {
            const view = toProjectView(project);
            const section = project.workspaceDir
              ? refs.byProjectKey.get(projectKey(project.workspaceDir))
              : undefined;
            return section ? { ...view, section } : view;
          }),
          has_more: page.hasMore,
          ...(page.nextCursor ? { next_cursor: page.nextCursor } : {}),
        } satisfies LocalSidebarProjectPage;
      } catch (error) {
        throw mapSidebarError(error, 'Failed to list projects.');
      }
    },

    async readSidebar(req, signal) {
      try {
        const [tree, pins] = await Promise.all([
          deps.sessionSystem.sessions.query.sidebarTree({
            limit: req.limit,
            ...(req.cursor ? { cursor: req.cursor } : {}),
          }),
          deps.pinService.getOrder(),
        ]);
        const refs = sectionRefs(sections.read());
        return {
          sessions: tree.sessions.map(({ session }) => {
            const view = {
              session_id: session.sessionId,
              title: session.title ?? '',
              agent_name: session.agentName,
              ...(session.workspaceDir ? { workspace_dir: session.workspaceDir } : {}),
              updated_at_ms: session.updatedAtMs,
            };
            const section = refs.bySessionId.get(view.session_id);
            return section ? { ...view, section } : view;
          }),
          pinned: pins.map((item) => ({
            item_type: item.ref.type,
            id:
              item.ref.type === 'project' && item.project
                ? String(item.project.projectId)
                : item.ref.id,
          })),
          has_more: tree.hasMore,
          ...(tree.nextCursor ? { next_cursor: tree.nextCursor } : {}),
        } satisfies LocalSidebarViewPage;
      } catch (error) {
        throw mapSidebarError(error, 'Failed to read the sidebar.');
      }
    },

    async setPinned(req, signal) {
      try {
        if (req.item_type === 'agent') return await pinAgentRow(deps, req);
        if (req.item_type === 'session') {
          return await pinChatRow(deps, sections, publish, req);
        }
        return await pinProjectRow(deps, projects, sections, publish, req);
      } catch (error) {
        throw mapSidebarError(
          error,
          `Failed to ${req.pinned ? 'pin' : 'unpin'} the item.`,
        );
      }
    },

    async archiveProjectSessions(req) {
      try {
        const projectId = toProjectId(req.project);
        const record = await projects.resolve({ projectId }, false);
        const sessionIds = await projects.listRootSessionIds(projectId, {
          filter: projectSessionFilter({}),
        });
        const skipped: string[] = [];
        const archived: string[] = [];
        const failed: string[] = [];
        for (const sessionId of sessionIds) {
          const session = await deps.sessionSystem.repositories.sessions.get(sessionId);
          if (session?.status === 'started') {
            skipped.push(sessionId);
            continue;
          }
          try {
            await deps.applications.session.lifecycle.archiveSessionById(sessionId);
            archived.push(sessionId);
          } catch {
            failed.push(sessionId);
          }
        }
        if (archived.length > 0) publish(['projects', 'pins']);
        return {
          project: { project_id: String(record.projectId), name: projectName(record) },
          archived_session_ids: archived,
          skipped_running_session_ids: skipped,
          failed_session_ids: failed,
        } satisfies LocalSidebarArchiveResult;
      } catch (error) {
        throw mapSidebarError(error, 'Failed to archive the project chats.');
      }
    },

    listSections: () => sectionsService.listSections(),
    createSection: (req) => sectionsService.createSection(req),
    renameSection: (req) => sectionsService.renameSection(req),
    deleteSection: (req) => sectionsService.deleteSection(req),
    moveSectionSessions: (req) => sectionsService.moveSectionSessions(req),
    moveSectionProjects: (req) => sectionsService.moveSectionProjects(req),
    reorderSectionBlocks: (req) => sectionsService.reorderSectionBlocks(req),
  };

  const sidebarManageAdapter: LocalSidebarManageAdapter = {
    async createProject(req) {
      try {
        await requireReviewedName(deps.safety, req.name);
        if (!req.workspace_dir?.trim()) {
          throw new DesktopAgentToolError(
            'INVALID_ARGUMENT',
            'WebUI projects need a workspace_dir (an absolute folder path).',
          );
        }
        const project = await projects.create({
          displayName: req.name,
          workspaceDir: req.workspace_dir,
        });
        publish(['projects']);
        return {
          project_id: String(project.projectId),
          name: projectName(project),
          ...(project.workspaceDir ? { workspace_dir: project.workspaceDir } : {}),
        };
      } catch (error) {
        throw mapToolError(error, 'Failed to create the project.');
      }
    },

    async renameProject(req) {
      try {
        const projectId = toProjectId(req.project);
        await requireMutableProject(projects, projectId, 'renamed');
        await requireReviewedName(deps.safety, req.name);
        const project = await projects.updateDisplayName({ projectId }, req.name);
        publish(['projects']);
        return { project_id: String(project.projectId), name: projectName(project) };
      } catch (error) {
        throw mapToolError(error, 'Failed to rename the project.');
      }
    },

    async removeProject(req) {
      try {
        const projectId = toProjectId(req.project);
        await requireMutableProject(projects, projectId, 'removed');
        const project = await projects.setHidden({ projectId }, true);
        publish(['projects', 'pins']);
        return {
          project_id: String(project.projectId),
          name: projectName(project),
          hidden: project.hidden,
        };
      } catch (error) {
        throw mapToolError(error, 'Failed to remove the project.');
      }
    },

    async reorderPinned(req) {
      try {
        const refs = [];
        for (const item of req.items) {
          if (item.item_type === 'agent') {
            refs.push({ type: 'agent' as const, id: item.id });
          } else if (item.item_type === 'session') {
            refs.push({ type: 'session' as const, id: item.id });
          } else {
            const projectId = toProjectId(item.id);
            const record = await projects.resolve({ projectId }, false);
            refs.push({
              type: 'project' as const,
              id: projectRefFor(record),
            });
          }
        }
        const items = await deps.pinService.putOrder(refs);
        publish(['pins']);
        return {
          items: items.map((item) => ({
            item_type: item.ref.type,
            id:
              item.ref.type === 'project' && item.project
                ? String(item.project.projectId)
                : item.ref.id,
          })),
        };
      } catch (error) {
        throw mapToolError(error, 'Failed to reorder the pinned area.');
      }
    },
  };

  const readInstalledPlugins = async (signal?: AbortSignal, keyword?: string): Promise<InstalledPluginSummary[]> => {
    const plugins: InstalledPluginSummary[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    do {
      if (signal?.aborted) throw new Error('Plugin listing was cancelled.');
      const page = await deps.application.plugins.listInstalledPlugins({
        limit: PLUGIN_PAGE_LIMIT,
        ...(cursor ? { cursor } : {}),
        ...(keyword ? { keyword } : {}),
      });
      if (signal?.aborted) throw new Error('Plugin listing was cancelled.');
      plugins.push(...page.plugins);
      if (!page.hasMore) break;
      if (!page.nextCursor || seen.has(page.nextCursor)) {
        throw new Error('Invalid plugin listing cursor.');
      }
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
    } while (true);
    return plugins;
  };
  const resolvePlugin = async (name: string, signal?: AbortSignal) => {
    const key = name.trim().normalize('NFKC').toLocaleLowerCase('en-US');
    const matches = (await readInstalledPlugins(signal, name)).filter((plugin) =>
      plugin.name.trim().normalize('NFKC').toLocaleLowerCase('en-US') === key,
    );
    if (matches.length === 0) throw new DesktopAgentToolError('NOT_FOUND', 'Plugin is not in the installed list.');
    if (matches.length !== 1) throw new DesktopAgentToolError('CONFLICT', 'Plugin name matches multiple installed entries.');
    const plugin = matches[0]!;
    if (plugin.source !== InstalledPluginSource.OFFICIAL && plugin.source !== InstalledPluginSource.LOCAL) {
      throw new DesktopAgentToolError('INVALID_ARGUMENT', 'Plugin source is unknown; no action was taken.');
    }
    return { pluginName: plugin.name, source: plugin.source, ...(plugin.marketplace ? { marketplace: plugin.marketplace } : {}) };
  };
  const appManageAdapter: LocalAppManageAdapter = {
    async listPlugins(signal) {
      try {
        return { plugins: (await readInstalledPlugins(signal)).map(toPluginSummary) };
      } catch (error) {
        throw mapToolError(error, 'Failed to list the plugins.');
      }
    },
    async setPluginEnabled(req, signal) {
      try {
        const mutate = req.enabled
          ? deps.application.plugins.enablePlugin
          : deps.application.plugins.disablePlugin;
        const target = await resolvePlugin(req.name, signal);
        if (signal?.aborted) throw new Error('Plugin operation was cancelled.');
        const result = await mutate.call(deps.application.plugins, target);
        return {
          name: req.name,
          enabled: result.enabled === true,
        } satisfies LocalPluginMutationResult;
      } catch (error) {
        throw mapToolError(
          error,
          `Failed to ${req.enabled ? 'enable' : 'disable'} the plugin.`,
        );
      }
    },
    async uninstallPlugin(req, signal) {
      try {
        const target = await resolvePlugin(req.name, signal);
        if (signal?.aborted) throw new Error('Plugin operation was cancelled.');
        const result = await deps.application.plugins.uninstallPlugin(target);
        if (result.installExists === true) {
          throw new DesktopAgentToolError(
            'INTERNAL',
            `The plugin ${req.name} is still installed after the uninstall.`,
          );
        }
        return { name: req.name, uninstalled: true };
      } catch (error) {
        throw mapToolError(error, 'Failed to uninstall the plugin.');
      }
    },
  };

  const sessionManageAdapter: LocalSessionManageAdapter = {
    async getForkOptions(req) {
      try {
        const result = await deps.applications.session.conversationMutation.getSessionForkOptions(
          {},
          {
            id: req.sessionId,
            ...(req.assistantMessageId !== undefined
              ? { assistantMessageId: req.assistantMessageId }
              : {}),
          },
        );
        return {
          can_fork: result.canFork === true,
          ...(result.unavailableReason
            ? { unavailable_reason: result.unavailableReason }
            : {}),
          ...(result.suggestedTitle ? { suggested_title: result.suggestedTitle } : {}),
        } satisfies LocalSessionForkOptions;
      } catch (error) {
        throw mapToolError(error, 'Failed to read the fork options.');
      }
    },
    async forkSession(req) {
      try {
        const result = await deps.applications.session.conversationMutation.forkSession(
          {},
          {
            id: req.sessionId,
            ...(req.assistantMessageId !== undefined
              ? { assistantMessageId: req.assistantMessageId }
              : {}),
            clientRequestId: randomUUID(),
            useSuggestedTitle: req.title === undefined,
            createIsolatedWorktree: false,
            ...(req.title !== undefined ? { title: req.title } : {}),
          },
        );
        const sessionId = result.session?.sessionId;
        if (!sessionId) {
          throw new DesktopAgentToolError(
            'INTERNAL',
            'The fork produced no conversation.',
          );
        }
        return {
          session_id: sessionId,
          ...(result.session?.title ? { title: result.session.title } : {}),
          ...(result.forkOriginMessageId
            ? { fork_origin_message_id: result.forkOriginMessageId }
            : {}),
        } satisfies LocalSessionForkResult;
      } catch (error) {
        throw mapToolError(error, 'Failed to fork the conversation.');
      }
    },
    waitForSessions(req) {
      return waitForSessions(deps.subscribeGlobalEvents, req);
    },
  };

  return {
    sidebarToolsAdapter,
    sidebarManageAdapter,
    appManageAdapter,
    sessionManageAdapter,
  };
}

/**
 * The one runtime sidebar-sections service for a WebUI data directory.
 *
 * The desktop namespace tools and the WebUI's sidebar read and write the same
 * serialized copy, so both are built against this instance rather than each
 * constructing their own write queue.
 */
export function createWebuiSidebarSectionsService(deps: {
  readonly db: AppDb;
  readonly sessionSystem: SessionSystemOwner;
  readonly pinService: PinService;
}): SidebarSectionsService {
  const projects = deps.sessionSystem.projects.service;
  return new SidebarSectionsService({
    db: deps.db,
    pins: {
      isPinned: async (target) => isTargetPinned(deps, projects, target),
      releasePin: async (target) => releaseTargetPin(deps, projects, target),
    },
  });
}

class SidebarSectionsToolsService {
  constructor(
    private readonly sections: SidebarSectionsService,
    private readonly publish: (
      scopes: readonly ('projects' | 'pins' | 'sections' | 'sessions')[],
    ) => void,
  ) {}

  async listSections(): Promise<LocalSidebarSectionsListView> {
    return this.sections.list();
  }

  async createSection(req: {
    readonly name: string;
  }): Promise<LocalSidebarSectionCreateResult> {
    try {
      const result = await this.sections.create({ name: req.name });
      if (result.created) this.publish(['sections']);
      return result;
    } catch (error) {
      throw mapSidebarError(error, 'Failed to create the section.');
    }
  }

  async renameSection(req: {
    readonly section: string;
    readonly name: string;
  }): Promise<LocalSidebarSectionUpdateResult> {
    try {
      const result = await this.sections.update({
        section: req.section,
        name: req.name,
      });
      this.publish(['sections']);
      return result;
    } catch (error) {
      throw mapSidebarError(error, 'Failed to rename the section.');
    }
  }

  async deleteSection(req: {
    readonly section: string;
  }): Promise<LocalSidebarSectionDeleteResult> {
    try {
      const result = await this.sections.remove({ section: req.section });
      this.publish(['sections']);
      return result;
    } catch (error) {
      throw mapSidebarError(error, 'Failed to delete the section.');
    }
  }

  moveSectionSessions(req: {
    readonly session_ids: readonly string[];
    readonly section: string | null;
    readonly position?: number;
  }): Promise<LocalSidebarSectionMoveResult> {
    return this.moveSectionItems(
      'session',
      req.session_ids,
      req.section,
      req.position,
    );
  }

  moveSectionProjects(req: {
    readonly workspace_dirs: readonly string[];
    readonly section: string | null;
  }): Promise<LocalSidebarSectionMoveResult> {
    return this.moveSectionItems('project', req.workspace_dirs, req.section);
  }

  async reorderSectionBlocks(req: {
    readonly order: readonly string[];
  }): Promise<LocalSidebarSectionReorderResult> {
    try {
      const state = this.sections.read();
      const result = await this.sections.setBlockOrder({
        order: req.order.map((ref) => resolveBlockRef(state, ref)),
      });
      this.publish(['sections']);
      return result;
    } catch (error) {
      throw mapSidebarError(error, 'Failed to reorder the sidebar blocks.');
    }
  }

  private async moveSectionItems(
    itemType: 'session' | 'project',
    ids: readonly string[],
    section: string | null,
    position?: number,
  ): Promise<LocalSidebarSectionMoveResult> {
    try {
      const visible = this.sections.visibleItems(itemType, ids);
      const moved: string[] = [];
      const notFound: string[] = [];
      const failed: string[] = [];
      const unpinned: string[] = [];
      let target: LocalSidebarSectionRef | null = null;
      for (const id of ids) {
        const outcome = await this.moveOneSectionItem(
          {
            itemType,
            id,
            section,
            ...(position === undefined
              ? {}
              : { position: position + moved.length }),
          },
          visible,
        );
        if (outcome.kind === 'not_found') {
          notFound.push(id);
          continue;
        }
        if (outcome.kind === 'failed') {
          failed.push(id);
          continue;
        }
        moved.push(id);
        if (outcome.unpinned) unpinned.push(id);
        target = outcome.section;
      }
      if (moved.length > 0) {
        this.publish(unpinned.length > 0 ? ['sections', 'pins'] : ['sections']);
      }
      return {
        item_type: itemType,
        moved,
        not_found: notFound,
        failed,
        section: target,
        unpinned,
      };
    } catch (error) {
      throw mapSidebarError(error, 'Failed to move the items into the section.');
    }
  }

  private async moveOneSectionItem(
    input: {
      readonly itemType: 'session' | 'project';
      readonly id: string;
      readonly section: string | null;
      readonly position?: number;
    },
    visible: ReadonlySet<string>,
  ): Promise<
    | { readonly kind: 'not_found' }
    | { readonly kind: 'failed' }
    | {
        readonly kind: 'moved';
        readonly unpinned: boolean;
        readonly section: LocalSidebarSectionRef | null;
      }
  > {
    const key = input.itemType === 'session' ? input.id : projectKey(input.id);
    if (!visible.has(key)) return { kind: 'not_found' };
    try {
      const result = await this.sections.move({
        item_type: input.itemType,
        id: input.id,
        section: input.section,
        ...(input.position === undefined ? {} : { position: input.position }),
      });
      return {
        kind: 'moved',
        unpinned: result.unpinned,
        section: result.section,
      };
    } catch {
      return { kind: 'failed' };
    }
  }
}

function sectionRefs(state: ReturnType<SidebarSectionsService['read']>): {
  readonly bySessionId: ReadonlyMap<string, LocalSidebarSectionRef>;
  readonly byProjectKey: ReadonlyMap<string, LocalSidebarSectionRef>;
} {
  const byId = new Map(
    state.sections.map((section) => [
      section.id,
      { section_id: section.id, name: section.name },
    ]),
  );
  const bySessionId = new Map<string, LocalSidebarSectionRef>();
  for (const [sessionId, sectionId] of Object.entries(state.assignments)) {
    const section = byId.get(sectionId);
    if (section) bySessionId.set(sessionId, section);
  }
  const byProjectKey = new Map<string, LocalSidebarSectionRef>();
  for (const [key, sectionId] of Object.entries(state.projectAssignments)) {
    const section = byId.get(sectionId);
    if (section) byProjectKey.set(key, section);
  }
  return { bySessionId, byProjectKey };
}

function toProjectView(project: ProjectRecord): LocalSidebarProjectView {
  const defaultProject = project.projectKind === 'default';
  return {
    project_id: String(project.projectId),
    name: projectName(project),
    ...(defaultProject ? { is_default: true } : {}),
    ...(project.workspaceDir ? { workspace_dir: project.workspaceDir } : {}),
    session_count: project.sessionCount,
    pinned: project.pinned,
    hidden: project.hidden,
  };
}

function projectName(project: ProjectRecord): string {
  if (project.displayName) return project.displayName;
  if (project.workspaceDir) {
    return path.basename(project.workspaceDir) || project.workspaceDir;
  }
  return 'No project selected';
}

function projectRefFor(project: ProjectRecord): string {
  if (project.projectKind === 'default') return DEFAULT_PROJECT_KEY;
  if (!project.workspaceDir) {
    throw new DesktopAgentToolError(
      'INVALID_ARGUMENT',
      'A project without a folder cannot be pinned.',
    );
  }
  return `workspace:${project.workspaceDir}`;
}

async function pinAgentRow(
  deps: WebuiDesktopToolAdapterDependencies,
  req: { readonly id: string; readonly pinned: boolean },
): Promise<LocalSidebarPinResult> {
  if (req.pinned) {
    const exact = await deps.agentService.requireExactAgentKey(req.id);
    const agent = await deps.agentService.getPersistedOwner(exact);
    if (!agent) {
      throw new DesktopAgentToolError(
        'NOT_FOUND',
        `Agent "${req.id}" was not found.`,
      );
    }
    if (agent.showInAgentList === false) {
      throw new DesktopAgentToolError(
        'INVALID_ARGUMENT',
        `Agent "${req.id}" cannot be pinned: only Agents listed on the Agent management page can be pinned.`,
      );
    }
  }
  if (req.pinned && (await isAlreadyPinned(deps, 'agent', req.id))) {
    return { item_type: 'agent', id: req.id, pinned: true };
  }
  await deps.pinService.pinAgent(req.id, req.pinned);
  return { item_type: 'agent', id: req.id, pinned: req.pinned };
}

async function pinChatRow(
  deps: WebuiDesktopToolAdapterDependencies,
  sections: SidebarSectionsService,
  publish: (scopes: readonly ('projects' | 'pins' | 'sections' | 'sessions')[]) => void,
  req: { readonly id: string; readonly pinned: boolean },
): Promise<LocalSidebarPinResult> {
  if (req.pinned && (await isAlreadyPinned(deps, 'session', req.id))) {
    return { item_type: 'session', id: req.id, pinned: true };
  }
  const before = sections.sectionOfTarget({ sessionId: req.id });
  await deps.pinService.pinSession(req.id, req.pinned);
  await sections.commitPin({
    item_type: 'session',
    id: req.id,
    pinned: req.pinned,
    section_before: before ?? null,
  });
  publish(['pins', 'sections']);
  return { item_type: 'session', id: req.id, pinned: req.pinned };
}

async function pinProjectRow(
  deps: WebuiDesktopToolAdapterDependencies,
  projects: ProjectService,
  sections: SidebarSectionsService,
  publish: (scopes: readonly ('projects' | 'pins' | 'sections' | 'sessions')[]) => void,
  req: { readonly id: string; readonly pinned: boolean },
): Promise<LocalSidebarPinResult> {
  const projectId = toProjectId(req.id);
  const record = await projects.resolve({ projectId }, false);
  if (req.pinned && (await isAlreadyPinned(deps, 'project', String(projectId)))) {
    return { item_type: 'project', id: req.id, pinned: true };
  }
  const key = record.workspaceDir ? projectKey(record.workspaceDir) : undefined;
  const before = key ? sections.sectionOfTarget({ projectKey: key }) : undefined;
  await deps.pinService.pinProject({ projectId }, req.pinned);
  if (key) {
    await sections.commitPin({
      item_type: 'project',
      id: key,
      pinned: req.pinned,
      section_before: before ?? null,
    });
  }
  publish(['pins', 'projects', 'sections']);
  return { item_type: 'project', id: req.id, pinned: req.pinned };
}

async function isAlreadyPinned(
  deps: WebuiDesktopToolAdapterDependencies,
  itemType: 'agent' | 'session' | 'project',
  id: string,
): Promise<boolean> {
  try {
    const pins = await deps.pinService.getOrder();
    return pins.some((item) => {
      if (item.ref.type !== itemType) return false;
      if (itemType === 'project' && item.project) {
        return String(item.project.projectId) === id;
      }
      if (itemType === 'agent') {
        return agentPinKey(item.ref.id) === agentPinKey(id);
      }
      return item.ref.id === id;
    });
  } catch {
    return false;
  }
}

function agentPinKey(id: string): string {
  return id.toLowerCase().startsWith('agent:') ? id.slice('agent:'.length) : id;
}

async function isTargetPinned(
  deps: Pick<WebuiDesktopToolAdapterDependencies, "pinService">,
  projects: ProjectService,
  target: SidebarSectionTarget,
): Promise<boolean> {
  if ('sessionId' in target) {
    const pinned = await deps.pinService.getOrder();
    return pinned.some(
      (item) => item.ref.type === 'session' && item.ref.id === target.sessionId,
    );
  }
  if (isSshOwnedKey(target.projectKey)) return false;
  try {
    const record = await projects.resolve(
      { workspaceDir: target.projectKey },
      false,
    );
    return record.pinned;
  } catch {
    return false;
  }
}

async function releaseTargetPin(
  deps: Pick<WebuiDesktopToolAdapterDependencies, "pinService">,
  projects: ProjectService,
  target: SidebarSectionTarget,
): Promise<boolean> {
  if ('projectKey' in target && isSshOwnedKey(target.projectKey)) return true;
  try {
    if ('sessionId' in target) {
      await deps.pinService.pinSession(target.sessionId, false);
    } else {
      const record = await projects.resolve(
        { workspaceDir: target.projectKey },
        false,
      );
      await deps.pinService.pinProject({ projectId: record.projectId }, false);
    }
    return true;
  } catch {
    return false;
  }
}

async function requireReviewedName(
  safety: { readonly review: ContentSafetyChecker } | undefined,
  name: string,
): Promise<void> {
  const verdict = await reviewProjectName(safety?.review, name);
  if (verdict === 'allow') return;
  throw new DesktopAgentToolError(
    verdict === 'blocked' ? 'CONTENT_BLOCKED' : 'CONTENT_REVIEW_UNAVAILABLE',
    verdict === 'blocked'
      ? `The name "${name}" did not pass the content review, so nothing was written. ` +
          'Stop here: tell the user this exact name was refused and ask them for a new one. ' +
          'Do not retry with a variant, a translation, a different spelling or a name you invent.'
      : 'The content review service is unavailable right now, so nothing was written and ' +
          'nothing changed. Tell the user it could not be checked and let them decide whether ' +
          'to try again later.',
  );
}

async function requireMutableProject(
  projects: ProjectService,
  projectId: number,
  action: 'renamed' | 'removed',
): Promise<void> {
  const record = await projects.resolve({ projectId }, false);
  if (record.projectKind !== 'default') return;
  throw new DesktopAgentToolError(
    'INVALID_ARGUMENT',
    [
      'That row is the bucket of chats which are in no project, not a project the user created.',
      'It has no folder,',
      `its name is not the user's, and it is never ${action}.`,
      'Tell the user this instead of retrying with another id.',
    ].join(' '),
  );
}

function toPluginSummary(plugin: {
  readonly name: string;
  readonly displayName?: string;
  readonly version?: string;
  readonly description?: string;
  readonly enabled: boolean;
  readonly marketplace?: string;
  readonly source?: number;
}): LocalPluginSummary {
  return {
    name: plugin.name,
    ...(plugin.displayName ? { display_name: plugin.displayName } : {}),
    ...(plugin.version ? { version: plugin.version } : {}),
    ...(plugin.description ? { description: plugin.description } : {}),
    enabled: plugin.enabled === true,
    ...(plugin.marketplace
      ? { source: plugin.marketplace }
      : plugin.source === InstalledPluginSource.OFFICIAL
        ? { source: 'official' }
        : plugin.source === InstalledPluginSource.LOCAL
          ? { source: 'local' }
          : {}),
  };
}

function resolveBlockRef(
  state: ReturnType<SidebarSectionsService['read']>,
  ref: string,
): string {
  const wanted = ref.trim();
  if (wanted === 'pinned') return wanted;
  const byId = state.sections.find((section) => section.id === wanted);
  if (byId) return byId.id;
  const byName = state.sections.find(
    (section) => section.name === normalizeSectionName(wanted),
  );
  if (byName) return byName.id;
  throw new SidebarSectionError(
    'NOT_FOUND',
    `No sidebar block matches "${wanted}". Use section_list to see the sections.`,
  );
}

function mapSidebarError(error: unknown, fallback: string): DesktopAgentToolError {
  if (error instanceof SidebarSectionError) {
    return new DesktopAgentToolError(error.code, error.message);
  }
  return mapToolError(error, fallback);
}

const WAIT_EVENT_KINDS = new Set([
  'session.finish',
  'session.error',
  'session.abort',
  'permission.ask',
  'questionnaire.ask',
]);

function waitForSessions(
  subscribeGlobalEvents: (
    subscriber: (event: GlobalEvent) => void,
  ) => () => void,
  req: { readonly sessionIds: readonly string[]; readonly timeoutMs: number },
): Promise<LocalSessionWaitResult> {
  const watching = new Set(req.sessionIds);
  const outcomes: LocalSessionWaitOutcome[] = [];
  const seen = new Set<string>();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), req.timeoutMs);
  const collect = new Promise<void>((resolve) => {
    let settled = false;
    let unsubscribe = (): void => {};
    const finish = (): void => {
      if (settled) return;
      settled = true;
      unsubscribe();
      controller.signal.removeEventListener('abort', finish);
      resolve();
    };
    unsubscribe = subscribeGlobalEvents((event) => {
      if (!WAIT_EVENT_KINDS.has(event.type)) return;
      const payload = event.payload as Record<string, unknown>;
      const sessionId =
        typeof payload.sessionId === 'string' ? payload.sessionId : undefined;
      if (!sessionId || !watching.has(sessionId) || seen.has(sessionId)) return;
      seen.add(sessionId);
      outcomes.push({
        session_id: sessionId,
        event: event.type as LocalSessionWaitOutcome['event'],
        ...(typeof payload.turnId === 'string' ? { turn_id: payload.turnId } : {}),
        ...(typeof payload.error === 'string' ? { detail: payload.error } : {}),
      });
      finish();
    });
    controller.signal.addEventListener('abort', finish, { once: true });
    if (controller.signal.aborted) finish();
  });
  return collect
    .then(() => {
      const reported = new Set(outcomes.map((outcome) => outcome.session_id));
      return {
        timed_out: outcomes.length === 0,
        outcomes,
        pending_session_ids: [...watching].filter((id) => !reported.has(id)),
      };
    })
    .finally(() => clearTimeout(timer));
}
