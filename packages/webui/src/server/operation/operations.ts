// The operation descriptors are re-exported from here so importers keep one
// entry point. Nothing below references them by name: the registry is keyed by
// the operation's string name and the handler maps are built in
// `bind-handlers.ts` and `handlers/`.
export { versionOperation, listSessionsOperation, listVisibleProjectsOperation, getSidebarStateOperation, pinSidebarItemOperation, updateSidebarSectionOperation, createSidebarSectionOperation, deleteSidebarSectionOperation, moveSidebarItemOperation, setSidebarBlockOrderOperation, setSidebarSessionOrderOperation, setSidebarPinnedOrderOperation, renameProjectOperation, getSessionTreeOperation, createSessionOperation, getSessionOperation, getActiveTurnOperation, archiveSessionOperation, deleteSessionOperation, updateSessionOperation, getSessionForkOptionsOperation, forkSessionOperation } from "./session.js";
export { getDesignStateOperation, applyDesignActionOperation } from "./design.js";
export { listWorkspaceFileTreeOperation, browseWorkspaceDirsOperation, readWorkspaceFileOperation, openExternalOperation, getWorkspaceEnvironmentOperation, mutateWorkspaceGitOperation, getWorkspaceReviewSummaryOperation, listWorkspaceReviewFileDiffsOperation, getWorkspaceReviewFileContentOperation, searchWorkspaceReviewDiffsOperation, readCanvasOperation, applyCanvasOperation, readWorkspaceArchiveOperation, extractWorkspaceArchiveOperation, createTerminalOperation, listTerminalsOperation, writeTerminalOperation, resizeTerminalOperation, disposeTerminalOperation, watchTerminalOperation } from "./workspace.js";
export { getMessagesOperation, getSessionDiffOperation, getTurnDiffOperation, revertTurnDiffOperation, reapplyTurnDiffOperation, getSessionRewindPreviewOperation, rewindSessionOperation, editSessionMessageOperation } from "./messages.js";
export { isGoalEnabledOperation, getGoalOperation, createGoalOperation, patchGoalOperation, clearGoalOperation } from "./goal.js";
export { sendMessageOperation, enqueueMessageOperation, resumeSessionOperation } from "./interaction.js";
export { watchEventsOperation, listPendingPermissionsOperation, getPendingQuestionnaireOperation, replyPermissionOperation, replyQuestionnaireOperation, dismissQuestionnaireOperation } from "./questionnaire.js";
export { replyUiRequestOperation } from "./ui-request.js";
export { abortSessionOperation, listQueueMessagesOperation, deleteQueueItemOperation, steerQueueItemOperation, listModelsOperation, listSkillsOperation, selectModelOperation, getSessionUsageOperation } from "./queue.js";
export {
  createCronTaskOperation,
  deleteCronTaskOperation,
  listCronTaskRunsOperation,
  listCronTasksOperation,
  runCronTaskNowOperation,
  updateCronTaskOperation,
} from "./scheduling.js";
export { pluginManagementOperation } from "./plugin-management.js";
export { connectorAppsOperation } from "./connector-apps.js";
export { spaceOperation } from "./space.js";
export { extensionOperation } from "./extension.js";
export {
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
export {
  applyRemoteControlCredentialsOperation,
  connectRemoteControlOperation,
  disconnectRemoteControlOperation,
  getRemoteControlPendingUnbindOperation,
  getRemoteControlStatusOperation,
  publishRemoteControlComposerModeOperation,
  reportRemoteControlBindingLostOperation,
  resolveRemoteControlUnbindOperation,
  watchRemoteControlStatusOperation,
} from "./remote-control.js";
export {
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
  watchSshTerminalOperation,
  writeSshTerminalOperation,
} from "./ssh.js";
export {
  cancelMiniAppSuggestionOperation,
  dismissMiniAppSuggestionOperation,
  getMiniAppCreationOperation,
  listMiniAppLaunchpadOperation,
  maintainMiniAppCreationOperation,
  removeMiniAppCreationOperation,
  reviewMiniAppSuggestionOperation,
  startMiniAppCreationOperation,
  stopMiniAppCreationOperation,
  suggestMiniAppCreationIdeasOperation,
} from "./miniapp-launchpad.js";
export {
  listMiniAppsOperation,
  listMiniAppPermissionsOperation,
  openMiniAppOperation,
  restartMiniAppOperation,
  setMiniAppPermissionOperation,
  stopMiniAppOperation,
  updateMiniAppOperation,
  watchMiniAppPermissionsOperation,
  watchMiniAppPresentationOperation,
  watchMiniAppPresenterOperation,
} from "./miniapp.js";
export { getPermissionModeOperation, setPermissionModeOperation } from "./permission-mode.js";
export { getGlobalInstructionsOperation, setGlobalInstructionsOperation } from "./personalization.js";
export { getAgentMemoryOperation, setAgentMemoryOperation } from "./agent-memory.js";
export { getUserProfileOperation, setUserProfileOperation } from "./user-profile.js";
export { getMemorySettingsOperation, setMemorySettingsOperation } from "./memory-settings.js";
export { getPtcSwitchOperation, setPtcSwitchOperation } from "./ptc-settings.js";
export { listUserModelProvidersOperation, createUserModelProviderOperation, updateUserModelProviderOperation, deleteUserModelProviderOperation, testUserModelProviderOperation, testUserModelOperation, discoverUserModelsCandidateOperation, saveUserModelProviderCandidateOperation, listProviderPresetsOperation, getMiniMaxApiKeyStatusOperation, upsertMiniMaxApiKeyOperation, getCodexOAuthStatusOperation, getMiniMaxModelSourceOperation, setMiniMaxModelSourceOperation, testUserModelCandidateOperation, revealModelProviderApiKeyOperation, startCodexOAuthLoginOperation, cancelCodexOAuthLoginOperation, refreshModelsOperation, runCommandOperation } from "./provider.js";
import {
  createBindingEntries,
  type WebuiOperationPort,
} from "./bind-handlers.js";
import { createWorkspaceHandlerEntries } from "./handlers/workspace.js";
import { createSkillPackageContentHandlerEntries } from "./handlers/skill-package-content.js";
import { createMiniAppHandlerEntries } from "./handlers/miniapp.js";
import { createMiniAppLaunchpadHandlerEntries } from "./handlers/miniapp-launchpad.js";
import { createMiniAppAgentHandlerEntries } from "./handlers/miniapp-agent.js";
import { createMiniAppAgentConnections } from "../miniapp/agent-connections.js";
import { createMiniAppAgentPanels } from "../miniapp/agent-panels.js";
import { createMiniAppAgentRuns } from "../miniapp/agent-runs.js";
import { createTerminalHandlerEntries } from "./handlers/terminal.js";
import {
  createBrowserHandlerEntries,
  type WebuiBrowserBridgeInstallationKeySource,
} from "./handlers/browser.js";
import { createCommandHandlerEntries } from "./handlers/commands.js";
import { createAccountHandlerEntries } from "./handlers/account.js";
import { createStreamHandlerEntries } from "./handlers/stream.js";
import { createSshHandlerEntries } from "./handlers/ssh.js";
import { createRemoteControlHandlerEntries } from "./handlers/remote-control.js";
import { createLanDesktopHandlerEntries } from "./handlers/lan-desktop.js";
import { createLanHiveHandlerEntries } from "./handlers/lan-hive.js";
import { createMessageHandlerEntries } from "./handlers/messages.js";
import { createUiRequestHandlerEntries } from "./handlers/ui-request.js";
import {
  createOpenExternalHandlerEntries,
  type OpenExternalHandlerOptions,
} from "./handlers/open-external.js";
import type {
  WebuiOperationHandler,
  WebuiOperationRegistryEntry,
  WebuiOperationRegistration,
} from "./operation-contract.js";
import type { WebuiTerminalProcessPort } from "../../runtime/port.js";
import type { WebuiBrowserPort } from "../../runtime/port.js";
import type { MiniAppProxyRegistry } from "../miniapp/proxy-registry.js";
import type { MiniAppPresenterView } from "../miniapp/presenter.js";
export {
  lanMeshGetPairingQrOperation,
  lanMeshGetSettingsOperation,
  lanMeshListDevicesOperation,
  lanMeshRequestPairOperation,
  lanMeshRespondPairOperation,
  lanMeshSetSettingsOperation,
  lanMeshUnpairOperation,
} from "./lan-mesh.js";
export {
  lanDesktopGetStatusOperation,
  lanDesktopGetUiTreeOperation,
  lanDesktopInvokeToolOperation,
  lanDesktopSendInputOperation,
  lanDesktopSetBrakeOperation,
  lanDesktopWatchFramesOperation,
} from "./lan-desktop.js";
export {
  lanHiveCreateRoomOperation,
  lanHiveCreateTaskOperation,
  lanHiveDeleteRoomOperation,
  lanHiveDispatchRoomOperation,
  lanHiveGetSnapshotOperation,
  lanHiveResolveApprovalOperation,
  lanHiveSetSeatPermissionOperation,
  lanHiveSubmitApprovalOperation,
  lanHiveUpdateTaskOperation,
  lanHiveWatchStateOperation,
} from "./lan-hive.js";
export {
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
export type {
  WebuiOperation,
  WebuiOperationHandler,
  WebuiOperationRegistryEntry,
  WebuiOperationRegistration,
  WebuiOperationResult,
} from "./operation-contract.js";

/**
 * Builds the operation registry: 93 statically declared bindings plus the 16
 * operations that keep dedicated handlers.
 *
 * The registration order below is observable on the wire and must not change;
 * each call site is kept in the position the old handler map used. The map is
 * built once so a lookup miss (a name with neither a binding nor a dedicated
 * handler) fails loudly at assembly instead of silently dropping an operation.
 */
export function createOperationRegistry(
  port: WebuiOperationPort,
  terminal?: WebuiTerminalProcessPort,
  browser?: WebuiBrowserPort,
  /**
   * The bridge, for the operation that surfaces a browser's installation key.
   *
   * Optional because the bridge is optional: a host that runs without one
   * answers `not_provisioned` rather than failing to assemble.
   */
  browserInstallationKeys?: WebuiBrowserBridgeInstallationKeySource,
  /**
   * The Mini App listeners. Passing one lets the service close them on shutdown;
   * omitting it leaves the Mini App handlers holding a private registry.
   */
  miniAppProxies?: MiniAppProxyRegistry,
  miniAppPresenter?: MiniAppPresenterView,
  /** The OS external-open audit/opener wiring supplied by the composition root. */
  openExternal?: OpenExternalHandlerOptions,
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const registry = new Map<string, WebuiOperationRegistryEntry>();
  /**
   * The Mini App page bridge's two records, shared by both handler sets.
   *
   * One set starts and stops presentations and therefore records generations; the
   * other answers a page's calls and checks them against those generations. Two
   * instances would be two answers to "is this page the live one".
   */
  const miniAppConnections = createMiniAppAgentConnections();
  const miniAppRuns = createMiniAppAgentRuns();
  const miniAppPanels = createMiniAppAgentPanels();
  const entries = new Map<string, WebuiOperationRegistryEntry>([
    ...createBindingEntries(port),
    ...createWorkspaceHandlerEntries(),
    ...createSkillPackageContentHandlerEntries(),
    ...createCommandHandlerEntries(port),
    ...createAccountHandlerEntries(port),
    ...createStreamHandlerEntries(port),
    ...createSshHandlerEntries(port),
    ...createRemoteControlHandlerEntries(port),
    ...createLanDesktopHandlerEntries(port),
    ...createLanHiveHandlerEntries(port),
    ...createMessageHandlerEntries(port),
    ...createUiRequestHandlerEntries(port),
    ...createOpenExternalHandlerEntries(port, openExternal ?? {
      audit: () => {
        throw new Error("External-open audit sink is not configured");
      },
    }),
    ...createMiniAppLaunchpadHandlerEntries(port),
    ...createMiniAppHandlerEntries(port, {
      ...(miniAppProxies ? { proxies: miniAppProxies } : {}),
      ...(miniAppPresenter ? { presenter: miniAppPresenter } : {}),
      connections: miniAppConnections,
      panels: miniAppPanels,
      runs: miniAppRuns,
    }),
    ...createMiniAppAgentHandlerEntries(port, {
      connections: miniAppConnections,
      runs: miniAppRuns,
      panels: miniAppPanels,
    }),
    ...(terminal ? createTerminalHandlerEntries(terminal) : []),
    ...(browser ? createBrowserHandlerEntries(browser, browserInstallationKeys) : []),
  ]);
  const entry = (name: string): WebuiOperationRegistryEntry => {
    const found = entries.get(name);
    if (!found) throw new Error(`operation ${name} has no handler`);
    return found;
  };
  registerOperation(registry, entry("createSession"));
  registerOperation(registry, entry("listWorkspaceFileTree"));
  registerOperation(registry, entry("browseWorkspaceDirs"));
  registerOperation(registry, entry("readWorkspaceFile"));
  registerOperation(registry, entry("readSkillPackageContent"));
  registerOperation(registry, entry("readCanvas"));
  registerOperation(registry, entry("applyCanvas"));
  registerOperation(registry, entry("readWorkspaceArchive"));
  registerOperation(registry, entry("extractWorkspaceArchive"));
  registerOperation(registry, entry("getWorkspaceEnvironment"));
  registerOperation(registry, entry("mutateWorkspaceGit"));
  registerOperation(registry, entry("getWorkspaceReviewSummary"));
  registerOperation(registry, entry("listWorkspaceReviewFileDiffs"));
  registerOperation(registry, entry("getWorkspaceReviewFileContent"));
  registerOperation(registry, entry("searchWorkspaceReviewDiffs"));
  // The terminal adapter is a real second surface (a PTY bridge, not a harness
  // port method); it's a separate runtime
  // and only the WebuiService wires one in. When none is supplied, the six
  // terminal operations stay unregistered so an inbound frame becomes an
  // `unknown_operation` error instead of a "method is not a function" runtime
  // explosion — same wire contract a cold-started TUI emits before its PTY
  // bridge comes up.
  //
  // Wire-error contract for the 18 previously-gated operations
  // -------------------------------------------------------
  // Before batch C the registry construction was guarded by six capability
  // groups that depended on optional port methods (`if (port.getSessionDiff
  // && port.getTurnDiff && ...)`, etc.). A host that lacked one of those
  // optional methods ended up with an operation that was *not in the
  // registry*. The dispatcher in `operation-dispatch.ts` looks the registry
  // up first, so the error code on the wire was `unknown_operation`
  // ("unknown operation: getSessionDiff"), with code `unknown_operation`,
  // and the handler never ran.
  //
  // Batch C removed the six capability gates. Those 18 operations now
  // register unconditionally, every WebuiHarnessPort implementor must
  // supply the matching methods (the type-checked port guarantees it),
  // and the dispatcher's lookup never misses. When the harness is honest
  // about a missing capability — e.g. `cliService.getSessionDiff` is
  // undefined and the host's nested guard throws "session diff is
  // unavailable" — that throw propagates through the handler's try/catch,
  // which forwards it as an error frame with code `harness_error`. The
  // old "X is unavailable" `Promise.reject` forwarders from `service.ts`
  // (18 of them) were deleted in batch C because they were unreachable:
  // any operation that reached them would have been unregistered and
  // short-circuited by the registry lookup; they only ever ran under the
  // wrong code path (`registry.get(x) ?? <forwarder>`), which the new
  // type-checked seam makes impossible.
  if (terminal) {
    registerOperation(registry, entry("createTerminal"));
    registerOperation(registry, entry("listTerminals"));
    registerOperation(registry, entry("writeTerminal"));
    registerOperation(registry, entry("resizeTerminal"));
    registerOperation(registry, entry("disposeTerminal"));
    registerOperation(registry, entry("watchTerminal"));
  }
  // The browser adapter is a real second surface (a browser, not a harness port
  // method). When none is supplied the browser operations stay unregistered, so
  // an inbound frame becomes an `unknown_operation` error rather than a
  // "method is not a function" runtime explosion — the same wire contract a
  // host without a browser has always emitted.
  if (browser) {
    registerOperation(registry, entry("getBrowserAuthorization"));
    registerOperation(registry, entry("setBrowserAuthorization"));
    registerOperation(registry, entry("listBrowserTargets"));
    registerOperation(registry, entry("selectBrowserTarget"));
    registerOperation(registry, entry("sendBrowserInput"));
    registerOperation(registry, entry("sendBrowserCommand"));
    registerOperation(registry, entry("watchBrowserFrames"));
    registerOperation(registry, entry("watchBrowserWebTabs"));
    // The person's way of opening a page, beside the Agent's `open_tab`: one
    // operation name, one port member, and one place the surface's switch is
    // read.
    registerOperation(registry, entry("openBrowserWebTab"));
    registerOperation(registry, entry("closeBrowserWebTab"));
    registerOperation(registry, entry("listBrowserCapabilities"));
    // Registered with the rest of the browser operations, and answering
    // `not_provisioned` when the composition root wired no bridge — the same
    // shape a browser adapter absent today produces.
    registerOperation(registry, entry("getBrowserInstallationKey"));
  }
  registerOperation(registry, entry("archiveSession"));
  registerOperation(registry, entry("deleteSession"));
  registerOperation(registry, entry("updateSession"));
  registerOperation(registry, entry("getSessionForkOptions"));
  registerOperation(registry, entry("forkSession"));
  registerOperation(registry, entry("abortSession"));
  registerOperation(registry, entry("listQueueMessages"));
  registerOperation(registry, entry("deleteQueueItem"));
  registerOperation(registry, entry("listModels"));
  registerOperation(registry, entry("selectModel"));
  registerOperation(registry, entry("listSkills"));
  registerOperation(registry, entry("pluginManagement"));
  registerOperation(registry, entry("connectorApps"));
  registerOperation(registry, entry("space"));
  registerOperation(registry, entry("extension"));
  registerOperation(registry, entry("getPermissionMode"));
  registerOperation(registry, entry("setPermissionMode"));
  registerOperation(registry, entry("getGlobalInstructions"));
  registerOperation(registry, entry("setGlobalInstructions"));
  registerOperation(registry, entry("getAgentMemory"));
  registerOperation(registry, entry("setAgentMemory"));
  registerOperation(registry, entry("getUserProfile"));
  registerOperation(registry, entry("setUserProfile"));
  registerOperation(registry, entry("getMemorySettings"));
  registerOperation(registry, entry("setMemorySettings"));
  registerOperation(registry, entry("getPtcSwitch"));
  registerOperation(registry, entry("setPtcSwitch"));
  registerOperation(registry, entry("getSessionUsage"));
  registerOperation(registry, entry("getUsageQuota"));
  registerOperation(registry, entry("getCreditFallback"));
  registerOperation(registry, entry("setCreditFallback"));
  registerOperation(registry, entry("listResetCards"));
  registerOperation(registry, entry("useResetCard"));
  registerOperation(registry, entry("queryResetCardFlows"));
  registerOperation(registry, entry("getAccountUsageSummary"));
  registerOperation(registry, entry("getAccountProfile"));
  registerOperation(registry, entry("getSigninPanel"));
  registerOperation(registry, entry("claimSignin"));
  registerOperation(registry, entry("beginAccountLogin"));
  registerOperation(registry, entry("getAccountLoginStatus"));
  registerOperation(registry, entry("cancelAccountLogin"));
  registerOperation(registry, entry("getAccountStatus"));
  registerOperation(registry, entry("listUserModelProviders"));
  registerOperation(registry, entry("createUserModelProvider"));
  registerOperation(registry, entry("updateUserModelProvider"));
  registerOperation(registry, entry("deleteUserModelProvider"));
  registerOperation(registry, entry("testUserModelProvider"));
  registerOperation(registry, entry("testUserModel"));
  registerOperation(registry, entry("discoverUserModelsCandidate"));
  registerOperation(registry, entry("saveUserModelProviderCandidate"));
  registerOperation(registry, entry("listProviderPresets"));
  registerOperation(registry, entry("getMiniMaxApiKeyStatus"));
  registerOperation(registry, entry("upsertMiniMaxApiKey"));
  registerOperation(registry, entry("getCodexOAuthStatus"));
  registerOperation(registry, entry("getMiniMaxModelSource"));
  registerOperation(registry, entry("setMiniMaxModelSource"));
  registerOperation(registry, entry("testUserModelCandidate"));
  registerOperation(registry, entry("revealModelProviderApiKey"));
  registerOperation(registry, entry("startCodexOAuthLogin"));
  registerOperation(registry, entry("cancelCodexOAuthLogin"));
  registerOperation(registry, entry("refreshModels"));
  registerOperation(registry, entry("runCommand"));
  registerOperation(registry, entry("signOut"));
  registerOperation(registry, entry("watchEvents"));
  registerOperation(registry, entry("listPendingPermissions"));
  registerOperation(registry, entry("getPendingQuestionnaire"));
  registerOperation(registry, entry("replyPermission"));
  registerOperation(registry, entry("replyQuestionnaire"));
  registerOperation(registry, entry("dismissQuestionnaire"));
  registerOperation(registry, entry("version"));
  registerOperation(registry, entry("getSession"));
  registerOperation(registry, entry("getActiveTurn"));
  registerOperation(registry, entry("getMessages"));
  registerOperation(registry, entry("getSessionDiff"));
  registerOperation(registry, entry("getTurnDiff"));
  registerOperation(registry, entry("revertTurnDiff"));
  registerOperation(registry, entry("reapplyTurnDiff"));
  registerOperation(registry, entry("getSessionRewindPreview"));
  registerOperation(registry, entry("rewindSession"));
  registerOperation(registry, entry("editSessionMessage"));
  registerOperation(registry, entry("isGoalEnabled"));
  registerOperation(registry, entry("getGoal"));
  registerOperation(registry, entry("createGoal"));
  registerOperation(registry, entry("patchGoal"));
  registerOperation(registry, entry("clearGoal"));
  registerOperation(registry, entry("listSessions"));
  registerOperation(registry, entry("listVisibleProjects"));
  registerOperation(registry, entry("getSessionTree"));
  registerOperation(registry, entry("sendMessage"));
  registerOperation(registry, entry("enqueueMessage"));
  registerOperation(registry, entry("resumeSession"));
  // The Mini App surface is registered unconditionally, like every capability
  // since batch C: a host without the Mini App cell answers
  // `capability_unavailable` from the handler, which is a different statement
  // from "this operation does not exist here" and one the client can branch on.
  registerOperation(registry, entry("listMiniApps"));
  registerOperation(registry, entry("openMiniApp"));
  registerOperation(registry, entry("stopMiniApp"));
  registerOperation(registry, entry("restartMiniApp"));
  registerOperation(registry, entry("updateMiniApp"));
  registerOperation(registry, entry("listMiniAppPermissions"));
  registerOperation(registry, entry("setMiniAppPermission"));
  registerOperation(registry, entry("watchMiniAppPresentation"));
  registerOperation(registry, entry("watchMiniAppPresenter"));
  registerOperation(registry, entry("watchMiniAppPermissions"));
  // The page bridge, appended so the registry order before it is unchanged.
  registerOperation(registry, entry("watchMiniAppAgentTurn"));
  registerOperation(registry, entry("miniAppAgentCall"));
  registerOperation(registry, entry("callMiniAppTool"));
  registerOperation(registry, entry("watchMiniAppToolApprovals"));
  registerOperation(registry, entry("replyMiniAppToolApproval"));
  // Appended: ADR 0027 scheduled tasks. The registry order is the wire order, so a new operation
  // lands at the end rather than in the domain it reads like.
  registerOperation(registry, entry("listCronTasks"));
  registerOperation(registry, entry("listSshConnections"));
  registerOperation(registry, entry("saveSshConnection"));
  registerOperation(registry, entry("setSshConnectionEnabled"));
  registerOperation(registry, entry("removeSshConnection"));
  registerOperation(registry, entry("discoverSshHosts"));
  registerOperation(registry, entry("probeSshConnection"));
  registerOperation(registry, entry("listSshDirectories"));
  registerOperation(registry, entry("listSshProjects"));
  registerOperation(registry, entry("saveSshProject"));
  registerOperation(registry, entry("removeSshProject"));
  registerOperation(registry, entry("openSshTerminal"));
  registerOperation(registry, entry("writeSshTerminal"));
  registerOperation(registry, entry("resizeSshTerminal"));
  registerOperation(registry, entry("closeSshTerminal"));
  registerOperation(registry, entry("watchSshTerminal"));
  registerOperation(registry, entry("listChannelConnections"));
  registerOperation(registry, entry("prepareChannelConnection"));
  registerOperation(registry, entry("connectChannel"));
  registerOperation(registry, entry("disconnectChannelConnection"));
  registerOperation(registry, entry("deleteChannelConnection"));
  registerOperation(registry, entry("checkChannelConfig"));
  registerOperation(registry, entry("getChannelMessageFilter"));
  registerOperation(registry, entry("updateChannelMessageFilter"));
  registerOperation(registry, entry("startChannelWechatBind"));
  registerOperation(registry, entry("getChannelWechatBindStatus"));
  registerOperation(registry, entry("getRemoteControlStatus"));
  registerOperation(registry, entry("connectRemoteControl"));
  registerOperation(registry, entry("disconnectRemoteControl"));
  registerOperation(registry, entry("applyRemoteControlCredentials"));
  registerOperation(registry, entry("reportRemoteControlBindingLost"));
  registerOperation(registry, entry("getRemoteControlPendingUnbind"));
  registerOperation(registry, entry("resolveRemoteControlUnbind"));
  registerOperation(registry, entry("publishRemoteControlComposerMode"));
  registerOperation(registry, entry("watchRemoteControlStatus"));
  registerOperation(registry, entry("createCronTask"));
  registerOperation(registry, entry("updateCronTask"));
  registerOperation(registry, entry("deleteCronTask"));
  registerOperation(registry, entry("runCronTaskNow"));
  registerOperation(registry, entry("listCronTaskRuns"));
  // Appended: the Mini App activity stream. Its handler existed with the other page bridge
  // operations, but without this registry entry the pet's all-session watch returned
  // `unknown_operation` and marked local activity unavailable.
  registerOperation(registry, entry("watchMiniAppAgentObservations"));
  registerOperation(registry, entry("steerQueueItem"));
  registerOperation(registry, entry("getDesignState"));
  registerOperation(registry, entry("applyDesignAction"));
  registerOperation(registry, entry("replyUiRequest"));
  registerOperation(registry, entry("openExternal"));
  registerOperation(registry, entry("getSidebarState"));
  registerOperation(registry, entry("pinSidebarItem"));
  registerOperation(registry, entry("updateSidebarSection"));
  registerOperation(registry, entry("createSidebarSection"));
  registerOperation(registry, entry("deleteSidebarSection"));
  registerOperation(registry, entry("moveSidebarItem"));
  registerOperation(registry, entry("setSidebarBlockOrder"));
  registerOperation(registry, entry("setSidebarSessionOrder"));
  registerOperation(registry, entry("setSidebarPinnedOrder"));
  registerOperation(registry, entry("renameProject"));
  registerOperation(registry, entry("archiveProjectSessions"));
  registerOperation(registry, entry("manageHiddenProjects"));
  registerOperation(registry, entry("reportMiniAppSurfaces"));
  registerOperation(registry, entry("listMiniAppLaunchpad"));
  registerOperation(registry, entry("getMiniAppCreation"));
  registerOperation(registry, entry("startMiniAppCreation"));
  registerOperation(registry, entry("stopMiniAppCreation"));
  registerOperation(registry, entry("removeMiniAppCreation"));
  registerOperation(registry, entry("suggestMiniAppCreationIdeas"));
  registerOperation(registry, entry("maintainMiniAppCreation"));
  registerOperation(registry, entry("reviewMiniAppSuggestion"));
  registerOperation(registry, entry("dismissMiniAppSuggestion"));
  registerOperation(registry, entry("cancelMiniAppSuggestion"));
  registerOperation(registry, entry("getPromptSuggestion"));
  registerOperation(registry, entry("cancelPromptSuggestion"));
  registerOperation(registry, entry("getPromptSuggestionEnabled"));
  registerOperation(registry, entry("setPromptSuggestionEnabled"));
  registerOperation(registry, entry("getMiniAppSuggestionEnabled"));
  registerOperation(registry, entry("setMiniAppSuggestionEnabled"));
  // Appended: the multi-account directory and switch operations.
  registerOperation(registry, entry("listAccounts"));
  registerOperation(registry, entry("switchAccount"));
  // Appended: same-account zero-config LAN mesh discovery and pairing.
  registerOperation(registry, entry("lanMesh.getSettings"));
  registerOperation(registry, entry("lanMesh.setSettings"));
  registerOperation(registry, entry("lanMesh.listDevices"));
  registerOperation(registry, entry("lanMesh.getPairingQr"));
  registerOperation(registry, entry("lanMesh.requestPair"));
  registerOperation(registry, entry("lanMesh.respondPair"));
  registerOperation(registry, entry("lanMesh.unpair"));
  // Appended: LAN virtual desktop capture, input passthrough, and auto-brake guard.
  registerOperation(registry, entry("lanDesktop.getStatus"));
  registerOperation(registry, entry("lanDesktop.setBrake"));
  registerOperation(registry, entry("lanDesktop.sendInput"));
  registerOperation(registry, entry("lanDesktop.watchFrames"));
  registerOperation(registry, entry("lanDesktop.getUiTree"));
  registerOperation(registry, entry("lanDesktop.invokeTool"));
  // Appended: Agent Hive multi-machine rooms, permissions, and unified approval queue.
  registerOperation(registry, entry("lanHive.getSnapshot"));
  registerOperation(registry, entry("lanHive.createRoom"));
  registerOperation(registry, entry("lanHive.deleteRoom"));
  registerOperation(registry, entry("lanHive.setSeatPermission"));
  registerOperation(registry, entry("lanHive.createTask"));
  registerOperation(registry, entry("lanHive.updateTask"));
  registerOperation(registry, entry("lanHive.dispatchRoom"));
  registerOperation(registry, entry("lanHive.submitApproval"));
  registerOperation(registry, entry("lanHive.resolveApproval"));
  registerOperation(registry, entry("lanHive.watchState"));
  return registry;
}

/**
 * Registers one operation. Throws if the operation is missing a
 * `validate` function or the validator rejects everything by default;
 * fail-closed at registration time so the service never accepts a
 * request whose body it cannot structurally verify.
 */
export function registerOperation<Body, ResultBody = Body>(
  registry: Map<string, WebuiOperationRegistryEntry>,
  registration: WebuiOperationRegistration<Body, ResultBody>,
): void {
  const { operation, handle } = registration;
  if (typeof operation.validate !== "function")
    throw new Error(
      `operation ${operation.name} has no body validator; refusing to register`,
    );
  registry.set(operation.name, {
    operation,
    handle: handle as WebuiOperationHandler<unknown>,
  });
}
