import type {
  MiniAppAgentAgents,
  MiniAppAgentModelSelection,
  MiniAppAgentModels,
  MiniAppAgentPermissionDecision,
  MiniAppAgentRunEvent,
  MiniAppAgentRunResult,
  MiniAppAgentSessionContext,
  MiniAppAgentSessions,
  MiniAppVisibleSurface,
} from "@mavis/shared/miniapp-surface";
import type { AskQuestionnaireReplyAnswer } from "@mavis/shared/questionnaire";
import type { WebuiPluginManagementRequest } from "../shared/plugin-management.js";
import type { WebuiConnectorAppsRequest } from "../shared/connector-apps.js";
import type { WebuiSessionImportRecovery } from "../shared/session-transfer-format.js";
import type {
  WebuiCronRun,
  WebuiCronRunListRequest,
  WebuiCronRunPage,
  WebuiCronTask,
  WebuiCronTaskCreateRequest,
  WebuiCronTaskDeleteRequest,
  WebuiCronTaskListRequest,
  WebuiCronTaskPage,
  WebuiCronTaskRunRequest,
  WebuiCronTaskUpdateRequest,
} from "../shared/contracts/cron.js";
import type {
  WebuiChannelConfigCheckRequest,
  WebuiChannelConfigCheckResult,
  WebuiChannelConnectRequest,
  WebuiChannelConnectionList,
  WebuiChannelConnectionRequest,
  WebuiChannelMessageFilter,
  WebuiChannelMessageFilterRequest,
  WebuiChannelOperationResult,
  WebuiChannelPrepareRequest,
  WebuiChannelWechatBindStartRequest,
  WebuiChannelWechatBindStartResult,
  WebuiChannelWechatBindStatusRequest,
  WebuiChannelWechatBindStatusResult,
} from "../shared/contracts/channel.js";
import type {
  WebuiRemoteControlComposerMode,
  WebuiRemoteControlConnectRequest,
  WebuiRemoteControlConnectResult,
  WebuiRemoteControlCredentials,
  WebuiRemoteControlDisconnectRequest,
  WebuiRemoteControlOperationResult,
  WebuiRemoteControlPendingUnbind,
  WebuiRemoteControlStatus,
  WebuiWatchRemoteControlResult,
} from "../shared/contracts/remote-control.js";
import type { WebuiMiniAppAgentObserveEvent } from "../shared/contracts/miniapp-agent.js";
import type {
  WebuiSshConnection,
  WebuiSshDiscovery,
  WebuiSshListDirectoriesRequest,
  WebuiSshListDirectoriesResult,
  WebuiSshProbeResult,
  WebuiSshProject,
  WebuiSshProjectRequest,
  WebuiSshProjectResult,
  WebuiSshRemoveResult,
  WebuiSshSaveConnectionRequest,
  WebuiSshSaveConnectionResult,
  WebuiSshSetEnabledRequest,
  WebuiSshTerminalSession,
} from "../shared/contracts/ssh.js";
import type {
  WebuiRunCommandRequest,
  WebuiRunCommandResult,
} from "../shared/contracts/terminal.js";
import type {
  WebuiBrowserAuthorization,
  WebuiBrowserCapabilityEntry,
  WebuiBrowserImageFrame,
  WebuiBrowserInputCommand,
  WebuiBrowserSurface,
  WebuiBrowserTabOpener,
  WebuiBrowserTargetId,
  WebuiBrowserViewport,
  WebuiBrowserTargetList,
  WebuiBrowserTargetState,
  WebuiBrowserWebTabOpen,
  WebuiBrowserWebTabClose,
  WebuiBrowserWebTabSnapshot,
} from "../shared/contracts/browser.js";
import type {
  WebuiActiveTurnResult,
  WebuiCreateSessionRequest,
  WebuiCreateSessionResult,
  WebuiEditSessionMessageRequest,
  WebuiEditSessionMessageResult,
  WebuiForkSessionRequest,
  WebuiForkSessionResult,
  WebuiGetSessionDiffRequest,
  WebuiGetSessionDiffResult,
  WebuiGetSessionForkOptionsRequest,
  WebuiGetSessionForkOptionsResult,
  WebuiGetSessionRewindPreviewRequest,
  WebuiGetSessionRewindPreviewResult,
  WebuiGetTurnDiffRequest,
  WebuiGetTurnDiffResult,
  WebuiImportSessionTransferRequest,
  WebuiImportSessionTransferResult,
  WebuiProjectRecord,
  WebuiReapplyTurnDiffRequest,
  WebuiReapplyTurnDiffResult,
  WebuiRevertTurnDiffRequest,
  WebuiRevertTurnDiffResult,
  WebuiRewindSessionRequest,
  WebuiRewindSessionResult,
  WebuiSessionListRequest,
  WebuiSessionLookupRequest,
  WebuiSessionLookupResult,
  WebuiSessionPage,
  WebuiSessionTransferFile,
  WebuiSessionTreeRequest,
  WebuiSessionTreePage,
  WebuiUpdateSessionRequest,
  WebuiUpdateSessionResult,
} from "../shared/contracts/session.js";
import type {
  WebuiMessagesRequest,
  WebuiMessagesResult,
} from "../shared/contracts/messages.js";
import type {
  WebuiResumeSessionRequest,
  WebuiRuntimeEvent,
  WebuiSendMessageRequest,
  WebuiSendMessageResult,
  WebuiStreamResult,
} from "../shared/contracts/stream.js";
import type {
  WebuiGoal,
  WebuiGoalCreateRequest,
  WebuiGoalEnabledResult,
  WebuiGoalPatchRequest,
  WebuiGoalSessionRequest,
} from "../shared/contracts/goal.js";
import type {
  WebuiInteractionReplyResult,
  WebuiPendingPermission,
  WebuiPermissionDecision,
  WebuiQuestionnaireAnswer,
  WebuiQuestionnaireRequest,
} from "../shared/contracts/interactions.js";
import type {
  WebuiEnqueueMessageRequest,
  WebuiEnqueueMessageResult,
  WebuiQueueItem,
} from "../shared/contracts/queue.js";
import type {
  WebuiWorkspaceArchiveExtractResult,
  WebuiWorkspaceArchiveListing,
  WebuiWorkspaceEnvironment,
  WebuiWorkspaceFile,
  WebuiWorkspaceFileContent,
  WebuiWorkspaceGitMutationRequest,
} from "../shared/contracts/workspace.js";
import type {
  WebuiWorkspaceReviewDiffs,
  WebuiWorkspaceReviewFileContent,
  WebuiWorkspaceReviewSearchResult,
  WebuiWorkspaceReviewSummary,
} from "../shared/contracts/review.js";
import type { WebuiCanvasDocument } from "../shared/contracts/canvas.js";
import type { GetDesignStateRequest, ApplyDesignActionRequest, DesignState, DesignAssetRequest, DesignAsset } from "../shared/contracts/design.js";
import type {
  WebuiCreateUserModelProviderRequest,
  WebuiDiscoverUserModelsCandidateRequest,
  WebuiModelEntry,
  WebuiSaveUserModelProviderCandidateRequest,
  WebuiSkillEntry,
  WebuiUpdateUserModelProviderRequest,
  WebuiTestUserModelCandidateRequest,
} from "../shared/contracts/models.js";
import type { WebuiHostPrerequisiteFacts } from "../shared/capability-manifest.js";
import type {
  WebuiMiniAppList,
  WebuiMiniAppPermissionList,
  WebuiMiniAppSummary,
} from "../shared/contracts/miniapp.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationMaintenanceInput,
  WebuiMiniAppCreationLookup,
  WebuiMiniAppCreationMutation,
  WebuiMiniAppIdeasResult,
  WebuiMiniAppLaunchpadState,
  WebuiMiniAppSuggestionMutation,
  WebuiMiniAppSuggestionReviewRequest,
  WebuiMiniAppSuggestionReviewResult,
} from "../shared/contracts/miniapp-launchpad.js";
import type {
  WebuiMiniAppToolApprovalAnswer,
  WebuiMiniAppToolApprovalFrame,
  WebuiMiniAppToolValue,
} from "../shared/contracts/miniapp-tools.js";
import type { WebuiVersionInfo } from "../shared/contracts/version.js";
import type { WebuiUsageQuotaResult } from "../shared/contracts/usage-quota.js";
import type {
  WebuiCreditFallbackView,
  WebuiResetCardFlowsResult,
  WebuiResetCardListResult,
  WebuiResetCardUseResult,
} from "../shared/contracts/account-billing.js";
import type {
  WebuiAccountProfileView,
  WebuiUsageSummaryView,
} from "../shared/contracts/account-usage.js";
import type {
  WebuiAccountLoginRequest,
  WebuiAccountLoginStatusRequest,
  WebuiAccountLoginView,
  WebuiAccountSnapshot,
  WebuiAccountTargetRequest,
  WebuiCancelAccountLoginRequest,
  WebuiClaimSigninView,
  WebuiSignOutRequest,
  WebuiSignOutResult,
  WebuiSigninPanelView,
} from "../shared/contracts/account.js";
import type { WebuiModelSource } from "../shared/contracts/models.js";
import type {
  WebuiAgentMemoryView,
  WebuiGlobalInstructionsView,
  WebuiMemorySettingsView,
  WebuiUserProfileView,
} from "../shared/contracts/personalization.js";
import type {
  WebuiPtcSwitchView,
} from "../shared/contracts/ptc.js";
import type {
  WebuiSpaceContent,
  WebuiSpaceRequest,
  WebuiSpaceResponse,
  WebuiSpaceUploadRequest,
  WebuiSpaceUploadResult,
} from "../shared/contracts/space.js";
import type {
  WebuiExtensionRequest,
  WebuiExtensionResponse,
} from "../shared/contracts/extension.js";
import type {
  WebuiCancelPromptSuggestionResult,
  WebuiPromptSuggestionRequest,
  WebuiPromptSuggestionResult,
} from "../shared/contracts/suggestions.js";

// Harness seam for the WebUI service.
//
// The service uses this port to reach the harness layer; the real
// implementation is wired to the in-process runtime host (ADR 0001) and its
// `CliService` facade. Tests substitute a scripted stand-in so the access
// control, transport, envelope and shutdown story can be exercised without
// owning a real database (ADR 0006).
//
// Keep this projection deliberately owned by WebUI: the browser needs a
// stable wire shape, while the runtime keeps its richer process-local
// contracts private to the harness adapter.

export interface WebuiHarnessPort {
  /**
   * Settle one pending runtime `ui.request` with the mounted browser's answer.
   *
   * Optional: a host assembled without a UI-request broker answers `unknown`
   * from the dedicated handler instead of pretending the request succeeded.
   */
  replyUiRequest?(request: {
    readonly requestId: string;
    readonly reply: import("../shared/contracts/stream.js").WebuiUiRequestReply;
  }): Promise<{
    readonly accepted: boolean;
    readonly reason: "accepted" | "already-settled" | "unknown";
  }>;
  /** Optional same-account zero-config LAN mesh discovery & pairing capability. */
  lanMeshGetSettings?(): Promise<import("../shared/contracts/lan-mesh.js").WebuiLanMeshSettings>;
  lanMeshSetSettings?(
    request: import("../shared/contracts/lan-mesh.js").WebuiLanMeshSetSettingsRequest,
  ): Promise<import("../shared/contracts/lan-mesh.js").WebuiLanMeshSettings>;
  lanMeshListDevices?(): Promise<import("../shared/contracts/lan-mesh.js").WebuiLanMeshDeviceList>;
  lanMeshGetPairingQr?(): Promise<import("../shared/contracts/lan-mesh.js").WebuiLanMeshPairingQr>;
  lanMeshRequestPair?(
    request: import("../shared/contracts/lan-mesh.js").WebuiLanMeshRequestPairInput,
  ): Promise<import("../shared/contracts/lan-mesh.js").WebuiLanMeshOperationResult>;
  lanMeshRespondPair?(
    request: import("../shared/contracts/lan-mesh.js").WebuiLanMeshRespondPairInput,
  ): Promise<import("../shared/contracts/lan-mesh.js").WebuiLanMeshOperationResult>;
  lanMeshUnpair?(
    request: import("../shared/contracts/lan-mesh.js").WebuiLanMeshUnpairInput,
  ): Promise<import("../shared/contracts/lan-mesh.js").WebuiLanMeshOperationResult>;
  /** Optional LAN virtual desktop capture, input passthrough, and auto-brake guard. */
  lanDesktopGetStatus?(
    request?: import("../shared/contracts/lan-desktop.js").WebuiLanDesktopGetStatusRequest,
  ): Promise<import("../shared/contracts/lan-desktop.js").LanDesktopBrakeStatus>;
  lanDesktopSetBrake?(
    request: import("../shared/contracts/lan-desktop.js").WebuiLanDesktopSetBrakeRequest,
  ): Promise<import("../shared/contracts/lan-desktop.js").LanDesktopBrakeStatus>;
  lanDesktopSendInput?(
    request: import("../shared/contracts/lan-desktop.js").WebuiLanDesktopSendInputRequest,
  ): Promise<import("../shared/contracts/lan-desktop.js").WebuiLanDesktopSendInputResult>;
  lanDesktopWatchFrames?(
    request: import("../shared/contracts/lan-desktop.js").WebuiLanDesktopWatchFramesRequest,
    signal: AbortSignal,
  ): Promise<import("../shared/contracts/lan-desktop.js").WebuiLanDesktopWatchFramesResult>;
  lanDesktopGetUiTree?(
    request?: import("../shared/contracts/lan-desktop.js").WebuiLanDesktopGetUiTreeRequest,
  ): Promise<import("../shared/contracts/lan-desktop.js").LanDesktopUiTreeSnapshot>;
  lanDesktopInvokeTool?(
    request: import("../shared/contracts/lan-desktop.js").WebuiLanDesktopInvokeToolRequest,
  ): Promise<import("../shared/contracts/lan-desktop.js").WebuiLanDesktopInvokeToolResult>;
  /** Optional Agent Hive multi-machine rooms, permissions, and unified approval queue. */
  lanHiveGetSnapshot?(): Promise<import("../shared/contracts/lan-hive.js").WebuiLanHiveSnapshot>;
  lanHiveCreateRoom?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveCreateRoomRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").LanHiveRoom>;
  lanHiveDeleteRoom?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveDeleteRoomRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").WebuiLanHiveDeleteRoomResult>;
  lanHiveSetSeatPermission?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveSetSeatPermissionRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").LanHiveRoom>;
  lanHiveCreateTask?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveCreateTaskRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").LanHiveRoom>;
  lanHiveUpdateTask?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveUpdateTaskRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").LanHiveRoom>;
  lanHiveDispatchRoom?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveDispatchRoomRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").LanHiveRoom>;
  lanHiveSubmitApproval?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveSubmitApprovalRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").LanHiveApprovalItem>;
  lanHiveResolveApproval?(
    request: import("../shared/contracts/lan-hive.js").WebuiLanHiveResolveApprovalRequest,
  ): Promise<import("../shared/contracts/lan-hive.js").WebuiLanHiveResolveApprovalResult>;
  lanHiveWatchState?(
    signal: AbortSignal,
  ): Promise<import("../shared/contracts/lan-hive.js").WebuiLanHiveWatchStateResult>;
  getDesignState(request: GetDesignStateRequest): Promise<DesignState>;
  applyDesignAction(request: ApplyDesignActionRequest): Promise<DesignState>;
  readDesignAsset(request: DesignAssetRequest): Promise<DesignAsset | null>;
  version(): WebuiVersionInfo;
  listVisibleProjects?(request: {
    readonly limit?: number;
  }): Promise<readonly WebuiProjectRecord[]>;
  getSidebarState?(): Promise<
    import("../shared/contracts/session.js").WebuiSidebarState
  >;
  pinSidebarItem?(
    request: import("../shared/contracts/session.js").WebuiSidebarPinRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarPinResult>;
  updateSidebarSection?(
    request: import("../shared/contracts/session.js").WebuiSidebarSectionUpdateRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarSectionUpdateResult>;
  createSidebarSection?(
    request: import("../shared/contracts/session.js").WebuiSidebarSectionCreateRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarSectionCreateResult>;
  deleteSidebarSection?(
    request: import("../shared/contracts/session.js").WebuiSidebarSectionDeleteRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarSectionDeleteResult>;
  moveSidebarItem?(
    request: import("../shared/contracts/session.js").WebuiSidebarItemMoveRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarItemMoveResult>;
  setSidebarBlockOrder?(
    request: import("../shared/contracts/session.js").WebuiSidebarBlockOrderRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarBlockOrderResult>;
  setSidebarSessionOrder?(
    request: import("../shared/contracts/session.js").WebuiSidebarSessionOrderRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarSessionOrderResult>;
  setSidebarPinnedOrder?(
    request: import("../shared/contracts/session.js").WebuiSidebarPinnedOrderRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiSidebarPinnedOrderResult>;
  renameProject?(
    request: import("../shared/contracts/session.js").WebuiProjectRenameRequest,
  ): Promise<import("../shared/contracts/session.js").WebuiProjectRenameResult>;
  archiveProjectSessions?(request: { readonly project_id: number }): Promise<{ readonly archived: readonly string[]; readonly skipped: readonly string[]; readonly failed: readonly string[] }>;
  manageHiddenProjects?(request: import("../shared/operation-names.js").OperationSpec["manageHiddenProjects"]["request"]): Promise<import("../shared/operation-names.js").OperationSpec["manageHiddenProjects"]["response"]>;
  listSessions(request: WebuiSessionListRequest): Promise<WebuiSessionPage>;
  getSessionTree(
    request: WebuiSessionTreeRequest,
  ): Promise<WebuiSessionTreePage>;
  archiveSession(request: {
    readonly id: string;
    readonly archived?: boolean;
  }): Promise<{ readonly success?: boolean }>;
  deleteSession(request: {
    readonly id: string;
  }): Promise<{ readonly success?: boolean }>;
  updateSession(
    request: WebuiUpdateSessionRequest,
  ): Promise<WebuiUpdateSessionResult>;
  getSessionForkOptions(
    request: WebuiGetSessionForkOptionsRequest,
  ): Promise<WebuiGetSessionForkOptionsResult>;
  forkSession(
    request: WebuiForkSessionRequest,
  ): Promise<WebuiForkSessionResult>;
  createSession(
    request: WebuiCreateSessionRequest,
  ): Promise<WebuiCreateSessionResult>;
  getSession(
    request: WebuiSessionLookupRequest,
  ): Promise<WebuiSessionLookupResult>;
  getActiveTurn(
    request: WebuiSessionLookupRequest,
  ): Promise<WebuiActiveTurnResult>;
  getMessages(request: WebuiMessagesRequest): Promise<WebuiMessagesResult>;
  /**
   * Both storage layers of a session, verbatim.
   *
   * Deliberately not `getMessages`: that returns a view prepared for
   * rendering, which drops the canonical receipts carried on compaction and
   * fork-origin rows, and a transfer file built from it cannot be read back
   * without losing them.
   */
  exportSessionTransfer(request: {
    readonly id: string;
  }): Promise<WebuiSessionTransferFile>;
  importSessionTransfer(
    request: WebuiImportSessionTransferRequest,
  ): Promise<WebuiImportSessionTransferResult>;
  importSessionTransferWorkflow?(input: {
    readonly file: unknown;
    readonly agentName: string;
    readonly workspaceDir?: string;
  }): Promise<
    | {
        readonly kind: "imported";
        readonly body: {
          readonly sessionId: string;
          readonly canonicalMessages: number;
          readonly displayMessages: number;
          readonly revision: string;
        };
      }
    | { readonly kind: "create-failed" }
    | ({ readonly kind: "not-transfer-file" | "import-failed" } & WebuiSessionImportRecovery)
  >;
  getSessionDiff(
    request: WebuiGetSessionDiffRequest,
  ): Promise<WebuiGetSessionDiffResult>;
  getTurnDiff(
    request: WebuiGetTurnDiffRequest,
  ): Promise<WebuiGetTurnDiffResult>;
  revertTurnDiff(
    request: WebuiRevertTurnDiffRequest,
  ): Promise<WebuiRevertTurnDiffResult>;
  reapplyTurnDiff(
    request: WebuiReapplyTurnDiffRequest,
  ): Promise<WebuiReapplyTurnDiffResult>;
  getSessionRewindPreview(
    request: WebuiGetSessionRewindPreviewRequest,
  ): Promise<WebuiGetSessionRewindPreviewResult>;
  rewindSession(
    request: WebuiRewindSessionRequest,
  ): Promise<WebuiRewindSessionResult>;
  editSessionMessage(
    request: WebuiEditSessionMessageRequest,
  ): Promise<WebuiEditSessionMessageResult>;
  isGoalEnabled(): Promise<WebuiGoalEnabledResult>;
  getGoal(request: WebuiGoalSessionRequest): Promise<WebuiGoal | undefined>;
  createGoal(request: WebuiGoalCreateRequest): Promise<WebuiGoal>;
  patchGoal(request: WebuiGoalPatchRequest): Promise<WebuiGoal>;
  clearGoal(
    request: WebuiGoalSessionRequest,
  ): Promise<{ readonly success: boolean }>;
  listWorkspaceFileTree(request: {
    readonly workspaceDir: string;
    readonly path?: string;
  }): Promise<readonly WebuiWorkspaceFile[]>;
  readWorkspaceFile(request: {
    readonly workspaceDir: string;
    readonly path: string;
  }): Promise<WebuiWorkspaceFileContent>;
  getWorkspaceEnvironment(request: {
    readonly workspaceDir: string;
  }): Promise<WebuiWorkspaceEnvironment>;
  mutateWorkspaceGit(
    request: WebuiWorkspaceGitMutationRequest,
  ): Promise<Record<string, unknown>>;
  getWorkspaceReviewSummary(request: {
    readonly workspaceDir: string;
  }): Promise<WebuiWorkspaceReviewSummary>;
  listWorkspaceReviewFileDiffs(request: {
    readonly workspaceDir: string;
    readonly reviewSnapshotId: string;
    readonly fileIds: readonly string[];
  }): Promise<WebuiWorkspaceReviewDiffs>;
  getWorkspaceReviewFileContent(request: {
    readonly workspaceDir: string;
    readonly reviewSnapshotId: string;
    readonly fileId: string;
    readonly side: "old" | "new";
  }): Promise<WebuiWorkspaceReviewFileContent>;
  searchWorkspaceReviewDiffs(request: {
    readonly workspaceDir: string;
    readonly reviewSnapshotId: string;
    readonly query: string;
    readonly includeUntrackedFiles: boolean;
    readonly pageIndex?: number;
    readonly pageSize?: number;
  }): Promise<WebuiWorkspaceReviewSearchResult>;
  readCanvas(request: {
    readonly sessionId: string;
  }): Promise<WebuiCanvasDocument>;
  applyCanvas(request: {
    readonly sessionId: string;
    readonly operation: Record<string, unknown>;
  }): Promise<{
    readonly operationId: string;
    readonly document: WebuiCanvasDocument;
  }>;
  /**
   * Archive listing for the workspace panel. The runtime owns every
   * hardening decision here (entry ceiling, expansion ratio, path
   * validation); the WebUI only renders what the runtime is willing to name.
   */
  readWorkspaceArchive(request: {
    readonly workspaceDir: string;
    readonly path: string;
    readonly prefix?: string;
  }): Promise<WebuiWorkspaceArchiveListing>;
  extractWorkspaceArchive(request: {
    readonly workspaceDir: string;
    readonly path: string;
    readonly destination: string;
    readonly prefix?: string;
  }): Promise<WebuiWorkspaceArchiveExtractResult>;
  sendMessage(
    request: WebuiSendMessageRequest,
    signal?: AbortSignal,
  ): Promise<WebuiSendMessageResult>;
  enqueueMessage(
    request: WebuiEnqueueMessageRequest,
  ): Promise<WebuiEnqueueMessageResult>;
  /**
   * Resume a session stream from a cursor the client previously advanced
   * past. Returns the same iterable source as `sendMessage` — the harness
   * reuses the session-stream contract for both — so the wire envelope and
   * the reducer can stay unchanged.
   */
  resumeSession(
    request: WebuiResumeSessionRequest,
    signal?: AbortSignal,
  ): Promise<WebuiStreamResult>;
  watchEvents(signal?: AbortSignal): AsyncIterable<WebuiRuntimeEvent>;
  listPendingPermissions(): Promise<{
    readonly requests: readonly WebuiPendingPermission[];
  }>;
  getPendingQuestionnaire(request: {
    readonly name: string;
    readonly sessionId: string;
  }): Promise<{ readonly request?: WebuiQuestionnaireRequest }>;
  replyPermission(request: {
    readonly name: string;
    readonly requestId: string;
    readonly reply: WebuiPermissionDecision;
  }): Promise<WebuiInteractionReplyResult>;
  replyQuestionnaire(request: {
    readonly name: string;
    readonly requestId: string;
    readonly schemaVersion: number;
    readonly answers: readonly WebuiQuestionnaireAnswer[];
  }): Promise<WebuiInteractionReplyResult>;
  dismissQuestionnaire(request: {
    readonly name: string;
    readonly requestId: string;
  }): Promise<WebuiInteractionReplyResult>;
  abortSession(request: {
    readonly id: string;
  }): Promise<{ readonly success?: boolean }>;
  /** Restores the cached next-message suggestion for one exact Turn. */
  getPromptSuggestion?(
    request: WebuiPromptSuggestionRequest,
  ): Promise<WebuiPromptSuggestionResult>;
  /** Cancels or tombstones the next-message suggestion for one Turn. */
  cancelPromptSuggestion?(
    request: WebuiPromptSuggestionRequest,
  ): Promise<WebuiCancelPromptSuggestionResult>;
  listQueueMessages(request: { readonly id: string }): Promise<{
    readonly items?: readonly WebuiQueueItem[];
    readonly paused?: boolean;
    readonly pendingCount?: number;
  }>;
  deleteQueueItem(request: {
    readonly id: string;
    readonly itemId: string;
  }): Promise<{ readonly item?: WebuiQueueItem }>;
  steerQueueItem(request: {
    readonly id: string;
    readonly itemId: string;
  }): Promise<{ readonly success?: boolean; readonly queueItemId?: string; readonly turnId?: string }>;
  listModels(request?: {
    readonly sessionId?: string;
  }): Promise<readonly WebuiModelEntry[]>;
  /**
   * Returns the slash-palette skill catalogue for the given agent. Mirrors
   * the `listSkills(agentName, ...)` call shape so the WebUI can
   * populate the popover from the live registry instead of a fixture set.
   * `agentName` is optional: the harness may default to the active agent
   * when the WebUI has no session yet (e.g. the home composer).
   */
  listSkills(request?: {
    readonly agentName?: string;
  }): Promise<{ readonly skills: readonly WebuiSkillEntry[] }>;
  pluginManagement?(request: WebuiPluginManagementRequest): Promise<unknown>;
  /**
   * Connector application reads and account writes.
   * Absent means this host has no Connector client,
   * and the page then says so instead of rendering an empty list.
   */
  connectorApps?(request: WebuiConnectorAppsRequest): Promise<unknown>;
  /** Space metadata and mutations the page sends over the wire. */
  space?(request: WebuiSpaceRequest): Promise<WebuiSpaceResponse>;
  /** Plugin extension band and side-panel view state. */
  extension?(request: WebuiExtensionRequest): Promise<WebuiExtensionResponse>;
  /** File bytes for preview or download, fetched by the HTTP content route. */
  spaceContent?(request: {
    readonly nodeId: string;
  }): Promise<WebuiSpaceContent>;
  /** One uploaded file's bytes from the HTTP upload route. */
  uploadSpaceFile?(
    request: WebuiSpaceUploadRequest,
  ): Promise<WebuiSpaceUploadResult>;
  getPermissionMode?(): Promise<unknown>;
  setPermissionMode?(request: {
    readonly mode: "default" | "auto" | "bypassPermissions";
  }): Promise<unknown>;
  selectModel(request: {
    readonly providerId: string;
    readonly modelId: string;
    readonly variant?: string;
    readonly reasoning?: boolean;
    readonly contextLimit?: number;
    readonly thinking?: { readonly effort?: string } | null;
    readonly sessionId?: string;
    readonly modelSource?: WebuiModelSource;
    readonly expectedAccountRevision?: number;
  }): Promise<{ readonly success?: boolean }>;
  getSessionUsage(request: {
    readonly id: string;
  }): Promise<Record<string, unknown>>;
  getAccountStatus(request?: {
    readonly sessionId?: string;
  }): Promise<Record<string, unknown>>;
  listUserModelProviders(): Promise<readonly Record<string, unknown>[]>;
  createUserModelProvider(
    request: WebuiCreateUserModelProviderRequest,
  ): Promise<unknown>;
  updateUserModelProvider(
    request: WebuiUpdateUserModelProviderRequest,
  ): Promise<unknown>;
  deleteUserModelProvider(providerId: string): Promise<unknown>;
  testUserModelProvider(request: {
    readonly providerId: string;
    readonly apiKey?: string;
  }): Promise<unknown>;
  testUserModel(request: {
    readonly providerId: string;
    readonly modelId: string;
  }): Promise<unknown>;
  discoverUserModelsCandidate(
    request: WebuiDiscoverUserModelsCandidateRequest,
  ): Promise<unknown>;
  saveUserModelProviderCandidate(
    request: WebuiSaveUserModelProviderCandidateRequest,
  ): Promise<unknown>;
  listProviderPresets(): Promise<readonly Record<string, unknown>[]>;
  getMiniMaxApiKeyStatus(): Promise<Record<string, unknown>>;
  upsertMiniMaxApiKey(request: {
    readonly apiKey: string;
    readonly saveAndUse?: boolean;
  }): Promise<unknown>;
  getCodexOAuthStatus(): Promise<Record<string, unknown>>;
  getMiniMaxModelSource(): Promise<"token_plan" | "minimax_api_key">;
  setMiniMaxModelSource(request: {
    readonly source: "token_plan" | "minimax_api_key";
  }): Promise<"token_plan" | "minimax_api_key">;
  /** Wire records are validated only as objects; the harness adapter owns field conversion. */
  /**
   * Which host services this harness actually has behind it.
   *
   * The port says what it can be asked for; this says which of those answers will work. A
   * harness forwards to optional host services, and `requireHostSlot` refuses at invocation —
   * so the fact belongs here, next to the refusal, rather than being inferred from a method's
   * presence.
   */
  readHostPrerequisites?(): WebuiHostPrerequisiteFacts;
  testUserModelCandidate(
    request: WebuiTestUserModelCandidateRequest,
  ): Promise<unknown>;
  revealModelProviderApiKey(request: {
    readonly providerId: string;
  }): Promise<string>;
  startCodexOAuthLogin(request?: Record<string, unknown>): Promise<unknown>;
  cancelCodexOAuthLogin(request: {
    readonly loginId: string;
  }): Promise<unknown>;
  refreshModels(): Promise<unknown>;
  /**
   * Cloud account quota for the user-menu usage panel. Not a harness
   * capability — see `usage-quota.ts`; the assembly supplies the client
   * (so the method is unconditionally present on the port the service
   * binds to, even though the live `CliService` does not own it).
   */
  getUsageQuota(
    request?: WebuiAccountTargetRequest & { readonly forceRefresh?: boolean },
  ): Promise<WebuiUsageQuotaResult>;
  /**
   * The account-billing surface of the usage-and-model page: whether chat
   * usage may fall back to credits, and the reset cards the account can
   * redeem. Not a harness capability — see `usage-quota.ts`; the assembly
   * supplies the client (so the method is unconditionally present on the port
   * the service binds to, even though the live `CliService` does not own it).
   */
  getCreditFallback(request?: WebuiAccountTargetRequest): Promise<WebuiCreditFallbackView>;
  setCreditFallback(request: WebuiAccountTargetRequest & {
    readonly enabled: boolean;
  }): Promise<WebuiCreditFallbackView>;
  listResetCards(request?: WebuiAccountTargetRequest & {
    readonly page?: number;
    readonly size?: number;
  }): Promise<WebuiResetCardListResult>;
  useResetCard(request: WebuiAccountTargetRequest & {
    readonly sourceType?: string;
    readonly outBizNo?: string;
  }): Promise<WebuiResetCardUseResult>;
  queryResetCardFlows(request?: WebuiAccountTargetRequest & {
    readonly page?: number;
    readonly size?: number;
    readonly createTimeMs?: number;
  }): Promise<WebuiResetCardFlowsResult>;
  /**
   * The account page's calendar: the lifetime token usage and the signed-in
   * account's public profile. Same seam as the account-billing surface above —
   * the assembly supplies the client.
   */
  getAccountUsageSummary(request?: WebuiAccountTargetRequest): Promise<WebuiUsageSummaryView>;
  getAccountProfile(request?: WebuiAccountTargetRequest): Promise<WebuiAccountProfileView>;
  /**
   * Auth invalidation is owned by the auth context reader, not the
   * harness. The assembly supplies the invalidator alongside the host,
   * so the method is unconditionally present on the port the service
   * binds to.
   */
  invalidateAuth(): Promise<void>;
  /**
   * Request a conversation compaction. Required on the port because the
   * `/compact` slash command always has a wire-level target; the harness
   * may still omit the underlying reducer (see `host.ts`'s nested-guard),
   * in which case the port turns that into a `runtime host does not
   * expose requestCompaction` error instead of letting the caller's
   * Promise.reject materialise later.
   */
  requestCompaction(request: {
    readonly name: string;
    readonly id: string;
    readonly reason: "ui_request";
    readonly customInstructions?: string;
  }): Promise<Record<string, unknown>>;
  /** Daily check-in panel status (cloud check-in API; see `check-in.ts`); supplied by the assembly alongside the host. */
  getSigninPanel(request?: WebuiAccountTargetRequest): Promise<WebuiSigninPanelView>;
  claimSignin(request?: WebuiAccountTargetRequest): Promise<WebuiClaimSigninView>;
  /**
   * Account login over the device-authorization flow, and the sign-out that
   * actually removes the credential. See `account-login.ts` for why the
   * session lives server-side; supplied by the assembly alongside the host.
   */
  beginAccountLogin(request?: WebuiAccountLoginRequest): Promise<WebuiAccountLoginView>;
  getAccountLoginStatus(
    request?: WebuiAccountLoginStatusRequest,
  ): Promise<WebuiAccountLoginView>;
  cancelAccountLogin(
    request?: WebuiCancelAccountLoginRequest,
  ): Promise<{ readonly ok: true }>;
  listAccounts(): Promise<WebuiAccountSnapshot>;
  switchAccount(request: {
    readonly accountRef: string;
    readonly expectedRevision: number;
  }): Promise<WebuiAccountSnapshot>;
  signOutAccount(request: WebuiSignOutRequest): Promise<WebuiSignOutResult>;
  /**
   * Profile-wide `AGENTS.md`, the file Turn assembly already reads through
   * `GlobalInstructions.readForPrompt`. Read-only on the v2 `instructions`
   * capability (`listSources` returns paths, not content), so the WebUI reads
   * and writes the file itself over the same `dataDir` the turn path uses — one
   * file, one writer, no second source of truth.
   */
  getGlobalInstructions?(): Promise<WebuiGlobalInstructionsView>;
  /** Writing empty content deletes the file, matching `GlobalInstructions.write`. */
  setGlobalInstructions?(request: {
    readonly content: string;
  }): Promise<WebuiGlobalInstructionsView>;
  /**
   * Per-agent main memory (`agents/<name>/memory/MEMORY.md`). Summary-only by
   * default; `includeContent` pulls the body, which runs past the 64KB
   * cleanup threshold on a live profile. Writing empty content deletes the
   * file, matching the runtime's write contract.
   */
  getAgentMemory?(request?: {
    readonly includeContent?: boolean;
  }): Promise<WebuiAgentMemoryView>;
  setAgentMemory?(request: {
    readonly content: string;
  }): Promise<WebuiAgentMemoryView>;
  /**
   * The `关于你` region of `memory/user.md` — the three fields between the
   * personalization markers. The rest of that file belongs to the memory
   * collector, so a write must never be able to express "replace the file".
   * A file whose markers are only half-present refuses the write rather than
   * guessing where the region ends.
   */
  getUserProfile?(): Promise<WebuiUserProfileView>;
  setUserProfile?(request: {
    readonly nickname: string;
    readonly occupation: string;
    readonly moreAbout: string;
  }): Promise<WebuiUserProfileView>;
  /**
   * The two memory switches. Optional because a host that predates the
   * configuration capability still has to satisfy this port; a missing method
   * is a capability gap, not a boolean value, and the handler reports it as
   * such instead of rendering the panel as "memory is off".
   */
  getMemorySettings?(): Promise<WebuiMemorySettingsView>;
  setMemorySettings?(request: {
    readonly enabled?: boolean;
    readonly proactive?: boolean;
  }): Promise<WebuiMemorySettingsView>;
  /**
   * The PTC switch. Same optional-member rule as the memory pair: absent means
   * this host cannot answer, never "PTC is off".
   */
  getPtcSwitch?(): Promise<WebuiPtcSwitchView>;
  setPtcSwitch?(request: {
    readonly enabled: boolean;
  }): Promise<WebuiPtcSwitchView>;
  /** The next-message suggestion switch; absent means the host cannot answer. */
  getPromptSuggestionEnabled?(): Promise<boolean>;
  setPromptSuggestionEnabled?(request: {
    readonly enabled: boolean;
  }): Promise<boolean>;
  /** The Mini App creation suggestion switch (account preference over config). */
  getMiniAppSuggestionEnabled?(): Promise<boolean>;
  setMiniAppSuggestionEnabled?(request: {
    readonly enabled: boolean;
  }): Promise<boolean>;
  /**
   * Interpret one slash command. The interpreter reads several capabilities
   * above (`createSession`, `getSession`, `getSessionUsage`, `listModels`,
   * `selectModel`, `requestCompaction`), so it is a port method rather than a
   * server-side import of the runtime implementation: the layer matrix lets
   * `server` reach `runtime-port` only.
   */
  runCommand(request: WebuiRunCommandRequest): Promise<WebuiRunCommandResult>;
  /**
   * The Mini App catalogue.
   *
   * Optional because the Mini App capability is a cell of the runtime's owner
   * policy: a host whose application was composed without it has no Mini Apps at
   * all, which is a different answer from an empty catalogue. The operations
   * refuse with `capability_unavailable` when these members are absent, rather
   * than reporting "no Mini Apps installed".
   */
  listMiniApps?(): Promise<WebuiMiniAppList>;
  /**
   * The Launchpad's creation records.
   *
   * Separate from the Mini App cell: a host can serve Mini Apps while its
   * Launchpad is absent, and only this operation refuses then. The account is the
   * runtime's signed-in one; the client never names it.
   */
  listMiniAppLaunchpad?(): Promise<WebuiMiniAppLaunchpadState>;
  /** One creation record, by id or by the Session it authorises. */
  getMiniAppCreation?(input: WebuiMiniAppCreationLookup): Promise<WebuiMiniAppCreation>;
  /** Starts one authoring Session and records the creation. */
  startMiniAppCreation?(input: {
    readonly requestId: string;
    readonly requirements: string;
    readonly workspaceDir?: string;
    readonly sourceSessionId?: string;
    readonly sourceSummary?: string;
    readonly recommendationId?: string;
  }): Promise<WebuiMiniAppCreation>;
  /** Stops the authoring turn; the record becomes interrupted. */
  stopMiniAppCreation?(creationId: string): Promise<WebuiMiniAppCreationMutation>;
  /** Drops the record; a finished creation is refused by the runtime. */
  removeMiniAppCreation?(creationId: string): Promise<WebuiMiniAppCreationMutation>;
  /** Proposes up to two ideas from recent conversations; real model required. */
  suggestMiniAppCreationIdeas?(input: {
    readonly language: "zh" | "en";
  }): Promise<WebuiMiniAppIdeasResult>;
  /** Opens or recovers the maintenance conversation of one existing local app. */
  maintainMiniAppCreation?(
    input: WebuiMiniAppCreationMaintenanceInput,
  ): Promise<WebuiMiniAppCreation>;
  reviewMiniAppSuggestion?(
    input: WebuiMiniAppSuggestionReviewRequest,
  ): Promise<WebuiMiniAppSuggestionReviewResult>;
  dismissMiniAppSuggestion?(
    requestId: string,
  ): Promise<WebuiMiniAppSuggestionMutation>;
  cancelMiniAppSuggestion?(
    requestId: string,
  ): Promise<WebuiMiniAppSuggestionMutation>;
  /**
   * Starts one Mini App and hands back its launch coordinates.
   *
   * The result is **server-only**: `launch` carries the Mini App's real origin,
   * the credential its own loopback guard demands and the header that credential
   * is read from. `server/operation/handlers/miniapp.ts` turns it into a proxy
   * and answers the browser with that proxy's URL; nothing in `launch` may be
   * copied into a response. The `signal` is the requesting frame's, so a client
   * that goes away stops waiting on a start.
   */
  openMiniApp?(request: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<WebuiMiniAppLaunch>;
  /**
   * Transcribe one PCM utterance from a framed page.
   *
   * The server handler hands this to the proxy's speech route; the runtime checks
   * the microphone switch, the size ceiling and the provider. Partial text is
   * delivered as it arrives; the promise settles with the final transcript.
   */
  transcribeMiniAppSpeech?(request: {
    readonly pluginId: string;
    readonly pcm: Uint8Array;
    readonly signal?: AbortSignal;
    readonly onPartial?: (text: string) => void;
  }): Promise<string>;
  /** Stops one Mini App. The caller closes its proxy. */
  stopMiniApp?(request: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
  /**
   * The full Mini App surface snapshot the service observed across its clients.
   *
   * Optional because an older runtime has no memory protection to inform; the
   * server treats a missing member as a host that never sleeps protected apps.
   */
  reportMiniAppSurfaces?(input: {
    readonly tabs: readonly MiniAppVisibleSurface[];
  }): Promise<{ readonly success: true }>;
  /**
   * Restarts one Mini App in place.
   *
   * The replacement is a new runtime generation with its own launch credential,
   * so the server re-opens the proxy around this call; the member itself only
   * forwards the mutation.
   */
  restartMiniApp?(request: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
  /**
   * Applies a pending package update.
   *
   * Refused by the runtime with `MINIAPP_NO_UPDATE` when the accepted package is
   * already current; the server keeps that code so the client can say so.
   */
  updateMiniApp?(request: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
  /**
   * One package's declared Mini App permissions with the stored switches.
   *
   * Optional with the rest of the cell, and refused separately: a host that serves
   * Mini Apps but cannot answer this still shows a catalogue, so the permission
   * operations refuse alone (`MINIAPP_CAPABILITY_ABSENT`) instead of taking the
   * whole surface down with them.
   */
  listMiniAppPermissions?(pluginId: string): Promise<WebuiMiniAppPermissionList>;
  /** Stores one switch; the reply is the list as it now stands. */
  setMiniAppPermission?(request: {
    readonly pluginId: string;
    readonly permission: string;
    readonly enabled: boolean;
  }): Promise<WebuiMiniAppPermissionList>;
  /**
   * One package's permission list, as another client changes it.
   *
   * Emits the current list immediately, then the full list after every stored
   * change. A Host without this member lets `watchMiniAppPermissions` refuse
   * with `capability_unavailable` instead of pretending the list cannot change.
   */
  watchMiniAppPermissions?(
    input: { readonly pluginId: string },
    onFrame: (list: WebuiMiniAppPermissionList) => void,
    onFailure?: (error: Error) => void,
  ): () => void;
  /**
   * One request from a framed page's tool channel.
   *
   * Separate from the permission cell: a Host can publish switches before it composes
   * the channel, and the page then hears `capability_unavailable` for tools while its
   * switches still list and set. The answer is the channel's own shape (`unknown` here),
   * which the handler wraps into the page's `ok` / `ok: false` contract.
   */
  miniAppToolCall?(request: {
    readonly pluginId: string;
    readonly method: "list" | "request" | "call";
    readonly name?: string;
    readonly names?: readonly string[];
    readonly arguments?: unknown;
  }): Promise<WebuiMiniAppToolValue>;
  /**
   * The tool prompts waiting for a person, pushed whenever the list changes.
   *
   * A subscription, not a read: a prompt appears while a page's call is already waiting,
   * and it leaves when someone answers it or it times out. `onFailure` fires when the
   * host has no channel at all, which is a different state from an empty list.
   */
  watchMiniAppToolApprovals?(
    onFrame: (frame: WebuiMiniAppToolApprovalFrame) => void,
    onFailure?: (error: Error) => void,
  ): () => void;
  /** One answer to one prompt. The prompt it names is settled by it. */
  replyMiniAppToolApproval?(
    input: WebuiMiniAppToolApprovalAnswer,
  ): Promise<{ readonly success: true }>;
  /**
   * The Mini App Agent API: what a page's `window.mcode.miniapp.agent` reaches.
   *
   * One capability with nine members, all optional together — a host composed
   * without `miniAppAgent` has none of them, and the operations answer
   * `capability_unavailable` rather than pretending a turn happened. `caller` is
   * always the identity the service resolved for the page: never page-supplied.
   */
  runMiniAppAgentTurn?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
    readonly text: string;
    /** Continue one of the plugin's sessions; absent creates one. */
    readonly sessionId?: string;
    /** Only when creating: the agent the session is bound to. */
    readonly agent?: string;
    readonly model?: MiniAppAgentModelSelection;
    readonly signal?: AbortSignal;
    /**
     * The page's event listener, present only when the page asked to observe.
     *
     * The runtime counts a subscribed run as the party able to answer its
     * permission and questionnaire asks, so a call with no listener must arrive
     * with none: attaching one to collect the result would make every ask wait on
     * a page that is not reading.
     */
    readonly onEvent?: (event: MiniAppAgentRunEvent) => void;
  }): Promise<MiniAppAgentRunResult>;
  /** The continuation turn a questionnaire answer starts; followed like a run. */
  answerMiniAppAgentQuestion?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
    readonly sessionId: string;
    readonly requestId: string;
    readonly answers: readonly AskQuestionnaireReplyAnswer[];
    readonly model?: MiniAppAgentModelSelection;
    readonly signal?: AbortSignal;
    readonly onEvent?: (event: MiniAppAgentRunEvent) => void;
  }): Promise<MiniAppAgentRunResult>;
  /** Decides one pending permission ask. `allowOnce` or `deny`, never a global rule. */
  replyMiniAppAgentPermission?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
    readonly sessionId: string;
    readonly requestId: string;
    readonly decision: MiniAppAgentPermissionDecision;
  }): Promise<void>;
  /**
   * Proves the plugin owns the session and that the caller has a host session to
   * show it in. Showing it is the UI's act and is reported separately.
   */
  openMiniAppAgentSession?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
    readonly sessionId: string;
  }): Promise<{ readonly sessionId: string; readonly hostSessionId: string }>;
  /** The UI now shows that session, so its asks are answerable. Idempotent. */
  panelOpenedMiniAppAgentSession?(input: {
    readonly sessionId: string;
    readonly hostSessionId: string;
  }): Promise<void>;
  /** The UI stopped showing it. Idempotent. */
  panelClosedMiniAppAgentSession?(input: {
    readonly sessionId: string;
    readonly hostSessionId: string;
  }): Promise<void>;
  /** The models a run may switch to, the default, and a page's host model. */
  listMiniAppAgentModels?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
  }): Promise<MiniAppAgentModels>;
  /** The agents a new Mini App session may be created for. */
  listMiniAppAgentAgents?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
  }): Promise<MiniAppAgentAgents>;
  /** The read-only host conversation bound to this page. */
  readMiniAppAgentSession?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
    readonly sessionId?: string;
  }): Promise<MiniAppAgentSessionContext | undefined>;
  /** The visible user conversations a Mini App may read. */
  listMiniAppAgentSessions?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
  }): Promise<MiniAppAgentSessions>;
  /** Settled activity events the page explicitly subscribed to. */
  observeMiniAppAgent?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
    readonly requestId: string;
    readonly all?: boolean;
    readonly sessionId?: string;
    readonly signal?: AbortSignal;
    readonly onEvent: (event: WebuiMiniAppAgentObserveEvent) => void;
  }): Promise<void>;
  /** A session without a turn; a `run` naming it continues it. */
  createMiniAppAgentSession?(input: {
    readonly caller: WebuiMiniAppAgentCaller;
    readonly agent?: string;
  }): Promise<{ readonly sessionId: string }>;
  /**
   * The six scheduled-task members (ADR 0027, "The WebUI surface").
   *
   * Required on the port and optional on the host, the same split `requestCompaction` uses: the
   * adapter resolves the host's optional member once and fails closed, so a caller never has to
   * ask whether this host could reach a Cron service.
   *
   * Every result is the WebUI's own DTO. The runtime's cron view types stop at
   * `harness/cron.ts`, because `shared/contracts/` — which the browser imports — may not name
   * them.
   */
  listCronTasks(request?: WebuiCronTaskListRequest): Promise<WebuiCronTaskPage>;
  createCronTask(request: WebuiCronTaskCreateRequest): Promise<WebuiCronTask>;
  updateCronTask(request: WebuiCronTaskUpdateRequest): Promise<WebuiCronTask>;
  deleteCronTask(request: WebuiCronTaskDeleteRequest): Promise<void>;
  runCronTaskNow(request: WebuiCronTaskRunRequest): Promise<WebuiCronRun>;
  listCronTaskRuns(request: WebuiCronRunListRequest): Promise<WebuiCronRunPage>;
  /**
   * The 接入 IM surface.
   *
   * The channel-bridge route table lives inside the runtime host. The
   * assembly supplies the client (see `runtime/channel-bridge.ts`), so the member is
   * unconditionally present on the port the service binds to.
   */
  listChannelConnections(): Promise<WebuiChannelConnectionList>;
  prepareChannelConnection(
    request: WebuiChannelPrepareRequest,
  ): Promise<WebuiChannelOperationResult>;
  connectChannel(request: WebuiChannelConnectRequest): Promise<WebuiChannelOperationResult>;
  disconnectChannelConnection(
    request: WebuiChannelConnectionRequest,
  ): Promise<WebuiChannelOperationResult>;
  deleteChannelConnection(
    request: WebuiChannelConnectionRequest,
  ): Promise<WebuiChannelOperationResult>;
  checkChannelConfig(
    request: WebuiChannelConfigCheckRequest,
  ): Promise<WebuiChannelConfigCheckResult>;
  getChannelMessageFilter(request: {
    readonly agent: string;
  }): Promise<WebuiChannelMessageFilter>;
  updateChannelMessageFilter(
    request: WebuiChannelMessageFilterRequest,
  ): Promise<WebuiChannelMessageFilter>;
  /**
   * The WeChat authorization the 接入 IM create flow shows a QR for, and the read of its state.
   *
   * The runtime owns both routes; these two members are how the browser reaches them.
   */
  startChannelWechatBind(
    request: WebuiChannelWechatBindStartRequest,
  ): Promise<WebuiChannelWechatBindStartResult>;
  getChannelWechatBindStatus(
    request: WebuiChannelWechatBindStatusRequest,
  ): Promise<WebuiChannelWechatBindStatusResult>;
  /**
   * The 远程控制 surface.
   *
   * Not a harness capability: the phone link is a host-side capability, owned by the service that
   * holds the socket to MiniMax's gateway. The assembly supplies the client (see
   * `runtime/remote-control.ts`), so the member is unconditionally present on the port the service
   * binds to.
   */
  getRemoteControlStatus(): Promise<WebuiRemoteControlStatus>;
  watchRemoteControlStatus(signal?: AbortSignal): Promise<WebuiWatchRemoteControlResult>;
  connectRemoteControl(
    request: WebuiRemoteControlConnectRequest,
  ): Promise<WebuiRemoteControlConnectResult>;
  disconnectRemoteControl(
    request: WebuiRemoteControlDisconnectRequest,
  ): Promise<WebuiRemoteControlOperationResult>;
  applyRemoteControlCredentials(
    request: WebuiRemoteControlCredentials,
  ): Promise<WebuiRemoteControlOperationResult>;
  reportRemoteControlBindingLost(): Promise<WebuiRemoteControlOperationResult>;
  getRemoteControlPendingUnbind(): Promise<WebuiRemoteControlPendingUnbind | null>;
  resolveRemoteControlUnbind(request: {
    readonly requestId: string;
    readonly confirmed: boolean;
  }): Promise<WebuiRemoteControlOperationResult>;
  publishRemoteControlComposerMode(
    request: WebuiRemoteControlComposerMode,
  ): Promise<{ readonly accepted: boolean }>;
  /**
   * The SSH surface.
   *
   * The assembly supplies the host-side client (see
   * `runtime/ssh/`), so the member is unconditionally present on the port the service binds to.
   */
  listSshConnections(): Promise<readonly WebuiSshConnection[]>;
  saveSshConnection(request: WebuiSshSaveConnectionRequest): Promise<WebuiSshSaveConnectionResult>;
  setSshConnectionEnabled(request: WebuiSshSetEnabledRequest): Promise<WebuiSshSaveConnectionResult>;
  removeSshConnection(request: {
    readonly alias: string;
  }): Promise<WebuiSshRemoveResult>;
  discoverSshHosts(): Promise<WebuiSshDiscovery>;
  probeSshConnection(request: { readonly alias: string }): Promise<WebuiSshProbeResult>;
  listSshDirectories(request: WebuiSshListDirectoriesRequest): Promise<WebuiSshListDirectoriesResult>;
  listSshProjects(): Promise<readonly WebuiSshProject[]>;
  saveSshProject(request: WebuiSshProjectRequest): Promise<WebuiSshProjectResult>;
  removeSshProject(request: { readonly id: string }): Promise<WebuiSshProjectResult>;
  openSshTerminal(request: {
    readonly alias: string;
    readonly path?: string;
  }): Promise<WebuiSshTerminalSession>;
  writeSshTerminal(request: {
    readonly terminalId: string;
    readonly data: string;
  }): Promise<{ readonly accepted: boolean }>;
  resizeSshTerminal(request: {
    readonly terminalId: string;
    readonly cols: number;
    readonly rows: number;
  }): Promise<{ readonly accepted: boolean }>;
  closeSshTerminal(request: {
    readonly terminalId: string;
  }): Promise<{ readonly accepted: boolean }>;
  /**
   * The remote terminal's output stream.
   *
   * `signal` is the requesting connection's lifetime, and the stream ends with it: a browser that
   * disconnected has no reader left, and an `iterator.return()` on a parked `next()` does not
   * interrupt it. Without the signal the watch stayed subscribed to a quiet session — and its
   * listener in the session's set — until the remote shell happened to print something.
   */
  watchSshTerminal(
    request: { readonly terminalId: string },
    signal?: AbortSignal,
  ): Promise<
    | {
        readonly ok: true;
        readonly source:
          | AsyncIterable<{ readonly data: string }>
          | Iterable<{ readonly data: string }>;
      }
    | {
        readonly ok: false;
        readonly status: number;
        readonly body: {
          readonly key?: string;
          readonly message: string;
          readonly detail?: string;
        };
      }
  >;
  /**
   * Release anything the port owns. The service calls this after closing
   * every transport-side resource so the harness can tear itself down in
   * the required order.
   */
  close(): Promise<void>;
}

/**
 * The refusal a host without the Mini App cell gives, everywhere it is given.
 *
 * Declared beside the capability itself because two layers answer it — the
 * adapter when the runtime's facade has no Mini App application, and the
 * dedicated handlers when the port has no member at all — and one message is
 * what keeps "this host has no Mini Apps" recognisable to a client regardless of
 * which of the two noticed it.
 */
export const MINIAPP_CAPABILITY_ABSENT =
  "runtime host does not expose the Mini App capability";

/**
 * The refusal a host with no Cron service gives, everywhere it is given.
 *
 * One message, declared beside the capability: a host composed without an owned Scheduler has no
 * Cron service, and the six scheduled-task members are all missing together. Saying so once is
 * what lets a client tell "this host cannot schedule anything" apart from "that task is gone".
 */
export const CRON_CAPABILITY_ABSENT = "runtime host does not expose scheduled tasks";

/**
 * The identity one Mini App page's call runs as.
 *
 * Resolved by the service from the presentation it issued — the plugin, the host
 * session the view belongs to, and the launch's own process generation — and never
 * taken from page content. `runId` is the launch's `runId`: the value the runtime
 * keys a Mini App's registered arena on, so a page caller shares the arena its own
 * process registered.
 */
export interface WebuiMiniAppAgentCaller {
  readonly pluginId: string;
  readonly runId: string;
  /** The session whose view framed the page; absent when the view names none. */
  readonly hostSessionId?: string;
}

/**
 * One Mini App launch, as the runtime hands it over.
 *
 * Declared here rather than in `shared/contracts/` on purpose: `credential` is a
 * live capability, and a shared contract is importable by the browser. Only the
 * server and the runtime may name this type; the wire carries
 * `WebuiMiniAppView`, which cannot express any of it.
 */
export interface WebuiMiniAppLaunch {
  readonly miniApp: WebuiMiniAppSummary;
  readonly launch: {
    /** The Mini App's own loopback origin. Never forwarded to a renderer. */
    readonly origin: string;
    readonly surfacePath: string;
    readonly runId: string;
    /** The credential the Mini App's guard demands. Injected by the proxy. */
    readonly credential: string;
    /**
     * Request header the guard reads it from. Carried with the credential so the
     * server never spells the header name twice, and never spells it differently
     * from the runtime that installed it.
     */
    readonly credentialHeader: string;
  };
}

/**
 * The narrow terminal-process port.
 *
 * The six terminal operations consume this port, not a concrete manager: the
 * registry must not depend on the class that happens to implement it. It lives
 * in this module — the runtime's port surface — because the layer matrix lets
 * `server` reach `runtime-port` and nothing else under `runtime/`, and the
 * service both receives the port and calls `disposeBySession` on shutdown.
 *
 * Every member is synchronous except `watch`, which is the delivery stream: the
 * operation handler drives it and the WebSocket server frames what it yields.
 */
export interface WebuiTerminalProcessPort {
  create(workspaceDir: string, cols?: number, rows?: number, workspaceTabId?: string): {
    readonly terminalId: string;
    readonly status: "running";
  };
  list(): readonly {
    readonly terminalId: string;
    readonly status: "running" | "exited";
    readonly output: string;
    readonly workspaceTabId?: string;
  }[];
  write(terminalId: string, data: string): { readonly success: true };
  resize(
    terminalId: string,
    cols: number,
    rows: number,
  ): { readonly success: true };
  dispose(terminalId: string): { readonly success: true };
  watch(
    terminalId: string,
    signal?: AbortSignal,
  ): AsyncIterable<{
    readonly terminalId: string;
    readonly data: string;
    readonly exited: boolean;
  }>;
  /** Ends every terminal this port owns. The service calls it on shutdown. */
  disposeBySession(): void;
}

/**
 * The narrow browser port.
 *
 * The browser operations consume this port rather than the browser service
 * itself, so the registry that serves them does not depend on the class that
 * happens to implement it. It lives in this module — the runtime's port
 * surface — because the layer matrix lets `server` reach `runtime-port` and
 * nothing else under `runtime/`.
 *
 * `watchFrames` is the delivery stream: the operation handler drives it and
 * the WebSocket server frames what it yields, the same way the terminal's
 * output is framed.
 *
 * Everything that touches a *selection* takes the run it belongs to. The
 * selection is scoped to the run (ADR 0019), so a port method that asked about
 * "the selected target" without naming a run would be asking about a target
 * that may belong to somebody else. `runId` is the Agent session id; the panel
 * sends the active run's, and the panel with no active run sends none.
 */
export interface WebuiBrowserPort {
  /** The four authorization switches, as they stand. */
  getAuthorization(): Promise<WebuiBrowserAuthorization>;
  /**
   * Writes one switch and applies its consequence: a surface that was turned
   * off stops, a surface that was turned on starts.
   */
  setAuthorization(
    input: Partial<WebuiBrowserAuthorization>,
  ): Promise<WebuiBrowserAuthorization>;
  /** Every target of one surface, with this run's selection marked. */
  listTargets(
    surface: WebuiBrowserSurface,
    runId?: string,
  ): Promise<WebuiBrowserTargetList>;
  /** Selects the target one run shows on a surface. */
  selectTarget(
    target: WebuiBrowserTargetId,
    runId?: string,
  ): Promise<WebuiBrowserTargetState>;
  /**
   * Forwards one input command.
   *
   * The command is validated before it is forwarded, and it is bound to the
   * target it was aimed at: an input aimed at a target that has since been
   * replaced is refused rather than delivered to the new page.
   */
  sendInput(
    command: WebuiBrowserInputCommand,
    runId?: string,
  ): Promise<{ readonly accepted: true }>;
  /**
   * Runs one browser command.
   *
   * The runtime decides whether the command is allowed: a restricted
   * browser-tool action, or a raw DevTools command under the Full CDP switch.
   * A command that is neither is refused, never forwarded on the chance that
   * the provider would accept it.
   */
  sendCommand(
    surface: WebuiBrowserSurface,
    command: string,
    params?: Record<string, unknown>,
  ): Promise<{ readonly accepted: true; readonly result?: unknown }>;
  /**
   * Runs one browser command against the target a **run** selected.
   *
   * The run id is not optional: a command that belongs to a run must act on
   * that run's page, and a selection belonging to somebody else is not a
   * substitute.
   */
  sendCommandToSelection(
    surface: WebuiBrowserSurface,
    runId: string,
    command: string,
    params?: Record<string, unknown>,
  ): Promise<{ readonly accepted: true; readonly result?: unknown }>;
  /**
   * Runs one browser command against a **named page**.
   *
   * This is what a web tab's toolbar sends. A web tab holds exactly one page,
   * so the tab is addressable and the person pressing back means the page they
   * are looking at — not a run's selection, and not the panel's own cell. The
   * target carries a generation, so a reference recorded before a navigation is
   * refused rather than answered against the page that moved.
   */
  sendCommandToTarget(
    surface: WebuiBrowserSurface,
    target: WebuiBrowserTargetId,
    command: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ readonly accepted: true; readonly result?: unknown }>;
  /**
   * Opens a page and answers with its identity.
   *
   * This is `open_tab` — the same call, the same switch and the same refusal
   * codes as the one a run's browser tools make, which is the whole point:
   * every web tab, the person's and the Agent's alike, is opened through one
   * gate.
   *
   * `opener` says which side asked, because the two sides have different cells:
   * an `agent` opener makes the page the run's selection, and a `person` opener
   * makes it the run's selection only when the run had none — the one bootstrap.
   * The run is optional because the person may have no run in view; absent means
   * the panel's own cell, and the bootstrap applies to it as it does to a run.
   */
  openWebTab(
    runId?: string,
    params?: Record<string, unknown>,
    signal?: AbortSignal,
    opener?: WebuiBrowserTabOpener,
  ): Promise<WebuiBrowserWebTabOpen>;
  /**
   * The live image stream of one **target**.
   *
   * The stream is keyed by the target rather than by the run: the client asks
   * for the page it is showing, so two tabs get their own pictures. The run's
   * selection still decides what the **Agent's** commands act on — the two are
   * different cells and this one does not move the other.
   */
  watchFrames(
    surface: WebuiBrowserSurface,
    target: WebuiBrowserTargetId,
    signal?: AbortSignal,
    viewport?: WebuiBrowserViewport,
  ): AsyncIterable<WebuiBrowserImageFrame>;
  /**
   * Closes the page a web tab is bound to.
   *
   * A tab the person closes does not leave a page behind in the browser, and
   * the runtime's page set follows the strip.
   */
  closeWebTab(target: WebuiBrowserTargetId): Promise<WebuiBrowserWebTabClose>;
  /**
   * The session's web tabs, as a snapshot, on a stream.
   *
   * The runtime owns the record of what the session has open: the strip
   * renders what this publishes rather than keeping a copy of its own, and a
   * snapshot is idempotent, so a client that reconnects reconciles against
   * it instead of drifting.
   */
  watchWebTabs(
    surface: WebuiBrowserSurface,
    runId?: string,
    signal?: AbortSignal,
  ): AsyncIterable<WebuiBrowserWebTabSnapshot>;
  /** What each surface can offer right now. */
  listCapabilities(): Promise<{
    readonly entries: readonly WebuiBrowserCapabilityEntry[];
  }>;
}
