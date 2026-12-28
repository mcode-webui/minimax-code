// Typed operation bindings and their executor.
//
// A binding is a *statically declared* one-to-one mapping from a wire
// operation to one runtime capability method. Nothing here enumerates runtime
// methods, and no request body can choose a runtime member: the group, the
// method and the operation name are fixed in the declaration before the
// callbacks are checked.
//
// The declaration helper fixes group → method → operation name, then checks
// the argument tuple against that method's parameters and the result mapper
// against the operation's declared response type. A wrong group, a wrong
// method, a wrong argument tuple or a wrong response mapper fails to compile.
// Binding declarations contain no `any`, no type assertions and no non-null
// assertions; the only registry-type erasure lives in `executeBinding`.
//
// The 16 operations that shape a response, degrade when a capability is absent
// or carry a stream/terminal/command shape keep dedicated handlers in
// `./handlers/`; they are not bindings.
import type { OperationSpec } from "../../shared/operation-names.js";
import { getDesignStateOperation, applyDesignActionOperation } from "./design.js";
import type {
  WebuiOperationRegistryEntry,
} from "./operation-contract.js";
import {
  versionOperation,
  listSessionsOperation,
  listVisibleProjectsOperation,
  getSidebarStateOperation,
  pinSidebarItemOperation,
  updateSidebarSectionOperation,
  createSidebarSectionOperation,
  deleteSidebarSectionOperation,
  moveSidebarItemOperation,
  setSidebarBlockOrderOperation,
  setSidebarSessionOrderOperation,
  setSidebarPinnedOrderOperation,
  renameProjectOperation,
  archiveProjectSessionsOperation,
  manageHiddenProjectsOperation,
  getSessionTreeOperation,
  createSessionOperation,
  getSessionOperation,
  getActiveTurnOperation,
} from "./session.js";
import {
  listWorkspaceFileTreeOperation,
  readWorkspaceFileOperation,
  getWorkspaceEnvironmentOperation,
  mutateWorkspaceGitOperation,
  getWorkspaceReviewSummaryOperation,
  listWorkspaceReviewFileDiffsOperation,
  getWorkspaceReviewFileContentOperation,
  searchWorkspaceReviewDiffsOperation,
  readCanvasOperation,
  applyCanvasOperation,
  readWorkspaceArchiveOperation,
  extractWorkspaceArchiveOperation,
} from "./workspace.js";
import {
  getSessionDiffOperation,
  getTurnDiffOperation,
  revertTurnDiffOperation,
  reapplyTurnDiffOperation,
  getSessionRewindPreviewOperation,
  rewindSessionOperation,
  editSessionMessageOperation,
} from "./messages.js";
import {
  isGoalEnabledOperation,
  getGoalOperation,
  createGoalOperation,
  patchGoalOperation,
  clearGoalOperation,
} from "./goal.js";
import { enqueueMessageOperation } from "./interaction.js";
import {
  listPendingPermissionsOperation,
  getPendingQuestionnaireOperation,
  replyPermissionOperation,
  replyQuestionnaireOperation,
  dismissQuestionnaireOperation,
} from "./questionnaire.js";
import {
  abortSessionOperation,
  listQueueMessagesOperation,
  deleteQueueItemOperation,
  steerQueueItemOperation,
  listModelsOperation,
  listSkillsOperation,
  selectModelOperation,
  getSessionUsageOperation,
} from "./queue.js";
import {
  createCronTaskOperation,
  deleteCronTaskOperation,
  listCronTaskRunsOperation,
  listCronTasksOperation,
  runCronTaskNowOperation,
  updateCronTaskOperation,
} from "./scheduling.js";
import {
  closeSshTerminalOperation,
  discoverSshHostsOperation,
  listSshConnectionsOperation,
  listSshDirectoriesOperation,
  listSshProjectsOperation,
  openSshTerminalOperation,
  probeSshConnectionOperation,
  removeSshConnectionOperation,
  removeSshProjectOperation,
  resizeSshTerminalOperation,
  saveSshConnectionOperation,
  saveSshProjectOperation,
  setSshConnectionEnabledOperation,
  writeSshTerminalOperation,
} from "./ssh.js";
import {
  applyRemoteControlCredentialsOperation,
  connectRemoteControlOperation,
  disconnectRemoteControlOperation,
  getRemoteControlPendingUnbindOperation,
  getRemoteControlStatusOperation,
  publishRemoteControlComposerModeOperation,
  reportRemoteControlBindingLostOperation,
  resolveRemoteControlUnbindOperation,
} from "./remote-control.js";
import {
  checkChannelConfigOperation,
  connectChannelOperation,
  deleteChannelConnectionOperation,
  disconnectChannelConnectionOperation,
  getChannelMessageFilterOperation,
  getChannelWechatBindStatusOperation,
  listChannelConnectionsOperation,
  prepareChannelConnectionOperation,
  startChannelWechatBindOperation,
  updateChannelMessageFilterOperation,
} from "./channel.js";
import { pluginManagementOperation } from "./plugin-management.js";
import { connectorAppsOperation } from "./connector-apps.js";
import { spaceOperation } from "./space.js";
import { extensionOperation } from "./extension.js";
import {
  getPermissionModeOperation,
  setPermissionModeOperation,
} from "./permission-mode.js";
import {
  getGlobalInstructionsOperation,
  setGlobalInstructionsOperation,
} from "./personalization.js";
import {
  getAgentMemoryOperation,
  setAgentMemoryOperation,
} from "./agent-memory.js";
import { getUserProfileOperation, setUserProfileOperation } from "./user-profile.js";
import {
  getMemorySettingsOperation,
  setMemorySettingsOperation,
} from "./memory-settings.js";
import {
  getPtcSwitchOperation,
  setPtcSwitchOperation,
} from "./ptc-settings.js";
import {
  getPromptSuggestionOperation,
  cancelPromptSuggestionOperation,
  getPromptSuggestionEnabledOperation,
  setPromptSuggestionEnabledOperation,
  getMiniAppSuggestionEnabledOperation,
  setMiniAppSuggestionEnabledOperation,
} from "./prompt-suggestion.js";
import { archiveSessionOperation, deleteSessionOperation, updateSessionOperation, getSessionForkOptionsOperation, forkSessionOperation } from "./session.js";
import { toWebuiModelProviderViews } from "../projections/model-provider.js";
import { listUserModelProvidersOperation, createUserModelProviderOperation, updateUserModelProviderOperation, deleteUserModelProviderOperation, testUserModelProviderOperation, testUserModelOperation, discoverUserModelsCandidateOperation, saveUserModelProviderCandidateOperation, listProviderPresetsOperation, getMiniMaxApiKeyStatusOperation, upsertMiniMaxApiKeyOperation, getCodexOAuthStatusOperation, getMiniMaxModelSourceOperation, setMiniMaxModelSourceOperation, testUserModelCandidateOperation, revealModelProviderApiKeyOperation, startCodexOAuthLoginOperation, cancelCodexOAuthLoginOperation, refreshModelsOperation } from "./provider.js";
import {
  getSigninPanelOperation,
  claimSigninOperation,
  signOutOperation,
  beginAccountLoginOperation,
  getAccountLoginStatusOperation,
  cancelAccountLoginOperation,
  listAccountsOperation,
  switchAccountOperation,
  getUsageQuotaOperation,
  getAccountStatusOperation,
  getCreditFallbackOperation,
  setCreditFallbackOperation,
  listResetCardsOperation,
  useResetCardOperation,
  queryResetCardFlowsOperation,
  getAccountUsageSummaryOperation,
  getAccountProfileOperation,
} from "./account.js";

import {
  lanMeshGetPairingQrOperation,
  lanMeshGetSettingsOperation,
  lanMeshListDevicesOperation,
  lanMeshRequestPairOperation,
  lanMeshRespondPairOperation,
  lanMeshSetSettingsOperation,
  lanMeshUnpairOperation,
} from "./lan-mesh.js";
import {
  lanDesktopGetStatusOperation,
  lanDesktopGetUiTreeOperation,
  lanDesktopInvokeToolOperation,
  lanDesktopSendInputOperation,
  lanDesktopSetBrakeOperation,
} from "./lan-desktop.js";
import {
  lanHiveCreateRoomOperation,
  lanHiveCreateTaskOperation,
  lanHiveDeleteRoomOperation,
  lanHiveDispatchRoomOperation,
  lanHiveGetSnapshotOperation,
  lanHiveResolveApprovalOperation,
  lanHiveSetSeatPermissionOperation,
  lanHiveSubmitApprovalOperation,
  lanHiveUpdateTaskOperation,
} from "./lan-hive.js";
import {
  bind,
  executeBinding,
  optionalPolicy,
  type MethodKeys,
  type RuntimeGroups,
  type WebuiOperationBinding,
  type WebuiOperationPort,
} from "./binding-mechanism.js";

/**
 * The mechanism — the port view, the capability groups, the declaration helper
 * and the executor — lives in `./binding-mechanism.js` (the generic half and
 * this 86-row table change for different reasons). It is re-exported here so
 * the registry, the dedicated handlers and the tests keep their import path.
 */
export { bind, executeBinding } from "./binding-mechanism.js";
export type {
  MissingPolicy,
  OperationDescriptor,
  RuntimeGroups,
  WebuiOperationBinding,
  WebuiOperationPort,
} from "./binding-mechanism.js";

// ---------------------------------------------------------------------------
// Binding declarations — 93 operations (the other 16 keep dedicated handlers)
// ---------------------------------------------------------------------------

const identity = <T>(value: T): T => value;

export const WEBUI_OPERATION_BINDINGS = {
  // version
  version: bind("version")("version")("version")({
    operation: versionOperation,
    args: () => [],
    result: identity,
  }),

  // sessions
  listSessions: bind("sessions")("listSessions")("listSessions")({
    operation: listSessionsOperation,
    args: (body) => [body],
    result: identity,
  }),
  listVisibleProjects: bind("sessions")("listVisibleProjects")("listVisibleProjects")({
    operation: listVisibleProjectsOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "listVisibleProjects",
      "runtime host does not expose project listing",
    ),
  }),
  getSidebarState: bind("sessions")("getSidebarState")("getSidebarState")({
    operation: getSidebarStateOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getSidebarState",
      "runtime host does not expose sidebar state",
    ),
  }),
  pinSidebarItem: bind("sessions")("pinSidebarItem")("pinSidebarItem")({
    operation: pinSidebarItemOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "pinSidebarItem",
      "runtime host does not expose sidebar pinning",
    ),
  }),
  updateSidebarSection: bind("sessions")("updateSidebarSection")("updateSidebarSection")({
    operation: updateSidebarSectionOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "updateSidebarSection",
      "runtime host does not expose sidebar sections",
    ),
  }),
  createSidebarSection: bind("sessions")("createSidebarSection")("createSidebarSection")({
    operation: createSidebarSectionOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "createSidebarSection",
      "runtime host does not expose sidebar sections",
    ),
  }),
  deleteSidebarSection: bind("sessions")("deleteSidebarSection")("deleteSidebarSection")({
    operation: deleteSidebarSectionOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "deleteSidebarSection",
      "runtime host does not expose sidebar sections",
    ),
  }),
  moveSidebarItem: bind("sessions")("moveSidebarItem")("moveSidebarItem")({
    operation: moveSidebarItemOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "moveSidebarItem",
      "runtime host does not expose sidebar sections",
    ),
  }),
  setSidebarBlockOrder: bind("sessions")("setSidebarBlockOrder")("setSidebarBlockOrder")({
    operation: setSidebarBlockOrderOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setSidebarBlockOrder",
      "runtime host does not expose sidebar sections",
    ),
  }),
  setSidebarSessionOrder: bind("sessions")("setSidebarSessionOrder")("setSidebarSessionOrder")({
    operation: setSidebarSessionOrderOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setSidebarSessionOrder",
      "runtime host does not expose sidebar sections",
    ),
  }),
  setSidebarPinnedOrder: bind("sessions")("setSidebarPinnedOrder")("setSidebarPinnedOrder")({
    operation: setSidebarPinnedOrderOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setSidebarPinnedOrder",
      "runtime host does not expose pinned item ordering",
    ),
  }),
  renameProject: bind("sessions")("renameProject")("renameProject")({
    operation: renameProjectOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "renameProject",
      "runtime host does not expose project renaming",
    ),
  }),
  archiveProjectSessions: bind("sessions")("archiveProjectSessions")("archiveProjectSessions")({
    operation: archiveProjectSessionsOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy("archiveProjectSessions", "runtime host does not expose project archiving"),
  }),
  manageHiddenProjects: bind("sessions")("manageHiddenProjects")("manageHiddenProjects")({
    operation: manageHiddenProjectsOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy("manageHiddenProjects", "runtime host does not expose project recovery"),
  }),
  getSessionTree: bind("sessions")("getSessionTree")("getSessionTree")({
    operation: getSessionTreeOperation,
    args: (body) => [body],
    result: identity,
  }),
  createSession: bind("sessions")("createSession")("createSession")({
    operation: createSessionOperation,
    args: (body) => [body],
    result: identity,
  }),
  getSession: bind("sessions")("getSession")("getSession")({
    operation: getSessionOperation,
    args: (body) => [body],
    result: identity,
  }),
  getActiveTurn: bind("execution")("getActiveTurn")("getActiveTurn")({
    operation: getActiveTurnOperation,
    args: (body) => [body],
    result: identity,
  }),
  getSessionDiff: bind("sessions")("getSessionDiff")("getSessionDiff")({
    operation: getSessionDiffOperation,
    args: (body) => [body],
    result: identity,
  }),
  getTurnDiff: bind("sessions")("getTurnDiff")("getTurnDiff")({
    operation: getTurnDiffOperation,
    args: (body) => [body],
    result: identity,
  }),
  revertTurnDiff: bind("sessions")("revertTurnDiff")("revertTurnDiff")({
    operation: revertTurnDiffOperation,
    args: (body) => [body],
    result: identity,
  }),
  reapplyTurnDiff: bind("sessions")("reapplyTurnDiff")("reapplyTurnDiff")({
    operation: reapplyTurnDiffOperation,
    args: (body) => [body],
    result: identity,
  }),
  getSessionRewindPreview: bind("sessions")("getSessionRewindPreview")(
    "getSessionRewindPreview",
  )({
    operation: getSessionRewindPreviewOperation,
    args: (body) => [body],
    result: identity,
  }),
  rewindSession: bind("sessions")("rewindSession")("rewindSession")({
    operation: rewindSessionOperation,
    args: (body) => [body],
    result: identity,
  }),
  editSessionMessage: bind("sessions")("editSessionMessage")("editSessionMessage")({
    operation: editSessionMessageOperation,
    args: (body) => [body],
    result: identity,
  }),
  archiveSession: bind("sessions")("archiveSession")("archiveSession")({
    operation: archiveSessionOperation,
    args: (body) => [body],
    result: identity,
  }),
  deleteSession: bind("sessions")("deleteSession")("deleteSession")({
    operation: deleteSessionOperation,
    args: (body) => [body],
    result: identity,
  }),
  updateSession: bind("sessions")("updateSession")("updateSession")({
    operation: updateSessionOperation,
    args: (body) => [body],
    result: identity,
  }),
  getSessionForkOptions: bind("sessions")("getSessionForkOptions")(
    "getSessionForkOptions",
  )({
    operation: getSessionForkOptionsOperation,
    args: (body) => [body],
    result: identity,
  }),
  forkSession: bind("sessions")("forkSession")("forkSession")({
    operation: forkSessionOperation,
    args: (body) => [body],
    result: identity,
  }),

  // goal
  isGoalEnabled: bind("goal")("isGoalEnabled")("isGoalEnabled")({
    operation: isGoalEnabledOperation,
    args: () => [],
    result: identity,
  }),
  getGoal: bind("goal")("getGoal")("getGoal")({
    operation: getGoalOperation,
    args: (body) => [body],
    result: identity,
  }),
  createGoal: bind("goal")("createGoal")("createGoal")({
    operation: createGoalOperation,
    args: (body) => [body],
    result: identity,
  }),
  patchGoal: bind("goal")("patchGoal")("patchGoal")({
    operation: patchGoalOperation,
    args: (body) => [body],
    result: identity,
  }),
  clearGoal: bind("goal")("clearGoal")("clearGoal")({
    operation: clearGoalOperation,
    args: (body) => [body],
    result: identity,
  }),

  // workspace
  listWorkspaceFileTree: bind("workspace")("listWorkspaceFileTree")(
    "listWorkspaceFileTree",
  )({
    operation: listWorkspaceFileTreeOperation,
    args: (body) => [body],
    result: identity,
  }),
  readWorkspaceFile: bind("workspace")("readWorkspaceFile")("readWorkspaceFile")({
    operation: readWorkspaceFileOperation,
    args: (body) => [body],
    result: identity,
  }),
  getWorkspaceEnvironment: bind("workspace")("getWorkspaceEnvironment")(
    "getWorkspaceEnvironment",
  )({
    operation: getWorkspaceEnvironmentOperation,
    args: (body) => [body],
    result: identity,
  }),
  mutateWorkspaceGit: bind("workspace")("mutateWorkspaceGit")("mutateWorkspaceGit")({
    operation: mutateWorkspaceGitOperation,
    args: (body) => [body],
    result: identity,
  }),
  getWorkspaceReviewSummary: bind("workspace")("getWorkspaceReviewSummary")(
    "getWorkspaceReviewSummary",
  )({
    operation: getWorkspaceReviewSummaryOperation,
    args: (body) => [body],
    result: identity,
  }),
  listWorkspaceReviewFileDiffs: bind("workspace")("listWorkspaceReviewFileDiffs")(
    "listWorkspaceReviewFileDiffs",
  )({
    operation: listWorkspaceReviewFileDiffsOperation,
    args: (body) => [body],
    result: identity,
  }),
  getWorkspaceReviewFileContent: bind("workspace")("getWorkspaceReviewFileContent")(
    "getWorkspaceReviewFileContent",
  )({
    operation: getWorkspaceReviewFileContentOperation,
    args: (body) => [body],
    result: identity,
  }),
  searchWorkspaceReviewDiffs: bind("workspace")("searchWorkspaceReviewDiffs")(
    "searchWorkspaceReviewDiffs",
  )({
    operation: searchWorkspaceReviewDiffsOperation,
    args: (body) => [body],
    result: identity,
  }),
  readCanvas: bind("workspace")("readCanvas")("readCanvas")({
    operation: readCanvasOperation,
    args: (body) => [body],
    result: identity,
  }),
  getDesignState: bind("design")("getDesignState")("getDesignState")({ operation: getDesignStateOperation, args: (body) => [body], result: identity }),
  applyDesignAction: bind("design")("applyDesignAction")("applyDesignAction")({ operation: applyDesignActionOperation, args: (body) => [body], result: identity }),
  applyCanvas: bind("workspace")("applyCanvas")("applyCanvas")({
    operation: applyCanvasOperation,
    args: (body) => [body],
    result: identity,
  }),
  readWorkspaceArchive: bind("workspace")("readWorkspaceArchive")(
    "readWorkspaceArchive",
  )({
    operation: readWorkspaceArchiveOperation,
    args: (body) => [body],
    result: identity,
  }),
  extractWorkspaceArchive: bind("workspace")("extractWorkspaceArchive")(
    "extractWorkspaceArchive",
  )({
    operation: extractWorkspaceArchiveOperation,
    args: (body) => [body],
    result: identity,
  }),

  // execution (non-stream)
  enqueueMessage: bind("execution")("enqueueMessage")("enqueueMessage")({
    operation: enqueueMessageOperation,
    args: (body) => [body],
    result: identity,
  }),
  abortSession: bind("execution")("abortSession")("abortSession")({
    operation: abortSessionOperation,
    args: (body) => [body],
    result: identity,
  }),
  listQueueMessages: bind("execution")("listQueueMessages")("listQueueMessages")({
    operation: listQueueMessagesOperation,
    args: (body) => [body],
    result: identity,
  }),
  deleteQueueItem: bind("execution")("deleteQueueItem")("deleteQueueItem")({
    operation: deleteQueueItemOperation,
    args: (body) => [body],
    result: identity,
  }),
  steerQueueItem: bind("execution")("steerQueueItem")("steerQueueItem")({
    operation: steerQueueItemOperation,
    args: (body) => [body],
    result: identity,
  }),

  // interactions
  listPendingPermissions: bind("interactions")("listPendingPermissions")(
    "listPendingPermissions",
  )({
    operation: listPendingPermissionsOperation,
    args: () => [],
    result: identity,
  }),
  getPendingQuestionnaire: bind("interactions")("getPendingQuestionnaire")(
    "getPendingQuestionnaire",
  )({
    operation: getPendingQuestionnaireOperation,
    args: (body) => [body],
    result: identity,
  }),
  replyPermission: bind("interactions")("replyPermission")("replyPermission")({
    operation: replyPermissionOperation,
    args: (body) => [body],
    result: identity,
  }),
  replyQuestionnaire: bind("interactions")("replyQuestionnaire")(
    "replyQuestionnaire",
  )({
    operation: replyQuestionnaireOperation,
    args: (body) => [body],
    result: identity,
  }),
  dismissQuestionnaire: bind("interactions")("dismissQuestionnaire")(
    "dismissQuestionnaire",
  )({
    operation: dismissQuestionnaireOperation,
    args: (body) => [body],
    result: identity,
  }),

  // models
  listModels: bind("models")("listModels")("listModels")({
    operation: listModelsOperation,
    args: (body) => [body],
    result: identity,
  }),
  selectModel: bind("models")("selectModel")("selectModel")({
    operation: selectModelOperation,
    args: (body) => [body],
    result: identity,
  }),
  listSkills: bind("models")("listSkills")("listSkills")({
    operation: listSkillsOperation,
    args: (body) => [body],
    result: identity,
  }),

  // scheduling (ADR 0027). The list is the first slice; the mutations join this group in their own
  // tickets. A host without a Cron service still has the port member — the adapter refuses with one
  // `capability_unavailable`, so no `missing:` policy is needed here.
  listCronTasks: bind("scheduling")("listCronTasks")("listCronTasks")({
    operation: listCronTasksOperation,
    args: (body) => [body],
    result: identity,
  }),
  createCronTask: bind("scheduling")("createCronTask")("createCronTask")({
    operation: createCronTaskOperation,
    args: (body) => [body],
    result: identity,
  }),
  updateCronTask: bind("scheduling")("updateCronTask")("updateCronTask")({
    operation: updateCronTaskOperation,
    args: (body) => [body],
    result: identity,
  }),
  deleteCronTask: bind("scheduling")("deleteCronTask")("deleteCronTask")({
    operation: deleteCronTaskOperation,
    args: (body) => [body],
    // The runtime answers with nothing; the wire says what happened.
    result: () => ({ success: true as const }),
  }),
  runCronTaskNow: bind("scheduling")("runCronTaskNow")("runCronTaskNow")({
    operation: runCronTaskNowOperation,
    args: (body) => [body],
    result: identity,
  }),
  listCronTaskRuns: bind("scheduling")("listCronTaskRuns")("listCronTaskRuns")({
    operation: listCronTaskRunsOperation,
    args: (body) => [body],
    result: identity,
  }),

  // ssh. The hosts, the projects and the remote terminal. The SSH runtime is host-side — the
  // adapter owns it and builds it from the host's data directory — so a host without a data
  // directory refuses every member with one `capability_unavailable`, and no `missing:` policy
  // is needed here.
  listSshConnections: bind("ssh")("listSshConnections")("listSshConnections")({
    operation: listSshConnectionsOperation,
    args: () => [],
    result: identity,
  }),
  saveSshConnection: bind("ssh")("saveSshConnection")("saveSshConnection")({
    operation: saveSshConnectionOperation,
    args: (body) => [body],
    result: identity,
  }),
  setSshConnectionEnabled: bind("ssh")("setSshConnectionEnabled")("setSshConnectionEnabled")({
    operation: setSshConnectionEnabledOperation,
    args: (body) => [body],
    result: identity,
  }),
  removeSshConnection: bind("ssh")("removeSshConnection")("removeSshConnection")({
    operation: removeSshConnectionOperation,
    args: (body) => [body],
    result: identity,
  }),
  discoverSshHosts: bind("ssh")("discoverSshHosts")("discoverSshHosts")({
    operation: discoverSshHostsOperation,
    args: () => [],
    result: identity,
  }),
  probeSshConnection: bind("ssh")("probeSshConnection")("probeSshConnection")({
    operation: probeSshConnectionOperation,
    args: (body) => [body],
    result: identity,
  }),
  listSshDirectories: bind("ssh")("listSshDirectories")("listSshDirectories")({
    operation: listSshDirectoriesOperation,
    args: (body) => [body],
    result: identity,
  }),
  listSshProjects: bind("ssh")("listSshProjects")("listSshProjects")({
    operation: listSshProjectsOperation,
    args: () => [],
    result: identity,
  }),
  saveSshProject: bind("ssh")("saveSshProject")("saveSshProject")({
    operation: saveSshProjectOperation,
    args: (body) => [body],
    result: identity,
  }),
  removeSshProject: bind("ssh")("removeSshProject")("removeSshProject")({
    operation: removeSshProjectOperation,
    args: (body) => [body],
    result: identity,
  }),
  openSshTerminal: bind("ssh")("openSshTerminal")("openSshTerminal")({
    operation: openSshTerminalOperation,
    args: (body) => [body],
    result: identity,
  }),
  writeSshTerminal: bind("ssh")("writeSshTerminal")("writeSshTerminal")({
    operation: writeSshTerminalOperation,
    args: (body) => [body],
    result: identity,
  }),
  resizeSshTerminal: bind("ssh")("resizeSshTerminal")("resizeSshTerminal")({
    operation: resizeSshTerminalOperation,
    args: (body) => [body],
    result: identity,
  }),
  closeSshTerminal: bind("ssh")("closeSshTerminal")("closeSshTerminal")({
    operation: closeSshTerminalOperation,
    args: (body) => [body],
    result: identity,
  }),

  // channels. The IM binding belongs to the runtime's owner policy: a host whose owner does not
  // assemble the channel service has no bridge, and the adapter refuses with one
  // `capability_unavailable` instead of answering an empty client list that reads as "nothing is
  // bound".
  listChannelConnections: bind("channels")("listChannelConnections")("listChannelConnections")({
    operation: listChannelConnectionsOperation,
    args: () => [],
    result: identity,
  }),
  prepareChannelConnection: bind("channels")("prepareChannelConnection")("prepareChannelConnection")({
    operation: prepareChannelConnectionOperation,
    args: (body) => [body],
    result: identity,
  }),
  connectChannel: bind("channels")("connectChannel")("connectChannel")({
    operation: connectChannelOperation,
    args: (body) => [body],
    result: identity,
  }),
  disconnectChannelConnection: bind("channels")("disconnectChannelConnection")("disconnectChannelConnection")({
    operation: disconnectChannelConnectionOperation,
    args: (body) => [body],
    result: identity,
  }),
  deleteChannelConnection: bind("channels")("deleteChannelConnection")("deleteChannelConnection")({
    operation: deleteChannelConnectionOperation,
    args: (body) => [body],
    result: identity,
  }),
  checkChannelConfig: bind("channels")("checkChannelConfig")("checkChannelConfig")({
    operation: checkChannelConfigOperation,
    args: (body) => [body],
    result: identity,
  }),
  getChannelMessageFilter: bind("channels")("getChannelMessageFilter")("getChannelMessageFilter")({
    operation: getChannelMessageFilterOperation,
    args: (body) => [body],
    result: identity,
  }),
  startChannelWechatBind: bind("channels")("startChannelWechatBind")("startChannelWechatBind")({
    operation: startChannelWechatBindOperation,
    args: (body) => [body],
    result: identity,
  }),
  getChannelWechatBindStatus: bind("channels")("getChannelWechatBindStatus")("getChannelWechatBindStatus")({
    operation: getChannelWechatBindStatusOperation,
    args: (body) => [body],
    result: identity,
  }),
  updateChannelMessageFilter: bind("channels")("updateChannelMessageFilter")("updateChannelMessageFilter")({
    operation: updateChannelMessageFilterOperation,
    args: (body) => [body],
    result: identity,
  }),

  // remote control. The phone link is host-side — the adapter owns the bridge and the socket — so
  // a host without the link refuses every member with one `capability_unavailable`, and no
  // `missing:` policy is needed here. The status stream is a dedicated handler, not a binding.
  getRemoteControlStatus: bind("remoteControl")("getRemoteControlStatus")("getRemoteControlStatus")({
    operation: getRemoteControlStatusOperation,
    args: () => [],
    result: identity,
  }),
  connectRemoteControl: bind("remoteControl")("connectRemoteControl")("connectRemoteControl")({
    operation: connectRemoteControlOperation,
    args: (body) => [body],
    result: identity,
  }),
  disconnectRemoteControl: bind("remoteControl")("disconnectRemoteControl")("disconnectRemoteControl")({
    operation: disconnectRemoteControlOperation,
    args: (body) => [body],
    result: identity,
  }),
  applyRemoteControlCredentials: bind("remoteControl")("applyRemoteControlCredentials")("applyRemoteControlCredentials")({
    operation: applyRemoteControlCredentialsOperation,
    args: (body) => [body],
    result: identity,
  }),
  reportRemoteControlBindingLost: bind("remoteControl")("reportRemoteControlBindingLost")("reportRemoteControlBindingLost")({
    operation: reportRemoteControlBindingLostOperation,
    args: () => [],
    result: identity,
  }),
  getRemoteControlPendingUnbind: bind("remoteControl")("getRemoteControlPendingUnbind")("getRemoteControlPendingUnbind")({
    operation: getRemoteControlPendingUnbindOperation,
    args: () => [],
    result: identity,
  }),
  resolveRemoteControlUnbind: bind("remoteControl")("resolveRemoteControlUnbind")("resolveRemoteControlUnbind")({
    operation: resolveRemoteControlUnbindOperation,
    args: (body) => [body],
    result: identity,
  }),
  publishRemoteControlComposerMode: bind("remoteControl")("publishRemoteControlComposerMode")("publishRemoteControlComposerMode")({
    operation: publishRemoteControlComposerModeOperation,
    args: (body) => [body],
    result: identity,
  }),

  // plugins
  pluginManagement: bind("plugins")("pluginManagement")("pluginManagement")({
    operation: pluginManagementOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "pluginManagement",
      "runtime host does not expose plugin management",
    ),
  }),
  connectorApps: bind("plugins")("connectorApps")("connectorApps")({
    operation: connectorAppsOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "connectorApps",
      "runtime host does not expose connector applications",
    ),
  }),

  // space (资料空间)
  space: bind("space")("space")("space")({
    operation: spaceOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy("space", "runtime host does not expose Space"),
  }),

  // plugin extensions
  extension: bind("extension")("extension")("extension")({
    operation: extensionOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy("extension", "runtime host does not expose plugin extensions"),
  }),

  // settings
  getPermissionMode: bind("settings")("getPermissionMode")("getPermissionMode")({
    operation: getPermissionModeOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getPermissionMode",
      "runtime host does not expose permission mode reads",
    ),
  }),
  setPermissionMode: bind("settings")("setPermissionMode")("setPermissionMode")({
    operation: setPermissionModeOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setPermissionMode",
      "runtime host does not expose permission mode updates",
    ),
  }),
  getGlobalInstructions: bind("settings")("getGlobalInstructions")(
    "getGlobalInstructions",
  )({
    operation: getGlobalInstructionsOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getGlobalInstructions",
      "runtime host does not expose global instructions reads",
    ),
  }),
  setGlobalInstructions: bind("settings")("setGlobalInstructions")(
    "setGlobalInstructions",
  )({
    operation: setGlobalInstructionsOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setGlobalInstructions",
      "runtime host does not expose global instructions updates",
    ),
  }),
  getAgentMemory: bind("settings")("getAgentMemory")("getAgentMemory")({
    operation: getAgentMemoryOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "getAgentMemory",
      "runtime host does not expose agent memory reads",
    ),
  }),
  setAgentMemory: bind("settings")("setAgentMemory")("setAgentMemory")({
    operation: setAgentMemoryOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setAgentMemory",
      "runtime host does not expose agent memory updates",
    ),
  }),
  getUserProfile: bind("settings")("getUserProfile")("getUserProfile")({
    operation: getUserProfileOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getUserProfile",
      "runtime host does not expose user profile reads",
    ),
  }),
  setUserProfile: bind("settings")("setUserProfile")("setUserProfile")({
    operation: setUserProfileOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setUserProfile",
      "runtime host does not expose user profile updates",
    ),
  }),
  getMemorySettings: bind("settings")("getMemorySettings")("getMemorySettings")({
    operation: getMemorySettingsOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getMemorySettings",
      "runtime host does not expose memory settings",
    ),
  }),
  setMemorySettings: bind("settings")("setMemorySettings")("setMemorySettings")({
    operation: setMemorySettingsOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setMemorySettings",
      "runtime host does not expose memory settings updates",
    ),
  }),
  getPtcSwitch: bind("settings")("getPtcSwitch")("getPtcSwitch")({
    operation: getPtcSwitchOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getPtcSwitch",
      "runtime host does not expose the PTC switch",
    ),
  }),
  setPtcSwitch: bind("settings")("setPtcSwitch")("setPtcSwitch")({
    operation: setPtcSwitchOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setPtcSwitch",
      "runtime host does not expose PTC switch updates",
    ),
  }),
  getPromptSuggestion: bind("execution")("getPromptSuggestion")("getPromptSuggestion")({
    operation: getPromptSuggestionOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "getPromptSuggestion",
      "runtime host does not expose prompt suggestion reads",
    ),
  }),
  cancelPromptSuggestion: bind("execution")("cancelPromptSuggestion")("cancelPromptSuggestion")({
    operation: cancelPromptSuggestionOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "cancelPromptSuggestion",
      "runtime host does not expose prompt suggestion cancellation",
    ),
  }),
  getPromptSuggestionEnabled: bind("settings")("getPromptSuggestionEnabled")("getPromptSuggestionEnabled")({
    operation: getPromptSuggestionEnabledOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getPromptSuggestionEnabled",
      "runtime host does not expose the prompt suggestion switch",
    ),
  }),
  setPromptSuggestionEnabled: bind("settings")("setPromptSuggestionEnabled")("setPromptSuggestionEnabled")({
    operation: setPromptSuggestionEnabledOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setPromptSuggestionEnabled",
      "runtime host does not expose the prompt suggestion switch",
    ),
  }),
  getMiniAppSuggestionEnabled: bind("settings")("getMiniAppSuggestionEnabled")("getMiniAppSuggestionEnabled")({
    operation: getMiniAppSuggestionEnabledOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "getMiniAppSuggestionEnabled",
      "runtime host does not expose the Mini App suggestion switch",
    ),
  }),
  setMiniAppSuggestionEnabled: bind("settings")("setMiniAppSuggestionEnabled")("setMiniAppSuggestionEnabled")({
    operation: setMiniAppSuggestionEnabledOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "setMiniAppSuggestionEnabled",
      "runtime host does not expose the Mini App suggestion switch",
    ),
  }),

  // account
  getSessionUsage: bind("account")("getSessionUsage")("getSessionUsage")({
    operation: getSessionUsageOperation,
    args: (body) => [body],
    result: identity,
  }),
  getUsageQuota: bind("account")("getUsageQuota")("getUsageQuota")({
    operation: getUsageQuotaOperation,
    args: (body) => [body],
    result: identity,
  }),
  getCreditFallback: bind("account")("getCreditFallback")("getCreditFallback")({
    operation: getCreditFallbackOperation,
    args: (body) => [body],
    result: identity,
  }),
  setCreditFallback: bind("account")("setCreditFallback")("setCreditFallback")({
    operation: setCreditFallbackOperation,
    args: (body) => [body],
    result: identity,
  }),
  listResetCards: bind("account")("listResetCards")("listResetCards")({
    operation: listResetCardsOperation,
    args: (body) => [body],
    result: identity,
  }),
  useResetCard: bind("account")("useResetCard")("useResetCard")({
    operation: useResetCardOperation,
    args: (body) => [body],
    result: identity,
  }),
  queryResetCardFlows: bind("account")("queryResetCardFlows")("queryResetCardFlows")({
    operation: queryResetCardFlowsOperation,
    args: (body) => [body],
    result: identity,
  }),
  getAccountUsageSummary: bind("account")("getAccountUsageSummary")("getAccountUsageSummary")({
    operation: getAccountUsageSummaryOperation,
    args: (body) => [body],
    result: identity,
  }),
  getAccountProfile: bind("account")("getAccountProfile")("getAccountProfile")({
    operation: getAccountProfileOperation,
    args: (body) => [body],
    result: identity,
  }),
  getSigninPanel: bind("account")("getSigninPanel")("getSigninPanel")({
    operation: getSigninPanelOperation,
    args: (body) => [body],
    result: identity,
  }),
  claimSignin: bind("account")("claimSignin")("claimSignin")({
    operation: claimSigninOperation,
    args: (body) => [body],
    result: identity,
  }),
  getAccountStatus: bind("account")("getAccountStatus")("getAccountStatus")({
    operation: getAccountStatusOperation,
    args: (body) => [body],
    result: identity,
  }),
  beginAccountLogin: bind("account")("beginAccountLogin")("beginAccountLogin")({
    operation: beginAccountLoginOperation,
    args: (body) => [body],
    result: identity,
  }),
  getAccountLoginStatus: bind("account")("getAccountLoginStatus")(
    "getAccountLoginStatus",
  )({
    operation: getAccountLoginStatusOperation,
    args: (body) => [body],
    result: identity,
  }),
  cancelAccountLogin: bind("account")("cancelAccountLogin")("cancelAccountLogin")({
    operation: cancelAccountLoginOperation,
    args: (body) => [body],
    result: identity,
  }),
  listAccounts: bind("account")("listAccounts")("listAccounts")({
    operation: listAccountsOperation,
    args: () => [],
    result: identity,
  }),
  switchAccount: bind("account")("switchAccount")("switchAccount")({
    operation: switchAccountOperation,
    args: (body) => [body],
    result: identity,
  }),

  // providers
  listUserModelProviders: bind("providers")("listUserModelProviders")(
    "listUserModelProviders",
  )({
    operation: listUserModelProvidersOperation,
    args: () => [],
    // The runtime declares this read as untyped rows; the projection is what
    // makes the wire contract's `WebuiModelProviderView` true.
    result: toWebuiModelProviderViews,
  }),
  createUserModelProvider: bind("providers")("createUserModelProvider")(
    "createUserModelProvider",
  )({
    operation: createUserModelProviderOperation,
    args: (body) => [body],
    result: identity,
  }),
  updateUserModelProvider: bind("providers")("updateUserModelProvider")(
    "updateUserModelProvider",
  )({
    operation: updateUserModelProviderOperation,
    args: (body) => [body],
    result: identity,
  }),
  deleteUserModelProvider: bind("providers")("deleteUserModelProvider")(
    "deleteUserModelProvider",
  )({
    operation: deleteUserModelProviderOperation,
    args: (body) => [body.providerId],
    result: identity,
  }),
  testUserModelProvider: bind("providers")("testUserModelProvider")(
    "testUserModelProvider",
  )({
    operation: testUserModelProviderOperation,
    args: (body) => [body],
    result: identity,
  }),
  testUserModel: bind("providers")("testUserModel")("testUserModel")({
    operation: testUserModelOperation,
    args: (body) => [body],
    result: identity,
  }),
  discoverUserModelsCandidate: bind("providers")("discoverUserModelsCandidate")(
    "discoverUserModelsCandidate",
  )({
    operation: discoverUserModelsCandidateOperation,
    args: (body) => [body],
    result: identity,
  }),
  saveUserModelProviderCandidate: bind("providers")("saveUserModelProviderCandidate")(
    "saveUserModelProviderCandidate",
  )({
    operation: saveUserModelProviderCandidateOperation,
    args: (body) => [body],
    result: identity,
  }),
  listProviderPresets: bind("providers")("listProviderPresets")("listProviderPresets")({
    operation: listProviderPresetsOperation,
    args: () => [],
    result: identity,
  }),
  getMiniMaxApiKeyStatus: bind("providers")("getMiniMaxApiKeyStatus")(
    "getMiniMaxApiKeyStatus",
  )({
    operation: getMiniMaxApiKeyStatusOperation,
    args: () => [],
    result: identity,
  }),
  upsertMiniMaxApiKey: bind("providers")("upsertMiniMaxApiKey")("upsertMiniMaxApiKey")({
    operation: upsertMiniMaxApiKeyOperation,
    args: (body) => [body],
    result: identity,
  }),
  getCodexOAuthStatus: bind("providers")("getCodexOAuthStatus")("getCodexOAuthStatus")({
    operation: getCodexOAuthStatusOperation,
    args: () => [],
    result: identity,
  }),
  getMiniMaxModelSource: bind("providers")("getMiniMaxModelSource")(
    "getMiniMaxModelSource",
  )({
    operation: getMiniMaxModelSourceOperation,
    args: () => [],
    result: identity,
  }),
  setMiniMaxModelSource: bind("providers")("setMiniMaxModelSource")(
    "setMiniMaxModelSource",
  )({
    operation: setMiniMaxModelSourceOperation,
    args: (body) => [body],
    result: identity,
  }),
  testUserModelCandidate: bind("providers")("testUserModelCandidate")(
    "testUserModelCandidate",
  )({
    operation: testUserModelCandidateOperation,
    args: (body) => [body],
    result: identity,
  }),
  revealModelProviderApiKey: bind("providers")("revealModelProviderApiKey")(
    "revealModelProviderApiKey",
  )({
    operation: revealModelProviderApiKeyOperation,
    args: (body) => [body],
    result: identity,
  }),
  startCodexOAuthLogin: bind("providers")("startCodexOAuthLogin")(
    "startCodexOAuthLogin",
  )({
    operation: startCodexOAuthLoginOperation,
    args: (body) => [body],
    result: identity,
  }),
  cancelCodexOAuthLogin: bind("providers")("cancelCodexOAuthLogin")(
    "cancelCodexOAuthLogin",
  )({
    operation: cancelCodexOAuthLoginOperation,
    args: (body) => [body],
    result: identity,
  }),
  refreshModels: bind("providers")("refreshModels")("refreshModels")({
    operation: refreshModelsOperation,
    args: () => [],
    result: identity,
  }),

  // lanMesh (same-account zero-config LAN discovery and pairing)
  "lanMesh.getSettings": bind("lanMesh")("lanMeshGetSettings")("lanMesh.getSettings")({
    operation: lanMeshGetSettingsOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "lanMeshGetSettings",
      "runtime host does not expose LAN mesh settings",
    ),
  }),
  "lanMesh.setSettings": bind("lanMesh")("lanMeshSetSettings")("lanMesh.setSettings")({
    operation: lanMeshSetSettingsOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanMeshSetSettings",
      "runtime host does not expose LAN mesh settings",
    ),
  }),
  "lanMesh.listDevices": bind("lanMesh")("lanMeshListDevices")("lanMesh.listDevices")({
    operation: lanMeshListDevicesOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "lanMeshListDevices",
      "runtime host does not expose LAN mesh discovery",
    ),
  }),
  "lanMesh.getPairingQr": bind("lanMesh")("lanMeshGetPairingQr")("lanMesh.getPairingQr")({
    operation: lanMeshGetPairingQrOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "lanMeshGetPairingQr",
      "runtime host does not expose LAN mesh pairing",
    ),
  }),
  "lanMesh.requestPair": bind("lanMesh")("lanMeshRequestPair")("lanMesh.requestPair")({
    operation: lanMeshRequestPairOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanMeshRequestPair",
      "runtime host does not expose LAN mesh pairing",
    ),
  }),
  "lanMesh.respondPair": bind("lanMesh")("lanMeshRespondPair")("lanMesh.respondPair")({
    operation: lanMeshRespondPairOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanMeshRespondPair",
      "runtime host does not expose LAN mesh pairing",
    ),
  }),
  "lanMesh.unpair": bind("lanMesh")("lanMeshUnpair")("lanMesh.unpair")({
    operation: lanMeshUnpairOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanMeshUnpair",
      "runtime host does not expose LAN mesh pairing",
    ),
  }),
  "lanDesktop.getStatus": bind("lanDesktop")("lanDesktopGetStatus")("lanDesktop.getStatus")({
    operation: lanDesktopGetStatusOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanDesktopGetStatus",
      "runtime host does not expose LAN virtual desktop status",
    ),
  }),
  "lanDesktop.setBrake": bind("lanDesktop")("lanDesktopSetBrake")("lanDesktop.setBrake")({
    operation: lanDesktopSetBrakeOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanDesktopSetBrake",
      "runtime host does not expose LAN virtual desktop brake control",
    ),
  }),
  "lanDesktop.sendInput": bind("lanDesktop")("lanDesktopSendInput")("lanDesktop.sendInput")({
    operation: lanDesktopSendInputOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanDesktopSendInput",
      "runtime host does not expose LAN virtual desktop input",
    ),
  }),
  "lanDesktop.getUiTree": bind("lanDesktop")("lanDesktopGetUiTree")("lanDesktop.getUiTree")({
    operation: lanDesktopGetUiTreeOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanDesktopGetUiTree",
      "runtime host does not expose LAN virtual desktop UI tree",
    ),
  }),
  "lanDesktop.invokeTool": bind("lanDesktop")("lanDesktopInvokeTool")("lanDesktop.invokeTool")({
    operation: lanDesktopInvokeToolOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanDesktopInvokeTool",
      "runtime host does not expose LAN virtual desktop tools",
    ),
  }),
  "lanHive.getSnapshot": bind("lanHive")("lanHiveGetSnapshot")("lanHive.getSnapshot")({
    operation: lanHiveGetSnapshotOperation,
    args: () => [],
    result: identity,
    missing: optionalPolicy(
      "lanHiveGetSnapshot",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.createRoom": bind("lanHive")("lanHiveCreateRoom")("lanHive.createRoom")({
    operation: lanHiveCreateRoomOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveCreateRoom",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.deleteRoom": bind("lanHive")("lanHiveDeleteRoom")("lanHive.deleteRoom")({
    operation: lanHiveDeleteRoomOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveDeleteRoom",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.setSeatPermission": bind("lanHive")("lanHiveSetSeatPermission")("lanHive.setSeatPermission")({
    operation: lanHiveSetSeatPermissionOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveSetSeatPermission",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.createTask": bind("lanHive")("lanHiveCreateTask")("lanHive.createTask")({
    operation: lanHiveCreateTaskOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveCreateTask",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.updateTask": bind("lanHive")("lanHiveUpdateTask")("lanHive.updateTask")({
    operation: lanHiveUpdateTaskOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveUpdateTask",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.dispatchRoom": bind("lanHive")("lanHiveDispatchRoom")("lanHive.dispatchRoom")({
    operation: lanHiveDispatchRoomOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveDispatchRoom",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.submitApproval": bind("lanHive")("lanHiveSubmitApproval")("lanHive.submitApproval")({
    operation: lanHiveSubmitApprovalOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveSubmitApproval",
      "runtime host does not expose Agent Hive",
    ),
  }),
  "lanHive.resolveApproval": bind("lanHive")("lanHiveResolveApproval")("lanHive.resolveApproval")({
    operation: lanHiveResolveApprovalOperation,
    args: (body) => [body],
    result: identity,
    missing: optionalPolicy(
      "lanHiveResolveApproval",
      "runtime host does not expose Agent Hive",
    ),
  }),
} as const;

/** The operation names that keep dedicated handlers (not bindings). */
export const DEDICATED_OPERATION_NAMES = [
  "browseWorkspaceDirs",
  "createTerminal",
  "listTerminals",
  "writeTerminal",
  "resizeTerminal",
  "disposeTerminal",
  "watchTerminal",
  "runCommand",
  "signOut",
  "watchEvents",
  "getMessages",
  "sendMessage",
  "resumeSession",
  "listMiniApps",
  "openMiniApp",
  "stopMiniApp",
  "reportMiniAppSurfaces",
  "watchMiniAppAgentTurn",
  "miniAppAgentCall",
  // The two host-side streams: the phone link's live state and the remote
  // terminal's output. Both return a `{ stream }` envelope rather than a body.
  "watchRemoteControlStatus",
  "watchSshTerminal",
  "replyUiRequest",
  "openExternal",
  "lanDesktop.watchFrames",
  "lanHive.watchState",
] as const;

type AnyBinding = WebuiOperationBinding<
  keyof OperationSpec,
  keyof RuntimeGroups,
  MethodKeys<RuntimeGroups[keyof RuntimeGroups]> & keyof WebuiOperationPort
>;

/**
 * Materialises every binding declaration against one port, keyed by operation
 * name. Used by the registry (once it is rewired) and by the wire-compatibility
 * test; kept separate from the executor so the erasure stays in one place.
 */
export function createBindingEntries(
  port: WebuiOperationPort,
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const entries = new Map<string, WebuiOperationRegistryEntry>();
  for (const [name, binding] of Object.entries(WEBUI_OPERATION_BINDINGS)) {
    entries.set(name, executeBinding(binding as unknown as AnyBinding, port));
  }
  return entries;
}
