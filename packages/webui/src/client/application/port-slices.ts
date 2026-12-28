// The per-business port slices.
//
// **Why this module exists.** The port *declarations* were re-filed by business
// once already. That made the seam legible; it did not narrow it. Until this
// module, the shell still held one composed object and forwarded 47 of its
// members as props, so every business could reach every capability and the
// boundary was a naming convention. A directory re-file does not narrow the
// seam — only narrowing the seam does, and narrowing it means handing each
// business a *slice* it cannot see out of.
//
// So each business gets one slice here, built from an explicit key list, and a
// slice is a new object: it carries the members the business is allowed to use
// and nothing else. The key lists are the old-to-new mapping, recorded as data:
//
// | business | slice | port(s) | the shell props it replaces |
// | --- | --- | --- | --- |
// | `sessions` | `WebuiSessionsSlice` | `SessionPort` | `loadProjects`, `listArchivedSessions`, `loadSessions`, `loadSessionTree`, `getSession`, `createSession`, `archiveSession`, `archiveProjectSessions`, `manageHiddenProjects`, `deleteSession`, `updateSession`, `getSessionForkOptions`, `forkSession`, `getSessionUsage` |
// | `transcript` | `WebuiTranscriptSlice` | `TranscriptPort` | `loadMessages`, `getSessionDiff`, `getTurnDiff`, `revertTurnDiff`, `reapplyTurnDiff`, `getSessionRewindPreview`, `rewindSession`, `editSessionMessage` |
// | `workspace` | `WebuiWorkspaceSlice` | `WorkspacePort` + `TerminalPort` | the fourteen workspace members plus the six terminal ones |
// | `composer` | `WebuiComposerSlice` | `ComposerPort` | `runCommand`, `enqueueMessage`, `listQueueMessages`, `deleteQueueItem`, `steerQueueItem` |
// | `interactions` | `WebuiInteractionsSlice` | `InteractionPort` | `listPendingPermissions`, `getPendingQuestionnaire`, `replyPermission`, `replyQuestionnaire`, `dismissQuestionnaire` |
// | `goal` | `WebuiGoalSlice` | `GoalPort` | `isGoalEnabled`, `getGoal`, `createGoal`, `patchGoal`, `clearGoal` |
// | `models` | `WebuiModelsSlice` | `ModelsPort` | the fifteen catalogue, selection and provider members |
// | `plugins` | `WebuiPluginsSlice` | `PluginPort` | `pluginManagement`, `listSkills`, `readSkillPackageContent` |
// | `settings` | `WebuiSettingsSlice` | `SettingsPort` | the seventeen instruction / memory / profile / permission / source members |
// | `account` | `WebuiAccountSlice` | `AccountPort` | the eight login, signin and quota members |
// | `shell` | `WebuiShellSlice` | `ShellEventPort` | `watchEvents` |
// | `scheduling` | `WebuiSchedulingSlice` | `SchedulingPort` | `listCronTasks` |
// | `channel` | `WebuiChannelSlice` | `ChannelPort` | the 接入 IM bot list and its commands |
// | `remoteControl` | `WebuiRemoteControlSlice` | `RemoteControlPort` | the nine 远程控制 members |
// | `ssh` | `WebuiSshSlice` | `SshPort` | the fifteen SSH members |
// | `space` | `WebuiSpaceSlice` | `SpacePort` | the Space page's metadata, content and upload URLs |
// | `turn` | `WebuiTurnCapabilitySlice` | `TurnExecutionPort` (+ the queue write, the message loader and the session creator its send path needs) | the published capability slice |
//
// **`turn` is not a `Pick` of one port.** It reads the execution slice *and* the
// session slice for messages, and `createWebuiTurnCapabilitySlice` already
// publishes exactly that object. This module re-uses that factory rather than
// declaring a second turn slice, so there is one construction site for it.
//
// **Optionality is carried verbatim, and that is the whole risk.** Every port
// member is optional. A slice copies the member's value, so an operation the host
// does not wire stays `undefined` in the slice, exactly as it was `undefined` on
// the composed transport, and a consumer reads `slice.X === undefined` the way it
// used to read `transport?.X === undefined`. `Partial` is preserved in the same
// places: `sendMessage?`, `resumeSession?`, `watchEvents?` among them.

import type { AccountPort } from "../features/account/contracts/account-port.js";
import type { DesignPort } from "../features/design/contracts/design-port.js";
import type { ComposerPort } from "../features/composer/contracts/command-port.js";
import type { GoalPort } from "../features/goal/contracts/goal-port.js";
import type { InteractionPort } from "../features/interactions/contracts/interaction-port.js";
import type { ModelsPort } from "../features/models/contracts/provider-port.js";
import type { PluginPort } from "../features/plugins/contracts/plugin-port.js";
import type { SessionPort } from "../features/sessions/contracts/session-port.js";
import type { SettingsPort } from "../features/settings/contracts/settings-port.js";
import type { ShellEventPort } from "../features/shell/contracts/watch-port.js";
import type { SchedulingPort } from "../features/scheduling/contracts/scheduling-port.js";
import type { ChannelPort } from "../features/channel/contracts/channel-port.js";
import type { RemoteControlPort } from "../features/remote-control/contracts/remote-control-port.js";
import type { SshPort } from "../features/ssh/contracts/ssh-port.js";
import type { SpacePort } from "../features/space/contracts/space-port.js";
import type { ExtensionPort } from "../features/extension/contracts/extension-port.js";
import type { LanDesktopPort } from "../features/lan-desktop/contracts/lan-desktop-port.js";
import type { LanHivePort } from "../features/lan-hive/contracts/lan-hive-port.js";
import type { TranscriptPort } from "../features/transcript/contracts/session-read-port.js";
import type { TurnExecutionPort } from "../features/turn/contracts/execution-port.js";
import type { TerminalPort } from "../features/terminal/contracts/terminal-port.js";
import type { BrowserPort } from "../features/browser/contracts/browser-port.js";
import type { WorkspacePort } from "../features/workspace/contracts/workspace-port.js";
import type { WebuiMiniAppPortSlice } from "../features/miniapp/application/miniapp-workflows.js";
import type { MiniAppPort } from "../features/miniapp/contracts/miniapp-port.js";
import {
  createWebuiTurnCapabilitySlice,
  type WebuiTurnCapabilitySlice,
} from "../features/turn/application/turn-capabilities.js";

/**
 * The port object the slices are cut from. `WebuiTransport` satisfies it
 * structurally, and so does a partial fixture — every member is optional, so a
 * test can hand in only the two operations it exercises.
 */
export interface WebuiPortSliceSource
  extends SessionPort,
    TranscriptPort,
    TurnExecutionPort,
    ComposerPort,
    ShellEventPort,
    SchedulingPort,
    InteractionPort,
    GoalPort,
    WorkspacePort,
    TerminalPort,
    SettingsPort,
    ModelsPort,
    AccountPort,
    PluginPort,
    BrowserPort,
    MiniAppPort,
    ChannelPort,
    RemoteControlPort,
    SshPort,
    DesignPort,
    SpacePort,
    ExtensionPort,
    LanDesktopPort,
    LanHivePort {}

// The key lists below are the old-to-new mapping as data. Each is checked
// against its port by `satisfies`, so a renamed or removed member stops the
// build instead of silently dropping out of a slice.
const SESSIONS_KEYS = [
  "loadProjects",
  "getSidebarState",
  "pinSidebarItem",
  "updateSidebarSection",
  "createSidebarSection",
  "deleteSidebarSection",
  "moveSidebarItem",
  "setSidebarBlockOrder",
  "setSidebarSessionOrder",
  "setSidebarPinnedOrder",
  "renameProject",
  "archiveProjectSessions",
  "manageHiddenProjects",
  "listArchivedSessions",
  "loadSessions",
  "loadSessionTree",
  "getSession",
  "createSession",
  "archiveSession",
  "deleteSession",
  "updateSession",
  "getSessionForkOptions",
  "forkSession",
  "getSessionUsage",
] as const satisfies readonly (keyof SessionPort)[];

const TRANSCRIPT_KEYS = [
  "loadMessages",
  "getSessionDiff",
  "getTurnDiff",
  "revertTurnDiff",
  "reapplyTurnDiff",
  "getSessionRewindPreview",
  "rewindSession",
  "editSessionMessage",
] as const satisfies readonly (keyof TranscriptPort)[];

const WORKSPACE_KEYS = [
  "listWorkspaceFileTree",
  "browseWorkspaceDirs",
  "readWorkspaceFile",
  "openExternal",
  "getWorkspaceEnvironment",
  "mutateWorkspaceGit",
  "getWorkspaceReviewSummary",
  "listWorkspaceReviewFileDiffs",
  "getWorkspaceReviewFileContent",
  "searchWorkspaceReviewDiffs",
  "readCanvas",
  "applyCanvas",
  "workspaceFileUrl",
  "readWorkspaceArchive",
  "extractWorkspaceArchive",
] as const satisfies readonly (keyof WorkspacePort)[];

const TERMINAL_KEYS = [
  "createTerminal",
  "listTerminals",
  "writeTerminal",
  "resizeTerminal",
  "disposeTerminal",
  "watchTerminal",
] as const satisfies readonly (keyof TerminalPort)[];

const BROWSER_KEYS = [
  "getBrowserAuthorization",
  "setBrowserAuthorization",
  "listBrowserTargets",
  "selectBrowserTarget",
  "sendBrowserInput",
  "sendBrowserCommand",
  "watchBrowserFrames",
  "watchBrowserWebTabs",
  "openBrowserWebTab",
  "closeBrowserWebTab",
  "listBrowserCapabilities",
  "getBrowserInstallationKey",
  "browserExtensionPackageUrl",
] as const satisfies readonly (keyof BrowserPort)[];

const COMPOSER_KEYS = [
  "runCommand",
  "enqueueMessage",
  "listQueueMessages",
  "deleteQueueItem",
  "steerQueueItem",
  "getPromptSuggestion",
  "cancelPromptSuggestion",
] as const satisfies readonly (keyof ComposerPort)[];

const INTERACTIONS_KEYS = [
  "listPendingPermissions",
  "getPendingQuestionnaire",
  "replyPermission",
  "replyQuestionnaire",
  "dismissQuestionnaire",
] as const satisfies readonly (keyof InteractionPort)[];

const GOAL_KEYS = [
  "isGoalEnabled",
  "getGoal",
  "createGoal",
  "patchGoal",
  "clearGoal",
] as const satisfies readonly (keyof GoalPort)[];

const MODELS_KEYS = [
  "listModels",
  "selectModel",
  "listUserModelProviders",
  "createUserModelProvider",
  "updateUserModelProvider",
  "deleteUserModelProvider",
  "testUserModelProvider",
  "testUserModel",
  "discoverUserModelsCandidate",
  "saveUserModelProviderCandidate",
  "listProviderPresets",
  "upsertMiniMaxApiKey",
  "testUserModelCandidate",
  "revealModelProviderApiKey",
  "refreshModels",
] as const satisfies readonly (keyof ModelsPort)[];

const PLUGINS_KEYS = [
  "pluginManagement",
  "connectorApps",
  "listSkills",
  "readSkillPackageContent",
] as const satisfies readonly (keyof PluginPort)[];

const SPACE_KEYS = [
  "space",
  "spaceContentUrl",
  "spaceUploadUrl",
] as const satisfies readonly (keyof SpacePort)[];

const EXTENSION_KEYS = [
  "extension",
] as const satisfies readonly (keyof ExtensionPort)[];

const SETTINGS_KEYS = [
  "version",
  "getPermissionMode",
  "setPermissionMode",
  "getGlobalInstructions",
  "setGlobalInstructions",
  "getAgentMemory",
  "setAgentMemory",
  "getUserProfile",
  "setUserProfile",
  "getMemorySettings",
  "setMemorySettings",
  "getPtcSwitch",
  "setPtcSwitch",
  "getPromptSuggestionEnabled",
  "setPromptSuggestionEnabled",
  "getMiniAppSuggestionEnabled",
  "setMiniAppSuggestionEnabled",
  "getMiniMaxModelSource",
  "setMiniMaxModelSource",
  "startCodexOAuthLogin",
  "cancelCodexOAuthLogin",
] as const satisfies readonly (keyof SettingsPort)[];

const ACCOUNT_KEYS = [
  "listAccounts",
  "switchAccount",
  "getUsageQuota",
  "getCreditFallback",
  "setCreditFallback",
  "listResetCards",
  "useResetCard",
  "queryResetCardFlows",
  "getAccountUsageSummary",
  "getAccountProfile",
  "getSigninPanel",
  "claimSignin",
  "beginAccountLogin",
  "getAccountLoginStatus",
  "cancelAccountLogin",
  "getAccountStatus",
  "getMiniMaxApiKeyStatus",
  "getCodexOAuthStatus",
  "signOut",
] as const satisfies readonly (keyof AccountPort)[];

const SHELL_KEYS = ["watchEvents"] as const satisfies readonly (keyof ShellEventPort)[];

const SCHEDULING_KEYS = [
  "listCronTasks",
  "createCronTask",
  "updateCronTask",
  "deleteCronTask",
  "runCronTaskNow",
  "listCronTaskRuns",
] as const satisfies readonly (keyof SchedulingPort)[];

/**
 * The 接入 IM slice: the IM clients this host has bound, and the mutations that bind and unbind
 * them.
 */
const CHANNEL_KEYS = [
  "listChannelConnections",
  "prepareChannelConnection",
  "connectChannel",
  "disconnectChannelConnection",
  "deleteChannelConnection",
  "checkChannelConfig",
  "getChannelMessageFilter",
  "updateChannelMessageFilter",
  "startChannelWechatBind",
  "getChannelWechatBindStatus",
] as const satisfies readonly (keyof ChannelPort)[];

/**
 * The 远程控制 slice: the phone link's state, the mutations that open and close it, and the
 * credentials the browser signs and pushes down.
 */
const REMOTE_CONTROL_KEYS = [
  "getRemoteControlStatus",
  "watchRemoteControlStatus",
  "connectRemoteControl",
  "disconnectRemoteControl",
  "applyRemoteControlCredentials",
  "reportRemoteControlBindingLost",
  "getRemoteControlPendingUnbind",
  "resolveRemoteControlUnbind",
  "publishRemoteControlComposerMode",
] as const satisfies readonly (keyof RemoteControlPort)[];

/**
 * The SSH slice: the hosts this machine can reach, the projects rooted on them, and the remote
 * terminal.
 */
const SSH_KEYS = [
  "listSshConnections",
  "saveSshConnection",
  "setSshConnectionEnabled",
  "removeSshConnection",
  "discoverSshHosts",
  "probeSshConnection",
  "listSshDirectories",
  "listSshProjects",
  "saveSshProject",
  "removeSshProject",
  "openSshTerminal",
  "writeSshTerminal",
  "resizeSshTerminal",
  "closeSshTerminal",
  "watchSshTerminal",
] as const satisfies readonly (keyof SshPort)[];

const LAN_DESKTOP_KEYS = [
  "lanMeshGetSettings",
  "lanMeshSetSettings",
  "lanMeshListDevices",
  "lanMeshGetPairingQr",
  "lanMeshRequestPair",
  "lanMeshRespondPair",
  "lanMeshUnpair",
  "lanDesktopGetStatus",
  "lanDesktopSetBrake",
  "lanDesktopSendInput",
  "lanDesktopWatchFrames",
  "lanDesktopGetUiTree",
  "lanDesktopInvokeTool",
] as const satisfies readonly (keyof LanDesktopPort)[];

const LAN_HIVE_KEYS = [
  "lanHiveGetSnapshot",
  "lanHiveCreateRoom",
  "lanHiveDeleteRoom",
  "lanHiveSetSeatPermission",
  "lanHiveCreateTask",
  "lanHiveUpdateTask",
  "lanHiveDispatchRoom",
  "lanHiveSubmitApproval",
  "lanHiveResolveApproval",
  "lanHiveWatchState",
] as const satisfies readonly (keyof LanHivePort)[];

const MINIAPP_KEYS = [
  "watchMiniAppPresenter",
  "listMiniApps",
  "listMiniAppLaunchpad",
  "getMiniAppCreation",
  "startMiniAppCreation",
  "stopMiniAppCreation",
  "removeMiniAppCreation",
  "suggestMiniAppCreationIdeas",
  "maintainMiniAppCreation",
  "reviewMiniAppSuggestion",
  "dismissMiniAppSuggestion",
  "cancelMiniAppSuggestion",
  "openMiniApp",
  "stopMiniApp",
  "reportMiniAppSurfaces",
  "restartMiniApp",
  "updateMiniApp",
  "listMiniAppPermissions",
  "setMiniAppPermission",
  "watchMiniAppPermissions",
  "watchMiniAppPresentation",
  "miniappStandaloneUrl",
  "pluginManagement",
  // The page channels. They belong to this slice because the business that frames the
  // page is the one that answers it: a slice that names them in its type but not here
  // builds a port whose methods are `undefined` at runtime, and every page call then
  // answers `capability_unavailable` while the capability list says the channel exists.
  "watchMiniAppAgentTurn",
  "watchMiniAppAgentObservations",
  "miniAppAgentCall",
  "watchMiniAppToolApprovals",
  "replyMiniAppToolApproval",
  "miniAppToolCall",
] as const satisfies readonly (keyof MiniAppPort | keyof PluginPort)[];

export type WebuiSessionsSlice = Pick<SessionPort, (typeof SESSIONS_KEYS)[number]>;
export type WebuiTranscriptSlice = Pick<TranscriptPort, (typeof TRANSCRIPT_KEYS)[number]>;
export type WebuiWorkspaceSlice = Pick<WorkspacePort, (typeof WORKSPACE_KEYS)[number]> &
  Pick<TerminalPort, (typeof TERMINAL_KEYS)[number]>;
export type WebuiComposerSlice = Pick<ComposerPort, (typeof COMPOSER_KEYS)[number]>;
export type WebuiInteractionsSlice = Pick<
  InteractionPort,
  (typeof INTERACTIONS_KEYS)[number]
>;
export type WebuiGoalSlice = Pick<GoalPort, (typeof GOAL_KEYS)[number]>;
export type WebuiModelsSlice = Pick<ModelsPort, (typeof MODELS_KEYS)[number]>;
export type WebuiPluginsSlice = Pick<PluginPort, (typeof PLUGINS_KEYS)[number]>;
export type WebuiSpaceSlice = Pick<SpacePort, (typeof SPACE_KEYS)[number]>;
export type WebuiExtensionSlice = Pick<ExtensionPort, (typeof EXTENSION_KEYS)[number]>;
export type WebuiSettingsSlice = Pick<SettingsPort, (typeof SETTINGS_KEYS)[number]>;
export type WebuiAccountSlice = Pick<AccountPort, (typeof ACCOUNT_KEYS)[number]>;
export type WebuiShellSlice = Pick<ShellEventPort, (typeof SHELL_KEYS)[number]>;
export type WebuiSchedulingSlice = Pick<SchedulingPort, (typeof SCHEDULING_KEYS)[number]>;
export type WebuiChannelSlice = Pick<ChannelPort, (typeof CHANNEL_KEYS)[number]>;
export type WebuiRemoteControlSlice = Pick<
  RemoteControlPort,
  (typeof REMOTE_CONTROL_KEYS)[number]
>;
export type WebuiSshSlice = Pick<SshPort, (typeof SSH_KEYS)[number]>;
export type WebuiLanDesktopSlice = Pick<LanDesktopPort, (typeof LAN_DESKTOP_KEYS)[number]>;
export type WebuiLanHiveSlice = Pick<LanHivePort, (typeof LAN_HIVE_KEYS)[number]>;
export type WebuiBrowserSlice = Pick<BrowserPort, (typeof BROWSER_KEYS)[number]>;
export type WebuiMiniAppSlice = WebuiMiniAppPortSlice;
export type WebuiTurnSlice = WebuiTurnCapabilitySlice;

/** One slice per business. */
export interface WebuiPortSlices {
  readonly design: DesignPort;
  readonly sessions: WebuiSessionsSlice;
  readonly transcript: WebuiTranscriptSlice;
  readonly workspace: WebuiWorkspaceSlice;
  readonly composer: WebuiComposerSlice;
  readonly interactions: WebuiInteractionsSlice;
  readonly goal: WebuiGoalSlice;
  readonly models: WebuiModelsSlice;
  readonly plugins: WebuiPluginsSlice;
  readonly space: WebuiSpaceSlice;
  readonly extension: WebuiExtensionSlice;
  readonly settings: WebuiSettingsSlice;
  readonly account: WebuiAccountSlice;
  readonly shell: WebuiShellSlice;
  readonly scheduling: WebuiSchedulingSlice;
  /** The 接入 IM slice. */
  readonly channel: WebuiChannelSlice;
  /** The 远程控制 slice. */
  readonly remoteControl: WebuiRemoteControlSlice;
  /** The SSH slice. */
  readonly ssh: WebuiSshSlice;
  /** The LAN mesh & virtual desktop slice. */
  readonly lanDesktop: WebuiLanDesktopSlice;
  /** The Agent Hive multi-machine room & unified approval queue slice. */
  readonly lanHive: WebuiLanHiveSlice;
  readonly browser: WebuiBrowserSlice;
  readonly miniapp: WebuiMiniAppSlice;
  readonly turn: WebuiTurnSlice;
}

/** The businesses a slice exists for. Sorted; the interface above mirrors it. */
export type WebuiPortSliceBusiness = keyof WebuiPortSlices;

/**
 * Cut a slice: a **new object** holding the named members and nothing else.
 * Copying rather than casting is the point — a cast to `Pick<…>` would leave the
 * rest of the composed transport reachable at runtime, which is exactly the
 * property this module exists to remove.
 */
function cut<S extends object, K extends keyof S>(
  source: S,
  keys: readonly K[],
): Pick<S, K> {
  const slice = {} as Pick<S, K>;
  for (const key of keys) slice[key] = source[key];
  return slice;
}

export function createWebuiPortSlices(
  source: WebuiPortSliceSource,
): WebuiPortSlices {
  return {
    design: cut(source, ["version", "getDesignState", "applyDesignAction", "designStandaloneUrl", "designAssetUrl", "designSessionUrl"]),
    sessions: cut(source, SESSIONS_KEYS),
    transcript: cut(source, TRANSCRIPT_KEYS),
    // Two ports, one business: the terminal capability belongs inside
    // `workspace`, so its slice is the intersection of the two cuts.
    workspace: { ...cut(source, WORKSPACE_KEYS), ...cut(source, TERMINAL_KEYS) },
    composer: cut(source, COMPOSER_KEYS),
    interactions: cut(source, INTERACTIONS_KEYS),
    goal: cut(source, GOAL_KEYS),
    models: cut(source, MODELS_KEYS),
    plugins: cut(source, PLUGINS_KEYS),
    space: cut(source, SPACE_KEYS),
    extension: cut(source, EXTENSION_KEYS),
    settings: cut(source, SETTINGS_KEYS),
    account: cut(source, ACCOUNT_KEYS),
    shell: cut(source, SHELL_KEYS),
    scheduling: cut(source, SCHEDULING_KEYS),
    channel: cut(source, CHANNEL_KEYS),
    remoteControl: cut(source, REMOTE_CONTROL_KEYS),
    ssh: cut(source, SSH_KEYS),
    lanDesktop: cut(source, LAN_DESKTOP_KEYS),
    lanHive: cut(source, LAN_HIVE_KEYS),
    browser: cut(source, BROWSER_KEYS),
    miniapp: cut(source, MINIAPP_KEYS),
    // `turn`'s published slice, built by its own factory so there is exactly one
    // construction site for it. That factory drops an absent member
    // instead of storing `undefined` under it, so `turn` is the one slice whose
    // not-wired state is an absent key rather than a key holding `undefined` —
    // the same thing to every reader, and pinned by a test so it stays a
    // decision.
    turn: createWebuiTurnCapabilitySlice(source),
  };
}
