import type {
  SessionLookupInput as GetSessionReq,
  SessionLookupResult as GetSessionResp,
  SessionTreeInput as GetSessionTreeReq,
  SessionTreePage as GetSessionTreeResp,
  ListSessionsInput as ListSessionsReq,
  SessionPage as ListSessionsResp,
  SearchSessionsInput,
} from "../application/session/query-contract.js";
import { basename } from "node:path";
import type { GlobalEventInput } from "@mavis/shared/global-events";
import type { ProjectListInput } from "../service/session-system/projects/contracts.js";
import type { ProjectService } from "../service/session-system/projects/service.js";
import type {
  SpaceServiceRequest,
  SpaceServiceResponse,
} from "../service/space/contracts.js";
import type { SpaceService } from "../service/space/space.service.js";
import type {
  ExtensionService,
  ExtensionUiRequest,
  ExtensionView,
} from "../service/plugin-extension/extension.service.js";
import type { MiniAppToolApprovalPending } from "../service/miniapp/tool-approvals.js";
import type { MiniAppToolAnswer } from "../service/miniapp/tool-sessions.js";
import type { MiniAppPermissionListResult } from "../service/plugin-system/plugin/runtime/miniapp/permissions.js";
import type { MiniAppVisibleSurface } from "@mavis/shared/miniapp-surface";
import type { SessionQueryApplication } from "../application/session/query-application.js";
import type { PinnedItemRef } from "../application/session/pin-application.js";
import type {
  AbortSessionInput as AbortSessionReq,
  AbortSessionResult as AbortSessionResp,
  ArchiveSessionInput as ArchiveSessionReq,
  ArchiveSessionResult as ArchiveSessionResp,
  CreateSessionInput as CreateSessionReq,
  CreateSessionResult as CreateSessionResp,
  DeleteSessionInput as DeleteSessionReq,
  DeleteSessionResult as DeleteSessionResp,
  DeleteQueueItemInput as DeleteQueueItemReq,
  DeleteQueueItemResult as DeleteQueueItemResp,
  EditSessionMessageInput as EditSessionMessageReq,
  EditSessionMessageResult as EditSessionMessageResp,
  EnqueueMessageInput as EnqueueMessageReq,
  EnqueueMessageResult as EnqueueMessageResp,
  ForkSessionInput as ForkSessionReq,
  ForkSessionResult as ForkSessionResp,
  GetLatestPlanReviewInput as GetLatestPlanReviewReq,
  GetMessagesInput as GetMessagesReq,
  GetMessagesResult as GetMessagesResp,
  GetSessionDiffInput as GetSessionDiffReq,
  GetSessionDiffResult as GetSessionDiffResp,
  GetTurnDiffInput as GetTurnDiffReq,
  GetTurnDiffResult as GetTurnDiffResp,
  GetQuestionnaireResult as GetQuestionnaireResp,
  GetPendingQuestionnaireInput as GetPendingQuestionnaireReq,
  GetPendingQuestionnaireResult as GetPendingQuestionnaireResp,
  GetPeekContextInput as GetPeekContextReq,
  GetPeekContextResult as GetPeekContextResp,
  GetQueueItemInput as GetQueueItemReq,
  GetQueueItemResult as GetQueueItemResp,
  GetSessionActivityInput as GetSessionActivityReq,
  GetSessionActivityResult as GetSessionActivityResp,
  GetSessionForkOptionsInput as GetSessionForkOptionsReq,
  GetSessionForkOptionsResult as GetSessionForkOptionsResp,
  GetSessionUsageInput as GetSessionUsageReq,
  GetSessionUsageResult as GetSessionUsageResp,
  SessionTokenUsageSummaryView,
  GetSessionRewindPreviewInput as GetSessionRewindPreviewReq,
  GetSessionRewindPreviewResult as GetSessionRewindPreviewResp,
  ListSessionInputSummariesInput as ListSessionInputSummariesReq,
  ListSessionInputSummariesResult as ListSessionInputSummariesResp,
  ListQueueMessagesInput as ListQueueMessagesReq,
  ListQueueMessagesResult as ListQueueMessagesResp,
  ListPendingPermissionsInput as ListPendingPermissionsReq,
  ListPendingPermissionsResult as ListPendingPermissionsResp,
  ListInstalledPluginsInput as ListInstalledPluginsReq,
  ListInstalledPluginsResult as ListInstalledPluginsResp,
  ListMarketplacePluginsInput as ListMarketplacePluginsReq,
  ListMarketplacePluginsResult as ListMarketplacePluginsResp,
  ReorderQueueInput as ReorderQueueReq,
  ReorderQueueResult as ReorderQueueResp,
  RewindSessionInput as RewindSessionReq,
  RewindSessionResult as RewindSessionResp,
  RevertTurnDiffInput as RevertTurnDiffReq,
  RevertTurnDiffResult as RevertTurnDiffResp,
  ReapplyTurnDiffInput as ReapplyTurnDiffReq,
  ReapplyTurnDiffResult as ReapplyTurnDiffResp,
  RequestCompactionInput as RequestCompactionReq,
  RequestCompactionResult as RequestCompactionResp,
  GetPromptSuggestionInput as GetPromptSuggestionReq,
  GetPromptSuggestionResult as GetPromptSuggestionResp,
  CancelPromptSuggestionInput as CancelPromptSuggestionReq,
  CancelPromptSuggestionResult as CancelPromptSuggestionResp,
  MutatePluginInput as MutatePluginReq,
  MutatePluginResult as MutatePluginResp,
  ReplyPermissionInput as ReplyPermissionReq,
  ReplyPermissionResult as ReplyPermissionResp,
  ReplyQuestionnaireInput as ReplyQuestionnaireReq,
  ReplyQuestionnaireResult as ReplyQuestionnaireResp,
  DismissQuestionnaireInput as DismissQuestionnaireReq,
  DismissQuestionnaireResult as DismissQuestionnaireResp,
  ResumeSessionInput as ResumeSessionReq,
  SteerSessionInput as SteerSessionReq,
  SteerSessionResult as SteerSessionResp,
  SessionStreamErrorBody,
  SessionStreamFrameView,
  UpdateQueueItemInput as UpdateQueueItemReq,
  UpdateQueueItemResult as UpdateQueueItemResp,
  UpdateSessionInput as UpdateSessionReq,
  UpdateSessionResult as UpdateSessionResp,
} from "@mavis/protocol/local";
import {
  PermissionReply,
  QuestionnairePurpose,
  QuestionnaireSelectionMode,
  QuestionnaireStatus,
} from "@mavis/protocol/local";
import type { ConversationSteerInput } from "@mavis/conversation-contract";
import type {
  ProcessLocalContext,
  ProcessLocalStreamResult,
} from "@mavis/conversation-contract";

import type {
  CliArtifactPage,
  CliArtifactQuery,
  CliBunnyAssignment,
  CliBunnyAssignmentPort,
  CliBunnySpace,
  CliDispatchedTaskSession,
  CliSessionSystemPort,
} from "./cli-contract.js";
export type {
  CliArtifactPage,
  CliArtifactQuery,
  CliBunnyAssignment,
  CliBunnySpace,
  CliDispatchedTaskSession,
} from "./cli-contract.js";
import type {
  ConversationApplication,
  ConversationSendMessageRequest,
  ConversationSendOptions,
} from "../application/conversation/conversation-application.js";
import type { RuntimeApplications } from "../application/initialize.js";
import type {
  ImportSessionTransferRequest as ImportSessionTransferReq,
  ImportSessionTransferResult as ImportSessionTransferResp,
  SessionTransferFile,
} from "../application/session/transfer-application.js";
import type { LocalRuntimeApplication } from "../application/session/process-local-application-contract.js";
import type {
  CreateCronDefinitionCommand,
  CronDefinitionView,
  CronPage,
  CronRunView,
  CronService,
  DeleteCronDefinitionCommand,
  ListCronDefinitionsQuery,
  ListCronRunsQuery,
  UpdateCronDefinitionCommand,
} from "../service/cron/index.js";
import type { CliManagementApplication } from "../application/cli-management-application.js";
import type { SessionActivityApplication } from "../application/session/activity-application.js";
import type { SessionCreateOptions } from "../application/session/lifecycle-application.js";
import type { PinService } from "../service/pin/index.js";
import type { SidebarSectionsService } from "../service/sidebar-sections/index.js";
import { projectKey } from "../service/sidebar-sections/index.js";
import {
  reviewProjectName,
  type ContentSafetyChecker,
} from "../service/content-safety/index.js";
import type {
  McpAuthStartResult,
  McpAuthStateView,
  McpAuthTarget,
  McpAuthTestResult,
} from "../application/session/process-local-application-contract.js";

export interface CliBunnyViewState {
  readonly panelOpen: boolean;
  readonly spaceId?: string;
  readonly reportedAtMs: number;
}

interface CliBunnyPort {
  ensure(): Promise<{ bunny: { agentName: string; mainSessionId: string } }>;
  viewState(): CliBunnyViewState | undefined;
  reportViewState(input: Omit<CliBunnyViewState, "reportedAtMs">): void;
}

interface CliBunnyWorklinePort {
  list(): Promise<readonly { id: string; name: string }[]>;
}

export interface CliServiceOptions {
  readonly applications: RuntimeApplications;
  readonly application: LocalRuntimeApplication;
  readonly conversation: ConversationApplication;
  readonly management: CliManagementApplication;
  /**
   * The v2 Cron service.
   *
   * Absent on a host composed without an owned Scheduler, which is why every cron member below
   * fails closed with one message instead of assuming it. The WebUI reaches scheduled tasks
   * through this member and never through cron orchestration.
   */
  readonly cron?: CronService;
  readonly bunny?: CliBunnyPort;
  readonly worklines?: CliBunnyWorklinePort;
  readonly assignments?: CliBunnyAssignmentPort;
  readonly sessionSystem?: CliSessionSystemPort;
  readonly sessionActivity?: SessionActivityApplication;
  /** Shared sidebar sections owner; present on hosts that compose owner state. */
  readonly sidebarSections?: SidebarSectionsService;
  /** Pin owner used by the WebUI sidebar; absent on hosts without it. */
  readonly pinService?: Pick<PinService, "pinProject" | "pinAgent">;
  /** Project naming owner used by the WebUI rail rename entry. */
  readonly projectService?: Pick<ProjectService, "resolve" | "updateDisplayName">;
  readonly safety?: { readonly review: ContentSafetyChecker };
  /** Publishes `sidebar.changed` so other connected clients refresh. */
  readonly publishGlobalEvent?: (event: GlobalEventInput) => void;
  /** Space drive service, present on hosts that own the managed Matrix identity. */
  readonly space?: SpaceService;
  /** Plugin extension host/preview service, present on hosts with extension authoring. */
  readonly extension?: ExtensionService;
}

export type CliSendMessageReq = ConversationSendMessageRequest;
export type CliSendMessageOptions = ConversationSendOptions;

/** The runtime's Mini App Agent application, named once so the facade's signatures derive from it. */
type MiniAppAgentCapability = NonNullable<LocalRuntimeApplication["miniAppAgent"]>;

/** In-process CLI entry point: call local Application directly, without HTTP or RPC envelopes. */
export class CliService {
  constructor(private readonly options: CliServiceOptions) {}

  get pluginHookSessions(): LocalRuntimeApplication["pluginHookSessions"] {
    return this.options.application.pluginHookSessions;
  }

  listSessions(
    req: ListSessionsReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ListSessionsResp> {
    return this.options.applications.session.query.listSessions(ctx, req);
  }

  searchSessions(req: SearchSessionsInput, ctx: ProcessLocalContext = {}) {
    return this.options.applications.session.query.searchSessions(ctx, req);
  }

  space(request: SpaceServiceRequest): Promise<SpaceServiceResponse> {
    const space = this.options.space;
    if (!space) throw new Error("runtime host does not expose Space");
    return space.request(request);
  }

  extension(request: ExtensionUiRequest): Promise<ExtensionView> {
    const extension = this.options.extension;
    if (!extension) throw new Error("runtime host does not expose plugin extensions");
    return extension.ui(request);
  }

  getPinnedItemsOrder() {
    return this.options.applications.session.pin.getOrder();
  }

  putPinnedItemsOrder(items: readonly PinnedItemRef[]) {
    return this.options.applications.session.pin.putOrder(items);
  }

  pinSession(input: { readonly sessionId: string; readonly pinned: boolean; readonly insertIndex?: number }) {
    return this.options.applications.session.pin.pinSession(input);
  }

  private publishSidebar(
    scopes: readonly ("projects" | "pins" | "sections" | "sessions")[],
  ): void {
    for (const scope of scopes) {
      try {
        this.options.publishGlobalEvent?.({
          type: "sidebar.changed",
          payload: { scope },
        });
      } catch {
        // A publish failure must not undo a committed sidebar write.
      }
    }
  }

  /**
   * The WebUI sidebar's complete runtime state: pinned items plus the sidebar
   * sections state (records, assignments, collapse, ordering, import marker).
   */
  async getSidebarState() {
    const sections = this.options.sidebarSections;
    if (!sections) throw new Error("sidebar sections are unavailable on this host");
    const pins = await this.options.applications.session.pin.getOrder();
    return {
      pins: pins.items.map((item) => {
        if (item.itemType === 3) {
          const workspaceDir = item.desktopProject?.workspaceDir;
          return {
            item_type: "project" as const,
            id: workspaceDir ?? item.id,
            ...(workspaceDir ? { workspace_dir: workspaceDir } : {}),
            project_key: item.id,
          };
        }
        if (item.itemType === 2) {
          return {
            item_type: "agent" as const,
            id: item.id,
            ...(item.agent
              ? {
                  agent: {
                    name: item.agent.name,
                    ...(item.agent.displayName
                      ? { displayName: item.agent.displayName }
                      : {}),
                    ...(item.agent.rootSessionId
                      ? { rootSessionId: item.agent.rootSessionId }
                      : {}),
                    ...(item.agent.defaultWorkspaceDir
                      ? { defaultWorkspaceDir: item.agent.defaultWorkspaceDir }
                      : {}),
                    ...(item.agent.agentRole
                      ? { agentRole: item.agent.agentRole }
                      : {}),
                    ...(item.agent.avatar ? { avatar: item.agent.avatar } : {}),
                  },
                }
              : {}),
          };
        }
        return { item_type: "session" as const, id: item.id };
      }),
      sections: { ...sections.read(), imported: sections.isImported() },
    };
  }

  /**
   * Pin or unpin one session or project from the WebUI sidebar. The pin state
   * and the section membership rule stay together, exactly as the desktop
   * `sidebar_pin` tool applies them.
   */
  async pinSidebarItem(input: {
    readonly item_type: "session" | "project" | "agent";
    readonly id: string;
    readonly pinned: boolean;
  }) {
    const sections = this.options.sidebarSections;
    if (input.item_type === "agent") {
      const pin = this.options.pinService;
      if (!pin) throw new Error("agent pinning is unavailable on this host");
      await pin.pinAgent(input.id, input.pinned);
      await sections?.commitPin({
        item_type: "agent",
        id: input.id,
        pinned: input.pinned,
      });
      this.publishSidebar(["pins"]);
      return {
        success: true as const,
        item_type: "agent" as const,
        id: input.id,
        pinned: input.pinned,
      };
    }
    if (input.item_type === "session") {
      const before = sections?.sectionOfTarget({ sessionId: input.id });
      await this.options.applications.session.pin.pinSession({
        sessionId: input.id,
        pinned: input.pinned,
      });
      await sections?.commitPin({
        item_type: "session",
        id: input.id,
        pinned: input.pinned,
        section_before: before ?? null,
      });
      this.publishSidebar(["pins", "sections"]);
      return {
        success: true as const,
        item_type: "session" as const,
        id: input.id,
        pinned: input.pinned,
      };
    }
    const pin = this.options.pinService;
    if (!pin) throw new Error("project pinning is unavailable on this host");
    if (input.id === "default") {
      const before = sections?.sectionOfTarget({ projectKey: "default" });
      await pin.pinProject({ projectKey: "default" }, input.pinned);
      await sections?.commitPin({
        item_type: "project",
        id: "default",
        pinned: input.pinned,
        section_before: before ?? null,
      });
      this.publishSidebar(["pins", "projects", "sections"]);
      return {
        success: true as const,
        item_type: "project" as const,
        id: input.id,
        pinned: input.pinned,
      };
    }
    const workspaceDir = input.id.startsWith("workspace:")
      ? input.id.slice("workspace:".length)
      : input.id;
    const key = projectKey(workspaceDir);
    const before = sections?.sectionOfTarget({ projectKey: key });
    await pin.pinProject({ workspaceDir }, input.pinned);
    await sections?.commitPin({
      item_type: "project",
      id: key,
      pinned: input.pinned,
      section_before: before ?? null,
    });
    this.publishSidebar(["pins", "projects", "sections"]);
    return {
      success: true as const,
      item_type: "project" as const,
      id: input.id,
      pinned: input.pinned,
    };
  }

  async updateSidebarSection(input: {
    readonly section: string;
    readonly name?: string;
    readonly collapsed?: boolean;
  }) {
    const sections = this.options.sidebarSections;
    if (!sections) throw new Error("sidebar sections are unavailable on this host");
    const result = await sections.update({
      section: input.section,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.collapsed !== undefined ? { collapsed: input.collapsed } : {}),
    });
    this.publishSidebar(["sections"]);
    return result;
  }

  /** Create one sidebar section, optionally assigning an item to it at once. */
  async createSidebarSection(input: {
    readonly name: string;
    readonly target?:
      | { readonly sessionId: string }
      | { readonly projectKey: string };
  }) {
    const sections = this.options.sidebarSections;
    if (!sections) throw new Error("sidebar sections are unavailable on this host");
    const result = await sections.create({
      name: input.name,
      ...(input.target ? { target: input.target } : {}),
    });
    this.publishSidebar(input.target ? ["sections", "pins"] : ["sections"]);
    return result;
  }

  /** Remove one sidebar section, returning its chats and projects to their original places. */
  async deleteSidebarSection(input: { readonly section: string }) {
    const sections = this.options.sidebarSections;
    if (!sections) throw new Error("sidebar sections are unavailable on this host");
    const result = await sections.remove({ section: input.section });
    this.publishSidebar(["sections"]);
    return {
      section_id: result.section.section_id,
      name: result.section.name,
      released_sessions: result.released_sessions,
      released_projects: result.released_projects,
    };
  }

  /** Move one chat or project into a section, or out of every section with `null`. */
  async moveSidebarItem(input: {
    readonly item_type: "session" | "project";
    readonly id: string;
    readonly section: string | null;
    readonly position?: number;
  }) {
    const sections = this.options.sidebarSections;
    if (!sections) throw new Error("sidebar sections are unavailable on this host");
    const result = await sections.move({
      item_type: input.item_type,
      id: input.id,
      section: input.section,
      ...(input.position !== undefined ? { position: input.position } : {}),
    });
    this.publishSidebar(result.unpinned ? ["sections", "pins"] : ["sections"]);
    return {
      item_type: result.item_type,
      id: result.id,
      section_id: result.section?.section_id ?? null,
      section_name: result.section?.name ?? null,
      unpinned: result.unpinned,
    };
  }

  /** Persist the top-to-bottom order of the rail's blocks (pinned + sections). */
  async setSidebarBlockOrder(input: { readonly order: readonly string[] }) {
    const sections = this.options.sidebarSections;
    if (!sections) throw new Error("sidebar sections are unavailable on this host");
    const result = await sections.setBlockOrder({ order: input.order });
    this.publishSidebar(["sections"]);
    return { order: result.order };
  }

  /** Persist one section's manual chat order. */
  async setSidebarSessionOrder(input: {
    readonly section: string;
    readonly session_ids: readonly string[];
  }) {
    const sections = this.options.sidebarSections;
    if (!sections) throw new Error("sidebar sections are unavailable on this host");
    const result = await sections.setSessionOrder({
      section: input.section,
      session_ids: input.session_ids,
    });
    this.publishSidebar(["sections"]);
    return {
      section_id: result.section.section_id,
      session_ids: result.session_ids,
    };
  }

  /**
   * Persist the manual top-to-bottom order of pinned chats and projects.
   * Existing agent pins keep their slots; other pinned items are replaced by
   * the requested order, matching the Desktop `pinned-items-order` roster.
   */
  async setSidebarPinnedOrder(input: {
    readonly items: readonly {
      readonly item_type: "session" | "project" | "agent";
      readonly id: string;
      readonly project_key?: string;
    }[];
  }) {
    const pin = this.options.applications.session.pin;
    const current = (await pin.getOrder()).items;
    const requested: PinnedItemRef[] = [];
    for (const item of input.items) {
      if (item.item_type === "agent") {
        if (!item.id.trim()) {
          throw Object.assign(new Error("An agent id is required."), {
            code: "INVALID_ARGUMENT",
          });
        }
        requested.push({ itemType: 2, id: item.id });
        continue;
      }
      if (item.item_type === "session") {
        if (!item.id.trim()) {
          throw Object.assign(new Error("A session id is required."), {
            code: "INVALID_ARGUMENT",
          });
        }
        requested.push({ itemType: 1, id: item.id });
        continue;
      }
      let key: string | undefined;
      if (
        item.project_key &&
        (item.project_key === "default" || item.project_key.startsWith("workspace:"))
      ) {
        key = item.project_key;
      } else if (item.id === "default") {
        key = "default";
      } else if (item.id.startsWith("workspace:")) {
        key = item.id;
      } else {
        const existing = current.find(
          (entry) =>
            entry.itemType === 3 &&
            (entry.id === item.id ||
              entry.desktopProject?.workspaceDir === item.id),
        );
        if (existing) key = existing.id;
        else {
          const canonical = projectKey(item.id);
          if (canonical) key = `workspace:${canonical}`;
        }
      }
      if (!key) {
        throw Object.assign(new Error(`Unknown project reference: ${item.id}`), {
          code: "INVALID_ARGUMENT",
        });
      }
      requested.push({ itemType: 3, id: key });
    }
    const fullRoster = input.items.some((item) => item.item_type === "agent");
    const merged: PinnedItemRef[] = fullRoster
      ? requested
      : mergePinnedOrderPreservingAgentSlots(current, requested);
    const result = await pin.putOrder(merged);
    this.publishSidebar(["pins", "projects"]);
    const items: Array<{
      readonly item_type: "session" | "project" | "agent";
      readonly id: string;
      readonly project_key?: string;
    }> = [];
    for (const entry of result.items) {
      if (entry.itemType === 2) {
        if (fullRoster) items.push({ item_type: "agent", id: entry.id });
        continue;
      }
      if (entry.itemType === 3) {
        const workspaceDir = entry.desktopProject?.workspaceDir;
        items.push({
          item_type: "project",
          id: workspaceDir ?? entry.id,
          project_key: entry.id,
        });
        continue;
      }
      items.push({ item_type: "session", id: entry.id });
    }
    return { items };
  }

  /** Rename one project in the runtime store, honoring the rail's content review. */
  async renameProject(input: {
    readonly name: string;
    readonly workspace_dir?: string;
    readonly project_id?: number;
  }) {
    const projects = this.options.projectService;
    if (!projects) throw new Error("project renaming is unavailable on this host");
    const reference = input.workspace_dir?.trim()
      ? { workspaceDir: input.workspace_dir.trim() }
      : input.project_id !== undefined
        ? { projectId: input.project_id }
        : undefined;
    if (!reference) throw new Error("A project workspace_dir or project_id is required.");
    const record = await projects.resolve(reference, false);
    if (record.projectKind === "default") {
      throw Object.assign(
        new Error(
          "That row is the bucket of chats which are in no project, not a project the user created, so it cannot be renamed.",
        ),
        { code: "INVALID_ARGUMENT" },
      );
    }
    const verdict = await reviewProjectName(
      this.options.safety?.review,
      input.name,
    );
    if (verdict !== "allow") {
      throw Object.assign(
        new Error(
          verdict === "blocked"
            ? `The name "${input.name}" did not pass the content review, so nothing was written.`
            : "The content review service is unavailable right now, so nothing was written.",
        ),
        {
          code:
            verdict === "blocked"
              ? "CONTENT_BLOCKED"
              : "CONTENT_REVIEW_UNAVAILABLE",
        },
      );
    }
    const updated = await projects.updateDisplayName(reference, input.name);
    this.publishSidebar(["projects"]);
    const workspaceDir = updated.workspaceDir ?? undefined;
    const name =
      updated.displayName?.trim() ||
      (workspaceDir ? basename(workspaceDir) || workspaceDir : "No project selected");
    return {
      project_id: String(updated.projectId),
      name,
      ...(workspaceDir ? { workspace_dir: workspaceDir } : {}),
    };
  }

  listVisibleProjects(limit = 100) {
    return this.options.applications.session.query.listVisibleProjects(limit);
  }

  /**
   * The projects together with the sessions under them.
   *
   * `listVisibleProjects` answers "which projects exist"; a client that
   * renders a project's conversations needs the sessions too, and reading them
   * separately would race with the project page it belongs to.
   */
  listProjectGroups(input: ProjectListInput) {
    return this.options.applications.session.query.listProjectGroups(input);
  }

  listProjectSessions(
    ...args: Parameters<SessionQueryApplication["listProjectSessions"]>
  ) {
    return this.options.applications.session.query.listProjectSessions(...args);
  }

  createSession(
    req: CreateSessionReq,
    ctx: ProcessLocalContext = {},
    options: SessionCreateOptions = {},
  ): Promise<CreateSessionResp> {
    if (req.workspaceDir?.trim()) {
      return this.options.applications.session.lifecycle.createExplicitWorkspaceSession(
        ctx,
        req,
        options,
      );
    }
    return this.options.applications.session.lifecycle.createSession(ctx, req, options);
  }

  newSessionId(): string {
    return this.options.applications.session.lifecycle.newSessionId();
  }

  configureSessionMcpServers(
    req: Parameters<
      NonNullable<LocalRuntimeApplication["mcp"]>["configureSessionServers"]
    >[0],
  ): Promise<void> {
    return this.requireCapability("mcp", "MCP").configureSessionServers(req);
  }

  async inspectProjectMcp(sessionId: string) {
    return this.requireCapability("mcp", "MCP").inspectProjectMcp(
      await this.projectMcpContext(sessionId),
    );
  }

  private async projectMcpContext(sessionId: string) {
    const result = await this.getSession({ id: sessionId });
    const workspaceRoot = result.session?.workspaceDir;
    if (!workspaceRoot)
      throw new Error("Session has no workspace for project MCP.");
    return { sessionId, workspaceRoot };
  }

  /**
   * The Launchpad's creation records for the signed-in account.
   *
   * A read only: creation itself is an ordinary Session, so this surface never
   * starts one. A host that composes no Launchpad refuses, like the other
   * optional cells.
   */
  listMiniAppLaunchpad() {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").list();
  }

  /** One creation record by id, or by the Session it authorises. */
  getMiniAppCreation(input: { readonly creationId?: string; readonly sessionId?: string }) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").get(input);
  }

  /** Starts one authoring Session; the body is validated by the wire descriptor. */
  startMiniAppCreation(input: {
    readonly requestId: string;
    readonly requirements: string;
    readonly workspaceDir?: string;
    readonly sourceSessionId?: string;
    readonly sourceSummary?: string;
    readonly recommendationId?: string;
  }) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").start(input);
  }

  stopMiniAppCreation(creationId: string) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").stop(creationId);
  }

  removeMiniAppCreation(creationId: string) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").remove(creationId);
  }

  /** Proposes up to two Mini App ideas from the account's recent conversations. */
  suggestMiniAppCreationIdeas(language: 'zh' | 'en') {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").suggestIdeas(language);
  }

  /** Opens or recovers the maintenance conversation of one existing creation. */
  maintainMiniAppCreation(input: { readonly pluginId: string; readonly recover: boolean }) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").maintain(input);
  }

  /** Runs source review and admission for one Mini App suggestion card. */
  reviewMiniAppSuggestion(input: {
    readonly requestId: string;
    readonly sessionId: string;
    readonly sourceMessageId: string;
    readonly prepareOnly?: boolean;
  }) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").reviewSuggestion(input);
  }

  dismissMiniAppSuggestion(requestId: string) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").dismissSuggestion(requestId);
  }

  cancelMiniAppSuggestion(requestId: string) {
    return this.requireCapability("miniAppLaunchpad", "Mini App Launchpad").cancelSuggestion(requestId);
  }

  /** The Mini App listing the catalogue and the picker both read. */
  listMiniApps() {
    return this.requireCapability("miniApps", "Mini App").list();
  }

  /**
   * Every installed Mini App, enabled or not.
   *
   * The management read: `listMiniApps` answers what this host can start, and a
   * disabled package is installed but not startable. A surface that shows the
   * installed set — and offers to enable one of them — needs this one.
   */
  listInstalledMiniApps() {
    return this.requireCapability("miniApps", "Mini App").listInstalled();
  }

  /**
   * Restarts one Mini App in place.
   *
   * A stopped app starts; a running one is replaced without a stop/start gap.
   * The runtime publishes the replacement, so a page keeps its address.
   */
  restartMiniApp(input: { readonly pluginId: string; readonly signal?: AbortSignal }) {
    return this.requireCapability("miniApps", "Mini App").restart(input);
  }

  /**
   * Applies a pending package update.
   *
   * A refusal is the runtime's `MINIAPP_NO_UPDATE` when the accepted package is
   * already current; nothing is restarted in that case.
   */
  updateMiniApp(input: { readonly pluginId: string; readonly signal?: AbortSignal }) {
    return this.requireCapability("miniApps", "Mini App").update(input);
  }

  /** Declared Mini App permissions of one package with their stored switches. */
  listMiniAppPermissions(pluginId: string) {
    return this.requireCapability("miniApps", "Mini App").listPermissions(pluginId);
  }

  /** Stores one Mini App permission switch; an id the package does not declare is refused. */
  setMiniAppPermission(input: {
    readonly pluginId: string;
    readonly permission: string;
    readonly enabled: boolean;
  }) {
    return this.requireCapability("miniApps", "Mini App").setPermission(input);
  }

  /**
   * Declared Mini App permissions as they change.
   *
   * Emits the current list once, then on every stored switch that changes, so
   * another client's toggle reaches every open document through a stream.
   */
  watchMiniAppPermissions(
    pluginId: string,
    onChange: (list: MiniAppPermissionListResult) => void,
    onFailure?: (error: Error) => void,
  ) {
    return this.requireCapability("miniApps", "Mini App").watchPermissions(
      pluginId,
      onChange,
      onFailure,
    );
  }

  /** One page speech utterance, transcribed through the Host's ASR path. */
  transcribeMiniAppSpeech(input: {
    readonly pluginId: string;
    readonly pcm: Uint8Array;
    readonly signal?: AbortSignal;
    readonly onPartial?: (text: string) => void;
  }) {
    return this.requireCapability("miniApps", "Mini App").transcribeSpeech(input);
  }

  /**
   * One request from a framed page's tool channel.
   *
   * The Host resolves the package and generation from the view that sent the request; a
   * page never names either. A refusal keeps the channel's code (`TOOL_NOT_PERMITTED`,
   * `TOOL_APPROVAL_REQUIRED`, ...) so the page can act on it.
   */
  miniAppToolCall(input: {
    readonly pluginId: string;
    readonly processGeneration?: string;
    readonly method: "list" | "request" | "call";
    readonly name?: string;
    readonly names?: readonly string[];
    readonly arguments?: unknown;
    readonly signal?: AbortSignal;
  }): Promise<MiniAppToolAnswer> {
    return this.requireCapability("miniApps", "Mini App").callTool(input);
  }

  /**
   * The page tool prompts waiting for a person.
   *
   * A subscription rather than a read: a prompt appears while a page's call is already
   * waiting, so a client that only read once would never see it. The first callback is the
   * list as it stands.
   */
  watchMiniAppToolApprovals(
    onPending: (pending: readonly MiniAppToolApprovalPending[]) => void,
  ): () => void {
    return this.requireCapability("miniApps", "Mini App").watchToolApprovals(onPending);
  }

  /** Settles one prompt; an id that is gone, or another package's, is refused. */
  replyMiniAppToolApproval(input: {
    readonly pluginId: string;
    readonly requestId: string;
    readonly decision: "allow" | "deny" | "allowAlways";
    readonly names?: readonly string[];
  }) {
    return this.requireCapability("miniApps", "Mini App").replyToolApproval(input);
  }

  /**
   * Starts a Mini App and, when this host has a presenter, shows it. A forwarding call only: the
   * application owns the lifecycle, and `launch` is server-only coordinates the caller must not forward
   * to a renderer.
   */
  openMiniApp(input: { readonly pluginId: string; readonly signal?: AbortSignal }) {
    return this.requireCapability("miniApps", "Mini App").open(input);
  }

  stopMiniApp(input: { readonly pluginId: string; readonly signal?: AbortSignal }) {
    return this.requireCapability("miniApps", "Mini App").stop(input);
  }

  /** The full Mini App surface snapshot the WebUI clients report for memory protection. */
  async reportMiniAppSurfaces(input: {
    readonly tabs: readonly MiniAppVisibleSurface[];
  }): Promise<{ readonly success: true }> {
    this.requireCapability("miniApps", "Mini App").reportSurfaces(input);
    return { success: true };
  }

  /**
   * The Mini App Agent API, as the page bridge's host half reaches it.
   *
   * A forwarding facade only: the application (`miniAppAgent`) already owns arena policy,
   * per-plugin concurrency, session ownership and the turn algorithm, and every one of these
   * methods is one call into it. What the caller must not do is spell identity — `caller` is the
   * `{ pluginId, runId, hostSessionId }` the Host resolved from the view it framed, and `runId` is
   * the launch's own process generation, because that is what the registered arena is keyed on.
   *
   * The refusal is the runtime's own `MiniAppAgentError`; mapping it to a renderer-safe failure
   * code belongs to the layer that speaks to a page, not here.
   */
  private miniAppAgent() {
    return this.requireCapability("miniAppAgent", "Mini App Agent");
  }

  /** One `run` turn. Events arrive only when the caller passes `onEvent`. */
  runMiniAppAgentTurn(input: Parameters<MiniAppAgentCapability["run"]>[0]) {
    return this.miniAppAgent().run(input);
  }

  /** Watch turns as they settle; resolves when the page cancels or the frame goes away. */
  observeMiniAppAgent(input: Parameters<MiniAppAgentCapability["observe"]>[0]) {
    return this.miniAppAgent().observe(input);
  }

  /** Ends a watch by id; false when this plugin holds no such watch. */
  cancelMiniAppAgentObserve(input: Parameters<MiniAppAgentCapability["cancelObserve"]>[0]) {
    return this.miniAppAgent().cancelObserve(input);
  }

  /** The continuation turn a questionnaire answer starts; followed like `run`. */
  answerMiniAppAgentQuestion(input: Parameters<MiniAppAgentCapability["answer"]>[0]) {
    return this.miniAppAgent().answer(input);
  }

  /** Decides one pending permission ask: `allowOnce` or `deny`, never a global rule. */
  replyMiniAppAgentPermission(input: Parameters<MiniAppAgentCapability["reply"]>[0]) {
    return this.miniAppAgent().reply(input);
  }

  /** Ownership check for showing one of the plugin's sessions in the host's chat surface. */
  openMiniAppAgentSession(input: Parameters<MiniAppAgentCapability["open"]>[0]) {
    return this.miniAppAgent().open(input);
  }

  /** The host's UI now shows that session, so its asks are answerable. Idempotent. */
  panelOpenedMiniAppAgentSession(
    input: Parameters<MiniAppAgentCapability["panelOpened"]>[0],
  ) {
    return this.miniAppAgent().panelOpened(input);
  }

  /** The host's UI stopped showing it. Idempotent. */
  panelClosedMiniAppAgentSession(
    input: Parameters<MiniAppAgentCapability["panelClosed"]>[0],
  ) {
    return this.miniAppAgent().panelClosed(input);
  }

  /** The enabled models a run may switch to, the default, and a page's host model. */
  listMiniAppAgentModels(input: Parameters<MiniAppAgentCapability["models"]>[0]) {
    return this.miniAppAgent().models(input);
  }

  /** The agents a new Mini App session may be created for. */
  listMiniAppAgentAgents(input: Parameters<MiniAppAgentCapability["agents"]>[0]) {
    return this.miniAppAgent().agents(input);
  }

  listMiniAppAgentSessions(input: Parameters<MiniAppAgentCapability["sessions"]>[0]) {
    return this.miniAppAgent().sessions(input);
  }

  readMiniAppAgentSession(input: Parameters<MiniAppAgentCapability["session"]>[0]) {
    return this.miniAppAgent().session(input);
  }

  /** A session without a turn; `runMiniAppAgentTurn({ sessionId })` continues it. */
  createMiniAppAgentSession(input: Parameters<MiniAppAgentCapability["create"]>[0]) {
    return this.miniAppAgent().create(input);
  }

  async listMcpAuthStates(input: {
    sessionId?: string;
    workspaceRoot?: string;
  }): Promise<{ states: McpAuthStateView[] }> {
    const mcpAuth = this.requireCapability("mcpAuth", "MCP Auth");
    const context =
      input.sessionId && !input.workspaceRoot
        ? await this.projectMcpContext(input.sessionId)
        : input;
    return { states: await mcpAuth.listStates(context) };
  }

  testMcpAuthTarget(target: McpAuthTarget): Promise<McpAuthTestResult> {
    return this.requireCapability("mcpAuth", "MCP Auth").test(target);
  }

  startMcpAuth(target: McpAuthTarget, options?: { force?: boolean }): Promise<McpAuthStartResult> {
    return this.requireCapability("mcpAuth", "MCP Auth").start(target, options);
  }

  cancelMcpAuth(attemptId: string): Promise<boolean> {
    return this.requireCapability("mcpAuth", "MCP Auth").cancel(attemptId);
  }

  completeMcpAuth(
    attemptId: string,
    callbackUrl: string,
  ): Promise<{ state: McpAuthStateView; errorCode?: string }> {
    return this.requireCapability("mcpAuth", "MCP Auth").complete(attemptId, callbackUrl);
  }

  clearMcpAuth(target: McpAuthTarget): Promise<{ state: McpAuthStateView; revoked: boolean }> {
    return this.requireCapability("mcpAuth", "MCP Auth").clear(target);
  }

  setMcpUserClientSecret(serverName: string, secret: string | undefined): Promise<boolean> {
    return this.requireCapability("mcpAuth", "MCP Auth").setUserClientSecret(serverName, secret);
  }

  clearSessionMcpServers(sessionId: string): Promise<void> {
    return this.requireCapability("mcp", "MCP").clearSessionServers(sessionId);
  }

  getSession(
    req: GetSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetSessionResp> {
    return this.options.applications.session.query.getSession(ctx, req);
  }

  getSessionTree(
    req: GetSessionTreeReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetSessionTreeResp> {
    return this.options.applications.session.query.getSessionTree(ctx, req);
  }

  updateSession(
    req: UpdateSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<UpdateSessionResp> {
    return this.options.applications.session.lifecycle.updateSession(ctx, req);
  }

  archiveSession(
    req: ArchiveSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ArchiveSessionResp> {
    return this.options.applications.session.lifecycle.archiveSession(ctx, req);
  }

  async deleteSession(
    req: DeleteSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<DeleteSessionResp> {
    const result = await this.options.applications.session.lifecycle.deleteSession(ctx, req);
    try {
      await this.options.extension?.deleteSession(req.id);
    } catch {
      // Extension cleanup must not fail a session deletion that already succeeded.
    }
    return result;
  }

  getMessages(
    req: GetMessagesReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetMessagesResp> {
    return this.options.applications.session.content.getMessages(ctx, req);
  }

  getSessionDiff(
    req: GetSessionDiffReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetSessionDiffResp> {
    return this.options.applications.session.diff.getSessionDiff(ctx, req);
  }

  getTurnDiff(
    req: GetTurnDiffReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetTurnDiffResp> {
    return this.options.applications.session.diff.getTurnDiff(ctx, req);
  }

  revertTurnDiff(
    req: RevertTurnDiffReq,
    ctx: ProcessLocalContext = {},
  ): Promise<RevertTurnDiffResp> {
    return this.options.applications.session.diff.revertTurnDiff(ctx, req);
  }

  reapplyTurnDiff(
    req: ReapplyTurnDiffReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ReapplyTurnDiffResp> {
    return this.options.applications.session.diff.reapplyTurnDiff(ctx, req);
  }

  listSessionInputSummaries(
    req: ListSessionInputSummariesReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ListSessionInputSummariesResp> {
    return this.options.applications.session.content.listSessionInputSummaries(
      ctx,
      req,
    );
  }

  getSessionForkOptions(
    req: GetSessionForkOptionsReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetSessionForkOptionsResp> {
    return this.options.applications.session.conversationMutation.getSessionForkOptions(
      ctx,
      req,
    );
  }

  forkSession(
    req: ForkSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ForkSessionResp> {
    return this.options.applications.session.conversationMutation.forkSession(
      ctx,
      req,
    );
  }

  /**
   * Both storage layers of a session, in a form `importSessionTransfer` can
   * read back. Not the same thing as `getMessages`: that one returns a view
   * prepared for rendering, which drops the canonical receipts on compaction
   * and fork-origin rows.
   */
  exportSessionTransfer(sessionId: string): Promise<SessionTransferFile> {
    return this.options.applications.session.transfer.read(sessionId);
  }

  importSessionTransfer(
    req: ImportSessionTransferReq,
  ): Promise<ImportSessionTransferResp> {
    return this.options.applications.session.transfer.write(req);
  }

  getSessionRewindPreview(
    req: GetSessionRewindPreviewReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetSessionRewindPreviewResp> {
    return this.options.applications.session.conversationMutation.getSessionRewindPreview(
      ctx,
      req,
    );
  }

  rewindSession(
    req: RewindSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<RewindSessionResp> {
    return this.options.applications.session.conversationMutation.rewindSession(
      ctx,
      req,
    );
  }

  editSessionMessage(
    req: EditSessionMessageReq,
    ctx: ProcessLocalContext = {},
  ): Promise<EditSessionMessageResp> {
    return this.options.applications.session.conversationMutation.editSessionMessage(
      ctx,
      req,
    );
  }

  getSessionUsage(
    req: GetSessionUsageReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetSessionUsageResp> {
    return this.options.applications.session.content.getSessionUsage(ctx, req);
  }

  getSessionUsageSummary(
    req: GetSessionUsageReq,
    ctx: ProcessLocalContext = {},
  ): Promise<SessionTokenUsageSummaryView> {
    return this.options.applications.session.content.getSessionUsageSummary(
      ctx,
      req,
    );
  }

  getPeekContext(
    req: GetPeekContextReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetPeekContextResp> {
    return this.options.applications.session.content.getPeekContext(ctx, req);
  }

  sendMessage(
    req: CliSendMessageReq,
    ctx: ProcessLocalContext = {},
    options?: CliSendMessageOptions,
  ): Promise<
    ProcessLocalStreamResult<SessionStreamFrameView, SessionStreamErrorBody>
  > {
    return options
      ? this.options.conversation.sendMessage(ctx, req, options)
      : this.options.conversation.sendMessage(ctx, req);
  }

  resumeSession(
    req: ResumeSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<
    ProcessLocalStreamResult<SessionStreamFrameView, SessionStreamErrorBody>
  > {
    return this.options.conversation.resumeSession(ctx, req);
  }

  abortSession(
    req: AbortSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<AbortSessionResp> {
    return this.options.conversation.abortSession(ctx, req);
  }

  getPromptSuggestion(
    req: GetPromptSuggestionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetPromptSuggestionResp> {
    return this.options.conversation.getPromptSuggestion(ctx, req);
  }

  cancelPromptSuggestion(
    req: CancelPromptSuggestionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<CancelPromptSuggestionResp> {
    return this.options.conversation.cancelPromptSuggestion(ctx, req);
  }

  steerSession(
    req: SteerSessionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<SteerSessionResp> {
    return this.options.conversation.steerSession(ctx, req);
  }

  enqueueMessage(
    req: EnqueueMessageReq,
    ctx: ProcessLocalContext = {},
  ): Promise<EnqueueMessageResp> {
    return this.options.conversation.enqueueMessage(ctx, req);
  }

  requestCompaction(
    req: RequestCompactionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<RequestCompactionResp> {
    return this.options.conversation.requestCompaction(ctx, req);
  }

  async getPendingQuestionnaire(
    req: GetPendingQuestionnaireReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetPendingQuestionnaireResp> {
    void ctx;
    const questionnaires = this.requireQuestionnaires();
    const request = await questionnaires.getPending({
      agentName: req.name,
      sessionId: req.sessionId,
    });
    return request ? { request: toQuestionnaireRequestView(request) } : {};
  }

  async getLatestPlanReview(
    req: GetLatestPlanReviewReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetQuestionnaireResp> {
    void ctx;
    const request = await this.requireQuestionnaires().getLatestPlanReview({
      agentName: req.name,
      sessionId: req.sessionId,
    });
    return request ? { request: toQuestionnaireRequestView(request) } : {};
  }

  getPlanModeCapabilities(): { readonly entryEnabled: boolean } {
    return {
      entryEnabled: this.requireCapability("plan", "Plan").isEntryEnabled(),
    };
  }

  async replyQuestionnaire(
    req: ReplyQuestionnaireReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ReplyQuestionnaireResp> {
    void ctx;
    return this.requireQuestionnaires().reply({
      agentName: req.name,
      requestId: req.requestId,
      answers: req.answers.map((answer) => ({
        stepId: answer.stepId,
        selectedOptionIds: answer.selectedOptionIds ?? [],
        selectedOther: answer.selectedOther === true,
        ...(answer.otherText ? { otherText: answer.otherText } : {}),
        ...(answer.skipped === true ? { skipped: true } : {}),
      })),
      submittedAt: req.submittedAt ?? Date.now(),
    });
  }

  dismissQuestionnaire(
    req: DismissQuestionnaireReq,
    ctx: ProcessLocalContext = {},
  ): Promise<DismissQuestionnaireResp> {
    void ctx;
    return this.requireQuestionnaires().dismiss({
      agentName: req.name,
      requestId: req.requestId,
    });
  }

  async listPendingPermissions(
    req: ListPendingPermissionsReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ListPendingPermissionsResp> {
    void req;
    void ctx;
    const requests = await this.requirePermissions().listPending();
    return {
      requests: requests.map((request) => ({
        requestId: request.requestId,
        sessionId: request.sessionId,
        agentName: request.agentName,
        toolName: request.toolName,
        ruleContents: [...request.ruleContents],
        ...(request.toolInput !== undefined
          ? { toolInput: request.toolInput }
          : {}),
        ...(request.toolDescription !== undefined
          ? { toolDescription: request.toolDescription }
          : {}),
        reason: request.reason,
        allowAlwaysSupported: request.allowAlwaysSupported,
        createdAt: request.createdAt,
      })),
    };
  }

  async replyPermission(
    req: ReplyPermissionReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ReplyPermissionResp> {
    void ctx;
    const result = await this.requirePermissions().reply({
      requestIds: [req.requestId],
      decision: toPermissionDecision(req.reply),
    });
    return { success: result.processed.includes(req.requestId) };
  }

  listQueueMessages(
    req: ListQueueMessagesReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ListQueueMessagesResp> {
    return this.options.applications.queue.listQueueMessages(ctx, req);
  }

  getQueueItem(
    req: GetQueueItemReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetQueueItemResp> {
    return this.options.applications.queue.getQueueItem(ctx, req);
  }

  updateQueueItem(
    req: UpdateQueueItemReq,
    ctx: ProcessLocalContext = {},
  ): Promise<UpdateQueueItemResp> {
    return this.options.applications.queue.updateQueueItem(ctx, req);
  }

  reorderQueue(
    req: ReorderQueueReq,
    ctx: ProcessLocalContext = {},
  ): Promise<ReorderQueueResp> {
    return this.options.applications.queue.reorderQueue(ctx, req);
  }

  deleteQueueItem(
    req: DeleteQueueItemReq,
    ctx: ProcessLocalContext = {},
  ): Promise<DeleteQueueItemResp> {
    return this.options.applications.queue.deleteQueueItem(ctx, req);
  }

  steer(input: ConversationSteerInput) {
    return this.options.conversation.steer(input);
  }

  getActiveTurn(sessionId: string) {
    return this.options.conversation.getActiveTurn(sessionId);
  }

  watchEvents(signal?: AbortSignal) {
    return this.options.application.events.watch(signal);
  }

  watchSessionUsageCommits(signal?: AbortSignal): AsyncGenerator<string> {
    return this.requireCapability("usage", "Usage").watchCommits(signal);
  }

  isGoalEnabled(): boolean {
    return this.requireCapability("goals", "Goal").isEnabled();
  }

  getGoal(sessionId: string) {
    return this.requireCapability("goals", "Goal").get(sessionId);
  }

  createGoal(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["goals"]>["create"]
    >[0],
  ) {
    return this.requireCapability("goals", "Goal").create(input);
  }

  patchGoal(
    sessionId: string,
    patch: Parameters<
      NonNullable<LocalRuntimeApplication["goals"]>["patch"]
    >[1],
  ) {
    return this.requireCapability("goals", "Goal").patch(sessionId, patch);
  }

  clearGoal(sessionId: string) {
    return this.requireCapability("goals", "Goal").clear(sessionId);
  }

  getWorkspaceGitMetadata(workspaceDir: string) {
    return this.requireCapability("workspace", "Workspace").git.getMetadata(
      workspaceDir,
    );
  }

  getWorkspaceReviewSummary(workspaceDir: string) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.getReviewSummary)
      throw new Error("Runtime does not expose Workspace review summaries.");
    return git.getReviewSummary(workspaceDir, { type: "workspace" });
  }

  listWorkspaceReviewFileDiffs(input: {
    workspaceDir: string;
    reviewSnapshotId: string;
    fileIds?: string[];
  }) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.listReviewFileDiffs)
      throw new Error("Runtime does not expose Workspace review file diffs.");
    return git.listReviewFileDiffs(
      input.workspaceDir,
      { type: "workspace" },
      {
        reviewSnapshotId: input.reviewSnapshotId,
        ...(input.fileIds ? { fileIds: input.fileIds } : {}),
      },
    );
  }

  getWorkspaceReviewFileContent(input: {
    workspaceDir: string;
    reviewSnapshotId: string;
    fileId: string;
    side: "old" | "new";
  }) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.getReviewFileContent)
      throw new Error("Runtime does not expose Workspace review file content.");
    return git.getReviewFileContent(
      input.workspaceDir,
      { type: "workspace" },
      {
        reviewSnapshotId: input.reviewSnapshotId,
        fileId: input.fileId,
        side: input.side,
      },
    );
  }

  searchWorkspaceReviewDiffs(input: {
    workspaceDir: string;
    reviewSnapshotId: string;
    query: string;
    includeUntrackedFiles: boolean;
    pageIndex?: number;
    pageSize?: number;
  }) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.searchReviewDiffs)
      throw new Error("Runtime does not expose Workspace review search.");
    return git.searchReviewDiffs(
      input.workspaceDir,
      { type: "workspace" },
      {
        reviewSnapshotId: input.reviewSnapshotId,
        query: input.query,
        includeUntrackedFiles: input.includeUntrackedFiles,
        ...(input.pageIndex !== undefined
          ? { pageIndex: input.pageIndex }
          : {}),
        ...(input.pageSize !== undefined ? { pageSize: input.pageSize } : {}),
      },
    );
  }

  /**
   * The workspace's branches.
   *
   * A client that offers a branch picker has to ask the workspace which
   * branches exist before it can offer one; the runtime owns that answer and
   * the client only forwards it.
   */
  async getWorkspaceGitBranches(workspaceDir: string, includeRemote = false) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.getBranches)
      throw new Error("Runtime does not expose Workspace git branches.");
    return git.getBranches(workspaceDir, includeRemote);
  }

  /** The branches plus the worktrees that carry them. */
  async getWorkspaceGitBranchPicker(workspaceDir: string) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.getBranchPicker)
      throw new Error("Runtime does not expose Workspace git branch picker.");
    return git.getBranchPicker(workspaceDir);
  }

  /** The branch a fresh workspace would start from. */
  async getWorkspaceGitDefaultBranch(workspaceDir: string) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.getDefaultBranch)
      throw new Error("Runtime does not expose Workspace git default branch.");
    return git.getDefaultBranch(workspaceDir);
  }

  /** Whether the workspace is a git repository at all. */
  async getWorkspaceGitProbe(workspaceDir: string) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.probe)
      throw new Error("Runtime does not expose Workspace git probe.");
    return git.probe(workspaceDir);
  }

  /** The worktrees of the workspace. */
  async getWorkspaceGitWorktrees(workspaceDir: string) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.listWorktrees)
      throw new Error("Runtime does not expose Workspace git worktrees.");
    return git.listWorktrees(workspaceDir);
  }

  async checkoutWorkspaceGitBranch(workspaceDir: string, branch: string) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.checkout) throw new Error("Runtime does not expose Workspace git checkout.");
    return git.checkout(workspaceDir, branch);
  }

  async getWorkspaceGitEnvironment(workspaceDir: string) {
    const git = this.requireCapability("workspace", "Workspace").git;
    const [metadata, changes] = await Promise.all([
      git.getMetadata(workspaceDir),
      git.getChanges
        ? git.getChanges(workspaceDir, "full")
        : Promise.resolve({ isGitRepo: false }),
    ]);
    return { metadata, changes };
  }

  mutateWorkspaceGit(input: {
    workspaceDir: string;
    action: "commit" | "commitAndPush" | "push";
    message?: string;
  }) {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (input.action === "push") {
      if (!git.push)
        throw new Error("Runtime does not expose Workspace git push.");
      return git.push(input.workspaceDir);
    }
    if (!input.message?.trim())
      throw new Error("A commit message is required.");
    if (input.action === "commitAndPush") {
      if (!git.commitAndPush)
        throw new Error("Runtime does not expose Workspace git commitAndPush.");
      return git.commitAndPush(input.workspaceDir, input.message.trim(), true);
    }
    if (!git.commit)
      throw new Error("Runtime does not expose Workspace git commit.");
    return git.commit(input.workspaceDir, input.message.trim(), true);
  }

  /**
   * Reads the review link recorded for a workspace branch.
   *
   * Resolves to `undefined` when the runtime predates the capability, so a
   * caller can treat "not supported" and "nothing recorded" alike — both mean
   * there is no review to show.
   */
  getWorkspaceReviewLink(
    workspaceDir: string,
    branch: string,
  ): Promise<Record<string, unknown> | undefined> {
    const git = this.requireCapability("workspace", "Workspace").git;
    if (!git.getReviewLink) return Promise.resolve(undefined);
    return git.getReviewLink(workspaceDir, branch);
  }

  listWorkspaceFileTree(
    input: Parameters<
      NonNullable<
        NonNullable<LocalRuntimeApplication["workspace"]>["listFileTree"]
      >
    >[0],
  ) {
    const listFileTree = this.requireCapability(
      "workspace",
      "Workspace",
    ).listFileTree;
    if (!listFileTree)
      throw new Error("Runtime does not expose Workspace file-tree reads.");
    return listFileTree(input);
  }

  searchWorkspaceFiles(
    input: Parameters<
      NonNullable<
        NonNullable<LocalRuntimeApplication["workspace"]>["searchFiles"]
      >
    >[0],
  ) {
    const searchFiles = this.requireCapability(
      "workspace",
      "Workspace",
    ).searchFiles;
    if (!searchFiles)
      throw new Error("Runtime does not expose Workspace file search.");
    return searchFiles(input);
  }

  readWorkspaceFile(input: { workspaceDir: string; path: string }) {
    return this.options.management.readWorkspaceFile(input);
  }

  readCanvas(input: { sessionId: string }) {
    return this.options.management.readCanvas(input);
  }

  applyCanvas(input: Parameters<CliManagementApplication["applyCanvas"]>[0]) {
    return this.options.management.applyCanvas(input);
  }

  getAccountStatus(
    input?: Parameters<
      NonNullable<LocalRuntimeApplication["account"]>["getStatus"]
    >[0],
  ) {
    return this.requireCapability("account", "Account").getStatus(input);
  }

  getRuntimeDiagnostics() {
    return this.requireCapability(
      "diagnostics",
      "Diagnostics",
    ).getRuntimeSnapshot();
  }

  collectSessionReport(sessionId: string) {
    const diagnostics = this.requireCapability("diagnostics", "Diagnostics");
    if (!diagnostics.collectSessionReport) {
      throw new Error("Runtime does not expose Session report diagnostics.");
    }
    return diagnostics.collectSessionReport(sessionId);
  }

  getInstructionSources(input: { workspaceDir: string }) {
    return this.requireCapability("instructions", "Instructions").listSources(
      input,
    );
  }

  refreshPlugins(): Promise<void> {
    return this.options.application.plugins.refresh();
  }

  listMarketplacePlugins(
    req: ListMarketplacePluginsReq,
  ): Promise<ListMarketplacePluginsResp> {
    return this.options.application.plugins.listMarketplacePlugins(req);
  }

  listInstalledPlugins(
    req: ListInstalledPluginsReq,
  ): Promise<ListInstalledPluginsResp> {
    return this.options.application.plugins.listInstalledPlugins(req);
  }


  installPlugin(req: MutatePluginReq): Promise<MutatePluginResp> {
    return this.options.application.plugins.installPlugin(req);
  }

  enablePlugin(req: MutatePluginReq): Promise<MutatePluginResp> {
    return this.options.application.plugins.enablePlugin(req);
  }

  disablePlugin(req: MutatePluginReq): Promise<MutatePluginResp> {
    return this.options.application.plugins.disablePlugin(req);
  }

  uninstallPlugin(req: MutatePluginReq): Promise<MutatePluginResp> {
    return this.options.application.plugins.uninstallPlugin(req);
  }

  pluginManagement(
    request: Parameters<CliManagementApplication["pluginManagement"]>[0],
  ) {
    return this.options.management.pluginManagement(request);
  }

  connectorApps(
    request: Parameters<CliManagementApplication["connectorApps"]>[0],
  ) {
    return this.options.management.connectorApps(request);
  }

  getPermissionMode() {
    return this.requireCapability(
      "configuration",
      "Configuration",
    ).getPermissionMode();
  }

  setPermissionMode(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["configuration"]>["setPermissionMode"]
    >[0],
  ) {
    return this.requireCapability(
      "configuration",
      "Configuration",
    ).setPermissionMode(input);
  }

  /**
   * The memory switches are optional on the capability, so a host that
   * predates the surface must produce one clear failure here rather than a
   * `TypeError` from calling `undefined`. Absence means "this host cannot
   * answer" — it is deliberately not reported as a boolean value, because
   * `false` would read as "the user turned memory off".
   */
  getMemorySettings(): Promise<{ enabled: boolean; proactive: boolean }> {
    const configuration = this.requireCapability("configuration", "Configuration");
    if (!configuration.getMemorySettings)
      throw new Error("Runtime host does not expose memory settings");
    return configuration.getMemorySettings();
  }

  setMemorySettings(
    input: Parameters<
      NonNullable<
        NonNullable<LocalRuntimeApplication["configuration"]>["setMemorySettings"]
      >
    >[0],
  ): Promise<{ enabled: boolean; proactive: boolean }> {
    const configuration = this.requireCapability("configuration", "Configuration");
    if (!configuration.setMemorySettings)
      throw new Error("Runtime host does not expose memory settings");
    return configuration.setMemorySettings(input);
  }

  /**
   * The PTC switch is optional on the capability for the same reason the memory
   * pair is: a host that predates the surface has to fail closed with one clear
   * message rather than crash on an absent method.
   */
  getPtcSwitch(): Promise<{
    mode: "ptc" | "native";
    source: "user" | "build" | "remote-webui";
    explicit?: boolean;
    remote?: string;
  }> {
    const configuration = this.requireCapability("configuration", "Configuration");
    if (!configuration.getPtcSwitch)
      throw new Error("Runtime host does not expose the PTC switch");
    return configuration.getPtcSwitch();
  }

  setPtcSwitch(
    input: Parameters<
      NonNullable<
        NonNullable<LocalRuntimeApplication["configuration"]>["setPtcSwitch"]
      >
    >[0],
  ): Promise<{
    mode: "ptc" | "native";
    source: "user" | "build" | "remote-webui";
    explicit?: boolean;
    remote?: string;
  }> {
    const configuration = this.requireCapability("configuration", "Configuration");
    if (!configuration.setPtcSwitch)
      throw new Error("Runtime host does not expose the PTC switch");
    return configuration.setPtcSwitch(input);
  }

  /**
   * The browser authorization switches, optional on the capability for the same
   * reason the memory pair is: a host that predates the surface has to fail
   * closed with one clear message rather than crash on an absent method.
   */
  getBrowserAuthorization(): Promise<{
    isolatedChromium: boolean;
    edge: boolean;
    chrome: boolean;
    fullCdp: boolean;
  }> {
    const configuration = this.requireCapability("configuration", "Configuration");
    if (!configuration.getBrowserAuthorization)
      throw new Error("Runtime host does not expose browser authorization");
    return configuration.getBrowserAuthorization();
  }

  setBrowserAuthorization(
    input: Parameters<
      NonNullable<
        NonNullable<LocalRuntimeApplication["configuration"]>["setBrowserAuthorization"]
      >
    >[0],
  ): Promise<{
    isolatedChromium: boolean;
    edge: boolean;
    chrome: boolean;
    fullCdp: boolean;
  }> {
    const configuration = this.requireCapability("configuration", "Configuration");
    if (!configuration.setBrowserAuthorization)
      throw new Error("Runtime host does not expose browser authorization");
    return configuration.setBrowserAuthorization(input);
  }

  listModels(
    input?: Parameters<
      NonNullable<LocalRuntimeApplication["models"]>["list"]
    >[0],
  ) {
    return this.requireCapability("models", "Model").list(input);
  }

  /** Undefined when this host cannot read the next-message suggestion switch. */
  getPromptSuggestionEnabled(): Promise<boolean> | undefined {
    return this.options.application.configuration?.getPromptSuggestionEnabled?.();
  }

  /** Undefined when this host cannot persist the next-message suggestion switch. */
  setPromptSuggestionEnabled(enabled: boolean): Promise<boolean> | undefined {
    return this.options.application.configuration?.setPromptSuggestionEnabled?.({ enabled });
  }

  /** Undefined when this host cannot read the Mini App suggestion switch. */
  getMiniAppSuggestionEnabled(): Promise<boolean> | undefined {
    return this.options.application.configuration?.getMiniAppSuggestionEnabled?.();
  }

  /** Undefined when this host cannot persist the Mini App suggestion switch. */
  setMiniAppSuggestionEnabled(enabled: boolean): Promise<boolean> | undefined {
    return this.options.application.configuration?.setMiniAppSuggestionEnabled?.({ enabled });
  }

  /** Undefined when this host cannot read the PTC switch. */
  getPtcEnabled(): Promise<boolean> | undefined {
    return this.options.application.configuration?.getPtcEnabled?.();
  }

  /** Undefined when this host cannot persist the PTC switch. */
  setPtcEnabled(enabled: boolean): Promise<boolean> | undefined {
    return this.options.application.configuration?.setPtcEnabled?.({ enabled });
  }


  selectModel(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["models"]>["select"]
    >[0],
  ) {
    return this.requireCapability("models", "Model").select(input);
  }

  getAdvisor(input?: Parameters<NonNullable<LocalRuntimeApplication["models"]>["getAdvisor"]>[0]) {
    return this.requireCapability("models", "Model").getAdvisor(input);
  }

  selectAdvisor(
    input: Parameters<NonNullable<LocalRuntimeApplication["models"]>["selectAdvisor"]>[0],
  ) {
    return this.requireCapability("models", "Model").selectAdvisor(input);
  }

  /** Resolves false when the host has no model-favorite store. */
  async setModelFavorite(
    input: Parameters<
      NonNullable<
        NonNullable<LocalRuntimeApplication["models"]>["setFavorite"]
      >
    >[0],
  ): Promise<boolean> {
    const models = this.requireCapability("models", "Model");
    if (!models.setFavorite) return false;
    return models.setFavorite(input);
  }

  listUserModelProviders() {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).listUser();
  }

  listProviderPresets() {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).listProviderPresets();
  }

  getCodexOAuthStatus() {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).getCodexOAuthStatus();
  }

  startCodexOAuthLogin(
    options?: Parameters<
      NonNullable<
        LocalRuntimeApplication["modelProviders"]
      >["startCodexOAuthLogin"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).startCodexOAuthLogin(options);
  }
  cancelCodexOAuthLogin(loginId: string) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).cancelCodexOAuthLogin(loginId);
  }

  getMiniMaxApiKeyStatus() {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).getMiniMaxApiKeyStatus();
  }

  getMiniMaxModelSource() {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).getMiniMaxModelSource();
  }

  setMiniMaxModelSource(
    input: Parameters<
      NonNullable<
        LocalRuntimeApplication["modelProviders"]
      >["setMiniMaxModelSource"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).setMiniMaxModelSource(input);
  }

  upsertMiniMaxApiKey(
    input: Parameters<
      NonNullable<
        LocalRuntimeApplication["modelProviders"]
      >["upsertMiniMaxApiKey"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).upsertMiniMaxApiKey(input);
  }

  createUserModelProvider(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["modelProviders"]>["create"]
    >[0],
  ) {
    return this.requireCapability("modelProviders", "Model Provider").create(
      input,
    );
  }

  discoverUserModelsCandidate(
    input: Parameters<
      NonNullable<
        LocalRuntimeApplication["modelProviders"]
      >["discoverCandidate"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).discoverCandidate(input);
  }

  saveUserModelProviderCandidate(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["modelProviders"]>["saveCandidate"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).saveCandidate(input);
  }

  updateUserModelProvider(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["modelProviders"]>["update"]
    >[0],
  ) {
    return this.requireCapability("modelProviders", "Model Provider").update(
      input,
    );
  }

  deleteUserModelProvider(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["modelProviders"]>["delete"]
    >[0],
  ) {
    return this.requireCapability("modelProviders", "Model Provider").delete(
      input,
    );
  }

  testUserModelProvider(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["modelProviders"]>["testProvider"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).testProvider(input);
  }

  testUserModelCandidate(
    input: Parameters<
      NonNullable<
        LocalRuntimeApplication["modelProviders"]
      >["testUserModelCandidate"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).testUserModelCandidate(input);
  }

  revealModelProviderApiKey(
    input: Parameters<
      NonNullable<
        LocalRuntimeApplication["modelProviders"]
      >["revealModelProviderApiKey"]
    >[0],
  ) {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).revealModelProviderApiKey(input);
  }

  refreshModels() {
    return this.requireCapability(
      "modelProviders",
      "Model Provider",
    ).refreshModels();
  }

  testUserModel(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["modelProviders"]>["testModel"]
    >[0],
  ) {
    return this.requireCapability("modelProviders", "Model Provider").testModel(
      input,
    );
  }

  listSkills(
    input: Parameters<LocalRuntimeApplication["skills"]["listSkills"]>[0],
  ) {
    return this.options.application.skills.listSkills(input);
  }

  listRuntimeSkills(
    input: Parameters<
      LocalRuntimeApplication["skills"]["listRuntimeSkills"]
    >[0],
  ) {
    return this.options.application.skills.listRuntimeSkills(input);
  }


  getSessionActivity(
    req: GetSessionActivityReq,
    ctx: ProcessLocalContext = {},
  ): Promise<GetSessionActivityResp> {
    const activity = this.options.sessionActivity;
    if (!activity) throw new Error("Runtime does not expose Session Activity.");
    return activity.getSessionActivity(ctx, req);
  }

  listBackgroundTasks(
    input: Parameters<
      NonNullable<LocalRuntimeApplication["backgroundTasks"]>["list"]
    >[0],
  ): ReturnType<
    NonNullable<LocalRuntimeApplication["backgroundTasks"]>["list"]
  > {
    return this.requireCapability("backgroundTasks", "Background Task").list(
      input,
    );
  }

  async listMcpServers(input: { keyword?: string; sessionId?: string }) {
    const mcp = this.requireCapability("mcp", "MCP");
    const context = input.sessionId
      ? await this.projectMcpContext(input.sessionId)
      : undefined;
    return mcp.listMcpCapabilities
      ? mcp.listMcpCapabilities({ keyword: input.keyword, context })
      : mcp.listLocalMcpServers(input);
  }

  /**
   * The six scheduled-task members.
   *
   * Each one forwards to the v2 Cron service and does nothing else: the service already owns
   * definition storage, the scheduler arming and the run queue, and a second layer of decisions
   * here would be a second authority over them. A host composed without a Scheduler has no Cron
   * service, and every member then fails with the same sentence rather than acting on an
   * undefined.
   */
  listCronTasks(query: ListCronDefinitionsQuery = {}): CronPage<CronDefinitionView> {
    return this.requireCron().listDefinitions(query);
  }

  createCronTask(command: CreateCronDefinitionCommand): Promise<CronDefinitionView> {
    return this.requireCron().createDefinition(command);
  }

  updateCronTask(command: UpdateCronDefinitionCommand): Promise<CronDefinitionView> {
    return this.requireCron().updateDefinition(command);
  }

  async deleteCronTask(command: DeleteCronDefinitionCommand): Promise<void> {
    await this.requireCron().deleteDefinition(command);
  }

  runCronTaskNow(cronId: string): Promise<CronRunView> {
    return this.requireCron().triggerManualRun(cronId);
  }

  listCronTaskRuns(query: ListCronRunsQuery): CronPage<CronRunView> {
    return this.requireCron().listRuns(query);
  }

  private requireCron(): CronService {
    const cron = this.options.cron;
    if (!cron) throw new Error("Runtime does not expose the Cron service.");
    return cron;
  }

  /** Ensures Bunny exists and returns its (hidden) root Session identity. */
  async getBunnyRoot(): Promise<{ agentName: string; mainSessionId: string }> {
    const { bunny } = await this.requireBunny().ensure();
    return { agentName: bunny.agentName, mainSessionId: bunny.mainSessionId };
  }

  getBunnyViewState(): CliBunnyViewState | undefined {
    return this.requireBunny().viewState();
  }

  reportBunnyViewState(input: { panelOpen: boolean; spaceId?: string }): void {
    this.requireBunny().reportViewState(
      input.panelOpen && input.spaceId
        ? { panelOpen: true, spaceId: input.spaceId }
        : { panelOpen: false },
    );
  }

  async listBunnySpaces(): Promise<CliBunnySpace[]> {
    const worklines = this.options.worklines;
    if (!worklines) throw new Error("Runtime does not expose Bunny spaces.");
    return (await worklines.list()).map(({ id, name }) => ({ id, name }));
  }

  async listBunnyOpenAssignments(agentName: string, limit = 20): Promise<CliBunnyAssignment[]> {
    const assignments = this.options.assignments;
    if (!assignments) throw new Error("Runtime does not expose Bunny assignments.");
    return (await assignments.list(agentName, limit))
      .filter((status) => !status.assignment?.completion)
      .map((status) => ({
        sessionId: status.session.sessionId,
        title: status.session.title?.trim() || status.session.sessionId,
        state: status.state,
        ...(status.worklineId ? { spaceId: status.worklineId } : {}),
      }));
  }

  async getDispatchedTaskAssigner(sessionId: string): Promise<string | undefined> {
    const assignments = this.options.assignments;
    if (!assignments) return undefined;
    return assignments.assignerSessionOf(sessionId);
  }

  async listDispatchedTaskSessions(
    assignerSessionIds: readonly string[],
    limit?: number,
  ): Promise<CliDispatchedTaskSession[]> {
    const assignments = this.options.assignments;
    if (!assignments) throw new Error("Runtime does not expose Bunny assignments.");
    return (await assignments.listDispatched(assignerSessionIds, limit)).map(
      ({ sessionId, assignerSessionId, session, completionState }) => ({
        sessionId,
        assignerSessionId,
        ...(completionState ? { assignmentCompletionState: completionState } : {}),
        agentName: session.agentName,
        ...(session.title ? { title: session.title } : {}),
        sessionType: session.sessionType,
        ...(session.sessionKind ? { sessionKind: session.sessionKind } : {}),
        ...(session.purpose ? { purpose: session.purpose } : {}),
        ...(session.archived === undefined ? {} : { archived: session.archived }),
        ...(session.workspaceDir ? { workspaceDir: session.workspaceDir } : {}),
        createdAtMs: session.createdAtMs,
        updatedAtMs: session.updatedAtMs,
        status: session.status,
        ...(session.errorMessage ? { errorMessage: session.errorMessage } : {}),
      }),
    );
  }

  async listArtifacts(query: CliArtifactQuery = {}): Promise<CliArtifactPage> {
    const catalog = this.options.sessionSystem?.artifactCatalog;
    if (!catalog) throw new Error("Runtime does not expose the artifact catalog.");
    return catalog.list(query);
  }

  getAdvisorEnabled(): Promise<boolean> | undefined {
    return this.options.application.configuration?.getAdvisorEnabled?.();
  }

  setAdvisorEnabled(enabled: boolean): Promise<boolean> | undefined {
    return this.options.application.configuration?.setAdvisorEnabled?.({ enabled });
  }

  private requireBunny(): CliBunnyPort {
    const bunny = this.options.bunny;
    if (!bunny) throw new Error("Runtime does not expose Bunny.");
    return bunny;
  }

  private requireQuestionnaires(): NonNullable<
    LocalRuntimeApplication["questionnaires"]
  > {
    const questionnaires = this.options.application.questionnaires;
    if (!questionnaires)
      throw new Error("Runtime does not expose Questionnaire Application.");
    return questionnaires;
  }

  private requirePermissions(): NonNullable<
    LocalRuntimeApplication["permissions"]
  > {
    const permissions = this.options.application.permissions;
    if (!permissions)
      throw new Error("Runtime does not expose Permission Application.");
    return permissions;
  }

  private requireCapability<Key extends keyof LocalRuntimeApplication>(
    key: Key,
    label: string,
  ): NonNullable<LocalRuntimeApplication[Key]> {
    const capability = this.options.application[key];
    if (!capability)
      throw new Error(`Runtime does not expose ${label} Application.`);
    return capability as NonNullable<LocalRuntimeApplication[Key]>;
  }
}

function toPermissionDecision(
  reply: ReplyPermissionReq["reply"],
): "allowAlways" | "allowOnce" | "deny" {
  switch (reply) {
    case PermissionReply.AllowOnce:
      return "allowOnce";
    case PermissionReply.AllowAlways:
      return "allowAlways";
    case PermissionReply.Deny:
      return "deny";
    default:
      throw new Error(`Unsupported permission reply: ${String(reply)}`);
  }
}

type QuestionnaireApplicationRequest = NonNullable<
  Awaited<
    ReturnType<
      NonNullable<LocalRuntimeApplication["questionnaires"]>["getPending"]
    >
  >
>;

type QuestionnaireRequestView = NonNullable<
  GetPendingQuestionnaireResp["request"]
>;

function toQuestionnaireRequestView(
  request: QuestionnaireApplicationRequest,
): QuestionnaireRequestView {
  return {
    schemaVersion: request.schemaVersion,
    id: request.id,
    ...(request.title ? { title: request.title } : {}),
    ...(request.tool
      ? {
          tool: {
            messageId: request.tool.message_id,
            callId: request.tool.call_id,
          },
        }
      : {}),
    ...(request.requester ? { requester: { ...request.requester } } : {}),
    presentation: { ...request.presentation },
    steps: request.steps.map(toQuestionnaireStepView),
    ...(request.expiresAt !== undefined
      ? { expiresAt: request.expiresAt }
      : {}),
    ...(request.purpose === "goal"
      ? { purpose: QuestionnairePurpose.Goal }
      : {}),
    ...(request.status
      ? { status: toQuestionnaireStatus(request.status) }
      : {}),
    ...(request.createdAt !== undefined
      ? { createdAt: request.createdAt }
      : {}),
    mode: request.mode ?? "questionnaire",
    ...(request.modePayload
      ? { modePayload: toQuestionnaireModePayloadView(request.modePayload) }
      : {}),
  };
}

function toQuestionnaireStepView(
  step: QuestionnaireApplicationRequest["steps"][number],
): QuestionnaireRequestView["steps"][number] {
  return {
    ...step,
    selectionMode:
      step.selectionMode === "multiple"
        ? QuestionnaireSelectionMode.Multiple
        : QuestionnaireSelectionMode.Single,
    options: step.options.map((option) => ({
      ...option,
      ...(option.image ? { image: { ...option.image } } : {}),
    })),
    ...(step.image ? { image: { ...step.image } } : {}),
  };
}

function toQuestionnaireModePayloadView(
  modePayload: NonNullable<QuestionnaireApplicationRequest["modePayload"]>,
): NonNullable<QuestionnaireRequestView["modePayload"]> {
  return {
    ...modePayload,
    ...(modePayload.planReview
      ? { planReview: { ...modePayload.planReview } }
      : {}),
  };
}

function toQuestionnaireStatus(
  status: "pending" | "answered" | "expired" | "superseded" | "dismissed",
): (typeof QuestionnaireStatus)[keyof typeof QuestionnaireStatus] {
  switch (status) {
    case "pending":
      return QuestionnaireStatus.Pending;
    case "answered":
      return QuestionnaireStatus.Answered;
    case "expired":
      return QuestionnaireStatus.Expired;
    case "superseded":
      return QuestionnaireStatus.Superseded;
    case "dismissed":
      return QuestionnaireStatus.Dismissed;
  }
}

/**
 * Keep the existing agent slots while filling every other slot with the
 * caller's session/project order. Older clients submit only those two types,
 * so the full-roster contract cannot replace the agent order they never saw.
 */
function mergePinnedOrderPreservingAgentSlots(
  current: readonly { readonly itemType: number; readonly id: string }[],
  requested: readonly PinnedItemRef[],
): PinnedItemRef[] {
  const merged: PinnedItemRef[] = [];
  let requestedIndex = 0;
  let filled = false;
  for (const entry of current) {
    if (entry.itemType === 2) {
      merged.push({ itemType: 2, id: entry.id });
    } else if (!filled) {
      const replacement = requested[requestedIndex];
      if (replacement) {
        merged.push(replacement);
        requestedIndex += 1;
      } else {
        filled = true;
      }
    }
  }
  while (requestedIndex < requested.length) {
    const replacement = requested[requestedIndex];
    if (replacement) merged.push(replacement);
    requestedIndex += 1;
  }
  return merged;
}
