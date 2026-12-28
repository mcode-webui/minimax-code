// The domain method table: every capability the browser client can ask the host
// for, joined to the wire.
//
// The wire lifecycle mechanics — one socket per request, the unary deadline,
// the stream's `[DONE]` settlement, the terminal watch, the events socket —
// live in `./wire.js` and take the operation as a parameter. What stays here is
// the mapping from a capability method to the operation it travels as, and every
// one of those names comes from the canonical identifiers in
// `../../shared/operation-names.js` rather than a string literal: the server
// names its handlers from that same table, so a rename on the wire side cannot
// leave a method pointing at an operation that no longer exists while every gate
// stays green.

import type { WebuiClientMessagePage } from "../features/transcript/contracts/message-view.js";
import type {
  WebuiClientSessionPage,
  WebuiClientSessionTreePage,
  WebuiClientProject,
} from "../features/sessions/contracts/session-view.js";
import type { WebuiTransport } from "../contracts/transport.js";
import { httpBaseFromWebsocketUrl } from "./transport-origin.js";
import type { WebuiVersionInfo } from "../../shared/contracts/version.js";
import type { DesignState } from "../../shared/contracts/design.js";
import type { WebuiSpaceUploadUrlRequest } from "../features/space/contracts/space-port.js";
import { DESIGN_MAX_KEEPALIVE_BYTES } from "../../shared/design-input.js";
import { WebuiWireError } from "../../shared/envelope.js";
import {
  GET_DESIGN_STATE_OPERATION_NAME,
  APPLY_DESIGN_ACTION_OPERATION_NAME,
  ABORT_SESSION_OPERATION_NAME,
  APPLY_REMOTE_CONTROL_CREDENTIALS_OPERATION_NAME,
  CHECK_CHANNEL_CONFIG_OPERATION_NAME,
  CLOSE_SSH_TERMINAL_OPERATION_NAME,
  CONNECT_CHANNEL_OPERATION_NAME,
  CONNECT_REMOTE_CONTROL_OPERATION_NAME,
  DELETE_CHANNEL_CONNECTION_OPERATION_NAME,
  DISCONNECT_CHANNEL_CONNECTION_OPERATION_NAME,
  DISCONNECT_REMOTE_CONTROL_OPERATION_NAME,
  DISCOVER_SSH_HOSTS_OPERATION_NAME,
  GET_CHANNEL_MESSAGE_FILTER_OPERATION_NAME,
  GET_REMOTE_CONTROL_PENDING_UNBIND_OPERATION_NAME,
  GET_REMOTE_CONTROL_STATUS_OPERATION_NAME,
  LIST_CHANNEL_CONNECTIONS_OPERATION_NAME,
  PREPARE_CHANNEL_CONNECTION_OPERATION_NAME,
  LIST_SSH_CONNECTIONS_OPERATION_NAME,
  LIST_SSH_DIRECTORIES_OPERATION_NAME,
  LIST_SSH_PROJECTS_OPERATION_NAME,
  OPEN_SSH_TERMINAL_OPERATION_NAME,
  PROBE_SSH_CONNECTION_OPERATION_NAME,
  PUBLISH_REMOTE_CONTROL_COMPOSER_MODE_OPERATION_NAME,
  REMOVE_SSH_CONNECTION_OPERATION_NAME,
  REMOVE_SSH_PROJECT_OPERATION_NAME,
  REPORT_REMOTE_CONTROL_BINDING_LOST_OPERATION_NAME,
  RESIZE_SSH_TERMINAL_OPERATION_NAME,
  RESOLVE_REMOTE_CONTROL_UNBIND_OPERATION_NAME,
  SAVE_SSH_CONNECTION_OPERATION_NAME,
  SAVE_SSH_PROJECT_OPERATION_NAME,
  SET_SSH_CONNECTION_ENABLED_OPERATION_NAME,
  LAN_MESH_GET_PAIRING_QR_OPERATION_NAME,
  LAN_MESH_GET_SETTINGS_OPERATION_NAME,
  LAN_MESH_LIST_DEVICES_OPERATION_NAME,
  LAN_MESH_REQUEST_PAIR_OPERATION_NAME,
  LAN_MESH_RESPOND_PAIR_OPERATION_NAME,
  LAN_MESH_SET_SETTINGS_OPERATION_NAME,
  LAN_MESH_UNPAIR_OPERATION_NAME,
  LAN_DESKTOP_GET_STATUS_OPERATION_NAME,
  LAN_DESKTOP_GET_UI_TREE_OPERATION_NAME,
  LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME,
  LAN_DESKTOP_SEND_INPUT_OPERATION_NAME,
  LAN_DESKTOP_SET_BRAKE_OPERATION_NAME,
  LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME,
  LAN_HIVE_CREATE_ROOM_OPERATION_NAME,
  LAN_HIVE_CREATE_TASK_OPERATION_NAME,
  LAN_HIVE_DELETE_ROOM_OPERATION_NAME,
  LAN_HIVE_DISPATCH_ROOM_OPERATION_NAME,
  LAN_HIVE_GET_SNAPSHOT_OPERATION_NAME,
  LAN_HIVE_RESOLVE_APPROVAL_OPERATION_NAME,
  LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME,
  LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME,
  LAN_HIVE_UPDATE_TASK_OPERATION_NAME,
  LAN_HIVE_WATCH_STATE_OPERATION_NAME,
  UPDATE_CHANNEL_MESSAGE_FILTER_OPERATION_NAME,
  START_CHANNEL_WECHAT_BIND_OPERATION_NAME,
  GET_CHANNEL_WECHAT_BIND_STATUS_OPERATION_NAME,
  WATCH_REMOTE_CONTROL_STATUS_OPERATION_NAME,
  WATCH_SSH_TERMINAL_OPERATION_NAME,
  WRITE_SSH_TERMINAL_OPERATION_NAME,
  APPLY_CANVAS_OPERATION_NAME,
  ARCHIVE_SESSION_OPERATION_NAME,
  BEGIN_ACCOUNT_LOGIN_OPERATION_NAME,
  BROWSE_WORKSPACE_DIRS_OPERATION_NAME,
  CANCEL_ACCOUNT_LOGIN_OPERATION_NAME,
  CANCEL_CODEX_OAUTH_LOGIN_OPERATION_NAME,
  CLAIM_SIGNIN_OPERATION_NAME,
  CLEAR_GOAL_OPERATION_NAME,
  CREATE_GOAL_OPERATION_NAME,
  CREATE_SESSION_OPERATION_NAME,
  CREATE_TERMINAL_OPERATION_NAME,
  CREATE_USER_MODEL_PROVIDER_OPERATION_NAME,
  DELETE_QUEUE_ITEM_OPERATION_NAME,
  DELETE_SESSION_OPERATION_NAME,
  DELETE_USER_MODEL_PROVIDER_OPERATION_NAME,
  DISMISS_QUESTIONNAIRE_OPERATION_NAME,
  DISCOVER_USER_MODELS_CANDIDATE_OPERATION_NAME,
  DISPOSE_TERMINAL_OPERATION_NAME,
  EDIT_SESSION_MESSAGE_OPERATION_NAME,
  ENQUEUE_MESSAGE_OPERATION_NAME,
  EXTRACT_WORKSPACE_ARCHIVE_OPERATION_NAME,
  FORK_SESSION_OPERATION_NAME,
  GET_ACCOUNT_LOGIN_STATUS_OPERATION_NAME,
  GET_ACCOUNT_STATUS_OPERATION_NAME,
  GET_ACTIVE_TURN_OPERATION_NAME,
  GET_AGENT_MEMORY_OPERATION_NAME,
  GET_CODEX_OAUTH_STATUS_OPERATION_NAME,
  GET_GLOBAL_INSTRUCTIONS_OPERATION_NAME,
  GET_GOAL_OPERATION_NAME,
  GET_MEMORY_SETTINGS_OPERATION_NAME,
  GET_PTC_SWITCH_OPERATION_NAME,
  GET_MESSAGES_OPERATION_NAME,
  GET_MINIMAX_API_KEY_STATUS_OPERATION_NAME,
  GET_MINIMAX_MODEL_SOURCE_OPERATION_NAME,
  GET_PENDING_QUESTIONNAIRE_OPERATION_NAME,
  GET_PERMISSION_MODE_OPERATION_NAME,
  GET_SESSION_DIFF_OPERATION_NAME,
  GET_SESSION_FORK_OPTIONS_OPERATION_NAME,
  GET_SESSION_REWIND_PREVIEW_OPERATION_NAME,
  GET_SESSION_TREE_OPERATION_NAME,
  GET_SESSION_OPERATION_NAME,
  GET_SESSION_USAGE_OPERATION_NAME,
  GET_SIGNIN_PANEL_OPERATION_NAME,
  GET_TURN_DIFF_OPERATION_NAME,
  GET_USAGE_QUOTA_OPERATION_NAME,
  GET_CREDIT_FALLBACK_OPERATION_NAME,
  SET_CREDIT_FALLBACK_OPERATION_NAME,
  LIST_RESET_CARDS_OPERATION_NAME,
  USE_RESET_CARD_OPERATION_NAME,
  QUERY_RESET_CARD_FLOWS_OPERATION_NAME,
  GET_ACCOUNT_USAGE_SUMMARY_OPERATION_NAME,
  GET_ACCOUNT_PROFILE_OPERATION_NAME,
  GET_USER_PROFILE_OPERATION_NAME,
  GET_WORKSPACE_ENVIRONMENT_OPERATION_NAME,
  GET_WORKSPACE_REVIEW_FILE_CONTENT_OPERATION_NAME,
  GET_WORKSPACE_REVIEW_SUMMARY_OPERATION_NAME,
  IS_GOAL_ENABLED_OPERATION_NAME,
  LIST_ACCOUNTS_OPERATION_NAME,
  LIST_MODELS_OPERATION_NAME,
  LIST_PENDING_PERMISSIONS_OPERATION_NAME,
  LIST_PROVIDER_PRESETS_OPERATION_NAME,
  LIST_QUEUE_MESSAGES_OPERATION_NAME,
  STEER_QUEUE_ITEM_OPERATION_NAME,
  LIST_SESSIONS_OPERATION_NAME,
  CREATE_CRON_TASK_OPERATION_NAME,
  DELETE_CRON_TASK_OPERATION_NAME,
  LIST_CRON_TASK_RUNS_OPERATION_NAME,
  LIST_CRON_TASKS_OPERATION_NAME,
  RUN_CRON_TASK_NOW_OPERATION_NAME,
  LIST_SKILLS_OPERATION_NAME,
  UPDATE_CRON_TASK_OPERATION_NAME,
  LIST_TERMINALS_OPERATION_NAME,
  LIST_USER_MODEL_PROVIDERS_OPERATION_NAME,
  LIST_VISIBLE_PROJECTS_OPERATION_NAME,
  GET_SIDEBAR_STATE_OPERATION_NAME,
  PIN_SIDEBAR_ITEM_OPERATION_NAME,
  UPDATE_SIDEBAR_SECTION_OPERATION_NAME,
  CREATE_SIDEBAR_SECTION_OPERATION_NAME,
  DELETE_SIDEBAR_SECTION_OPERATION_NAME,
  MOVE_SIDEBAR_ITEM_OPERATION_NAME,
  SET_SIDEBAR_BLOCK_ORDER_OPERATION_NAME,
  SET_SIDEBAR_SESSION_ORDER_OPERATION_NAME,
  SET_SIDEBAR_PINNED_ORDER_OPERATION_NAME,
  RENAME_PROJECT_OPERATION_NAME,
  ARCHIVE_PROJECT_SESSIONS_OPERATION_NAME,
  MANAGE_HIDDEN_PROJECTS_OPERATION_NAME,
  LIST_WORKSPACE_FILE_TREE_OPERATION_NAME,
  LIST_WORKSPACE_REVIEW_FILE_DIFFS_OPERATION_NAME,
  MUTATE_WORKSPACE_GIT_OPERATION_NAME,
  PATCH_GOAL_OPERATION_NAME,
  PLUGIN_MANAGEMENT_OPERATION_NAME,
  CONNECTOR_APPS_OPERATION_NAME,
  READ_SKILL_PACKAGE_CONTENT_OPERATION_NAME,
  READ_CANVAS_OPERATION_NAME,
  READ_WORKSPACE_ARCHIVE_OPERATION_NAME,
  READ_WORKSPACE_FILE_OPERATION_NAME,
  OPEN_EXTERNAL_OPERATION_NAME,
  REAPPLY_TURN_DIFF_OPERATION_NAME,
  REFRESH_MODELS_OPERATION_NAME,
  SPACE_OPERATION_NAME,
  EXTENSION_OPERATION_NAME,
  REPLY_PERMISSION_OPERATION_NAME,
  REPLY_QUESTIONNAIRE_OPERATION_NAME,
  RESIZE_TERMINAL_OPERATION_NAME,
  RESUME_SESSION_OPERATION_NAME,
  REPLY_UI_REQUEST_OPERATION_NAME,
  REVEAL_MODEL_PROVIDER_API_KEY_OPERATION_NAME,
  REVERT_TURN_DIFF_OPERATION_NAME,
  REWIND_SESSION_OPERATION_NAME,
  RUN_COMMAND_OPERATION_NAME,
  SAVE_USER_MODEL_PROVIDER_CANDIDATE_OPERATION_NAME,
  SEARCH_WORKSPACE_REVIEW_DIFFS_OPERATION_NAME,
  SELECT_MODEL_OPERATION_NAME,
  SEND_MESSAGE_OPERATION_NAME,
  SET_AGENT_MEMORY_OPERATION_NAME,
  SET_GLOBAL_INSTRUCTIONS_OPERATION_NAME,
  SET_MEMORY_SETTINGS_OPERATION_NAME,
  SET_PTC_SWITCH_OPERATION_NAME,
  GET_PROMPT_SUGGESTION_OPERATION_NAME,
  CANCEL_PROMPT_SUGGESTION_OPERATION_NAME,
  GET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME,
  SET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME,
  GET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME,
  SET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME,
  SET_MINIMAX_MODEL_SOURCE_OPERATION_NAME,
  SET_PERMISSION_MODE_OPERATION_NAME,
  SET_USER_PROFILE_OPERATION_NAME,
  SIGN_OUT_OPERATION_NAME,
  SWITCH_ACCOUNT_OPERATION_NAME,
  START_CODEX_OAUTH_LOGIN_OPERATION_NAME,
  TEST_USER_MODEL_CANDIDATE_OPERATION_NAME,
  TEST_USER_MODEL_OPERATION_NAME,
  TEST_USER_MODEL_PROVIDER_OPERATION_NAME,
  UPDATE_SESSION_OPERATION_NAME,
  UPDATE_USER_MODEL_PROVIDER_OPERATION_NAME,
  UPSERT_MINIMAX_API_KEY_OPERATION_NAME,
  VERSION_OPERATION_NAME,
  WATCH_TERMINAL_OPERATION_NAME,
  WRITE_TERMINAL_OPERATION_NAME,
  GET_BROWSER_AUTHORIZATION_OPERATION_NAME,
  SET_BROWSER_AUTHORIZATION_OPERATION_NAME,
  LIST_BROWSER_TARGETS_OPERATION_NAME,
  SELECT_BROWSER_TARGET_OPERATION_NAME,
  SEND_BROWSER_INPUT_OPERATION_NAME,
  SEND_BROWSER_COMMAND_OPERATION_NAME,
  WATCH_BROWSER_FRAMES_OPERATION_NAME,
  WATCH_BROWSER_WEB_TABS_OPERATION_NAME,
  CLOSE_BROWSER_WEB_TAB_OPERATION_NAME,
  OPEN_BROWSER_WEB_TAB_OPERATION_NAME,
  LIST_BROWSER_CAPABILITIES_OPERATION_NAME,
  GET_BROWSER_INSTALLATION_KEY_OPERATION_NAME,
  LIST_MINI_APPS_OPERATION_NAME,
  MAINTAIN_MINI_APP_CREATION_OPERATION_NAME,
  REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME,
  GET_MINI_APP_CREATION_OPERATION_NAME,
  LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME,
  REMOVE_MINI_APP_CREATION_OPERATION_NAME,
  START_MINI_APP_CREATION_OPERATION_NAME,
  STOP_MINI_APP_CREATION_OPERATION_NAME,
  SUGGEST_MINI_APP_CREATION_IDEAS_OPERATION_NAME,
  DISMISS_MINI_APP_SUGGESTION_OPERATION_NAME,
  CANCEL_MINI_APP_SUGGESTION_OPERATION_NAME,
  OPEN_MINI_APP_OPERATION_NAME,
  REPORT_MINI_APP_SURFACES_OPERATION_NAME,
  RESTART_MINI_APP_OPERATION_NAME,
  STOP_MINI_APP_OPERATION_NAME,
  UPDATE_MINI_APP_OPERATION_NAME,
  LIST_MINI_APP_PERMISSIONS_OPERATION_NAME,
  SET_MINI_APP_PERMISSION_OPERATION_NAME,
  CALL_MINI_APP_TOOL_OPERATION_NAME,
  WATCH_MINI_APP_TOOL_APPROVALS_OPERATION_NAME,
  REPLY_MINI_APP_TOOL_APPROVAL_OPERATION_NAME,
  WATCH_MINI_APP_PRESENTATION_OPERATION_NAME,
  WATCH_MINI_APP_PERMISSIONS_OPERATION_NAME,
  WATCH_MINI_APP_PRESENTER_OPERATION_NAME,
  WATCH_MINI_APP_AGENT_OBSERVATIONS_OPERATION_NAME,
  WATCH_MINI_APP_AGENT_TURN_OPERATION_NAME,
  MINI_APP_AGENT_CALL_OPERATION_NAME,
} from "../../shared/operation-names.js";
import { createWebuiWire, type WebuiWireOptions } from "./wire.js";

export type { WebuiClientEventWatcher, WebuiClientRuntimeEvent, WebuiSocket } from "./event-channel.js";

/** The wire's options are this transport's options: there is one socket contract. */
export type WebuiTransportOptions = WebuiWireOptions;

export function createWebuiTransport(options: WebuiTransportOptions): Required<WebuiTransport> {
  /* The `Required<WebuiTransport>` return type together with the
   * `satisfies Required<WebuiTransport>` clause on the literal below forces
   * the wire contract and the implementation to stay in lock-step: a
   * missing member, a typo'd key, or a signature drift on either side
   * breaks the build. The `Required` qualifier is scoped to this
   * implementation boundary; the `WebuiTransport` capability contract
   * consumed by components keeps its optional semantics. */
  const {
    request: wireRequest,
    stream,
    watchTerminal,
    watchFrames,
    watchBrowserFrames,
    watchBrowserWebTabs,
    watchMiniAppPresentation,
    watchMiniAppPermissions,
    watchMiniAppPresenter,
    watchMiniAppToolApprovals,
    watchMiniAppAgentTurn,
    watchMiniAppAgentObservations,
    workspaceFileUrl,
    browserExtensionUrl,
    miniappStandaloneUrl,
    watchEvents,
  } = createWebuiWire(options);
  // Bootstrap queries share the idle-bounded unary connection. Opening each
  // one separately can delay the reply subscription behind queued handshakes.
  const request: typeof wireRequest = (operation, body, requestOptions) =>
    wireRequest(operation, body, requestOptions ?? { reuseConnection: true });

  return {
    getDesignState: (body) => request(GET_DESIGN_STATE_OPERATION_NAME, body),
    applyDesignAction: async (body) => {
      if (!["upload", "publish", "set_media_poster", "save_draft_edits"].includes(body.action.type)) return request(APPLY_DESIGN_ACTION_OPERATION_NAME, body);
      const json = JSON.stringify(body);
      const keepalive = body.action.type === "save_draft_edits";
      if (keepalive && new TextEncoder().encode(json).byteLength > DESIGN_MAX_KEEPALIVE_BYTES) {
        throw Object.assign(
          new Error("draft_too_large: 未保存的编辑超过页面关闭时的 64 KiB 提交上限，请保持页面打开并等待正常保存。"),
          { code: "draft_too_large" },
        );
      }
      return postAuthenticatedJson<DesignState>({
        token: options.token,
        url: `${httpBaseFromWebsocketUrl(options.websocketUrl)}/design-assets/actions`,
        body: json,
        ...(keepalive ? { keepalive: true } : {}),
        hostVersionMismatchMessage:
          "当前 WebUI 宿主不认识原生 Design 媒体上传路由（HTTP 405）。这通常表示页面已更新而宿主仍是旧版本：请重启或升级 WebUI 宿主后重试；已安装的 Mini App 数据不受影响。",
        unauthorizedMessage:
          "宿主拒绝了这次 Design 请求的凭据；请从宿主重新打开页面后再试。",
        invalidResponseMessage:
          "宿主返回了无法解析的 Design 响应；页面与宿主可能不是同一版本，请重启/升级 WebUI 宿主后重试。",
      });
    },
    designStandaloneUrl: (body) => {
      const query = new URLSearchParams({ token: options.token });
      if (body.sessionId) query.set("session", body.sessionId);
      if (body.documentId) query.set("document", body.documentId);
      return `${httpBaseFromWebsocketUrl(options.websocketUrl)}/design?${query.toString()}`;
    },
    designAssetUrl: (value) => {
      if (!value.startsWith("/design-assets/")) return value;
      return `${httpBaseFromWebsocketUrl(options.websocketUrl)}${value}${value.includes("?") ? "&" : "?"}token=${encodeURIComponent(options.token)}`;
    },
    spaceContentUrl: (nodeId, urlOptions) => {
      const url = new URL("/space-content", httpBaseFromWebsocketUrl(options.websocketUrl));
      url.searchParams.set("token", options.token);
      url.searchParams.set("nodeId", nodeId);
      if (urlOptions?.download !== undefined) {
        url.searchParams.set("download", urlOptions.download);
      }
      return url.toString();
    },
    spaceUploadUrl: (input: WebuiSpaceUploadUrlRequest) => {
      const url = new URL("/space-upload", httpBaseFromWebsocketUrl(options.websocketUrl));
      url.searchParams.set("token", options.token);
      url.searchParams.set("name", input.name);
      if (input.parentPath !== undefined) url.searchParams.set("parentPath", input.parentPath);
      if (input.parentId !== undefined) url.searchParams.set("parentId", input.parentId);
      if (input.onConflict !== undefined) url.searchParams.set("onConflict", input.onConflict);
      if (input.nodeId !== undefined) url.searchParams.set("nodeId", input.nodeId);
      if (input.expectUpdatedAt !== undefined) {
        url.searchParams.set("expectUpdatedAt", String(input.expectUpdatedAt));
      }
      return url.toString();
    },
    designSessionUrl: (sessionId) => `${httpBaseFromWebsocketUrl(options.websocketUrl)}/?${new URLSearchParams({ token: options.token })}#${new URLSearchParams({ session: sessionId })}`,
    version: () => request(VERSION_OPERATION_NAME, undefined),
    loadProjects: () =>
      request(LIST_VISIBLE_PROJECTS_OPERATION_NAME, { limit: 100 }),
    getSidebarState: () => request(GET_SIDEBAR_STATE_OPERATION_NAME, undefined),
    pinSidebarItem: (body) => request(PIN_SIDEBAR_ITEM_OPERATION_NAME, body),
    updateSidebarSection: (body) =>
      request(UPDATE_SIDEBAR_SECTION_OPERATION_NAME, body),
    createSidebarSection: (body) =>
      request(CREATE_SIDEBAR_SECTION_OPERATION_NAME, body),
    deleteSidebarSection: (body) =>
      request(DELETE_SIDEBAR_SECTION_OPERATION_NAME, body),
    moveSidebarItem: (body) =>
      request(MOVE_SIDEBAR_ITEM_OPERATION_NAME, body),
    setSidebarBlockOrder: (body) =>
      request(SET_SIDEBAR_BLOCK_ORDER_OPERATION_NAME, body),
    setSidebarSessionOrder: (body) =>
      request(SET_SIDEBAR_SESSION_ORDER_OPERATION_NAME, body),
    setSidebarPinnedOrder: (body) =>
      request(SET_SIDEBAR_PINNED_ORDER_OPERATION_NAME, body),
    renameProject: (body) => request(RENAME_PROJECT_OPERATION_NAME, body),
    archiveProjectSessions: (body) => request(ARCHIVE_PROJECT_SESSIONS_OPERATION_NAME, body),
    manageHiddenProjects: (body) => request(MANAGE_HIDDEN_PROJECTS_OPERATION_NAME, body),
    loadSessions: (cursor) =>
      request(LIST_SESSIONS_OPERATION_NAME, {
        name: "main",
        limit: 500,
        ...(cursor ? { cursor } : {}),
      }),
    getSession: (body) => request(GET_SESSION_OPERATION_NAME, body),
    loadSessionTree: (cursor) =>
      request(GET_SESSION_TREE_OPERATION_NAME, {
        name: "main",
        limit: 500,
        ...(cursor ? { cursor } : {}),
      }),
    listArchivedSessions: () =>
      request(LIST_SESSIONS_OPERATION_NAME, {
        name: "main",
        includeArchived: true,
        onlyArchived: true,
      }),
    archiveSession: (body) => request(ARCHIVE_SESSION_OPERATION_NAME, body),
    deleteSession: (body) => request(DELETE_SESSION_OPERATION_NAME, body),
    updateSession: (body) => request(UPDATE_SESSION_OPERATION_NAME, body),
    getSessionForkOptions: (body) => request(GET_SESSION_FORK_OPTIONS_OPERATION_NAME, body),
    forkSession: (body) => request(FORK_SESSION_OPERATION_NAME, body),
    loadMessages: ({ id, before }) =>
      request(GET_MESSAGES_OPERATION_NAME, {
        id,
        ...(before ? { before } : {}),
      }),
    getSessionDiff: (body) => request(GET_SESSION_DIFF_OPERATION_NAME, body),
    getTurnDiff: (body) => request(GET_TURN_DIFF_OPERATION_NAME, body),
    revertTurnDiff: (body) => request(REVERT_TURN_DIFF_OPERATION_NAME, body),
    reapplyTurnDiff: (body) => request(REAPPLY_TURN_DIFF_OPERATION_NAME, body),
    getSessionRewindPreview: (body) => request(GET_SESSION_REWIND_PREVIEW_OPERATION_NAME, body),
    rewindSession: (body) => request(REWIND_SESSION_OPERATION_NAME, body),
    editSessionMessage: (body) => request(EDIT_SESSION_MESSAGE_OPERATION_NAME, body),
    isGoalEnabled: () => request(IS_GOAL_ENABLED_OPERATION_NAME, undefined),
    getActiveTurn: (body) => request(GET_ACTIVE_TURN_OPERATION_NAME, body),
    getGoal: (body) => request(GET_GOAL_OPERATION_NAME, body),
    createGoal: (body) => request(CREATE_GOAL_OPERATION_NAME, body),
    patchGoal: (body) => request(PATCH_GOAL_OPERATION_NAME, body),
    clearGoal: (body) => request(CLEAR_GOAL_OPERATION_NAME, body),
    listWorkspaceFileTree: (body) => request(LIST_WORKSPACE_FILE_TREE_OPERATION_NAME, body),
    browseWorkspaceDirs: (body) => request(BROWSE_WORKSPACE_DIRS_OPERATION_NAME, body),
    readWorkspaceFile: (body) => request(READ_WORKSPACE_FILE_OPERATION_NAME, body),
    openExternal: (body) => request(OPEN_EXTERNAL_OPERATION_NAME, body),
    replyUiRequest: (body) => request(REPLY_UI_REQUEST_OPERATION_NAME, body),
    getWorkspaceEnvironment: (body) => request(GET_WORKSPACE_ENVIRONMENT_OPERATION_NAME, body),
    mutateWorkspaceGit: (body) => request(MUTATE_WORKSPACE_GIT_OPERATION_NAME, body),
    getWorkspaceReviewSummary: (body) => request(GET_WORKSPACE_REVIEW_SUMMARY_OPERATION_NAME, body),
    listWorkspaceReviewFileDiffs: (body) =>
      request(LIST_WORKSPACE_REVIEW_FILE_DIFFS_OPERATION_NAME, body),
    getWorkspaceReviewFileContent: (body) =>
      request(GET_WORKSPACE_REVIEW_FILE_CONTENT_OPERATION_NAME, body),
    searchWorkspaceReviewDiffs: (body) => request(SEARCH_WORKSPACE_REVIEW_DIFFS_OPERATION_NAME, body),
    readCanvas: (body) => request(READ_CANVAS_OPERATION_NAME, body),
    // The operation's declared request is its validator's output
    // (`Record<string, unknown>`), while the client holds the concrete
    // `CanvasOperation`. The boundary restates the pair as the plain records
    // the wire actually carries rather than casting the concrete type away.
    applyCanvas: (body) =>
      request(APPLY_CANVAS_OPERATION_NAME, {
        sessionId: body.sessionId,
        operation: {...body.operation},
      }),
    workspaceFileUrl,
    // The extension package is a download rather than an operation: the route
    // answers with the archive itself, so the client needs the URL and not a
    // reply to unwrap.
    browserExtensionPackageUrl: browserExtensionUrl,
    readWorkspaceArchive: (body) => request(READ_WORKSPACE_ARCHIVE_OPERATION_NAME, body),
    extractWorkspaceArchive: (body) => request(EXTRACT_WORKSPACE_ARCHIVE_OPERATION_NAME, body),
    createTerminal: (body) => request(CREATE_TERMINAL_OPERATION_NAME, body),
    listTerminals: () => request(LIST_TERMINALS_OPERATION_NAME, {}),
    writeTerminal: (body) => request(WRITE_TERMINAL_OPERATION_NAME, body),
    // Same reason as `applyCanvas`: the declared request is the validator's
    // `Record<string, unknown>` and the terminal size is a flat record.
    resizeTerminal: (body) => request(RESIZE_TERMINAL_OPERATION_NAME, {...body}),
    disposeTerminal: (body) => request(DISPOSE_TERMINAL_OPERATION_NAME, body),
    watchTerminal: (body, onFrame) => watchTerminal(WATCH_TERMINAL_OPERATION_NAME, body, onFrame),
    getBrowserAuthorization: () => request(GET_BROWSER_AUTHORIZATION_OPERATION_NAME, {}),
    setBrowserAuthorization: (body) => request(SET_BROWSER_AUTHORIZATION_OPERATION_NAME, body),
    listBrowserTargets: (body) => request(LIST_BROWSER_TARGETS_OPERATION_NAME, body),
    selectBrowserTarget: (body) => request(SELECT_BROWSER_TARGET_OPERATION_NAME, body),
    // The run is an envelope field on the wire, not part of the command: the
    // runtime validates the command shape and knows nothing about which run sent
    // it. The panel's `runId` is therefore folded in here, where the boundary
    // between the port's request and the operation's body already lives.
    sendBrowserInput: (body) =>
      request(SEND_BROWSER_INPUT_OPERATION_NAME, {
        ...body.command,
        ...(body.runId ? { runId: body.runId } : {}),
      }, { reuseConnection: true }),
    sendBrowserCommand: (body) => request(SEND_BROWSER_COMMAND_OPERATION_NAME, body),
    watchBrowserFrames: (body, onFrame, onFailure) =>
      watchBrowserFrames(WATCH_BROWSER_FRAMES_OPERATION_NAME, body, onFrame, onFailure),
    watchBrowserWebTabs: (body, onSnapshot) =>
      watchBrowserWebTabs(WATCH_BROWSER_WEB_TABS_OPERATION_NAME, body, onSnapshot),
    openBrowserWebTab: (body) => request(OPEN_BROWSER_WEB_TAB_OPERATION_NAME, body),
    closeBrowserWebTab: (body) => request(CLOSE_BROWSER_WEB_TAB_OPERATION_NAME, body),
    listBrowserCapabilities: () => request(LIST_BROWSER_CAPABILITIES_OPERATION_NAME, {}),
    getBrowserInstallationKey: (body) =>
      request(GET_BROWSER_INSTALLATION_KEY_OPERATION_NAME, body),
    listMiniApps: () => request(LIST_MINI_APPS_OPERATION_NAME, undefined),
    listMiniAppLaunchpad: () => request(LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME, undefined),
    getMiniAppCreation: (body) => request(GET_MINI_APP_CREATION_OPERATION_NAME, body),
    startMiniAppCreation: (body) => request(START_MINI_APP_CREATION_OPERATION_NAME, body),
    stopMiniAppCreation: (body) => request(STOP_MINI_APP_CREATION_OPERATION_NAME, body),
    removeMiniAppCreation: (body) => request(REMOVE_MINI_APP_CREATION_OPERATION_NAME, body),
    suggestMiniAppCreationIdeas: (body) =>
      request(SUGGEST_MINI_APP_CREATION_IDEAS_OPERATION_NAME, body),
    maintainMiniAppCreation: (body) =>
      request(MAINTAIN_MINI_APP_CREATION_OPERATION_NAME, body),
    reviewMiniAppSuggestion: (body) =>
      request(REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME, body),
    dismissMiniAppSuggestion: (body) =>
      request(DISMISS_MINI_APP_SUGGESTION_OPERATION_NAME, body),
    cancelMiniAppSuggestion: (body) =>
      request(CANCEL_MINI_APP_SUGGESTION_OPERATION_NAME, body),
    openMiniApp: (body) => request(OPEN_MINI_APP_OPERATION_NAME, body),
    stopMiniApp: (body) => request(STOP_MINI_APP_OPERATION_NAME, body),
    reportMiniAppSurfaces: (body) => request(REPORT_MINI_APP_SURFACES_OPERATION_NAME, body),
    restartMiniApp: (body) => request(RESTART_MINI_APP_OPERATION_NAME, body),
    updateMiniApp: (body) => request(UPDATE_MINI_APP_OPERATION_NAME, body),
    listMiniAppPermissions: (pluginId) =>
      request(LIST_MINI_APP_PERMISSIONS_OPERATION_NAME, { pluginId }),
    setMiniAppPermission: (body) => request(SET_MINI_APP_PERMISSION_OPERATION_NAME, body),
    watchMiniAppPermissions: (body, onFrame, onFailure) =>
      watchMiniAppPermissions(WATCH_MINI_APP_PERMISSIONS_OPERATION_NAME, body, onFrame, onFailure),
    watchMiniAppPresentation: (body, onFrame, onFailure) =>
      watchMiniAppPresentation(WATCH_MINI_APP_PRESENTATION_OPERATION_NAME, body, onFrame, onFailure),
    watchMiniAppPresenter: (onFrame, onFailure) =>
      watchMiniAppPresenter(WATCH_MINI_APP_PRESENTER_OPERATION_NAME, onFrame, onFailure),
    watchMiniAppAgentTurn: (body, onFrame, onFailure) =>
      watchMiniAppAgentTurn(WATCH_MINI_APP_AGENT_TURN_OPERATION_NAME, body, onFrame, onFailure),
    watchMiniAppAgentObservations: (body, onFrame, onFailure) =>
      watchMiniAppAgentObservations(
        WATCH_MINI_APP_AGENT_OBSERVATIONS_OPERATION_NAME,
        body,
        onFrame,
        onFailure,
      ),
    miniAppAgentCall: (body) => request(MINI_APP_AGENT_CALL_OPERATION_NAME, body),
    miniAppToolCall: (body) => request(CALL_MINI_APP_TOOL_OPERATION_NAME, body),
    watchMiniAppToolApprovals: (_body, onFrame, onFailure) =>
      watchMiniAppToolApprovals(
        WATCH_MINI_APP_TOOL_APPROVALS_OPERATION_NAME,
        onFrame,
        onFailure,
      ),
    replyMiniAppToolApproval: (body) =>
      request(REPLY_MINI_APP_TOOL_APPROVAL_OPERATION_NAME, body),
    miniappStandaloneUrl,
    createSession: (body) => request(CREATE_SESSION_OPERATION_NAME, body),
    sendMessage: (body, onFrame, onDelivery) =>
      stream(SEND_MESSAGE_OPERATION_NAME, body, onFrame, onDelivery),
    enqueueMessage: (body) => request(ENQUEUE_MESSAGE_OPERATION_NAME, body),
    resumeSession: (body, onFrame, onDelivery) =>
      stream(RESUME_SESSION_OPERATION_NAME, body, onFrame, onDelivery),
    watchEvents,
    listPendingPermissions: () => request(LIST_PENDING_PERMISSIONS_OPERATION_NAME, {}),
    getPendingQuestionnaire: (body) => request(GET_PENDING_QUESTIONNAIRE_OPERATION_NAME, body),
    replyPermission: (body) => request(REPLY_PERMISSION_OPERATION_NAME, body),
    replyQuestionnaire: (body) => request(REPLY_QUESTIONNAIRE_OPERATION_NAME, body),
    dismissQuestionnaire: (body) => request(DISMISS_QUESTIONNAIRE_OPERATION_NAME, body),
    abortSession: (body) => request(ABORT_SESSION_OPERATION_NAME, body),
    getPromptSuggestion: (body) =>
      request(GET_PROMPT_SUGGESTION_OPERATION_NAME, body),
    cancelPromptSuggestion: (body) =>
      request(CANCEL_PROMPT_SUGGESTION_OPERATION_NAME, body),
    listQueueMessages: (body) => request(LIST_QUEUE_MESSAGES_OPERATION_NAME, body),
    deleteQueueItem: (body) => request(DELETE_QUEUE_ITEM_OPERATION_NAME, body),
    steerQueueItem: (body) => request(STEER_QUEUE_ITEM_OPERATION_NAME, body),
    listModels: (body) => request(LIST_MODELS_OPERATION_NAME, body ?? {}),
    listSkills: (body) => request(LIST_SKILLS_OPERATION_NAME, body ?? {}),
    pluginManagement: async (body) => {
      if (body.action !== "submitPluginFeedback" || !Array.isArray(body.input?.attachments) || !body.input.attachments.length) return request(PLUGIN_MANAGEMENT_OPERATION_NAME, body);
      return postAuthenticatedJson<unknown>({
        token: options.token,
        url: `${httpBaseFromWebsocketUrl(options.websocketUrl)}/plugin-feedback/submit`,
        body: JSON.stringify(body),
        hostVersionMismatchMessage:
          "当前 WebUI 宿主不认识反馈附件上传路由（HTTP 405）。这通常表示页面已更新而宿主仍是旧版本：请重启或升级 WebUI 宿主后重试。",
        unauthorizedMessage:
          "宿主拒绝了这次反馈提交的凭据；请从宿主重新打开页面后再试。",
        invalidResponseMessage:
          "宿主返回了无法解析的反馈提交响应；请重启/升级 WebUI 宿主后重试。",
      });
    },
    connectorApps: (body) => request(CONNECTOR_APPS_OPERATION_NAME, body),
    readSkillPackageContent: (body) =>
      request(READ_SKILL_PACKAGE_CONTENT_OPERATION_NAME, body),
    space: (body) => request(SPACE_OPERATION_NAME, body),
    extension: (body) => request(EXTENSION_OPERATION_NAME, body),
    listCronTasks: (body) => request(LIST_CRON_TASKS_OPERATION_NAME, body ?? {}),
    createCronTask: (body) => request(CREATE_CRON_TASK_OPERATION_NAME, body),
    updateCronTask: (body) => request(UPDATE_CRON_TASK_OPERATION_NAME, body),
    deleteCronTask: (body) => request(DELETE_CRON_TASK_OPERATION_NAME, body),
    runCronTaskNow: (body) => request(RUN_CRON_TASK_NOW_OPERATION_NAME, body),
    listCronTaskRuns: (body) => request(LIST_CRON_TASK_RUNS_OPERATION_NAME, body),
    listChannelConnections: () => request(LIST_CHANNEL_CONNECTIONS_OPERATION_NAME, undefined),
    prepareChannelConnection: (body) => request(PREPARE_CHANNEL_CONNECTION_OPERATION_NAME, body),
    connectChannel: (body) => request(CONNECT_CHANNEL_OPERATION_NAME, body),
    disconnectChannelConnection: (body) =>
      request(DISCONNECT_CHANNEL_CONNECTION_OPERATION_NAME, body),
    deleteChannelConnection: (body) => request(DELETE_CHANNEL_CONNECTION_OPERATION_NAME, body),
    checkChannelConfig: (body) => request(CHECK_CHANNEL_CONFIG_OPERATION_NAME, body),
    getChannelMessageFilter: (body) => request(GET_CHANNEL_MESSAGE_FILTER_OPERATION_NAME, body),
    updateChannelMessageFilter: (body) => request(UPDATE_CHANNEL_MESSAGE_FILTER_OPERATION_NAME, body),
    startChannelWechatBind: (body) => request(START_CHANNEL_WECHAT_BIND_OPERATION_NAME, body),
    getChannelWechatBindStatus: (body) => request(GET_CHANNEL_WECHAT_BIND_STATUS_OPERATION_NAME, body),
    getRemoteControlStatus: () => request(GET_REMOTE_CONTROL_STATUS_OPERATION_NAME, undefined),
    watchRemoteControlStatus: (onFrame) =>
      watchFrames(WATCH_REMOTE_CONTROL_STATUS_OPERATION_NAME, undefined, onFrame),
    connectRemoteControl: (body) => request(CONNECT_REMOTE_CONTROL_OPERATION_NAME, body),
    disconnectRemoteControl: (body) => request(DISCONNECT_REMOTE_CONTROL_OPERATION_NAME, body),
    applyRemoteControlCredentials: (body) =>
      request(APPLY_REMOTE_CONTROL_CREDENTIALS_OPERATION_NAME, body),
    reportRemoteControlBindingLost: () =>
      request(REPORT_REMOTE_CONTROL_BINDING_LOST_OPERATION_NAME, undefined),
    getRemoteControlPendingUnbind: () =>
      request(GET_REMOTE_CONTROL_PENDING_UNBIND_OPERATION_NAME, undefined),
    resolveRemoteControlUnbind: (body) => request(RESOLVE_REMOTE_CONTROL_UNBIND_OPERATION_NAME, body),
    publishRemoteControlComposerMode: (body) =>
      request(PUBLISH_REMOTE_CONTROL_COMPOSER_MODE_OPERATION_NAME, body),
    listSshConnections: () => request(LIST_SSH_CONNECTIONS_OPERATION_NAME, undefined),
    saveSshConnection: (body) => request(SAVE_SSH_CONNECTION_OPERATION_NAME, body),
    setSshConnectionEnabled: (body) => request(SET_SSH_CONNECTION_ENABLED_OPERATION_NAME, body),
    removeSshConnection: (body) => request(REMOVE_SSH_CONNECTION_OPERATION_NAME, body),
    discoverSshHosts: () => request(DISCOVER_SSH_HOSTS_OPERATION_NAME, undefined),
    probeSshConnection: (body) => request(PROBE_SSH_CONNECTION_OPERATION_NAME, body),
    listSshDirectories: (body) => request(LIST_SSH_DIRECTORIES_OPERATION_NAME, body),
    listSshProjects: () => request(LIST_SSH_PROJECTS_OPERATION_NAME, undefined),
    saveSshProject: (body) => request(SAVE_SSH_PROJECT_OPERATION_NAME, body),
    removeSshProject: (body) => request(REMOVE_SSH_PROJECT_OPERATION_NAME, body),
    openSshTerminal: (body) => request(OPEN_SSH_TERMINAL_OPERATION_NAME, body),
    writeSshTerminal: (body) => request(WRITE_SSH_TERMINAL_OPERATION_NAME, body),
    resizeSshTerminal: (body) => request(RESIZE_SSH_TERMINAL_OPERATION_NAME, body),
    closeSshTerminal: (body) => request(CLOSE_SSH_TERMINAL_OPERATION_NAME, body),
    lanMeshGetSettings: () => request(LAN_MESH_GET_SETTINGS_OPERATION_NAME, undefined),
    lanMeshSetSettings: (body) =>
      request(
        LAN_MESH_SET_SETTINGS_OPERATION_NAME,
        body,
        body.tailscaleAction?.kind === "install"
          ? { timeoutMs: 135_000 }
          : body.tailscaleAction?.kind === "login"
            ? { timeoutMs: 40_000 }
            : undefined,
      ),
    lanMeshListDevices: () => request(LAN_MESH_LIST_DEVICES_OPERATION_NAME, undefined),
    lanMeshGetPairingQr: () => request(LAN_MESH_GET_PAIRING_QR_OPERATION_NAME, undefined),
    lanMeshRequestPair: (body) => request(LAN_MESH_REQUEST_PAIR_OPERATION_NAME, body),
    lanMeshRespondPair: (body) => request(LAN_MESH_RESPOND_PAIR_OPERATION_NAME, body),
    lanMeshUnpair: (body) => request(LAN_MESH_UNPAIR_OPERATION_NAME, body),
    lanDesktopGetStatus: (body) => request(LAN_DESKTOP_GET_STATUS_OPERATION_NAME, body ?? {}),
    lanDesktopSetBrake: (body) => request(LAN_DESKTOP_SET_BRAKE_OPERATION_NAME, body),
    lanDesktopSendInput: (body) => request(LAN_DESKTOP_SEND_INPUT_OPERATION_NAME, body),
    lanDesktopWatchFrames: (body, onFrame, onFailure) =>
      watchFrames(LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME, body, onFrame, onFailure),
    lanDesktopGetUiTree: (body) => request(LAN_DESKTOP_GET_UI_TREE_OPERATION_NAME, body ?? {}),
    lanDesktopInvokeTool: (body) => request(LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME, body),
    lanHiveGetSnapshot: () => request(LAN_HIVE_GET_SNAPSHOT_OPERATION_NAME, undefined),
    lanHiveCreateRoom: (body) => request(LAN_HIVE_CREATE_ROOM_OPERATION_NAME, body),
    lanHiveDeleteRoom: (body) => request(LAN_HIVE_DELETE_ROOM_OPERATION_NAME, body),
    lanHiveSetSeatPermission: (body) => request(LAN_HIVE_SET_SEAT_PERMISSION_OPERATION_NAME, body),
    lanHiveCreateTask: (body) => request(LAN_HIVE_CREATE_TASK_OPERATION_NAME, body),
    lanHiveUpdateTask: (body) => request(LAN_HIVE_UPDATE_TASK_OPERATION_NAME, body),
    lanHiveDispatchRoom: (body) => request(LAN_HIVE_DISPATCH_ROOM_OPERATION_NAME, body),
    lanHiveSubmitApproval: (body) => request(LAN_HIVE_SUBMIT_APPROVAL_OPERATION_NAME, body),
    lanHiveResolveApproval: (body) => request(LAN_HIVE_RESOLVE_APPROVAL_OPERATION_NAME, body),
    lanHiveWatchState: (onFrame, onFailure) =>
      watchFrames(LAN_HIVE_WATCH_STATE_OPERATION_NAME, undefined, onFrame, onFailure),
    watchSshTerminal: (body, onFrame) =>
      watchFrames(WATCH_SSH_TERMINAL_OPERATION_NAME, body, onFrame),
    getPermissionMode: () => request(GET_PERMISSION_MODE_OPERATION_NAME, {}),
    setPermissionMode: (body) => request(SET_PERMISSION_MODE_OPERATION_NAME, body),
    getGlobalInstructions: () => request(GET_GLOBAL_INSTRUCTIONS_OPERATION_NAME, {}),
    setGlobalInstructions: (body) => request(SET_GLOBAL_INSTRUCTIONS_OPERATION_NAME, body),
    getAgentMemory: (body) => request(GET_AGENT_MEMORY_OPERATION_NAME, body ?? {}),
    setAgentMemory: (body) => request(SET_AGENT_MEMORY_OPERATION_NAME, body),
    getUserProfile: () => request(GET_USER_PROFILE_OPERATION_NAME, undefined),
    setUserProfile: (body) => request(SET_USER_PROFILE_OPERATION_NAME, body),
    getMemorySettings: () => request(GET_MEMORY_SETTINGS_OPERATION_NAME, undefined),
    setMemorySettings: (body) => request(SET_MEMORY_SETTINGS_OPERATION_NAME, body),
    getPtcSwitch: () => request(GET_PTC_SWITCH_OPERATION_NAME, undefined),
    setPtcSwitch: (body) => request(SET_PTC_SWITCH_OPERATION_NAME, body),
    getPromptSuggestionEnabled: () =>
      request(GET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME, undefined),
    setPromptSuggestionEnabled: (body) =>
      request(SET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME, body),
    getMiniAppSuggestionEnabled: () =>
      request(GET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME, undefined),
    setMiniAppSuggestionEnabled: (body) =>
      request(SET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME, body),
    selectModel: (body) => request(SELECT_MODEL_OPERATION_NAME, body),
    getSessionUsage: (body) => request(GET_SESSION_USAGE_OPERATION_NAME, body),
    getUsageQuota: (body) => request(GET_USAGE_QUOTA_OPERATION_NAME, body ?? {}),
    getCreditFallback: (body) => request(GET_CREDIT_FALLBACK_OPERATION_NAME, body ?? {}),
    setCreditFallback: (body) => request(SET_CREDIT_FALLBACK_OPERATION_NAME, body),
    listResetCards: (body) => request(LIST_RESET_CARDS_OPERATION_NAME, body ?? {}),
    useResetCard: (body) => request(USE_RESET_CARD_OPERATION_NAME, body ?? {}),
    queryResetCardFlows: (body) =>
      request(QUERY_RESET_CARD_FLOWS_OPERATION_NAME, body ?? {}),
    getAccountUsageSummary: (body) =>
      request(GET_ACCOUNT_USAGE_SUMMARY_OPERATION_NAME, body ?? {}),
    getAccountProfile: (body) => request(GET_ACCOUNT_PROFILE_OPERATION_NAME, body ?? {}),
    getSigninPanel: (body) => request(GET_SIGNIN_PANEL_OPERATION_NAME, body ?? {}),
    claimSignin: (body) => request(CLAIM_SIGNIN_OPERATION_NAME, body ?? {}),
    getAccountStatus: (body) => request(GET_ACCOUNT_STATUS_OPERATION_NAME, body ?? {}),
    listAccounts: () => request(LIST_ACCOUNTS_OPERATION_NAME, {}),
    switchAccount: (body) => request(SWITCH_ACCOUNT_OPERATION_NAME, body),
    listUserModelProviders: () => request(LIST_USER_MODEL_PROVIDERS_OPERATION_NAME, undefined),
    createUserModelProvider: (body) => request(CREATE_USER_MODEL_PROVIDER_OPERATION_NAME, body),
    updateUserModelProvider: (body) => request(UPDATE_USER_MODEL_PROVIDER_OPERATION_NAME, body),
    deleteUserModelProvider: (providerId) =>
      request(DELETE_USER_MODEL_PROVIDER_OPERATION_NAME, { providerId }),
    testUserModelProvider: (body) => request(TEST_USER_MODEL_PROVIDER_OPERATION_NAME, body),
    testUserModel: (body) => request(TEST_USER_MODEL_OPERATION_NAME, body),
    discoverUserModelsCandidate: (body) =>
      request(DISCOVER_USER_MODELS_CANDIDATE_OPERATION_NAME, body),
    saveUserModelProviderCandidate: (body) =>
      request(SAVE_USER_MODEL_PROVIDER_CANDIDATE_OPERATION_NAME, body),
    listProviderPresets: () => request(LIST_PROVIDER_PRESETS_OPERATION_NAME, undefined),
    getMiniMaxApiKeyStatus: () => request(GET_MINIMAX_API_KEY_STATUS_OPERATION_NAME, undefined),
    upsertMiniMaxApiKey: (body) => request(UPSERT_MINIMAX_API_KEY_OPERATION_NAME, body),
    getCodexOAuthStatus: () => request(GET_CODEX_OAUTH_STATUS_OPERATION_NAME, undefined),
    getMiniMaxModelSource: () => request(GET_MINIMAX_MODEL_SOURCE_OPERATION_NAME, undefined),
    setMiniMaxModelSource: (source) => request(SET_MINIMAX_MODEL_SOURCE_OPERATION_NAME, { source }),
    testUserModelCandidate: (body) => request(TEST_USER_MODEL_CANDIDATE_OPERATION_NAME, body),
    revealModelProviderApiKey: (body) => request(REVEAL_MODEL_PROVIDER_API_KEY_OPERATION_NAME, body),
    startCodexOAuthLogin: (body) => request(START_CODEX_OAUTH_LOGIN_OPERATION_NAME, body ?? {}),
    cancelCodexOAuthLogin: (body) => request(CANCEL_CODEX_OAUTH_LOGIN_OPERATION_NAME, body),
    refreshModels: () => request(REFRESH_MODELS_OPERATION_NAME, undefined),
    signOut: (body) => {
      // A sign-out must name its target and scope; an older un-targeted call
      // cannot be mapped to "whatever is active now" and is refused here.
      if (!body || typeof body.accountRef !== "string" || !body.accountRef) {
        return Promise.reject(new Error("signOut requires an explicit accountRef, expectedRevision and scope"));
      }
      return request(SIGN_OUT_OPERATION_NAME, body);
    },
    beginAccountLogin: (body) => request(BEGIN_ACCOUNT_LOGIN_OPERATION_NAME, body ?? {}),
    getAccountLoginStatus: (body) =>
      request(GET_ACCOUNT_LOGIN_STATUS_OPERATION_NAME, body ?? {}),
    cancelAccountLogin: (body) => {
      if (!body?.attemptId) {
        return Promise.reject(new Error("cancelAccountLogin requires an attemptId"));
      }
      return request(CANCEL_ACCOUNT_LOGIN_OPERATION_NAME, body);
    },
    runCommand: (body) => request(RUN_COMMAND_OPERATION_NAME, body),
  } satisfies Required<WebuiTransport>;
}

interface AuthenticatedJsonRequestOptions {
  readonly token: string;
  readonly url: string;
  readonly body: string;
  readonly keepalive?: boolean;
  readonly hostVersionMismatchMessage: string;
  readonly unauthorizedMessage: string;
  readonly invalidResponseMessage: string;
}

/**
 * Posts one JSON body to an authenticated host HTTP route and returns its JSON
 * object answer. Structured `{code, message}` refusals become
 * `WebuiWireError`s; a non-JSON success is reported as `invalid_response`
 * instead of escaping as a raw `SyntaxError`.
 */
async function postAuthenticatedJson<T>(
  options: AuthenticatedJsonRequestOptions,
): Promise<T> {
  const response = await fetch(options.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.token}`,
      "Content-Type": "application/json",
    },
    body: options.body,
    ...(options.keepalive ? { keepalive: true } : {}),
  });
  const responseBody = await response.text().catch(() => "");
  if (!response.ok) {
    const failure = httpFailure(response, responseBody, options);
    throw Object.assign(
      new WebuiWireError(failure.code, `${failure.code}: ${failure.message}`),
      { status: response.status },
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseBody);
  } catch {
    throw invalidResponseError(response.status, options.invalidResponseMessage);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw invalidResponseError(response.status, options.invalidResponseMessage);
  }
  return parsed as T;
}

function invalidResponseError(
  status: number,
  message: string,
): WebuiWireError & { readonly status: number } {
  return Object.assign(
    new WebuiWireError("invalid_response", `invalid_response: ${message}`),
    { status },
  );
}

/**
 * Reads an HTTP failure from an authenticated host route.
 *
 * The endpoint is served by the same host that serves the page, so a plain-text
 * 405 is the signature of a page newer than its host: the old host does not
 * recognise the route at all. Parsing that as JSON produced `Unexpected token M`
 * and told the person nothing. A structured JSON error keeps its code; anything
 * else becomes a diagnosable transport error that names the version mismatch.
 */
function httpFailure(
  response: Response,
  body: string,
  messages: Pick<
    AuthenticatedJsonRequestOptions,
    "hostVersionMismatchMessage" | "unauthorizedMessage"
  >,
): { readonly code: string; readonly message: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = undefined;
  }
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const record = parsed as { readonly code?: unknown; readonly message?: unknown };
    const code = typeof record.code === "string" && record.code ? record.code : undefined;
    const message =
      typeof record.message === "string" && record.message ? record.message : undefined;
    if (code) return { code, message: message ?? response.statusText };
    if (message) return { code: `http_${response.status}`, message };
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (response.status === 405 || /method not allowed/i.test(body)) {
    return { code: "host_version_mismatch", message: messages.hostVersionMismatchMessage };
  }
  if (response.status === 401) {
    return { code: "unauthorized", message: messages.unauthorizedMessage };
  }
  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      code: `http_${response.status}`,
      message: `宿主返回了非 JSON 响应（HTTP ${response.status}${contentType ? `，${contentType}` : ""}）：${body.slice(0, 200) || response.statusText}`,
    };
  }
  return {
    code: `http_${response.status}`,
    message: `HTTP ${response.status} ${response.statusText}`.trim(),
  };
}
