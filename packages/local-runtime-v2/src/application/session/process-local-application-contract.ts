import type {
  MiniAppLaunchpadResponse,
  MiniAppSuggestionReviewResponse,
} from '@mavis/shared/miniapp-launchpad';

import type {
  GlobalEvent,
  GlobalThreadGoal,
} from "@mavis/shared/global-events";
import type { ThreadGoalAttachment, ThreadGoalPatchInput } from "@mavis/goal";
import type {
  AskQuestionnaireReplyAnswer,
  AskQuestionnaireRequest,
} from "@mavis/shared/questionnaire";
import type { LocalSkillService } from "@mavis/local-runtime";
import type { MiniAppToolApprovalPending } from "../../service/miniapp/tool-approvals.js";
import type { MiniAppToolAnswer } from "../../service/miniapp/tool-sessions.js";
import type { LocalMcpPublicFacade, McpAuthFacade } from "../../service/mcp/index.js";
import type { AdvisorSelectionView, SelectAdvisorInput } from "./model-provider-contracts.js";
import type {
  ConnectorAppInfo,
  ConnectorAppStatus,
  ConnectorConnectOutcome,
  ConnectorDisconnectOutcome,
  ConnectorToolInfo,
  ListEnabledPluginsInput as ListEnabledPluginsReq,
  ListEnabledPluginsResult as ListEnabledPluginsResp,
  ListInstalledPluginsInput as ListInstalledPluginsReq,
  ListInstalledPluginsResult as ListInstalledPluginsResp,
  GetMarketplacePluginInput as GetMarketplacePluginReq,
  GetMarketplacePluginResult as GetMarketplacePluginResp,
  ListMarketplacePluginsInput as ListMarketplacePluginsReq,
  ListMarketplacePluginsResult as ListMarketplacePluginsResp,
  PreviewGithubPluginInput as PreviewGithubPluginReq,
  PreviewGithubPluginResult as PreviewGithubPluginResp,
  ImportGithubPluginInput as ImportGithubPluginReq,
  ImportGithubPluginResult as ImportGithubPluginResp,
  ListRuntimeSkillsInput as ListRuntimeSkillsReq,
  ListRuntimeSkillsResult as ListRuntimeSkillsResp,
  MutatePluginInput as MutatePluginReq,
  MutatePluginResult as MutatePluginResp,
  AddPluginMarketplaceInput as AddPluginMarketplaceReq,
  AddPluginMarketplaceResult as AddPluginMarketplaceResp,
  ListPluginMarketplacesInput as ListPluginMarketplacesReq,
  ListPluginMarketplacesResult as ListPluginMarketplacesResp,
  RefreshPluginMarketplacesInput as RefreshPluginMarketplacesReq,
  RefreshPluginMarketplacesResult as RefreshPluginMarketplacesResp,
  SetPluginMarketplaceAutoUpdateInput as SetPluginMarketplaceAutoUpdateReq,
  SetPluginMarketplaceAutoUpdateResult as SetPluginMarketplaceAutoUpdateResp,
  RemovePluginMarketplaceInput as RemovePluginMarketplaceReq,
  RemovePluginMarketplaceResult as RemovePluginMarketplaceResp,
} from "@mavis/protocol/local";
import type {
  MiniAppSurfaceSummary,
  MiniAppVisibleSurface,
} from "@mavis/shared/miniapp-surface";
import type {
  MiniAppAgentAgents,
  MiniAppAgentModels,
  MiniAppAgentModelSelection,
  MiniAppAgentPermissionDecision,
  MiniAppAgentObserveEvent,
  MiniAppAgentRunEvent,
  MiniAppAgentRunResult,
  MiniAppAgentSessionContext,
  MiniAppAgentSessions,
} from "../../service/miniapp/index.js";
import type { SessionReportManifest } from "../../service/session-system/index.js";
import type { WorkspaceReviewFileContent, WorkspaceReviewFileDiff, WorkspaceReviewSearchResult, WorkspaceReviewSummary } from "../../service/workspace/contracts.js";
import type {
  ByokProviderPresetView,
  CodexOAuthStartResult,
  CodexOAuthLoginOptions,
  CodexOAuthStatus,
  UserModelInputView,
  UserModelProviderCandidateView,
} from "../../service/model-system/index.js";

/** Trusted tab identity the Host resolved for a Mini App Agent call; never page-supplied. */
export interface ProcessLocalMiniAppAgentCaller {
  readonly pluginId: string;
  readonly runId: string;
  readonly hostSessionId?: string;
}
export type {
  McpAuthStartResult,
  McpAuthState,
  McpAuthStateView,
  McpAuthTarget,
  McpAuthTestResult,
} from "../../service/mcp/index.js";

export type {
  LocalRuntimeBackgroundTaskQuery,
  LocalRuntimeBackgroundTaskStatus,
  LocalRuntimeBackgroundTaskView,
};

export type ProcessLocalModelInput = Omit<UserModelInputView, "modalities"> & {
  modalities?: { input?: readonly string[]; output?: readonly string[] };
};

export interface ProcessLocalMiniAppLaunch {
  readonly miniApp: MiniAppSurfaceSummary;
  /** Main-process-only launch coordinates. Never forward this object to a renderer. */
  readonly launch: {
    readonly origin: string;
    readonly surfacePath: string;
    readonly runId: string;
    /**
     * The credential the Mini App's own guard demands. Server-only, like the rest of this object: the
     * proxy injects it, and no renderer and no published view ever carries it.
     */
    readonly credential: string;
  };
}

/** Host-owned presentation capability used by the Agent MiniApp control tool. */
export interface MiniAppPresenter {
  open(input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly path?: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
  /** Closes every managed native surface for one plugin after its runtime has stopped. */
  close(input: { readonly pluginId: string }): Promise<void>;
}

type LocalRuntimeBackgroundTaskStatus =
  | "queued"
  | "running"
  | "stopping"
  | "succeeded"
  | "failed"
  | "canceled"
  | "lost";

interface LocalRuntimeBackgroundTaskView {
  readonly taskId: string;
  readonly kind: "bash" | "subagent" | "workflow" | "custom";
  readonly status: LocalRuntimeBackgroundTaskStatus;
  readonly ownerSessionId: string;
  readonly description?: string;
  /** Persisted execution metadata, including the full Bash command when available. */
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly deliveredAt?: number;
  readonly lastError?: { readonly message: string };
  /**
   * Terminal Tasks only: whether the root conversation still owes this Task's notification.
   * Absent when the Runtime cannot read it; readers then treat the notification as settled.
   */
  readonly notification?: LocalRuntimeBackgroundTaskNotification;
}

/**
 * `pending`: terminal, and no Turn has taken the notification yet. `settled`: it was steered into
 * a running Turn or admitted as a new one (`turnId`), the result was read, or the user stopped
 * the Task. Settlement does not wait for the receiving Turn to finish.
 */
interface LocalRuntimeBackgroundTaskNotification {
  readonly state: 'pending' | 'settled';
  readonly turnId?: string;
}

interface LocalRuntimeBackgroundTaskQuery {
  readonly ownerSessionId: string;
  readonly statuses?: readonly LocalRuntimeBackgroundTaskStatus[];
  readonly kinds?: readonly LocalRuntimeBackgroundTaskView["kind"][];
  readonly undeliveredOnly?: boolean;
  readonly excludeDeliveryDeferred?: boolean;
  readonly limit?: number;
  /**
   * Read each terminal Task's root notification receipt and project `notification`. Off by
   * default: only machine-status consumers need it, and other callers skip the ledger read.
   */
  readonly includeNotification?: boolean;
}

/**
 * One stored permission rule, as the Host's store holds it.
 *
 * Spelled structurally here rather than imported from `@mavis/permission`: the
 * application contract is a boundary, and a rule a Mini App page is judged by is the
 * store's own record.
 */
export interface LocalPermissionRule {
  readonly source: "global" | "agent" | "session";
  readonly ruleBehavior: "allow" | "deny" | "ask";
  readonly ruleValue: {
    readonly toolName: string;
    readonly ruleContent?: string;
  };
}

/** Internal peripheral Application surface consumed by process-local delivery. */
export interface LocalRuntimeApplication {
  readonly events: {
    watch(signal?: AbortSignal): AsyncGenerator<GlobalEvent>;
  };
  readonly usage?: {
    watchCommits(signal?: AbortSignal): AsyncGenerator<string>;
  };
  readonly skills: Pick<
    LocalSkillService,
    | "listSkills"
    | "setSkillEnabled"
    | "deleteSkill"
    | "createSkill"
    | "getSkill"
    | "listSkillHub"
    | "installSkill"
    | "listSkillFiles"
    | "readSkillFile"
  > & {
    listRuntimeSkills(
      req: ListRuntimeSkillsReq,
    ): Promise<ListRuntimeSkillsResp>;
  };
  readonly plugins: {
    refresh(): Promise<void>;
    listMarketplacePlugins(
      req: ListMarketplacePluginsReq,
    ): Promise<ListMarketplacePluginsResp>;
    /**
     * One catalogue entry's detail, read from the source the request names.
     *
     * An official entry is read from the cloud, a local one from its package,
     * and both answer the same DTO — the detail does not change shape with the
     * source, only with what that source knows.
     */
    getMarketplacePlugin(
      req: GetMarketplacePluginReq,
    ): Promise<GetMarketplacePluginResp>;
    listInstalledPlugins(
      req: ListInstalledPluginsReq,
    ): Promise<ListInstalledPluginsResp>;
    previewGithubPlugin(req: PreviewGithubPluginReq): Promise<PreviewGithubPluginResp>;
    importGithubPlugin(req: ImportGithubPluginReq): Promise<ImportGithubPluginResp>;
    installPlugin(req: MutatePluginReq): Promise<MutatePluginResp>;
    uninstallPlugin(req: MutatePluginReq): Promise<MutatePluginResp>;
    enablePlugin(req: MutatePluginReq): Promise<MutatePluginResp>;
    disablePlugin(req: MutatePluginReq): Promise<MutatePluginResp>;
    /**
     * The Connector applications the management page reads.
     *
     * A read-only surface of its own: connected applications, one provider's
     * detail and status, and the tools it exposes. Starting or ending a
     * connection is not here — it needs the OAuth completion parameters the
     * cloud has not accepted yet, so it is a later lane.
     */
    listConnectedConnectorApps(input?: {
      readonly keyword?: string;
    }): Promise<readonly ConnectorAppInfo[]>;
    getConnectorApp(provider: string): Promise<ConnectorAppInfo>;
    getConnectorAppStatus(provider: string): Promise<ConnectorAppStatus>;
    listConnectorAppTools(
      provider: string,
      input?: { readonly includeDisabled?: boolean },
    ): Promise<readonly ConnectorToolInfo[]>;
    connectConnectorApp(input: {
      readonly provider: string;
      readonly origin: 'management' | 'plugin';
      readonly appDisplayName: string;
      readonly pluginName?: string;
      readonly pluginDisplayName?: string;
      readonly clientRequestId: string;
    }): Promise<ConnectorConnectOutcome>;
    connectConnectorAppWithCredentials(input: {
      readonly provider: string;
      readonly clientRequestId: string;
      readonly credentials: readonly { readonly name: string; readonly value: string }[];
      readonly connector?: ConnectorAppInfo;
    }): Promise<ConnectorConnectOutcome>;
    disconnectConnectorApp(provider: string): Promise<ConnectorDisconnectOutcome>;
    updatePlugin(req: MutatePluginReq): Promise<MutatePluginResp>;
    dismissPluginRecommendation(
      pluginName: string,
    ): Promise<{ readonly dismissed: readonly string[] }>;
    getPluginRecommendationSettings(): {
      readonly enabled: boolean;
      readonly dismissedPlugins: readonly string[];
    };
    setPluginRecommendationSettings(input: {
      readonly enabled?: boolean;
      readonly resetDismissed?: boolean;
    }): Promise<{
      readonly enabled: boolean;
      readonly dismissedPlugins: readonly string[];
    }>;
    submitPluginFeedback(input: { readonly pluginName: string; readonly description: string; readonly contact: string; readonly attachments?: readonly unknown[] }): Promise<{ readonly submitted: true }>;
    submitPluginWish(input: { readonly description: string }): Promise<{
      readonly ticketId: string;
      readonly status?: string;
      readonly createdAt?: string;
    }>;
    listEnabledPlugins(req: ListEnabledPluginsReq): Promise<ListEnabledPluginsResp>;
    listPluginMarketplaces(
      req: ListPluginMarketplacesReq,
    ): Promise<ListPluginMarketplacesResp>;
    addPluginMarketplace(
      req: AddPluginMarketplaceReq,
    ): Promise<AddPluginMarketplaceResp>;
    refreshPluginMarketplaces(
      req: RefreshPluginMarketplacesReq,
    ): Promise<RefreshPluginMarketplacesResp>;
    setPluginMarketplaceAutoUpdate(
      req: SetPluginMarketplaceAutoUpdateReq,
    ): Promise<SetPluginMarketplaceAutoUpdateResp>;
    removePluginMarketplace(
      req: RemovePluginMarketplaceReq,
    ): Promise<RemovePluginMarketplaceResp>;
  };
  readonly miniApps?: {
    list(): Promise<{ readonly miniApps: readonly MiniAppSurfaceSummary[] }>;
    /**
     * Full snapshot of the Mini App tabs the WebUI's clients report as visible
     * or hidden. The runtime protects visible backends from being slept.
     */
    reportSurfaces(input: {
      readonly tabs: readonly MiniAppVisibleSurface[];
    }): void;
    /**
     * The same rows, including a package that is installed but disabled.
     *
     * `list` answers what the runtime can start; this answers what is installed,
     * with `enabled` on each row, so a management surface can offer to turn a
     * disabled Mini App back on. Kept apart rather than folded into `list` so no
     * existing consumer starts seeing packages it cannot start.
     */
    listInstalled(): Promise<{ readonly miniApps: readonly MiniAppSurfaceSummary[] }>;
    /** One package's declared Mini App permissions with their stored switches. */
    listPermissions(
      pluginId: string,
    ): Promise<{
      readonly pluginId: string;
      readonly source: 'local' | 'official';
      readonly items: readonly { readonly id: string; readonly enabled: boolean }[];
    }>;
    /** Stores one switch; an undeclared id is refused. */
    setPermission(input: {
      readonly pluginId: string;
      readonly permission: string;
      readonly enabled: boolean;
    }): Promise<{
      readonly pluginId: string;
      readonly source: 'local' | 'official';
      readonly items: readonly { readonly id: string; readonly enabled: boolean }[];
    }>;
    /**
     * Watches one package's permission list.
     *
     * Emits the list as it stands when the watch starts, then once for every
     * stored switch that actually changes. The callback shape is the same
     * list `listPermissions` answers, so a watcher never has to merge a delta
     * onto a stale copy.
     */
    watchPermissions(
      pluginId: string,
      onChange: (list: {
        readonly pluginId: string;
        readonly source: 'local' | 'official';
        readonly items: readonly { readonly id: string; readonly enabled: boolean }[];
      }) => void,
      onFailure?: (error: Error) => void,
    ): () => void;
    /**
     * One request from a framed page's tool channel.
     *
     * `pluginId` and `processGeneration` are the Host's, resolved from the view that
     * sent the request; the page names a method and, where the method needs one, a tool.
     * The answer is the channel's own shape: a listing with its rules, the state of the
     * tools a request asked about, or one call's result.
     */
    callTool(input: {
      readonly pluginId: string;
      readonly processGeneration?: string;
      readonly method: 'list' | 'request' | 'call';
      readonly name?: string;
      readonly names?: readonly string[];
      readonly arguments?: unknown;
      readonly signal?: AbortSignal;
    }): Promise<MiniAppToolAnswer>;
    /**
     * The tool prompts waiting for a person, pushed as the list changes.
     *
     * The first callback is the list as it stands, so a client that connects late renders
     * what an earlier one already has; the returned function stops the subscription.
     */
    watchToolApprovals(
      onPending: (pending: readonly MiniAppToolApprovalPending[]) => void,
    ): () => void;
    /**
     * Settles one prompt.
     *
     * `pluginId` is checked against the prompt: a client that can frame one Mini App must
     * not answer another's question. An id that is gone, or a package that does not match,
     * is `NOT_FOUND` rather than a silent no-op.
     */
    replyToolApproval(input: {
      readonly pluginId: string;
      readonly requestId: string;
      readonly decision: 'allow' | 'deny' | 'allowAlways';
      readonly names?: readonly string[];
    }): Promise<{ readonly success: true }>;
    open(input: {
      readonly pluginId: string;
      readonly signal?: AbortSignal;
    }): Promise<ProcessLocalMiniAppLaunch>;
    /** Restart one Mini App in place; a stopped app starts, a running one is replaced. */
    restart(input: {
      readonly pluginId: string;
      readonly signal?: AbortSignal;
    }): Promise<void>;
    /**
     * Apply the newest available package to an accepted Mini App.
     *
     * Refused with the runtime's own code when there is no pending update, so a
     * caller can tell "updated" from "already current".
     */
    update(input: {
      readonly pluginId: string;
      readonly signal?: AbortSignal;
    }): Promise<void>;
    stop(input: {
      readonly pluginId: string;
      readonly signal?: AbortSignal;
    }): Promise<void>;
    /**
     * Transcribe one PCM utterance for a framed Mini App.
     *
     * The page records 16 kHz PCM; the Host checks `device:microphone`, enforces
     * the size ceiling and talks to the cloud proxy. Partial text reaches the
     * callback; the promise settles with the final transcript.
     */
    transcribeSpeech(input: {
      readonly pluginId: string;
      readonly pcm: Uint8Array;
      readonly signal?: AbortSignal;
      readonly onPartial?: (text: string) => void;
    }): Promise<string>;
  };
  /**
   * The Launchpad's creation records.
   *
   * Optional: a host that composes no Launchpad has no records to list, and the
   * WebUI operation refuses rather than answering an empty history.
   */
  readonly miniAppLaunchpad?: {
    list(): Promise<MiniAppLaunchpadResponse>;
    get(input: {
      readonly creationId?: string;
      readonly sessionId?: string;
    }): Promise<MiniAppLaunchpadResponse>;
    start(input: {
      readonly requestId: string;
      readonly requirements: string;
      readonly workspaceDir?: string;
      readonly sourceSessionId?: string;
      readonly sourceSummary?: string;
      readonly recommendationId?: string;
    }): Promise<MiniAppLaunchpadResponse>;
    stop(creationId: string): Promise<MiniAppLaunchpadResponse>;
    remove(creationId: string): Promise<MiniAppLaunchpadResponse>;
    suggestIdeas(language: 'zh' | 'en'): Promise<MiniAppLaunchpadResponse>;
    maintain(input: {
      readonly pluginId: string;
      readonly recover: boolean;
    }): Promise<MiniAppLaunchpadResponse>;
    reviewSuggestion(input: {
      readonly requestId: string;
      readonly sessionId: string;
      readonly sourceMessageId: string;
      readonly prepareOnly?: boolean;
    }): Promise<MiniAppSuggestionReviewResponse>;
    dismissSuggestion(requestId: string): Promise<MiniAppLaunchpadResponse>;
    cancelSuggestion(requestId: string): Promise<MiniAppLaunchpadResponse>;
  };
  /**
   * Page-path entry for the Mini App Agent API. The Host resolves `caller` from the tab that sent
   * the request; the page payload never carries identity. `runId` is the launch `runId` (= process
   * generation) and must match a registered arena; `hostSessionId` is the chat session the tab is
   * bound to, when any.
   */
  readonly miniAppAgent?: {
    run(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly text: string;
      readonly sessionId?: string;
      /** Only with a new session: the agent it is created for. */
      readonly agent?: string;
      /** Switches the session to this model before the turn. */
      readonly model?: MiniAppAgentModelSelection;
      readonly signal?: AbortSignal;
      readonly onEvent?: (event: MiniAppAgentRunEvent) => void;
    }): Promise<MiniAppAgentRunResult>;
    models(input: { readonly caller: ProcessLocalMiniAppAgentCaller }): Promise<MiniAppAgentModels>;
    agents(input: { readonly caller: ProcessLocalMiniAppAgentCaller }): Promise<MiniAppAgentAgents>;
    sessions(input: { readonly caller: ProcessLocalMiniAppAgentCaller }): Promise<MiniAppAgentSessions>;
    session(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly sessionId?: string;
    }): Promise<MiniAppAgentSessionContext | undefined>;
    /** Creates a session bound like a first `run` would, without running a turn. */
    create(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly agent?: string;
    }): Promise<{ readonly sessionId: string }>;
    /**
     * Watch turns as they settle, for every conversation or one.
     *
     * Long-lived: the promise has no result, it settles when the watch ends. `requestId`
     * is the handle the page cancels with, so it must be unique across watches.
     */
    observe(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly requestId: string;
      readonly all?: boolean;
      readonly sessionId?: string;
      readonly signal?: AbortSignal;
      readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
    }): Promise<void>;
    /** Ends the watch this plugin opened under this id. */
    cancelObserve(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly requestId: string;
    }): boolean;
    reply(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly sessionId: string;
      readonly requestId: string;
      readonly decision: MiniAppAgentPermissionDecision;
    }): Promise<void>;
    answer(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly sessionId: string;
      readonly requestId: string;
      readonly answers: readonly AskQuestionnaireReplyAnswer[];
      /** Switches the session to this model before the continuation turn. */
      readonly model?: MiniAppAgentModelSelection;
      readonly signal?: AbortSignal;
      readonly onEvent?: (event: MiniAppAgentRunEvent) => void;
    }): Promise<MiniAppAgentRunResult>;
    /** Ownership + host check for showing a Mini App session in the host chat's side panel. */
    open(input: {
      readonly caller: ProcessLocalMiniAppAgentCaller;
      readonly sessionId: string;
    }): Promise<{ readonly sessionId: string; readonly hostSessionId: string }>;
    /** Host reports the side panel now shows / no longer shows a Mini App session (after its UI accepted). */
    panelOpened(input: {
      readonly sessionId: string;
      readonly hostSessionId: string;
    }): Promise<void>;
    panelClosed(input: {
      readonly sessionId: string;
      readonly hostSessionId: string;
    }): Promise<void>;
  };
  readonly goals?: {
    isEnabled(): boolean;
    get(sessionId: string): Promise<(GlobalThreadGoal & { readonly objectiveResources?: readonly ThreadGoalAttachment[] }) | undefined>;
    create(input: {
      sessionId: string;
      objective: string;
      tokenBudget?: number | null;
      kickoffAttachments?: readonly ThreadGoalAttachment[];
      objectiveResources?: readonly ThreadGoalAttachment[];
      requireKickoffAdmission?: boolean;
    }): Promise<GlobalThreadGoal & { readonly objectiveResources?: readonly ThreadGoalAttachment[] }>;
    patch(
      sessionId: string,
      patch: Pick<ThreadGoalPatchInput, "status" | "objective" | "tokenBudget" | "objectiveResources" | "expectedGoalId" | "rejectIfUpdatedAtChangedFrom">,
    ): Promise<GlobalThreadGoal & { readonly objectiveResources?: readonly ThreadGoalAttachment[] }>;
    clear(sessionId: string): Promise<boolean>;
  };
  readonly pluginHookSessions?: {
    markNextSessionStart(sessionId: string, source: "clear" | "fork"): void;
    abortSessionTurn(sessionId: string): Promise<void>;
    endSession(sessionId: string, reason: "clear" | "archive" | "resume_other"): Promise<void>;
  };
  readonly mcp?: Pick<
    LocalMcpPublicFacade,
    | "listLocalMcpServers"
    | "listMcpCapabilities"
    | "configureSessionServers"
    | "clearSessionServers"
    | "inspectProjectMcp"
  >;
  readonly mcpAuth?: McpAuthFacade;
  readonly questionnaires?: {
    getPending(input: {
      agentName: string;
      sessionId: string;
    }): Promise<AskQuestionnaireRequest | undefined>;
    getLatestPlanReview(input: {
      agentName: string;
      sessionId: string;
    }): Promise<AskQuestionnaireRequest | undefined>;
    reply(input: {
      agentName: string;
      requestId: string;
      answers: AskQuestionnaireReplyAnswer[];
      submittedAt: number;
    }): Promise<{
      ok: true;
      requestId: string;
      sessionId: string;
      agentName?: string;
      answeredAt: number;
    }>;
    dismiss(input: { agentName: string; requestId: string }): Promise<{
      ok: true;
      requestId: string;
      sessionId: string;
      agentName?: string;
      dismissedAt: number;
    }>;
  };
  readonly plan?: {
    isEntryEnabled(): boolean;
  };
  readonly backgroundTasks?: {
    list(
      input: LocalRuntimeBackgroundTaskQuery,
    ): Promise<readonly LocalRuntimeBackgroundTaskView[]>;
  };
  readonly workspace?: {
    readonly git: {
      getMetadata(workspaceDir: string): Promise<Record<string, unknown>>;
      getChanges?(workspaceDir: string, mode: "fast" | "full"): Promise<Record<string, unknown>>;
      commit?(workspaceDir: string, message: string, includeUnstaged?: boolean): Promise<Record<string, unknown>>;
      commitAndPush?(workspaceDir: string, message: string, includeUnstaged?: boolean): Promise<Record<string, unknown>>;
      push?(workspaceDir: string): Promise<Record<string, unknown>>;
      getReviewLink?(
        workspaceDir: string,
        branch: string,
      ): Promise<Record<string, unknown> | undefined>;
      /** The workspace's branches. The remote branch list is opt-in. */
      getBranches?(
        workspaceDir: string,
        includeRemote?: boolean,
      ): Promise<Record<string, unknown>>;
      /** The branches plus the worktrees that carry them. */
      getBranchPicker?(workspaceDir: string): Promise<Record<string, unknown>>;
      /** The branch a fresh workspace would start from. */
      getDefaultBranch?(workspaceDir: string): Promise<Record<string, unknown>>;
      /** Whether the workspace is a git repository at all. */
      probe?(workspaceDir: string): Promise<Record<string, unknown>>;
      /** The worktrees of the workspace. */
      listWorktrees?(workspaceDir: string): Promise<Record<string, unknown>>;
      checkout?(workspaceDir: string, branch: string): Promise<Record<string, unknown>>;
      getReviewSummary?(workspaceDir: string, source: { readonly type: "workspace" }): Promise<WorkspaceReviewSummary>;
      listReviewFileDiffs?(workspaceDir: string, source: { readonly type: "workspace" }, request: { readonly reviewSnapshotId: string; readonly fileIds?: string[] }): Promise<{ readonly reviewSnapshotId: string; readonly diffs: readonly WorkspaceReviewFileDiff[] }>;
      getReviewFileContent?(workspaceDir: string, source: { readonly type: "workspace" }, request: { readonly reviewSnapshotId: string; readonly fileId: string; readonly side: "old" | "new" }): Promise<WorkspaceReviewFileContent>;
      searchReviewDiffs?(workspaceDir: string, source: { readonly type: "workspace" }, request: { readonly reviewSnapshotId: string; readonly query: string; readonly includeUntrackedFiles: boolean; readonly pageIndex?: number; readonly pageSize?: number }): Promise<WorkspaceReviewSearchResult>;
    };
    listFileTree?(input: {
      workspaceDir: string;
      path?: string;
      signal?: AbortSignal;
    }): Promise<readonly unknown[]>;
    searchFiles?(input: {
      workspaceDir: string;
      query: string;
      limit: number;
      signal?: AbortSignal;
    }): Promise<readonly string[]>;
  };
  readonly permissions?: {
    listPending(input?: {
      signal?: AbortSignal;
    }): Promise<readonly LocalRuntimePendingPermission[]>;
    reply(input: {
      requestIds: readonly string[];
      decision: "allowAlways" | "allowOnce" | "deny";
    }): Promise<{ processed: readonly string[]; skipped: readonly string[] }>;
    /**
     * The global permission rules, as stored.
     *
     * Present when this Host can state its rules to something other than a turn. A Mini
     * App page has no turn, so its tool calls are judged against exactly these.
     */
    listGlobalRules?(): Promise<readonly LocalPermissionRule[]>;
    /**
     * Writes one global allow rule — the same rule an Agent turn reads.
     *
     * This is what "always allow" means for a page: not a Mini App's own copy, so
     * approving once here also stops the prompt on a later turn.
     */
    addGlobalAllowRule?(toolName: string): Promise<void>;
  };
  readonly account?: {
    getStatus(input?: {
      sessionId?: string;
      model?: string;
    }): Promise<Record<string, unknown>>;
  };
  readonly diagnostics?: {
    getRuntimeSnapshot(): Promise<Record<string, unknown>>;
    collectSessionReport?(sessionId: string): Promise<SessionReportManifest>;
  };
  readonly instructions?: {
    listSources(input: {
      workspaceDir: string;
    }): Promise<
      readonly { readonly scope: "global" | "project"; readonly path: string }[]
    >;
  };
  readonly configuration?: {
    getPermissionMode(): Promise<unknown>;
    setPermissionMode(input: {
      mode: "default" | "acceptEdits" | "bypassPermissions" | "auto" | "off";
    }): Promise<unknown>;
    /**
     * The two long-term-memory switches, read and written as their own
     * narrow surface rather than as a general config patch.
     *
     * Optional because a host that predates this surface still has to
     * type-check, and every consumer must fail closed with one clear
     * message instead of crashing on an absent method — the same rule the
     * permission-mode pair already follows. Callers must not treat a missing
     * method as "off": absence means "this host cannot answer", which is a
     * different statement from either boolean value.
     */
    getMemorySettings?(): Promise<{
      enabled: boolean;
      proactive: boolean;
    }>;
    setMemorySettings?(input: {
      enabled?: boolean;
      proactive?: boolean;
    }): Promise<{ enabled: boolean; proactive: boolean }>;
    /**
     * The PTC switch: `beta.ptc` as the user chose it, plus what a new Session
     * would take right now. Optional on the same fail-closed terms as the pair
     * above; a host that cannot answer must say so, not report "off".
     */
    getPtcSwitch?(): Promise<{
      mode: "ptc" | "native";
      source: "user" | "build" | "remote-webui";
      explicit?: boolean;
      remote?: string;
    }>;
    setPtcSwitch?(input: {
      enabled: boolean;
    }): Promise<{
      mode: "ptc" | "native";
      source: "user" | "build" | "remote-webui";
      explicit?: boolean;
      remote?: string;
    }>;
    /**
     * The four browser authorization switches, read and written as their own
     * narrow surface.
     *
     * They are four booleans rather than one because they are four different
     * grants: launching an isolated browser, reaching the person's Edge,
     * reaching the person's Chrome, and letting a caller send every DevTools
     * command instead of the restricted set. A single switch would make it
     * impossible to allow one without allowing the rest.
     *
     * Optional on the same terms as the memory pair, and read with the same
     * rule: an absent method means "this host cannot answer", never "off".
     */
    getBrowserAuthorization?(): Promise<{
      isolatedChromium: boolean;
      edge: boolean;
      chrome: boolean;
      fullCdp: boolean;
    }>;
    setBrowserAuthorization?(input: {
      isolatedChromium?: boolean;
      edge?: boolean;
      chrome?: boolean;
      fullCdp?: boolean;
    }): Promise<{
      isolatedChromium: boolean;
      edge: boolean;
      chrome: boolean;
      fullCdp: boolean;
    }>;
    /** Effective next-message suggestion switch, as this host's config projection sees it. */
    getPromptSuggestionEnabled?(): Promise<boolean>;
    /** Persists `promptSuggestion.enabled` in config.yaml and returns the effective value. */
    setPromptSuggestionEnabled?(input: { enabled: boolean }): Promise<boolean>;
    /** Effective Mini App creation suggestion switch (account preference over config file). */
    getMiniAppSuggestionEnabled?(): Promise<boolean>;
    /** Persists the signed-in account's Mini App suggestion choice, or the config file when signed out. */
    setMiniAppSuggestionEnabled?(input: { enabled: boolean }): Promise<boolean>;
    /** Effective `beta.ptc` for Sessions created (or compacted) from now on. */
    getPtcEnabled?(): Promise<boolean>;
    /** Persists `beta.ptc` in config.yaml and returns the effective value. */
    setPtcEnabled?(input: { enabled: boolean }): Promise<boolean>;
    /** Effective global advisor switch, as this host's config projection sees it. */
    getAdvisorEnabled?(): Promise<boolean>;
    /** Persists `advisor.enabled` in config.yaml and returns the effective value. */
    setAdvisorEnabled?(input: { enabled: boolean }): Promise<boolean>;
  };
  readonly models?: {
    list(input?: { sessionId?: string }): Promise<readonly unknown[]>;
    select(input: {
      providerId: string;
      modelId: string;
      variant?: string;
      /** Pick a context window size (in tokens) from the model's
       *  `contextWindowOptions`. Persisted so the next `listModels` call
       *  reflects the choice on the `contextLimit` field. */
      contextLimit?: number;
      sessionId?: string;
      /** Source intent; pinned sources require a session and never write global defaults. */
      modelSource?: import("../../service/model-system/index.js").ModelSource;
      /** Expected account catalog revision for stale-write protection. */
      expectedAccountRevision?: number;
    }): Promise<boolean>;
    getAdvisor(input?: { sessionId?: string }): Promise<AdvisorSelectionView>;
    selectAdvisor(input: SelectAdvisorInput): Promise<AdvisorSelectionView>;
    /** Adds or removes a model favorite; absent when the host has no preference store. */
    setFavorite?(input: {
      providerId: string;
      modelId: string;
      favorite: boolean;
    }): Promise<boolean>;
  };
  readonly modelProviders?: {
    listProviderPresets(): Promise<readonly ByokProviderPresetView[]>;
    getCodexOAuthStatus(): Promise<CodexOAuthStatus>;
    startCodexOAuthLogin(
      options?: CodexOAuthLoginOptions,
    ): Promise<CodexOAuthStartResult>;
    cancelCodexOAuthLogin(loginId: string): Promise<CodexOAuthStatus>;
    listUser(): Promise<readonly Record<string, unknown>[]>;
    getMiniMaxApiKeyStatus(): Promise<Record<string, unknown>>;
    getMiniMaxModelSource(): Promise<"token_plan" | "minimax_api_key">;
    setMiniMaxModelSource(input: {
      source: "token_plan" | "minimax_api_key";
    }): Promise<"token_plan" | "minimax_api_key">;
    upsertMiniMaxApiKey(input: {
      apiKey: string;
      saveAndUse?: boolean;
    }): Promise<unknown>;
    create(input: {
      name?: string;
      baseUrl: string;
      apiKey: string;
      apiFormat?: string;
      headers?: Record<string, string>;
      models?: readonly ProcessLocalModelInput[];
      saveAndUse?: boolean;
    }): Promise<unknown>;
    discoverCandidate(input: { baseUrl: string } & (
      | { providerId: string; expectedRevision: string }
      | { name: string; apiKey: string; apiFormat: string }
    )): Promise<readonly { modelId: string; displayName?: string }[]>;
    saveCandidate(input: {
      candidate: {
        providerId?: string;
        expectedRevision?: string;
        name?: string;
        baseUrl: string;
        apiKey?: string;
        apiFormat?: string;
        headers?: Record<string, string>;
        removeHeaders?: string[];
        models?: readonly ProcessLocalModelInput[];
      };
      modelId?: string;
      saveAndUse?: boolean;
      skipConnectionTest?: boolean;
    }): Promise<{
      success: boolean;
      status?: Record<string, unknown>;
      provider?: Record<string, unknown>;
    }>;
    update(input: {
      providerId: string;
      name?: string;
      baseUrl?: string;
      apiKey?: string;
      apiFormat?: string;
      headers?: Record<string, string>;
      removeHeaders?: string[];
      enabled?: boolean;
      models?: readonly ProcessLocalModelInput[];
      saveAndUse?: boolean;
    }): Promise<unknown>;
    delete(input: { providerId: string }): Promise<void>;
    testProvider(input: { providerId: string; apiKey?: string }): Promise<unknown>;
    testUserModelCandidate(input: { candidate: UserModelProviderCandidateView; modelId: string }): Promise<unknown>;
    revealModelProviderApiKey(input: { providerId: string }): string;
    refreshModels(): Promise<unknown>;
    testModel(input: { providerId: string; modelId: string }): Promise<unknown>;
  };
}

export interface LocalRuntimePendingPermission {
  readonly requestId: string;
  readonly sessionId: string;
  readonly agentName: string;
  readonly toolName: string;
  readonly ruleContents: readonly string[];
  readonly toolInput?: string;
  readonly toolDescription?: string;
  readonly reason: string;
  readonly allowAlwaysSupported: boolean;
  readonly createdAt: number;
}
