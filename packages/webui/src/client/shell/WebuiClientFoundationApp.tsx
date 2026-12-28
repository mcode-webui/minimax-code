// WebuiClientFoundationApp — the WebUI shell: rail, main column, session
// transcript, composer, workspace panels. This is the React entrypoint
// `main.tsx` mounts, and `webui-transcript-widgets-integration.test.ts` imports
// it from here.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactElement,
} from "react";
import { ArchonShell } from "./ArchonShell.js";
import { ConversationSurface } from "./ConversationSurface.js";
import { WEBUI_COMPOSER_HOME_KEY } from "../features/composer/application/composer-history.js";
import { Composer } from "../features/composer/ui/Composer.js";
import { LeftRail } from "../features/sessions/ui/LeftRail.js";
import { UserMenu } from "../features/account/ui/UserMenu.js";
import { readWebuiMemoryHandoffPrompt, type MemoryHandoff } from "../features/settings/contracts/memory-handoff.js";
import { WebuiWorkspacePanel } from "../features/workspace/ui/WorkspacePanels.js";
import { webuiWorkspaceAutoOpenBrowser } from "../features/workspace/ui/WebuiWorkspaceTabStrip.public.js";
import { webuiMiniAppHostNavigation } from "./miniapp-host-navigation.js";
import type {
  MiniAppFileHandler,
  MiniAppFileOpen,
  MiniAppHostOpenResponse,
  MiniAppHostOpenTarget,
} from "@mavis/shared/miniapp-surface";
import { webuiMiniAppResolveWorkspaceFileOpen } from "../../shared/contracts/miniapp-files.js";

import { MiniAppView } from "../features/miniapp/ui/MiniAppView.public.js";
import { openDesignTab } from "../features/design/bindings/use-design.js";
import { webuiRailIsDrawer, WEBUI_PROGRESS_PANEL_NARROW_QUERY } from "../ui/layout-thresholds.js";
import { useOverlayLayer } from "../ui/overlay-coordinator.js";
import { WebuiIconButton } from "../ui/button.js";
import { FeedbackLiveRegion } from "../ui/feedback.js";
import { WebuiMotionSlot, WebuiPage } from "../ui/page.js";
import { useWebuiToast } from "../ui/toast.js";
import { WebuiProgressOverviewPanel } from "../features/workspace/ui/WorkspaceProgressPanel.js";
import {
  getWorkspacePanelSessionState,
  reduceWorkspacePanelSessionState,
  resolveWebuiWorkspaceActivityPath,
  setWorkspaceSessionProgressPanelOpen,
  type WorkspacePanelSessionStates,
} from "../features/workspace/projection/workspace-panel-state.js";
import {
  initialWebuiShellSurface,
  isAppsSurface,
  isPluginManagementSurface,
  isRemoteSurface,
  isSchedulingSurface,
  isSpaceSurface,
  reduceWebuiShellSurface,
  webuiAppsSurfaceMode,
  webuiPluginManagementArea,
  type WebuiPluginManagementArea,
  type WebuiShellSurfaceCommand,
} from "../features/shell/projection/shell-surface.js";
import { formatUsageResetLabel } from "../features/account/projection/usage.public.js";
import {
  PluginCatalogue,
  type PluginCatalogueNavigationRequest,
} from "../features/plugins/ui/PluginCatalogue.js";
import { WebuiComposer } from "../features/composer/ui/WebuiComposer.js";
import {
  answerWebuiComposerRequest,
  appendWebuiComposerDraft,
} from "../features/extension/application/composer-port.js";
import { WebuiExternalDeletionNotice } from "../features/sessions/ui/ExternalDeletionDraftNotice.public.js";
import { McpAuthNotice } from "../features/plugins/ui/McpAuthNotice.public.js";
import {
  WebuiReplyTranscript,
  type ResolveActivityResource,
} from "../features/reply-stream/ui/ReplyTranscript.public.js";
import { SessionRailRegion } from "../features/sessions/ui/SessionRailRegion.js";
import { useSessionRailState } from "../features/sessions/bindings/use-session-rail-state.js";
import { selectWebuiSessionAgentName, selectWebuiSessionLookups } from "../features/sessions/projection/session-lookups.js";
import {
  filterWebuiSessionsByQuery,
  sessionLabel,
} from "../features/sessions/projection/rail-groups.js";
import { commitWebuiSessionNavigation } from "../bindings/navigation.js";
import {
  WebuiIconSearch,
  WebuiIconSidebarToggle,
} from "./icons.js";
import type { WebuiClientSession, WebuiClientSessionPage } from "../features/sessions/contracts/session-view.js";
import type {
  WebuiClientMessage,
  WebuiClientMessagePage,
} from "../features/transcript/contracts/message-view.js";
import type { WebuiTodo } from "../features/workspace/projection/panel-projection.js";
import type { WebuiUsageQuotaResult } from "../../shared/contracts/usage-quota.js";
import type { WebuiVersionInfo } from "../../shared/contracts/version.js";
import type {
  WebuiWorkspaceProgressState,
  WebuiWorkspaceSubagent,
} from "../features/workspace/projection/workspace-progress.js";
import type { WebuiProjectGroup } from "../features/sessions/projection/rail-groups.js";
import { selectWebuiCatalogFlatPage, selectWebuiCatalogTreePage } from "../features/sessions/application/session-catalog.public.js";
import { WebuiPortSlicesProvider } from "../bindings/port-slices-context.js";
import { WebuiSshOwnerProvider } from "../bindings/ssh-owner-context.js";
import { WebuiRemoteControlOwnerProvider } from "../bindings/remote-control-owner-context.js";
import { WebuiLanDesktopOwnerProvider } from "../bindings/lan-desktop-owner-context.js";
import { WebuiLanHiveOwnerProvider } from "../bindings/lan-hive-owner-context.js";
import { LanMeshDeviceList } from "../features/lan-desktop/ui/LanMeshDeviceList.public.js";
import { LanHiveApprovalBar } from "../features/lan-hive/ui/LanHiveApprovalBar.public.js";
import { createPortal } from "react-dom";
import { getPluginPreparationReadiness, pluginAppConnectionStatus } from "@mavis/shared/questionnaire";
import { InstalledPluginSource } from "@mavis/protocol/local";
import { SettingsModal } from "../features/settings/ui/SettingsModal.public.js";
import type { SettingsTabKey } from "../features/settings/projection/settings-view.js";
import { RemoteControlPairingDialogHost } from "../features/remote-control/ui/RemoteControlPanel.public.js";
import { WebuiApplicationProvider } from "../bindings/application-context.js";
import { useWebuiBrowserCapabilities } from "../bindings/browser-capabilities.js";
import { useWebuiApplicationOptional } from "../bindings/application-context.js";
import { WebuiMiniAppWorkflowsProvider } from "../features/miniapp/bindings/use-miniapp-workflows.js";
import { WebuiConnectorWorkflowsProvider } from "../features/connectors/bindings/use-connectors.public.js";
import { WebuiConnectorAppDetailDialog } from "../features/connectors/ui/ConnectorAppDetailDialog.public.js";
import { WebuiConnectorWriteHost } from "../features/connectors/ui/ConnectorWriteHost.public.js";
import { MiniAppAppsPage } from "../features/miniapp/ui/MiniAppAppsPage.public.js";
import { webuiMiniAppWindowName } from "../features/miniapp/projection/miniapp-view.js";
import {
  WebuiPluginWorkflowsProvider,
  WebuiSessionWorkflowsProvider,
  WebuiModelsWorkflowsProvider,
  WebuiSettingsWorkflowsProvider,
  WebuiWorkspaceQueriesProvider,
} from "../bindings/use-query-state.js";
import { WebuiAccountWorkflowsProvider } from "../features/account/bindings/use-account-workflows.js";
import { WebuiBrowserAuthorizationProvider } from "../features/browser/bindings/use-browser-authorization.public.js";
import { useSessionTeamMode } from "../features/sessions/bindings/use-session-team-mode.js";
import {
  projectWebuiWorkspaceHistory,
  selectWebuiWorkspaceProgress,
} from "../features/workspace/projection/workspace-progress.js";
import {
  initialWebuiWorkspaceProgress,
  webuiWorkspaceSubagentStatus,
} from "../features/workspace/contracts/progress.js";
import type { WebuiWorkspaceGitChangedSignal } from "../features/workspace/projection/workspace-panel-state.js";
import { ConnectionStatus } from "./ConnectionStatus.js";
import { deriveConversationUsageNotice } from "../features/reply-stream/projection/reply-usage.public.js";

// The hash plumbing lives in `client/bindings/navigation.ts`. Both symbols are
// re-exported here: `main.tsx` re-exports `subscribeToSessionHash` from this
// module, and the SSR snapshot reads `readSessionIdFromHash` through it.
import {
  readSessionIdFromHash,
  subscribeToSessionHash,
} from "../bindings/navigation.js";
export { readSessionIdFromHash, subscribeToSessionHash };

// The shell's own responsibilities now have their own modules; the frame keeps
// layout, owner acquisition and public business composition.
import { useSelectedSessionId } from "./use-selected-session.js";
import { useWorkspacePanelSession } from "./use-workspace-panel-session.js";
import { useNewTaskWorkspace } from "./use-new-task-workspace.js";
import { useShellActivityWiring } from "./use-shell-activity-wiring.js";
import { SchedulingPanel } from "../features/scheduling/ui/SchedulingPanel.public.js";
import { RemotePage } from "../features/remote/ui/RemotePage.public.js";
import { SpacePage } from "../features/space/ui/SpacePage.public.js";
import { renderRemoteBody } from "../features/remote/ui/remote-tabs.js";
import { useSessionRailActions } from "./use-session-rail-actions.js";
import { WebuiZoneBoundary } from "./WebuiZoneBoundary.js";
import { ExtensionBand } from "../features/extension/ui/ExtensionHost.public.js";

export interface WebuiClientFoundationAppProps {
  // Non-method props only (seed / UI / SSR). The capability methods the shell
  // uses come from the application it is handed, not from props.
  readonly label: string;
  /** The Agent Team badge's tooltip, resolved by the composition root. */
  readonly teamModeLabel?: string;
  readonly version?: WebuiVersionInfo;
  readonly sessionPage?: WebuiClientSessionPage;
  /** Seed for the transcript so SSR / first paint can render messages before
   * the transcript history owner's `loadMessages` resolves; production always
   * re-fetches in the background so the prop only changes the initial paint,
   * not the source of truth. */
  readonly initialMessages?: WebuiClientMessagePage;
  /** Seed for the conversation usage banner so SSR / first paint can render
   * it before the account owner's `getUsageQuota` resolves; production always
   * re-fetches in the background so the prop only changes the initial paint,
   * not the source of truth.
   */
  readonly initialUsageQuota?: WebuiUsageQuotaResult;
  readonly locationHash?: string;
  readonly dataDir?: string;
}

/**
 * The assembled application this shell renders, taken from the value the
 * composition root provides rather than named by an import of the assembly's
 * module: the shell's contract is the instance it is handed, and the binding
 * that hands it is what types it.
 */
type ShellApplication = NonNullable<
  ReturnType<typeof useWebuiApplicationOptional>
>;

/**
 * The assembled application this shell renders, or a named failure.
 *
 * The shell composes what the assembly built; it does not build one. A host
 * that renders it without an application has a wiring defect, and the failure
 * says which wiring: an absent owner is an assembly error, never a silent second
 * composition that behaves differently from production.
 */
function requireApplication(
  application: ShellApplication | undefined,
): ShellApplication {
  if (!application) {
    throw new Error(
      "WebUI assembly error: WebuiClientFoundationApp was rendered without an application. " +
        "Build one with createWebuiApplication and provide it through WebuiApplicationProvider; " +
        "the shell no longer constructs a fallback assembly (plan §4.1).",
    );
  }
  return application;
}

function readActivityIdentifier(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/u.test(trimmed)) return undefined;
  return trimmed;
}

function readActivityExternalUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || /[\u0000-\u001f\u007f]/u.test(trimmed)) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    if (!url.hostname || url.username || url.password) return undefined;
    return trimmed;
  } catch {
    return undefined;
  }
}

export function WebuiClientFoundationApp(
  props: WebuiClientFoundationAppProps,
): ReactElement {
  const { storage: browserStorage, dom: browserDom } = useWebuiBrowserCapabilities();
  // One application, assembled and owned by the composition root.
  // The shell adopts that instance — its store, its composer owner and its
  // lifetime — and builds nothing of its own; a missing one is an assembly
  // error rather than a second composition with different inputs.
  const application = requireApplication(useWebuiApplicationOptional());
  const composerCommandSnapshot = useSyncExternalStore(
    application.composerController.subscribe,
    application.composerController.getSnapshot,
    application.composerController.getSnapshot,
  );
  const {
    label,
    sessionPage,
    initialMessages,
    initialUsageQuota,
    version,
    locationHash,
    dataDir,
  } = props;
  // The assembly's slices: cut once by the application, published on it and
  // provided to the screens below. The shell holds no capability to cut its own
  // and no transport to fall back to.
  const portSlices = application.portSlices;
  const workspacePort = portSlices.workspace;
  // The browser Terminal owner, built by the assembly for the same reason as the
  // rest: this component renders the provider that `useWebuiPortSlice` reads (see
  // the provider below), so it cannot read through it itself.
  const terminalOwner = application.terminalOwner;
  const turnPort = portSlices.turn;
  // The one application store, taken from the assembled application. There is no
  // second map: the shell provides this exact object to the subtree through
  // `WebuiApplicationProvider` and reads its own slices off it. A host that needs
  // a seeded catalogue (SSR first paint, a fixture) seeds the store it passes to
  // the assembly; the shell does not build one to seed.
  const sessionStore = application.store;
  // The one per-session effects registry for this mount
  // (`features/turn/application/event-coordinator.ts`). The shell holds it and
  // provides it; the composer registers its session's effect handlers here and
  // `asWebuiEventEffects()` is what the application coordinator consumes over
  // the single process-event channel.
  // A local rebind of the transcript slice's `loadMessages`, read below where the
  // transcript is rendered; the other capabilities are taken off the port slices
  // at the point the JSX consumes them.
  const loadMessages = portSlices.transcript.loadMessages;

  // The one session catalog. The shell subscribes to the store's catalog slice
  // and resolves the flat and tree pages from it; both views share one entity
  // map, so a rename patches one structure and neither view can drift from the
  // other.
  const catalog = useSyncExternalStore(
    sessionStore.subscribe,
    () => sessionStore.getSnapshot().catalog,
    () => sessionStore.getSnapshot().catalog,
  );
  const page = useMemo(() => selectWebuiCatalogFlatPage(catalog), [catalog]);
  const treePage = useMemo(
    () => selectWebuiCatalogTreePage(catalog),
    [catalog],
  );
  const loading = catalog.flat.loading;
  // Composer store declared before sessionWorkflows so the delete-success purge
  // can hand the workflows the same instance.
  const composerStore = application.composer;
  // The session workflows: the shell submits a workflow and holds no transport
  // call for session entities.
  const sessionWorkflows = application.sessionWorkflows;
  // The retained drafts an externally deleted session left behind: the notice below
  // reads them until the user copies, transfers or discards one.
  const retainedDeletionDrafts = useSyncExternalStore(
    sessionWorkflows.subscribeRetainedDrafts,
    sessionWorkflows.retainedDeletionDrafts,
    sessionWorkflows.retainedDeletionDrafts,
  );
  const projectState = useSessionRailState(sessionWorkflows);
  // The one workspace query owner: it caches the workspace file tree, file
  // contents, the working-tree review and the git environment, and discards a
  // late response from a superseded request. Provided to the two workspace
  // panels, which submit query commands and read its snapshot.
  const workspaceQueries = application.workspaceQueries;
  // The account, settings and plugin owners. One of each per mount, provided to
  // the user menu, the settings dialog and the plugin manager; those components
  // submit commands and read the snapshot instead of holding their own copies of
  // the answers.
  const accountWorkflows = application.accountWorkflows;
  // The account owner's timers (the login poll and the OAuth status poll) end
  // with the application rather than with this component's mount.
  const settingsWorkflows = application.settingsWorkflows;
  // `models` owns the catalogue, the selection and the provider list, so it is
  // its own owner with its own snapshot. The one cross-business call it makes —
  // refreshing `settings`' api-key *status* read — is wired inside the assembly,
  // through that owner's published command, rather than copying the read.
  const modelsWorkflows = application.modelsWorkflows;
  // The runtime handshake fact is a `SettingsPort` method, so it is read through
  // the settings owner like every other settings read rather than invoked here.
  // The `version` seed prop still wins, so a server-rendered first paint is not
  // replaced by a second identical fetch.
  const settingsState = useSyncExternalStore(
    settingsWorkflows.subscribe,
    settingsWorkflows.getSnapshot,
    settingsWorkflows.getSnapshot,
  );
  const runtimeVersion = version ?? settingsState.runtimeVersion.value;
  useEffect(() => {
    if (runtimeVersion || !settingsWorkflows.canReadVersion) return;
    void settingsWorkflows.loadVersion();
  }, [runtimeVersion, settingsWorkflows]);
  const pluginWorkflows = application.pluginWorkflows;
  const connectorWorkflows = application.connectorWorkflows;
  // The Mini App business's owner: the catalogue, the views and the bridge's host
  // half. Provided at the root because two surfaces read it — the unified apps
  // page and the workspace panel's picker — and neither may construct a second
  // owner.
  const miniAppWorkflows = application.miniAppWorkflows;
  // The composer's view of what is installed and what the agent can run. It is a
  // separate read model from `pluginWorkflows` on purpose: the `@` menu and the
  // plugin manager are two readers with two identities, so neither overwrites the
  // other when one of them reloads.
  // The usage quota is an `AccountPort` method, so it is read through the
  // account owner that already caches it for the user menu and the settings
  // dialog. One owner keeps the banner and the menu on the same answer.
  const accountState = useSyncExternalStore(
    accountWorkflows.subscribe,
    accountWorkflows.getSnapshot,
    accountWorkflows.getSnapshot,
  );
  const usageQuota = accountState.usage.result ?? initialUsageQuota;
  useEffect(() => {
    if (!accountWorkflows.canReadUsage) return;
    void accountWorkflows.loadUsage();
  }, [accountWorkflows]);
  // Which surface the main column renders. Plugin management replaces the
  // conversation rather than floating above it, so the rail stays the only way
  // back out of it — every conversation navigation has to return here.
  const [shellSurface, setShellSurface] = useState(initialWebuiShellSurface);
  const [pluginNavigationRequest, setPluginNavigationRequest] = useState<
    PluginCatalogueNavigationRequest | undefined
  >(undefined);
  const [schedulingFocusId, setSchedulingFocusId] = useState<string | undefined>(undefined);
  const [spaceFocusId, setSpaceFocusId] = useState<string | undefined>(undefined);
  const clearPluginNavigationRequest = useCallback(
    () => setPluginNavigationRequest(undefined),
    [],
  );
  const [preparationConnector, setPreparationConnector] = useState<{ pluginName: string; provider: string }>();
  const dispatchShellSurface = useCallback((command: WebuiShellSurfaceCommand) => {
    setShellSurface((current) => reduceWebuiShellSurface(current, command));
  }, []);
  const [selectedSessionId, setSelectedSessionId] =
    useSelectedSessionId(locationHash);
  const selectedSessionIdRef = useRef(selectedSessionId);
  selectedSessionIdRef.current = selectedSessionId;
  /**
   * Selecting a session is ONE action.
   *
   * The page's route and the application's selection are two records of the
   * same fact. The model catalogue follows "the session the application has
   * selected", so the route decides here and the application is told; every
   * path that changes the route passes through here, which keeps the composer
   * reading the catalogue for the session on screen.
   */
  const selectSession = useCallback((sessionId: string | undefined) => {
    commitWebuiSessionNavigation(sessionId, setSelectedSessionId, application.select);
  }, [application, setSelectedSessionId]);
  const transcriptCommandsWithForkNavigation = useMemo(() => {
    const commands = application.transcriptCommands;
    if (!commands.forkSession && !commands.startMiniAppCreation) return commands;
    return {
      ...commands,
      ...(commands.forkSession
        ? {
            forkSession: async (
              request: Parameters<NonNullable<typeof commands.forkSession>>[0],
            ) => {
              const result = await commands.forkSession!(request);
              if (result.session?.sessionId) {
                selectSession(result.session.sessionId);
              }
              return result;
            },
          }
        : {}),
      ...(commands.startMiniAppCreation
        ? {
            startMiniAppCreation: async (
              request: Parameters<NonNullable<typeof commands.startMiniAppCreation>>[0],
            ) => {
              const creation = await commands.startMiniAppCreation!(request);
              if (creation.sessionId) {
                selectSession(creation.sessionId);
                dispatchShellSurface({ type: "show-conversation" });
              }
              return creation;
            },
          }
        : {}),
    };
  }, [application.transcriptCommands, dispatchShellSurface, selectSession]);
  useEffect(() => {
    application.select(selectedSessionId);
  }, [application, selectedSessionId]);
  // The plan-review reply workflow lives with the assembly: it reads the
  // selection and the session's agent name when the reply is submitted, so a card
  // left open across a selection change replies to the session it belongs to
  // instead of to whichever session the shell had selected when it mounted.
  const planReviewWorkflow = application.planReviewWorkflow;
  // Rail session links are plain `#session=<id>` anchors, so the navigation runs
  // through the hash subscription inside `useSelectedSessionId` rather than
  // through the setter this shell holds. Watching the resolved id is the one
  // place both paths pass through, which is what makes the rail click actually
  // leave the marketplace instead of changing the selection behind it. The
  // reducer returns the same object when the conversation is already showing,
  // so this costs no re-render on the way in.
  useEffect(() => {
    dispatchShellSurface({ type: "show-conversation" });
  }, [dispatchShellSurface, selectedSessionId]);
  // Clicking the rail link of the session that is already selected changes
  // nothing the hash subscription can observe: the hash is the same, so no
  // `hashchange` fires, the selection does not change, and the effect above
  // does not run again -- the shell keeps the surface it was showing (the
  // marketplace, the 远程 page) although the user asked for the conversation.
  // The click is the one signal left, so the shell listens for it on the rail's
  // session links and puts the conversation back.
  useEffect(() => {
    if (!selectedSessionId) return;
    return browserDom.listenForClick((event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("[data-webui-session-link]");
      if (!link) return;
      if (link.getAttribute("data-webui-session-link") !== selectedSessionId) return;
      dispatchShellSurface({ type: "show-conversation" });
    }, true);
  }, [browserDom, dispatchShellSurface, selectedSessionId]);
  // Composer input history + per-session drafts. The one owner is the application
  // composer store: the shell subscribes to it and submits through it.
  const composerState = useSyncExternalStore(
    composerStore.subscribe,
    composerStore.getSnapshot,
    composerStore.getSnapshot,
  );
  const composerKey = selectedSessionId ?? WEBUI_COMPOSER_HOME_KEY;
  const composerKeyRef = useRef(composerKey);
  composerKeyRef.current = composerKey;
  const draft = composerState.drafts[composerKey] ?? "";
  const [extensionSuggestion, setExtensionSuggestion] = useState<{
    readonly sessionId: string;
    readonly text: string;
  } | null>(null);
  const dismissedExtensionSuggestions = useRef(new Set<string>());
  useEffect(() => {
    setExtensionSuggestion(null);
  }, [selectedSessionId]);
  const setDraft = useCallback(
    (next: string) => {
      composerStore.setDraft(composerKeyRef.current, next);
    },
    [composerStore],
  );
  // Recording rides the same store: a committed submission lands in the
  // current slot's history (home while no session exists yet; adoption moves it
  // onto the created session in one transition below).
  const recordComposerInput = useCallback(
    (text: string) => {
      composerStore.recordInput(composerKeyRef.current, text);
    },
    [composerStore],
  );
  // The Agent Team choice belongs to Sessions: the state, the storage read and the
  // write-back live in that feature's binding, and the shell renders what it
  // returns.
  const { teamModeOff, teamModeOffFor, recordSessionTeamMode } =
    useSessionTeamMode(browserStorage);
  const pageError = catalog.flat.error;
  const setPageError = sessionWorkflows.setError;
  // The rail's own state (collapse, search, pins and project names) and its
  // row actions live in `./use-session-rail-actions.js`; it is called below,
  // once the session it acts on is resolved.
  // The selected slot's live stream, read through the application's published
  // reads rather than by importing the assembly's selectors.
  // Which slot "nothing selected" names — the home slot the first turn streams
  // into — is the assembly's own mapping, so the shell asks for the selection
  // and holds no sentinel. The subscription is the application's own.
  const selectedProgress = useSyncExternalStore(
    application.subscribe,
    () => application.reads.stream(selectedSessionId).workspaceProgress,
    () => application.reads.stream(selectedSessionId).workspaceProgress,
  );
  // The workspace-progress backfill, derived rather than fetched.
  //
  // The transcript history owner (`client/conversation/transcript-history.ts`)
  // owns, fetches and commits the page into the session store; the shell
  // projects that committed page, so the RPC, its request fence and its error
  // state have one owner and one caller. `WebuiReplyTranscript` drives the load
  // when the transcript is mounted; when it is not, there is no history to
  // project and the projection is the initial state.
  const transcriptPage = useSyncExternalStore(
    application.subscribe,
    () => application.reads.transcriptPage(selectedSessionId),
    () => application.reads.transcriptPage(selectedSessionId),
  );
  const historyProgress = useMemo<WebuiWorkspaceProgressState>(
    () =>
      selectedSessionId
        ? projectWebuiWorkspaceHistory(
            (transcriptPage.messages ?? []) as readonly WebuiClientMessage[],
            selectedSessionId,
          )
        : initialWebuiWorkspaceProgress,
    [selectedSessionId, transcriptPage.messages],
  );
  // Sessions visible to lookups: roots from the flat page plus any child
  // sessions surfaced through the tree projection. Without the tree the
  // flat list is the only source, matching the original behaviour.
  const flatSessionsWithChildren = useMemo(
    () => selectWebuiSessionLookups(page, treePage),
    [page, treePage],
  );
  const selectedAgentName = (selectedSessionId ? catalog.entities.get(selectedSessionId)?.agentName : undefined) ?? selectWebuiSessionAgentName(flatSessionsWithChildren, selectedSessionId);
  useEffect(() => {
    if (!sessionWorkflows.canLoadFlat || sessionPage) return;
    void sessionWorkflows.loadFlat();
  }, [sessionWorkflows, sessionPage]);
  // Tree projection (root + children) for the rail. Loaded in parallel with
  // the flat session list — the flat list still drives selected-session
  // lookups so the home workspace auto-fill keeps working, but the rail
  // prefers this shape so sub-agent sessions under a root are visible.
  useEffect(() => {
    if (!sessionWorkflows.canLoadTree || sessionPage) return;
    void sessionWorkflows.loadTree();
  }, [sessionWorkflows, sessionPage]);
  // Cloud usage quota for the conversation banner comes from the account owner
  // (`accountState.usage.result` above): it is loaded once there, on mount, and
  // shared with the user menu and the settings dialog instead of being fetched
  // a second time for the banner alone.
  const treeSubagents = useMemo<readonly WebuiWorkspaceSubagent[]>(() => {
    const node = treePage.sessions.find(
      (candidate) => candidate.session.sessionId === selectedSessionId,
    );
    return (node?.childSessions ?? []).map((child) => ({
      sessionId: child.sessionId,
      agentName: child.agentName,
      ...(child.title ? { title: child.title } : {}),
      status: webuiWorkspaceSubagentStatus(child.status),
      ...(child.createdAt ? { createdAt: child.createdAt } : {}),
      ...(child.updatedAt ? { updatedAt: child.updatedAt } : {}),
      parentSessionId: selectedSessionId,
    }));
  }, [selectedSessionId, treePage.sessions]);
  // One pure derivation over the three labelled progress inputs: the
  // precedence, including the snapshot-gated todo choice, lives in the domain
  // selector.
  const progress = useMemo(
    () =>
      selectWebuiWorkspaceProgress({
        history: historyProgress,
        treeSubagents,
        live: selectedProgress,
      }),
    [historyProgress, treeSubagents, selectedProgress],
  );
  const progressTodos: readonly WebuiTodo[] = progress.todos;
  const progressSubagents: readonly WebuiWorkspaceSubagent[] = progress.subagents;
  const loadMore =
    sessionWorkflows.canLoadFlat && page.hasMore
      ? () => {
          void sessionWorkflows.loadMore(page.nextCursor);
        }
      : undefined;
  const refreshRail = async () => {
    await sessionWorkflows.refresh();
  };
  const homeMode = !selectedSessionId;
  const usageNotice = useMemo(
    () => deriveConversationUsageNotice(usageQuota),
    [usageQuota],
  );
  // One global notice for every quota window. The notice is an event, not a
  // state: it is said once through the shared toast (ADR 0030), which is drawn
  // over the client and takes no room from the conversation. The key is what
  // the effect watches, so a repeated answer from the same window does not say
  // it again, and a new window (or a new reset time) does.
  const { show: showToast } = useWebuiToast();
  const usageNoticeKey = usageNotice
    ? `${usageNotice.kind}:${usageNotice.messageKey}:${usageNotice.resetAtMs ?? ""}`
    : undefined;
  useEffect(() => {
    if (!usageNotice || !usageNoticeKey) return;
    const message =
      usageNotice.kind === "weekly"
        ? "本周配额接近上限。"
        : usageNotice.kind === "five_hour"
          ? "五小时配额接近上限。"
          : "本周期视频配额已用尽。";
    const resetLabel = formatUsageResetLabel(usageNotice.resetAtMs ?? undefined);
    showToast({
      tone: "warning",
      message,
      ...(resetLabel === undefined ? {} : { description: resetLabel }),
      testId: "conversation-usage-toast",
      dataAttributes: { "data-notice-kind": usageNotice.kind },
    });
  }, [usageNotice, usageNoticeKey, showToast]);
  const selectedSession = selectedSessionId ? catalog.entities.get(selectedSessionId) : undefined;
  const {
    newTaskWorkspaceDir,
    newTaskAgentName,
    workspaceMenuOpen,
    setWorkspaceMenuOpen,
    recentWorkspaceDirs,
    handleWorkspaceChange,
    handleSessionCreatedViewEffect,
    startNewTask,
    startAgentTask,
  } = useNewTaskWorkspace({
    // The workspace policy is the application's use case now: the shell still
    // owns the picker, the recent list and the navigation effects, and it asks
    // for the decision instead of holding it.
    taskSessions: application.taskSessions,
    selectedSession,
    flatSessionsWithChildren,
    setDraft,
    dispatchShellSurface,
    selectSession,
    recordSessionTeamMode,
  });
  // The navigation claim the creation use case measures its completions against:
  // every selection the shell makes — a rail click, the boot route, 「新建任务」 —
  // is a navigation, and a duplicate notification of the same destination is not.
  // Without this the claim would never advance and a late creation could not tell
  // that the user had already moved.
  useEffect(() => {
    application.taskSessions.noteNavigation(selectedSessionId);
  }, [application.taskSessions, selectedSessionId]);

  /**
   * 「在会话中创建」 on 记忆摘要: land on the home composer with the memory
   * file attached and one line already typed.
   *
   * The line is written from an effect rather than here, and the wait is not
   * ceremony. Drafts are stored per session, and `startNewTask` clears the
   * *old* session's slot before `selectedSessionId` changes — writing the
   * prompt inline would put it in whichever slot the shell still considered
   * current, so starting from a session would type it somewhere the user never
   * sees. Once no session is selected the key is the home slot, which is the
   * slot on the home surface.
   *
   * It is written **once**. The home surface is visited again for every
   * reason there is — a session, a back, a new task — and a line typed on each
   * visit replaces what the user has written since. The hand-off's token is
   * the latch, the same token the attached file is held by.
   */
  const [memoryHandoff, setMemoryHandoff] = useState<MemoryHandoff>();
  // The token of the hand-off whose line has been typed. A ref, not state: the
  // latch is a fact about what has been written, not something to render.
  const handoffPromptToken = useRef<string>();
  const createMemorySession = useCallback((input: MemoryHandoff) => {
    setMemoryHandoff(input);
    startNewTask();
  }, []);
  useEffect(() => {
    if (selectedSessionId) return;
    const decision = readWebuiMemoryHandoffPrompt({
      handoff: memoryHandoff,
      consumedToken: handoffPromptToken.current,
    });
    if (decision.kind === "none") return;
    // Recorded before the line is typed, so a re-render that runs this effect
    // again cannot type it a second time.
    handoffPromptToken.current = decision.token;
    setDraft(decision.prompt);
  }, [memoryHandoff, selectedSessionId, setDraft]);

  const handleWorkspaceSubagentClick = useCallback(
    (subagent: WebuiWorkspaceSubagent) => {
      selectSession(subagent.sessionId);
    },
    [selectSession],
  );
  const childSessions = selectedSessionId
    ? page.sessions.filter(
        (session) => session.parentSessionId === selectedSessionId,
      )
    : [];
  const composerTeamModeOff = teamModeOffFor(selectedSessionId);
  const [sidebarRefreshToken, setSidebarRefreshToken] = useState(0);
  useEffect(() => application.sidebarEvents.subscribe(() => {
    setSidebarRefreshToken((current) => current + 1);
  }), [application]);
  const {
    railCollapsed,
    setRailCollapsed,
    railSearchOpen,
    railSearchQuery,
    setRailSearchQuery,
    railSearchInputRef,
    sessionImportInputRef,
    openSessionImportPicker,
    sessionImportBusy,
    openRailSearch,
    closeRailSearch,
    railPage,
    railTreePage,
    pinnedSessions,
    pinnedProjects,
    pinnedAgents,
    sidebarProjectRecords,
    sidebarRuntimeAvailable,
    projectNames,
    sidebarSections,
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
    onToggleAgentPin,
    onRenameProject: handleRenameProject,
    onToggleProjectPin: handleToggleProjectPin,
    onArchiveProject: handleArchiveProject,
    onRemoveProject: handleRemoveProject,
    onRestoreProject: handleRestoreProject,
    onRenameSession: handleRenameSession,
    onToggleSessionPin: handleToggleSessionPin,
    onArchiveSession: handleArchiveSession,
    onForkSession: handleForkSession,
    onCopySession: handleCopySession,
    onExportSession: handleExportSession,
    onDeleteSession: handleDeleteSession,
    onSessionImportPicked: handleSessionImportPicked,
  } = useSessionRailActions({
    page,
    treePage,
    storage: browserStorage,
    workflows: sessionWorkflows,
    selectedSessionId,
    selectedSession,
    selectSession,
    setPageError,
    sidebarRuntime: portSlices.sessions,
    sidebarRefreshToken,
    sessionEntities: catalog.entities,
    onSidebarChanged: () => {
      setSidebarRefreshToken((current) => current + 1);
      void Promise.allSettled([
        sessionWorkflows.refresh(),
        sessionWorkflows.loadProjects(),
      ]);
    },
  });
  const railProjectRecords = useMemo(() => {
    const loaded = projectState.projects ?? [];
    const keyOf = (project: { readonly projectKind: string; readonly workspaceDir: string | null }) =>
      project.projectKind === "default" || !project.workspaceDir
        ? "default"
        : project.workspaceDir.trim();
    const seen = new Set(loaded.map(keyOf));
    const merged = [...loaded];
    for (const project of sidebarProjectRecords) {
      const key = keyOf(project);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(project);
    }
    return merged;
  }, [projectState.projects, sidebarProjectRecords]);
  const pluginManagementArea = webuiPluginManagementArea(shellSurface);
  const pluginManagementOpen = isPluginManagementSurface(shellSurface);
  const pinnedAgentNames = useMemo(
    () =>
      new Set(
        Object.values(pinnedAgents).flatMap((agent) => [agent.id, agent.name]),
      ),
    [pinnedAgents],
  );
  /**
   * The scheduled-task panel (ADR 0027). A surface of its own: scheduled tasks are not
   * session-scoped, so the rail is the way in and out, exactly as it is for plugin management.
   */
  const schedulingOpen = isSchedulingSurface(shellSurface);
  const openScheduling = useCallback(
    () => {
      setSchedulingFocusId(undefined);
      dispatchShellSurface({ type: "open-scheduling" });
    },
    [dispatchShellSurface],
  );
  const remoteOpen = isRemoteSurface(shellSurface);
  const openRemote = useCallback(
    () => dispatchShellSurface({ type: "open-remote" }),
    [dispatchShellSurface],
  );
  const spaceOpen = isSpaceSurface(shellSurface);
  const openSpace = useCallback(
    () => {
      setSpaceFocusId(undefined);
      application.spaceOwner.dismissError();
      dispatchShellSurface({ type: "open-space" });
    },
    [application.spaceOwner, dispatchShellSurface],
  );
  const appsOpen = isAppsSurface(shellSurface);
  const appsMode = webuiAppsSurfaceMode(shellSurface);
  const openApps = useCallback(
    () => dispatchShellSurface({ type: "open-apps" }),
    [dispatchShellSurface],
  );
  const openAppsForCreation = useCallback(
    () => dispatchShellSurface({ type: "open-apps", mode: "grid" }),
    [dispatchShellSurface],
  );
  const openPluginManagement = useCallback((area: WebuiPluginManagementArea) => {
    setPluginNavigationRequest(undefined);
    dispatchShellSurface({ type: "open-plugin-management", area });
  }, [dispatchShellSurface]);
  // The panel/tab state belongs to the workspace business: the shell reads the
  // slice for the session it shows and dispatches; it owns neither.
  const workspacePanelOwner = workspaceQueries.panel;
  const extensionOwner = application.extensionOwner;
  const extensionSnapshot = useSyncExternalStore(
    extensionOwner.subscribe,
    extensionOwner.getSnapshot,
    extensionOwner.getSnapshot,
  );
  useEffect(() => {
    if (!selectedSessionId) return;
    if (extensionSnapshot.sessionId !== selectedSessionId || extensionSnapshot.status !== "ready") return;
    const panel = workspacePanelOwner.stateFor(selectedSessionId).workspacePanel;
    const openPaneKeys = new Set(
      extensionSnapshot.panes.map((pane) => `${pane.pluginId}:${pane.paneId}`),
    );
    for (const pane of extensionSnapshot.panes) {
      const existing = panel.tabs.some(
        (tab) =>
          tab.content.kind === "extension-pane" &&
          tab.content.sessionId === selectedSessionId &&
          tab.content.pluginId === pane.pluginId &&
          tab.content.paneId === pane.paneId,
      );
      if (!existing) {
        workspacePanelOwner.dispatch(selectedSessionId, {
          type: "open-extension-pane",
          sessionId: selectedSessionId,
          pluginId: pane.pluginId,
          paneId: pane.paneId,
          title: pane.title,
        });
      }
    }
    for (const tab of panel.tabs) {
      if (tab.content.kind !== "extension-pane" || tab.content.sessionId !== selectedSessionId) continue;
      if (openPaneKeys.has(`${tab.content.pluginId}:${tab.content.paneId}`)) continue;
      workspacePanelOwner.dispatch(selectedSessionId, {
        type: "close-extension-pane",
        sessionId: selectedSessionId,
        pluginId: tab.content.pluginId,
        paneId: tab.content.paneId,
      });
    }
  }, [extensionSnapshot, selectedSessionId, workspacePanelOwner]);
  useEffect(() => {
    let alive = true;
    let seen: string | undefined;
    let selectionEpoch = 0;
    let selected = application.store.getSelectedSessionId();
    const stopSelection = application.store.subscribe(() => {
      const current = application.store.getSelectedSessionId();
      if (current !== selected) { selected = current; selectionEpoch += 1; }
    });
    const present = (): void => {
      const intent = application.design.getSnapshot().intent;
      if (!intent || intent.id === seen) return;
      seen = intent.id;
      dispatchShellSurface({ type: "show-conversation" });
      selectSession(intent.sessionId);
      const claim = selectionEpoch;
      void application.design.load({ sessionId: intent.sessionId, documentId: intent.documentId }).then(() => {
        if (!alive || claim !== selectionEpoch || application.store.getSelectedSessionId() !== intent.sessionId) return;
        workspacePanelOwner.dispatch(intent.sessionId, { type: "open-tab", kind: "canvas", sessionId: intent.sessionId });
        workspacePanelOwner.dispatch(intent.sessionId, { type: "open-panel" });
      });
    };
    const stop = application.design.subscribe(present);
    present();
    return () => { alive = false; stop(); stopSelection(); };
  }, [application, dispatchShellSurface, selectSession, workspacePanelOwner]);
  useEffect(() => {
    return application.miniAppPresenter.bind({
      onFailure: (error) => setPageError(error instanceof Error ? error.message : String(error)),
      close: (sessionId, pluginId) => {
        for (const tab of workspacePanelOwner.stateFor(sessionId).workspacePanel.tabs) {
          if (tab.content.kind === "miniapp" && tab.content.pluginId === pluginId) {
            workspacePanelOwner.dispatch(sessionId, { type: "close-tab", tabId: tab.id });
          }
        }
      },
      select: (sessionId) => {
        dispatchShellSurface({ type: "show-conversation" });
        selectSession(sessionId);
      },
      isOpen: (sessionId, pluginId) => workspacePanelOwner.stateFor(sessionId).workspacePanel.tabs.some(
        (tab) => tab.content.kind === "miniapp" && tab.content.pluginId === pluginId,
      ),
      show: (sessionId, pluginId) => {
        workspacePanelOwner.dispatch(sessionId, {
          type: "open-tab",
          kind: "miniapp",
          sessionId,
          pluginId,
        });
        workspacePanelOwner.dispatch(sessionId, { type: "open-panel" });
      },
    });
  }, [application, dispatchShellSurface, selectSession, workspacePanelOwner]);

  // 设置 › 通用 › Agent 控制权限 › 自动打开浏览器面板: a page the Agent starts while the panel is
  // closed brings the panel up with it. The subscription lives here rather than
  // in the tab strip because the strip is mounted by the panel: with the panel
  // closed there is no strip to hear the snapshot.
  const watchBrowserWebTabs = portSlices.browser?.watchBrowserWebTabs;
  useEffect(() => {
    if (!watchBrowserWebTabs || !selectedSessionId) return;
    const stop = watchBrowserWebTabs(
      { surface: "isolated-chromium", runId: selectedSessionId },
      (snapshot) => {
        if (!application.browserAutoOpen?.read()) return;
        const panel = workspacePanelOwner.stateFor(selectedSessionId).workspacePanel;
        if (panel.open) return;
        if (!webuiWorkspaceAutoOpenBrowser({ tabs: panel.tabs, snapshot, enabled: true })) return;
        workspacePanelOwner.dispatch(selectedSessionId, { type: "open-panel" });
      },
    );
    return stop;
  }, [watchBrowserWebTabs, selectedSessionId, workspacePanelOwner]);
  // ---- Rail activity: which sessions are running, and when each last moved.
  //
  // The runtime runs sessions in parallel -- `queue.dispatcher.ts` keeps one
  // drain loop per session id, and a submitted turn is not tied to the socket
  // that submitted it -- so work keeps going after the user switches away.
  // Nothing showed that: every row looked the same whether its turn finished a
  // minute ago or never started.
  //
  // Three inputs, none sufficient alone. The list seeds first-paint times; the
  // global event stream keeps them current (it carries no session id, so one
  // subscription covers every row); and `getActiveTurn` repairs what the stream
  // never delivered.
  // The activity slice lives on a single application store, not in component
  // state. The shell subscribes to the slice; the application activity
  // controller owns its writes.
  // The activity slice, the reconnect nonce and every reaction that keeps them
  // current live in `./use-shell-activity-wiring.js`.
  // The wiring's capabilities are stable for the component's whole life: they
  // read the application through a ref, so the hook's effects run when the
  // session, the rail page or the reconnect nonce changes — not on every render.
  // Stable wiring keeps activity probes from re-running on every render.
  const applicationRef = useRef(application);
  applicationRef.current = application;
  const activityWiring = useMemo(
    () => ({
      onChannelReady: (listener: () => void) =>
        applicationRef.current.onChannelReady(listener),
      seed: (sessions: Parameters<typeof application.sessionActivity.seed>[0]) =>
        applicationRef.current.sessionActivity.seed(sessions),
      // Interest, and the probe per identity the scheduler issues from it. The
      // shared probe already deduplicates a same-session probe, so one request per
      // visible session is one round trip per newly interesting session — and none
      // at all when only the search text changed.
      setActivityInterest: (sessions: readonly { readonly sessionId: string }[]) => {
        const probe = applicationRef.current.activeTurnProbe;
        // No probe, no interest: the assembly builds one only when the host can
        // answer it.
        if (!probe) {
          applicationRef.current.observations.setActivityInterest([]);
          return;
        }
        applicationRef.current.observations.setActivityInterest(
          sessions.map((session) => ({
            identity: `turn:${session.sessionId}`,
            run: (signal) =>
              probe
                .probe(session.sessionId)
                .then((active) => {
                  if (!signal.isCurrent()) return;
                  applicationRef.current.sessionActivity.applyActiveTurn(
                    session.sessionId,
                    active,
                    Date.now(),
                  );
                })
                .catch(() => undefined),
          })),
        );
      },
      reconcileActivity: () => applicationRef.current.observations.invalidateActivity(),
    }),
    [],
  );
  // A hidden page has no reader, so periodic business reads stop; returning
  // re-establishes freshness rather than waking up to stale answers. Accepted Turn
  // execution and delivery are untouched by this — they are not observations.
  useEffect(() => {
    const update = (): void => {
      applicationRef.current.observations.setSuspended(browserDom.isPageHidden());
    };
    update();
    return browserDom.listenForVisibilityChange(update);
  }, [browserDom]);
  const activityPage = useMemo(() => {
    const rows = new Map(page.sessions.map((session) => [session.sessionId, session]));
    for (const node of treePage.sessions) {
      rows.set(node.session.sessionId, node.session);
      for (const child of node.childSessions) rows.set(child.sessionId, child);
    }
    return { sessions: [...rows.values()] };
  }, [page, treePage]);
  const { sessionActivity, activityNow, activityProbeNonce } = useShellActivityWiring({
    sessionStore,
    // Search and disclosure change presentation, not the freshness of known sessions.
    railPage: activityPage,
    selectedSessionId,
    ...activityWiring,
  });

  // The application-wide effects the coordinator runs. It composes the
  // per-session registry the composer registers into with the shell's own
  // reach: the channel-accepted signal re-probes the rail (a reconnect can miss
  // a `session.start`).
  //
  // The workspace-git and turn-review invalidations are *not* here. They are
  // links between businesses — one writes the working tree, the other reads it —
  // so the assembly installs them before event ingress starts rather than the
  // shell installing them for as long as a view happens to be mounted.
  // The shell never disposes the application: its lifetime belongs to the
  // composition root that built it.

  // The manual arm of the stream loop's recovery. Undefined on the home screen
  // (no session to resume) and on hosts without a `resumeSession` transport: no
  // recovery path, no button. It runs through the turn coordinator, which owns
  // the refusal reset, the recorded cursor and one attempt per click.
  const retrySessionStream =
    selectedSessionId && turnPort.resume
      ? () => {
          void application.turns.retry(selectedSessionId);
        }
      : undefined;

  // The application's selection, the activity controller's reactions and the
  // clock tick live in `./use-shell-activity-wiring.js`.

  // The panel's per-session state and its writers live in
  // `./use-workspace-panel-session.js`; the shell passes the owner and the
  // queries it already holds and gets back what the JSX binds.
  const {
    sessionPanelState,
    workspacePanel,
    progressPanelOpen,
    dispatchWorkspacePanel,
    setProgressPanelOpen,
  } = useWorkspacePanelSession({
    owner: workspacePanelOwner,
    queries: workspaceQueries.files,
    selectedSessionId,
  });
  // Runtime UI requests (`ui.request`): the Agent names a conversation, file
  // or review view; the mounted shell performs it for the conversation on
  // screen and replies through `replyUiRequest`. The panel belongs to the whole
  // window, so a panel request from another conversation is refused with
  // `SESSION_NOT_ACTIVE` rather than switching the user's chat.
  useEffect(() => application.uiRequests.subscribe((event) => {
    if (event.type !== "ui.request") return;
    const payload = event.payload;
    const operation = typeof payload.operation === "string" ? payload.operation : "";
    const requestId = typeof payload.requestId === "string" ? payload.requestId : undefined;
    const reply = (value: import("../../shared/contracts/stream.js").WebuiUiRequestReply) => {
      if (!requestId || !application.uiRequests.reply) return;
      void application.uiRequests.reply(requestId, value).catch(() => undefined);
    };
    const callerSessionId = typeof payload.sessionId === "string" ? payload.sessionId : undefined;
    const rawTarget = payload.target;
    const target = rawTarget && typeof rawTarget === "object" && !Array.isArray(rawTarget)
      ? rawTarget as Record<string, unknown>
      : {};
    if (operation.startsWith("composer.")) {
      const key = selectedSessionId ?? WEBUI_COMPOSER_HOME_KEY;
      const result = answerWebuiComposerRequest(
        {
          operation,
          ...(callerSessionId ? { sessionId: callerSessionId } : {}),
          target,
        },
        {
          ...(selectedSessionId ? { selectedSessionId } : {}),
          draft: composerStore.readDraft(key),
          phase: application.reads.stream(selectedSessionId).phase,
          dialogOpen: browserDom.isDialogOpen(),
          dismissed: callerSessionId
            ? dismissedExtensionSuggestions.current.has(callerSessionId)
            : false,
          fillDraft: (text, mode) => {
            if (!callerSessionId) return;
            const current = composerStore.readDraft(callerSessionId);
            composerStore.setDraft(
              callerSessionId,
              mode === "append" ? appendWebuiComposerDraft(current, text) : text,
            );
          },
          showSuggestion: (text) => {
            if (callerSessionId) setExtensionSuggestion({ sessionId: callerSessionId, text });
          },
        },
      );
      if (result) {
        reply(result);
        return;
      }
    }
    if (operation === "session.open") {
      const sessionId = typeof target.sessionId === "string" ? target.sessionId : undefined;
      if (!sessionId) {
        reply({ ok: false, code: "INVALID_ARGUMENT", message: "session.open needs a target session id." });
        return;
      }
      selectSession(sessionId);
      reply({ ok: true, data: { session_id: sessionId } });
      return;
    }
    if (!callerSessionId || callerSessionId !== selectedSessionId) {
      reply({
        ok: false,
        code: "SESSION_NOT_ACTIVE",
        message: "That conversation is not the one on screen, so the panel was left untouched.",
      });
      return;
    }
    if (!selectedSession?.workspaceDir) {
      reply({
        ok: false,
        code: "SESSION_NOT_ACTIVE",
        message: "That conversation has no workspace to read from.",
      });
      return;
    }
    const workspaceDir = selectedSession.workspaceDir;
    if (operation === "panel.open_file") {
      const path = typeof target.path === "string" ? target.path : undefined;
      if (!path) {
        reply({ ok: false, code: "INVALID_ARGUMENT", message: "panel.open_file needs a target path." });
        return;
      }
      const line = typeof target.line === "number" ? target.line : undefined;
      const lineEnd = typeof target.lineEnd === "number" ? target.lineEnd : undefined;
      dispatchWorkspacePanel({
        type: "open-file",
        sessionId: callerSessionId,
        workspaceDir,
        path,
        ...(line !== undefined ? { lineStart: line } : {}),
        ...(lineEnd !== undefined ? { lineEnd } : {}),
      });
      reply({ ok: true, data: { opened: "file", path } });
      return;
    }
    if (operation === "panel.open_review") {
      const path = typeof target.path === "string" ? target.path : undefined;
      dispatchWorkspacePanel({
        type: "open-workspace-review",
        sessionId: callerSessionId,
        workspaceDir,
        ...(path !== undefined ? { selectedPath: path } : {}),
      });
      reply({ ok: true, data: { opened: "review", ...(path !== undefined ? { path } : {}) } });
    }
  }), [application, composerStore, selectedSessionId, selectedSession?.workspaceDir, selectSession, dispatchWorkspacePanel]);
  const [floatingMiniApp, setFloatingMiniApp] = useState<{ readonly pluginId: string; readonly sessionId?: string }>();
  const [miniAppMountTarget, setMiniAppMountTarget] = useState<HTMLDivElement | null>(null);
  const [miniAppToolbarTarget, setMiniAppToolbarTarget] = useState<HTMLDivElement | null>(null);
  const activeWorkspaceTab = workspacePanel.tabs.find((tab) => tab.id === workspacePanel.activeTabId);
  const activeMiniApp = workspacePanel.open && activeWorkspaceTab?.content.kind === "miniapp"
    ? activeWorkspaceTab.content
    : undefined;
  const visibleMiniApp = floatingMiniApp ?? (activeMiniApp ? {
    pluginId: activeMiniApp.pluginId,
    sessionId: activeMiniApp.sessionId,
  } : undefined);
  // The settings dialog is the shell's overlay: the 远程 page's 设置 entry opens
  // the connection tab and a Mini App's user-activated host open asks for the
  // general page. One record keeps the Host navigation overlay honest.
  const [settingsOverlay, setSettingsOverlay] = useState<{
    readonly open: boolean;
    readonly initialTab?: SettingsTabKey;
  }>({ open: false });
  const [userSettingsOpen, setUserSettingsOpen] = useState(false);
  const openConnectionSettings = useCallback(
    () => setSettingsOverlay({ open: true, initialTab: "connection" }),
    [],
  );
  const openLanDesktopTab = useCallback(
    (deviceId: string, deviceName: string) => {
      setProgressPanelOpen(false);
      dispatchShellSurface({ type: "show-conversation" });
      dispatchWorkspacePanel({ type: "open-desktop-tab", deviceId, deviceName });
    },
    [dispatchShellSurface, dispatchWorkspacePanel, setProgressPanelOpen],
  );
  const settingsPortalTarget = browserDom.portalTarget();
  const settingsOverlayOpen = settingsOverlay.open || userSettingsOpen;
  const hostNavigation = useMemo(
    () =>
      webuiMiniAppHostNavigation({
        surface: shellSurface,
        ...(selectedSessionId !== undefined ? { selectedSessionId } : {}),
        settingsOpen: settingsOverlayOpen,
      }),
    [selectedSessionId, settingsOverlayOpen, shellSurface],
  );
  const knownSession = useCallback(
    (sessionId: string): boolean =>
      catalog.entities.has(sessionId) ||
      flatSessionsWithChildren.some((session) => session.sessionId === sessionId),
    [catalog.entities, flatSessionsWithChildren],
  );
  const onHostOpen = useCallback(
    (target: MiniAppHostOpenTarget): MiniAppHostOpenResponse => {
      const opened = { success: true as const, result: { status: "opened" as const } };
      const closeOverlay = (): void => {
        setSettingsOverlay({ open: false });
        setUserSettingsOpen(false);
      };
      switch (target.id) {
        case "home":
          closeOverlay();
          selectSession(undefined);
          dispatchShellSurface({ type: "show-conversation" });
          return opened;
        case "plugins":
          closeOverlay();
          openPluginManagement("plugins");
          return opened;
        case "schedule":
          closeOverlay();
          openScheduling();
          return opened;
        case "settings":
          setSettingsOverlay({ open: true, initialTab: "general" });
          return opened;
        case "session":
          if (!knownSession(target.sessionId)) {
            return { success: false, code: "target_unavailable" };
          }
          closeOverlay();
          selectSession(target.sessionId);
          dispatchShellSurface({ type: "show-conversation" });
          return opened;
      }
    },
    [dispatchShellSurface, knownSession, openPluginManagement, openScheduling, selectSession],
  );
  const [pendingMiniAppFileOpen, setPendingMiniAppFileOpen] = useState<{
    readonly revision: number;
    readonly pluginId: string;
    readonly sessionId?: string;
    readonly open: MiniAppFileOpen;
  }>();
  const miniAppFileOpenRevision = useRef(0);
  const openMiniAppWithFile = useCallback(
    (input: {
      readonly pluginId: string;
      readonly sessionId: string;
      readonly workspaceDir: string;
      readonly path: string;
      readonly resolvedPath?: string;
      readonly handler: MiniAppFileHandler;
    }): boolean => {
      const open = webuiMiniAppResolveWorkspaceFileOpen({
        workspaceDir: input.workspaceDir,
        path: input.path,
        ...(input.resolvedPath !== undefined ? { resolvedPath: input.resolvedPath } : {}),
        handler: input.handler,
      });
      if (!open) return false;
      // The handler's declared route is the page that receives the open, so the
      // view starts there rather than at the package's default surface.
      void miniAppWorkflows.open(input.pluginId, input.handler.path).then((opened) => {
        if (!opened) {
          showToast({
            tone: "error",
            message: "Mini App 未能打开，文件未发送。",
            testId: "miniapp-file-open-failed",
          });
          return;
        }
        workspacePanelOwner.dispatch(input.sessionId, {
          type: "open-tab",
          kind: "miniapp",
          sessionId: input.sessionId,
          pluginId: input.pluginId,
        });
        miniAppFileOpenRevision.current += 1;
        setPendingMiniAppFileOpen({
          revision: miniAppFileOpenRevision.current,
          pluginId: input.pluginId,
          sessionId: input.sessionId,
          open,
        });
      });
      return true;
    },
    [miniAppWorkflows, showToast, workspacePanelOwner],
  );
  const consumeMiniAppFileOpen = useCallback((revision: number): void => {
    setPendingMiniAppFileOpen((current) =>
      current?.revision === revision ? undefined : current,
    );
  }, []);
  const onMiniAppWindowModeChange = useCallback((pluginId: string, appSessionId: string | undefined, windowed: boolean) => {
    setFloatingMiniApp((current) => {
      if (windowed) return { pluginId, ...(appSessionId !== undefined ? { sessionId: appSessionId } : {}) };
      return current?.pluginId === pluginId && current.sessionId === appSessionId ? undefined : current;
    });
  }, []);
  const [workspaceEnvironmentCollapsed, setWorkspaceEnvironmentCollapsed] = useState(false);
  const [workspaceProgressCollapsed, setWorkspaceProgressCollapsed] = useState(false);
  const [workspaceSubagentsCollapsed, setWorkspaceSubagentsCollapsed] = useState(false);
  /**
   * The rail's form.
   *
   * Below the compact width the rail is an overlay drawer rather than a column:
   * a 240px column on a 360px screen would leave the conversation nothing, and
   * the conversation is the thing the client is for (ADR 0025).
   *
   * The rail's width is the viewport's business rather than a container's — it
   * is the one element that spans the whole window — so this is the one form
   * the shell measures rather than queries.
   */
  const [railIsDrawer, setRailIsDrawer] = useState(false);
  const [railDrawerOpen, setRailDrawerOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    // The mode is the only thing the shell re-renders for: the width itself is
    // read where it is needed, so a window that is being dragged does not
    // re-render the shell on every frame.
    const measure = (): void => {
      const width = shell.getBoundingClientRect().width;
      const next = webuiRailIsDrawer(width);
      setRailIsDrawer((current) => (current === next ? current : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // A drawer that is closed by a wider window must not stay open.
    if (!railIsDrawer) setRailDrawerOpen(false);
  }, [railIsDrawer]);
  /**
   * The drawer is a floating layer above the conversation (ADR 0028 § Overlay
   * coordination): it registers with the coordinator, which routes the Escape
   * to it, so the shell holds no listener of its own. It is a layer only while
   * it is a drawer — a wide window has a column, not a drawer.
   *
   * The scrim is the drawer's own way out: a press outside the drawer reaches
   * the scrim, which closes it and swallows the click, so the content behind a
   * drawer is not reachable by tapping it. So the drawer reads the event and
   * answers only the Escape — the way the model picker's ladder does.
   */
  useOverlayLayer({
    id: "rail-drawer",
    order: 0,
    active: railDrawerOpen && railIsDrawer,
    dismissal: "dismissible",
    onRoute: (route, event) => {
      if (route !== "request-close") return;
      if (event?.kind !== "escape") return;
      setRailDrawerOpen(false);
    },
  });
  const railExpanded = railIsDrawer ? railDrawerOpen : !railCollapsed;
  const toggleRail = (): void => {
    if (railIsDrawer) {
      setRailDrawerOpen((open) => !open);
      return;
    }
    setRailCollapsed((collapsed) => !collapsed);
  };
  /**
   * Whether the window is wide enough for the progress panel.
   *
   * The panel is a card that floats over the conversation's right edge, and the
   * conversation keeps a gutter for it so that the card lands in the gutter
   * rather than on top of the text. Below the contract's width the
   * conversation cannot spare that gutter, so the panel closes itself rather
   * than covering what it is meant to report on (ADR 0025).
   *
   * The card is anchored to the window rather than to the surface, so this is
   * the window's business, and it is read with the same media condition the
   * stylesheet uses: one question, one answer, no second judge to drift.
   */
  const [progressPanelFits, setProgressPanelFits] = useState(() => {
    // Read once at mount, so a window that is already too narrow never paints
    // the card before the first measurement takes it away.
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
    return !window.matchMedia(WEBUI_PROGRESS_PANEL_NARROW_QUERY).matches;
  });
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const narrow = window.matchMedia(WEBUI_PROGRESS_PANEL_NARROW_QUERY);
    const sync = (): void => setProgressPanelFits(!narrow.matches);
    sync();
    narrow.addEventListener("change", sync);
    return () => narrow.removeEventListener("change", sync);
  }, []);
  useEffect(() => {
    // A window that narrows past the width closes the panel, and it stays
    // closed: it does not come back on its own when the window widens again.
    if (progressPanelFits || !progressPanelOpen) return;
    setProgressPanelOpen(false);
  }, [progressPanelFits, progressPanelOpen, setProgressPanelOpen]);
  /** The panel is open only where the conversation can spare the card's gutter. */
  const progressPanelVisible = progressPanelOpen && progressPanelFits;
  useEffect(() => {
    // These sections derive from the selected session/workspace. Do
    // not carry a previous session's collapsed state into the next session.
    setWorkspaceEnvironmentCollapsed(false);
    setWorkspaceProgressCollapsed(false);
    setWorkspaceSubagentsCollapsed(false);
  }, [selectedSessionId]);

  const progressPanelContent = <WebuiProgressOverviewPanel open={progressPanelOpen} workspaceDir={selectedSession?.workspaceDir} isDefaultWorkspace={selectedSession?.isDefaultWorkspace} environmentLoading={loading} todos={progressTodos} subagents={progressSubagents} showProgress={!homeMode} environmentCollapsed={workspaceEnvironmentCollapsed} progressCollapsed={workspaceProgressCollapsed} subagentsCollapsed={workspaceSubagentsCollapsed} onToggleEnvironment={() => setWorkspaceEnvironmentCollapsed((value) => !value)} onToggleProgress={() => setWorkspaceProgressCollapsed((value) => !value)} onToggleSubagents={() => setWorkspaceSubagentsCollapsed((value) => !value)} onMemberClick={handleWorkspaceSubagentClick} onOpenChanges={() => selectedSession?.workspaceDir && selectedSessionId ? dispatchWorkspacePanel({ type: "open-workspace-review", sessionId: selectedSessionId, workspaceDir: selectedSession.workspaceDir }) : undefined} onOpenTerminal={() => dispatchWorkspacePanel({ type: "open-tab", kind: "terminal", workspaceDir: selectedSession?.workspaceDir })} />;

  const openTranscriptFile = useCallback<NonNullable<ComponentProps<typeof WebuiReplyTranscript>["onOpenFile"]>>(
    ({ sessionId, workspaceDir, reference }) => dispatchWorkspacePanel({
      type: "open-file",
      sessionId,
      workspaceDir,
      path: reference.path,
      ...(reference.lineStart !== undefined ? { lineStart: reference.lineStart } : {}),
      ...(reference.lineEnd !== undefined ? { lineEnd: reference.lineEnd } : {}),
    }),
    [dispatchWorkspacePanel],
  );
  const openTranscriptTurnReview = useCallback<NonNullable<ComponentProps<typeof WebuiReplyTranscript>["onOpenTurnReview"]>>(
    (command) => dispatchWorkspacePanel(command),
    [dispatchWorkspacePanel],
  );
  const openTranscriptPlanFile = useCallback<NonNullable<ComponentProps<typeof WebuiReplyTranscript>["onOpenPlanFile"]>>(
    ({ sessionId: planSessionId, path, content }) => dispatchWorkspacePanel({
      type: "open-plan-file",
      sessionId: planSessionId,
      workspaceDir: selectedSession?.workspaceDir ?? "",
      path,
      content,
    }),
    [dispatchWorkspacePanel, selectedSession?.workspaceDir],
  );
  const createTaskInProject = useCallback<NonNullable<ComponentProps<typeof SessionRailRegion>["projectList"]["onCreateTaskInProject"]>>(
    (project) => startNewTask(project.workspaceDir),
    [startNewTask],
  );
  const closeWorkspacePanel = useCallback(() => dispatchWorkspacePanel({ type: "close-panel" }), [dispatchWorkspacePanel]);
  // "Manage Mini Apps" opens the unified apps page; "Create Mini App" lands on
  // its grid presentation, where the creation composer lives.
  const manageMiniApps = openApps;
  // Open synchronously on the user gesture. The standalone view starts the
  // app itself and keeps the originating session available to its bridge.
  const openMiniAppFromApps = useCallback((pluginId: string): void => {
    const href = miniAppWorkflows.standaloneUrl({
      pluginId,
      ...(selectedSessionId ? { sessionId: selectedSessionId } : {}),
    });
    if (href && window.open(href, webuiMiniAppWindowName(pluginId))) return;
    showToast({
      tone: "error",
      message: href ? "无法打开新标签页，请允许此网站弹出窗口。" : "暂时无法打开应用。",
      testId: "miniapp-open-unavailable",
    });
  }, [miniAppWorkflows, selectedSessionId, showToast]);
  const openActivityExternalUrl = useCallback((href: string): void => {
    if (typeof window === "undefined") {
      showToast({
        tone: "error",
        message: "当前环境无法打开外部链接。",
        testId: "activity-resource-open-failed",
      });
      return;
    }
    const opened = window.open("", "_blank");
    if (!opened) {
      showToast({
        tone: "error",
        message: "无法打开链接，请允许浏览器弹出窗口。",
        testId: "activity-resource-open-failed",
      });
      return;
    }
    try {
      opened.opener = null;
      opened.location.href = href;
    } catch {
      opened.close();
      showToast({
        tone: "error",
        message: "无法打开链接，请重试。",
        testId: "activity-resource-open-failed",
      });
    }
  }, [showToast]);
  const resolveActivityResource = useCallback<ResolveActivityResource>(
    (resource, context) => {
      const sessionId = readActivityIdentifier(context.sessionId);
      if (!sessionId || !selectedSessionId || sessionId !== selectedSessionId) {
        return undefined;
      }
      const workspaceDir =
        readActivityIdentifier(selectedSession?.workspaceDir) ??
        readActivityIdentifier(context.workspaceDir);
      const isCurrentSession = (): boolean => selectedSessionIdRef.current === sessionId;
      switch (resource.kind) {
        case "file": {
          if (!workspaceDir) return undefined;
          const target = resolveWebuiWorkspaceActivityPath({
            resource: "file",
            path: resource.path,
            workspaceDir,
            ...(resource.lineStart !== undefined ? { lineStart: resource.lineStart } : {}),
            ...(resource.lineEnd !== undefined ? { lineEnd: resource.lineEnd } : {}),
          });
          if (!target) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            dispatchWorkspacePanel({
              type: "open-file",
              sessionId,
              workspaceDir,
              path: target.path,
              ...(target.lineStart !== undefined ? { lineStart: target.lineStart } : {}),
              ...(target.lineEnd !== undefined ? { lineEnd: target.lineEnd } : {}),
            });
          };
        }
        case "directory": {
          if (!workspaceDir) return undefined;
          const target = resolveWebuiWorkspaceActivityPath({
            resource: "directory",
            path: resource.path,
            workspaceDir,
          });
          if (!target) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            dispatchWorkspacePanel({
              type: "open-primary-view",
              kind: "files",
              sessionId,
              workspaceDir,
              ...(target.path ? { selectedPath: target.path } : {}),
            });
          };
        }
        case "diff": {
          if (!workspaceDir) return undefined;
          const target = resolveWebuiWorkspaceActivityPath({
            resource: "diff",
            path: resource.path,
            workspaceDir,
          });
          if (!target) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            dispatchWorkspacePanel({
              type: "open-workspace-review",
              sessionId,
              workspaceDir,
              selectedPath: target.path,
            });
          };
        }
        case "url": {
          const href = readActivityExternalUrl(resource.url);
          if (!href) return undefined;
          return () => openActivityExternalUrl(href);
        }
        case "session": {
          const targetSessionId = readActivityIdentifier(resource.sessionId);
          if (!targetSessionId || !knownSession(targetSessionId)) return undefined;
          return () => {
            dispatchShellSurface({ type: "show-conversation" });
            selectSession(targetSessionId);
          };
        }
        case "skill": {
          const skillName = readActivityIdentifier(resource.name);
          if (!skillName) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            setPluginNavigationRequest({ kind: "skill", id: skillName });
            dispatchShellSurface({ type: "open-plugin-management", area: "skills" });
          };
        }
        case "plugin": {
          const pluginId = readActivityIdentifier(resource.id);
          if (!pluginId) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            setPluginNavigationRequest({ kind: "plugin", id: pluginId });
            dispatchShellSurface({ type: "open-plugin-management", area: "plugins" });
          };
        }
        case "schedule": {
          const scheduleId = readActivityIdentifier(resource.id);
          if (!scheduleId) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            setSchedulingFocusId(scheduleId);
            dispatchShellSurface({ type: "open-scheduling" });
          };
        }
        case "space": {
          const nodeId = readActivityIdentifier(resource.id);
          if (!nodeId) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            setSpaceFocusId(nodeId);
            dispatchShellSurface({ type: "open-space" });
          };
        }
        case "miniapp": {
          const pluginId = readActivityIdentifier(resource.id);
          if (!pluginId || !miniAppWorkflows.available) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            const openValidated = (): void => {
              if (!isCurrentSession()) return;
              const row = miniAppWorkflows.getSnapshot().listing.rows.find(
                (candidate) => candidate.pluginId === pluginId,
              );
              if (!row || !row.enabled) {
                showToast({
                  tone: "error",
                  message: row && !row.enabled ? "该应用已停用，无法打开。" : "未找到可打开的应用。",
                  testId: "activity-resource-miniapp-unavailable",
                });
                return;
              }
              openMiniAppFromApps(pluginId);
            };
            const listing = miniAppWorkflows.getSnapshot().listing;
            if (listing.rows.some((candidate) => candidate.pluginId === pluginId)) {
              openValidated();
              return;
            }
            void miniAppWorkflows.loadListing().then(
              () => openValidated(),
              (error: unknown) => {
                if (!isCurrentSession()) return;
                showToast({
                  tone: "error",
                  message: error instanceof Error ? error.message : "无法读取应用列表。",
                  testId: "activity-resource-miniapp-unavailable",
                });
              },
            );
          };
        }
        case "browser": {
          const targetId = readActivityIdentifier(resource.id);
          if (!targetId) return undefined;
          const matches = workspacePanel.tabs.filter(
            (tab) =>
              tab.content.kind === "web" &&
              (tab.content.target.targetId === targetId ||
                tab.content.target.browserId === targetId),
          );
          if (matches.length !== 1) return undefined;
          const tabId = matches[0]!.id;
          return () => {
            if (!isCurrentSession()) return;
            const stillOpen = workspacePanelOwner
              .stateFor(sessionId)
              .workspacePanel.tabs.some((tab) => tab.id === tabId);
            if (!stillOpen) {
              showToast({
                tone: "error",
                message: "对应的浏览器标签页已关闭。",
                testId: "activity-resource-open-failed",
              });
              return;
            }
            dispatchWorkspacePanel({ type: "select-tab", tabId });
          };
        }
        case "terminal": {
          const terminalId = readActivityIdentifier(resource.id);
          if (!terminalId) return undefined;
          return () => {
            if (!isCurrentSession()) return;
            const activate = (): void => {
              if (!isCurrentSession()) return;
              const record = terminalOwner
                .getSnapshot()
                .terminals.find((entry) => entry.terminalId === terminalId);
              const tabId = record?.workspaceTabId;
              const stillOpen = tabId !== undefined && workspacePanelOwner
                .stateFor(sessionId)
                .workspacePanel.tabs.some((tab) => tab.id === tabId);
              if (tabId === undefined || !stillOpen) {
                showToast({
                  tone: "error",
                  message: "未找到对应的终端会话，可能已关闭。",
                  testId: "activity-resource-open-failed",
                });
                return;
              }
              dispatchWorkspacePanel({ type: "select-tab", tabId });
            };
            if (terminalOwner.getSnapshot().terminals.some((entry) => entry.terminalId === terminalId)) {
              activate();
              return;
            }
            void terminalOwner.refresh().then(
              activate,
              () => {
                if (!isCurrentSession()) return;
                showToast({
                  tone: "error",
                  message: "无法读取终端列表。",
                  testId: "activity-resource-open-failed",
                });
              },
            );
          };
        }
        case "plan":
        case "task":
        case "goal":
        case "memory":
        case "authorization":
          return undefined;
      }
    },
    [
      dispatchShellSurface,
      dispatchWorkspacePanel,
      knownSession,
      miniAppWorkflows,
      openActivityExternalUrl,
      openMiniAppFromApps,
      terminalOwner,
      workspacePanelOwner,
      selectedSession?.workspaceDir,
      selectedSessionId,
      selectSession,
      showToast,
      workspacePanel.tabs,
    ],
  );

  return (
    <>
      {/* The slices are provided, not only read: a consumer below reads its
        * business's slice from this context, which is the reason a child
        * component never has to fall back to the transport. */}
      <WebuiPortSlicesProvider slices={portSlices}>
        <WebuiSshOwnerProvider owner={application.sshOwner}>
      <WebuiRemoteControlOwnerProvider owner={application.remoteControlOwner}>
      <WebuiLanDesktopOwnerProvider owner={application.lanDesktopOwner}>
      <WebuiLanHiveOwnerProvider owner={application.lanHiveOwner}>
    {/* The browser family owns its authorization, and the panel in the tool area
        and the settings page in the modal are different trees: only a provider
        above both of them gives them one answer. */}
    <WebuiBrowserAuthorizationProvider>
    <RemoteControlPairingDialogHost owner={application.remoteControlOwner} />
    <WebuiWorkspaceQueriesProvider queries={workspaceQueries}>
    <WebuiAccountWorkflowsProvider workflows={accountWorkflows}>
    <WebuiModelsWorkflowsProvider workflows={modelsWorkflows}>
    <WebuiSettingsWorkflowsProvider workflows={settingsWorkflows}>
    <WebuiMiniAppWorkflowsProvider workflows={miniAppWorkflows}>
    <WebuiConnectorWorkflowsProvider workflows={connectorWorkflows}>
    <WebuiPluginWorkflowsProvider workflows={pluginWorkflows}>
    <WebuiSessionWorkflowsProvider workflows={sessionWorkflows}>
    <WebuiApplicationProvider application={application}>
    {preparationConnector ? <>
      <WebuiConnectorAppDetailDialog open provider={preparationConnector.provider} origin="plugin" pluginName={preparationConnector.pluginName} onClose={() => setPreparationConnector(undefined)} />
      <WebuiConnectorWriteHost />
    </> : null}
    <ArchonShell>
    <div ref={shellRef} data-webui-shell="two-column" data-webui-rail-collapsed={railCollapsed ? "true" : undefined} data-webui-rail-mode={railIsDrawer ? "drawer" : "column"} data-webui-rail-open={railDrawerOpen ? "true" : undefined} className="w-full h-screen relative">
      <div className="relative flex h-screen overflow-hidden bg-bg_grouped_secondary">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[50] h-[46px]" />

        {/* The drawer's scrim. It closes the drawer and takes the surface's
          * clicks while it is open, so the content behind a drawer is not
          * reachable by tapping it. */}
        <WebuiPage
          as="button"
          type="button"
          kind="dialog"
          present={railDrawerOpen}
          motion={{ kind: "surface", state: "enter", direction: "none" }}
          data-webui-rail-scrim="true"
          aria-label="关闭导航栏"
          onClick={() => setRailDrawerOpen(false)}
          className="webui-rail-scrim"
        />

        <div className="contents">
          {/* -------------------------------------------------------------- rail */}
          <div
            className="relative h-full min-h-0 flex-shrink-0"
            data-overlay-layer={railDrawerOpen && railIsDrawer ? "rail-drawer" : undefined}
          >
            <LeftRail>
            <SessionRailRegion
              collapsed={railCollapsed}
              drawer={railIsDrawer}
              drawerOpen={railDrawerOpen}
              homeMode={homeMode}
              pluginManagementOpen={pluginManagementOpen}
              startNewTask={startNewTask}
              importInputRef={sessionImportInputRef}
              openImportPicker={openSessionImportPicker}
              importBusy={sessionImportBusy}
              onImportPicked={handleSessionImportPicked}
              searchOpen={railSearchOpen}
              searchQuery={railSearchQuery}
              searchInputRef={railSearchInputRef}
              setSearchQuery={setRailSearchQuery}
              closeSearch={closeRailSearch}
              openPlugins={() => openPluginManagement("plugins")}
              schedulingOpen={schedulingOpen}
              openScheduling={openScheduling}
              remoteOpen={remoteOpen}
              openRemote={openRemote}
              spaceOpen={spaceOpen}
              openSpace={() => {
                setRailDrawerOpen(false);
                openSpace();
              }}
              appsOpen={appsOpen}
              openApps={openApps}
              openDesign={() => {
                const href = application.design.standaloneUrl({ sessionId: selectedSessionId, documentId: application.design.getSnapshot().documentId });
                if (href) openDesignTab(href);
                else setPageError("当前连接无法打开独立 Design 页面。");
              }}
              selectedSessionId={selectedSessionId}
              {...(sidebarRuntimeAvailable ? { onRestoreProject: handleRestoreProject } : {})}
              hasSearchResults={railPage.sessions.length > 0}
              lanDevicesSlot={<LanMeshDeviceList variant="rail" onOpenDesktop={openLanDesktopTab} />}
              projectList={{
                teamModeLabel: props.teamModeLabel, page: railPage, treePage: railTreePage,
                projectRecords: railProjectRecords, projectLoadError: projectState.error, query: railSearchQuery,
                loading, onLoadMore: loadMore, selectedSessionId, activity: sessionActivity,
                catalogLoaded: catalog.flat.loaded,
                now: activityNow, onCreateTaskInProject: createTaskInProject,
                error: pageError, pinnedSessions, pinnedProjects, projectNames,
                pinnedAgents,
                activeAgentName: homeMode ? newTaskAgentName : undefined,
                ...(sidebarSections ? { sidebarSections } : {}),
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
                onOpenAgent: (agent) => startAgentTask(agent.name),
                onToggleAgentPin,
                onRenameProject: handleRenameProject, onToggleProjectPin: handleToggleProjectPin,
                onArchiveProject: handleArchiveProject, onRenameSession: handleRenameSession,
                ...(sidebarRuntimeAvailable ? { onRemoveProject: handleRemoveProject } : {}),
                onToggleSessionPin: handleToggleSessionPin,
                onArchiveSession: handleArchiveSession, onForkSession: handleForkSession,
                onCopySession: handleCopySession, onExportSession: handleExportSession,
                onDeleteSession: handleDeleteSession,
              }}
              footer={!railCollapsed ? <div className="relative flex-shrink-0 border-t-[0.5px] border-border_default">
                <UserMenu
                  collapsed={railCollapsed} dataDir={dataDir}
                  version={runtimeVersion} sessionId={selectedSessionId}
                  workspaceDir={selectedSession?.workspaceDir}
                  onOpenFileLine={(path, line) => {
                    if (!selectedSessionId || !selectedSession?.workspaceDir) return;
                    dispatchWorkspacePanel({ type: "open-file", sessionId: selectedSessionId, workspaceDir: selectedSession.workspaceDir, path, lineStart: line, lineEnd: line });
                  }}
                  onCreateMemorySession={createMemorySession}
                  onSettingsOpenChange={setUserSettingsOpen}
                />
              </div> : null}
            />
            </LeftRail>
          </div>

          <div
            className="group absolute top-0 bottom-0 z-[60] cursor-col-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize navigation"
          >
            <WebuiMotionSlot kind="feedback-opacity">
              <div className="webui-rail-grip absolute left-1/2 top-1/2 h-12 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-text_default_tertiary opacity-0 group-hover:opacity-50" />
            </WebuiMotionSlot>
          </div>

          {/* -------------------------------------------------------------- main */}
          <main
            data-webui-shell-region="surface"
            className="relative flex min-h-0 min-w-0 flex-1 flex-row"
          >
            {remoteOpen
              ? <WebuiZoneBoundary zone="remote">
                <RemotePage
                  owner={application.remoteOwner}
                  render={renderRemoteBody({
                    channelOwner: application.channelOwner,
                    remoteControlOwner: application.remoteControlOwner,
                    onOpenSettings: openConnectionSettings,
                    onOpenDesktop: openLanDesktopTab,
                  })}
                />
              </WebuiZoneBoundary>
              : schedulingOpen
              ? <WebuiZoneBoundary zone="scheduling">
                <SchedulingPanel
                  owner={application.schedulingOwner}
                  nowMs={activityNow}
                  {...(selectedAgentName === undefined ? {} : { agentName: selectedAgentName })}
                  {...(schedulingFocusId === undefined ? {} : { focusTaskId: schedulingFocusId })}
                  onClose={() => dispatchShellSurface({ type: "show-conversation" })}
                  onOpenSession={(sessionId) => {
                    // Opening the session a run produced is an ordinary rail navigation: it also
                    // leaves the panel, which is what a person expects after asking to see it.
                    selectSession(sessionId);
                    dispatchShellSurface({ type: "show-conversation" });
                  }}
                />
              </WebuiZoneBoundary>
              : spaceOpen
              ? <WebuiZoneBoundary zone="space">
                <SpacePage
                  owner={application.spaceOwner}
                  {...(spaceFocusId === undefined ? {} : { focusNodeId: spaceFocusId })}
                  onClose={() => dispatchShellSurface({ type: "show-conversation" })}
                />
              </WebuiZoneBoundary>
              : appsOpen ? <WebuiZoneBoundary zone="plugins"><MiniAppAppsPage
                initialMode={appsMode ?? "stack"}
                onOpen={openMiniAppFromApps}
              /></WebuiZoneBoundary>
              : pluginManagementArea ? <WebuiZoneBoundary zone="plugins"><PluginCatalogue
                initialArea={pluginManagementArea}
                {...(pluginNavigationRequest === undefined ? {} : { navigationRequest: pluginNavigationRequest })}
                onNavigationRequestHandled={clearPluginNavigationRequest}
                selectedSessionId={selectedSessionId}
                pinnedAgentNames={pinnedAgentNames}
                canPinAgents={sidebarRuntimeAvailable}
                onToggleAgentPin={onToggleAgentPin}
                onChatWithAgent={async (name) => {
              // Plugin-chat creation is the same completion policy as the composer's
              // and the goal path's: it goes through the task use case, so the
              // admission reservation, the guarded transfer and the catalogue
              // refresh happen once, here, with nothing mounted.
              const outcome = await application.taskSessions.submit({ name });
              if (outcome.kind === "unsupported")
                throw new Error("当前 WebUI 未连接会话创建服务");
              if (outcome.kind === "busy") throw new Error("会话正在创建中，请稍后再试。");
              if (outcome.kind === "creation-failed") throw new Error(outcome.error);
              // The rail's chat action opens what it created only while the claim
              // that started the creation is still current.
              if (outcome.selected) selectSession(outcome.sessionId);
              handleSessionCreatedViewEffect(outcome.sessionId, outcome.selected, teamModeOff);
              }}
              /*
                A showcase case and 试用 both mean "start this conversation".
                The shell owns the two commands that make it: creating the session
                through the task use case (the same completion policy the composer
                and the goal path use), then sending its first message through the
                turn commands for that session. Neither is reachable from the
                plugin business, which is why the detail asks for them.
              */
              onStartConversation={async (prompt: string) => {
                const outcome = await application.taskSessions.submit({ name: "main" });
                if (outcome.kind === "unsupported")
                  throw new Error("当前 WebUI 未连接会话创建服务");
                if (outcome.kind === "busy") throw new Error("会话正在创建中，请稍后再试。");
                if (outcome.kind === "creation-failed") throw new Error(outcome.error);
                if (outcome.selected) selectSession(outcome.sessionId);
                handleSessionCreatedViewEffect(outcome.sessionId, outcome.selected, teamModeOff);
                application.turnCommandsFor(outcome.sessionId).send({ message: prompt });
              }}
              /* A package's post-install action can name one Host settings page;
                 the only page it may name today is the browser's. */
              onOpenSettingsPage={(page: string) => {
                if (page === "browser") {
                  setSettingsOverlay({ open: true, initialTab: "browser" });
                }
              }}
            /></WebuiZoneBoundary> : <WebuiPage as="div" kind="content" className="contents">
            <ConversationSurface
              home={homeMode}
              title={selectedSession?.title}
              progressOpen={progressPanelVisible}
              progressPanelAvailable={progressPanelFits}
              workspacePanelOpen={workspacePanel.open}
              headerTools={<>
                <WebuiIconButton
                  tone="bare"
                  size="panel"
                  data-webui-sidebar-toggle="true"
                  label={railExpanded ? "收起导航栏" : "展开导航栏"}
                  aria-expanded={railExpanded}
                  onClick={toggleRail}
                  className="flex size-8 items-center justify-center"
                >
                  <WebuiIconSidebarToggle />
                </WebuiIconButton>
                <WebuiIconButton
                  tone="bare"
                  size="compact"
                  label="搜索"
                  data-webui-search="true"
                  aria-expanded={railSearchOpen}
                  aria-controls="webui-rail-search"
                  onClick={() => (railSearchOpen ? closeRailSearch() : openRailSearch())}
                  className={`flex size-[30px] items-center justify-center rounded-lg ${railSearchOpen ? "bg-bg_interaction_tertiary_hover text-text_default_secondary" : ""}`}
                >
                  <WebuiIconSearch />
                </WebuiIconButton>
              </>}
              onOpenBrowser={() => {
                setProgressPanelOpen(false);
                dispatchWorkspacePanel({ type: "open-panel" });
              }}
              onToggleProgress={() => {
                // Where the panel cannot be open, the toggle says so instead of
                // opening a card that would cover the conversation.
                if (!progressPanelFits) return;
                setProgressPanelOpen((open) => !open);
              }}
              connectionStatus={<ConnectionStatus
                sessionId={selectedSessionId} hideWhenConnected onRetry={retrySessionStream}
                className="w-full max-w-[743px] justify-center rounded-lg border border-border_default bg-bg_default_secondary px-spacing_8 py-spacing_4"
              />}
              composerAndTranscript={<>
                <McpAuthNotice
                  sessionId={selectedSessionId}
                  workspaceRoot={selectedSession?.workspaceDir}
                />
                <LanHiveApprovalBar onOpenDesktop={openLanDesktopTab} />
                <WebuiExternalDeletionNotice
                  drafts={retainedDeletionDrafts}
                  onCopy={(sessionId) => {
                    void sessionWorkflows.copyRetainedDeletionDraft(sessionId, async (text) => {
                      if (typeof navigator === "undefined" || !navigator.clipboard)
                        throw new Error("当前浏览器无法复制到剪贴板，请转移草稿。");
                      await navigator.clipboard.writeText(text);
                    }).catch((error: unknown) => setPageError(error instanceof Error ? error.message : String(error)));
                  }}
                  onTransfer={(sessionId) => {
                    sessionWorkflows.transferRetainedDeletionDraft(sessionId, selectedSessionId);
                  }}
                  onDiscard={(sessionId) => {
                    sessionWorkflows.discardRetainedDeletionDraft(sessionId);
                  }}
                />
                <ExtensionBand owner={application.extensionOwner} sessionId={selectedSessionId} />
                {extensionSuggestion &&
                extensionSuggestion.sessionId === selectedSessionId &&
                draft === "" ? (
                  <FeedbackLiveRegion
                    dataAttributes={{ "data-webui-extension-suggestion": "true" }}
                  >
                    <div
                      style={{ display: "flex", alignItems: "center", gap: "8px", padding: "4px 12px" }}
                    >
                      <span>{extensionSuggestion.text}</span>
                      <button
                        type="button"
                        onClick={() => {
                          composerStore.setDraft(composerKey, extensionSuggestion.text);
                          setExtensionSuggestion(null);
                        }}
                      >
                        Use suggestion
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          dismissedExtensionSuggestions.current.add(extensionSuggestion.sessionId);
                          setExtensionSuggestion(null);
                        }}
                      >
                        Dismiss suggestion
                      </button>
                    </div>
                  </FeedbackLiveRegion>
                ) : null}
                <Composer><WebuiZoneBoundary zone="composer"><WebuiComposer
                  sessionId={selectedSessionId}
                  sessionLayout={!homeMode}
                  usageQuota={usageQuota}
                  agentName={selectedAgentName}
                  homeAgentName={homeMode ? newTaskAgentName : undefined}
                  createSessionWorkspaceDir={newTaskWorkspaceDir}
                  onWorkspaceChange={handleWorkspaceChange}
                  workspaceMenuOpen={workspaceMenuOpen}
                  setWorkspaceMenuOpen={setWorkspaceMenuOpen}
                  recentWorkspaceDirs={recentWorkspaceDirs}
                  draft={draft}
                  onDraftChange={setDraft}
                  seedAttachment={memoryHandoff}
                  inputHistory={composerState.history[composerKey] ?? []}
                  onInputSubmitted={recordComposerInput}
                  teamModeOff={composerTeamModeOff}
                  workspaceDir={selectedSession?.workspaceDir ?? newTaskWorkspaceDir}
                  onOpenPluginManagement={openPluginManagement}
                  onDismissPluginRecommendation={(pluginName) =>
                    pluginWorkflows
                      .dismissPluginRecommendation({ pluginName })
                      .then(() => undefined)
                  }
                  onCheckPluginReadiness={async (pluginName, requiredApps) => {
                    const response = (await pluginWorkflows.getMarketplacePlugin({
                      pluginName,
                      source: InstalledPluginSource.OFFICIAL,
                    })) as {
                      plugin?: Parameters<typeof getPluginPreparationReadiness>[0];
                    };
                    return response.plugin
                      ? getPluginPreparationReadiness(response.plugin, requiredApps)
                      : "unknown";
                  }}
                  onInstallPlugin={(pluginName) =>
                    pluginWorkflows
                      .installPlugin({
                        pluginName,
                        source: InstalledPluginSource.OFFICIAL,
                      })
                      .then(() => undefined)
                  }
                  onEnablePlugin={(pluginName) =>
                    pluginWorkflows
                      .enablePlugin({
                        pluginName,
                        source: InstalledPluginSource.OFFICIAL,
                      })
                      .then(() => undefined)
                  }
                  onConnectPluginApp={async (pluginName, requiredApps) => {
                    if (!connectorWorkflows.canRead) throw new Error("CONNECTOR_ENTRY_UNAVAILABLE");
                    const response = (await pluginWorkflows.getMarketplacePlugin({ pluginName, source: InstalledPluginSource.OFFICIAL })) as { plugin?: Parameters<typeof getPluginPreparationReadiness>[0] };
                    const detail = response.plugin;
                    const candidates = requiredApps?.length ? requiredApps : detail?.apps.map((app) => app.provider) ?? [];
                    const provider = candidates.find((name) => detail?.apps.some((app) => app.provider === name && pluginAppConnectionStatus(app) !== "connected"));
                    if (!provider) throw new Error("CONNECTOR_ENTRY_UNAVAILABLE");
                    setPreparationConnector({ pluginName, provider });
                    return "needs-app-connection";
                  }}
                  onSessionCreated={handleSessionCreatedViewEffect}
                /></WebuiZoneBoundary></Composer>
                {selectedSessionId && loadMessages ? <div data-webui-component="transcript" className="contents"><WebuiZoneBoundary
                  zone="transcript"
                  onReset={() => application.transcriptHistory.refreshPage(selectedSessionId)}
                ><WebuiReplyTranscript
                  sessionId={selectedSessionId}
                  compactionRunning={
                    composerCommandSnapshot.inspectionSessionId === selectedSessionId &&
                    composerCommandSnapshot.commandName === "compact" &&
                    composerCommandSnapshot.commandRunning
                  }
                  {...(
                    composerCommandSnapshot.inspectionSessionId === selectedSessionId &&
                    composerCommandSnapshot.commandName === "compact" &&
                    composerCommandSnapshot.commandOutput !== undefined
                      ? { compactionOutput: composerCommandSnapshot.commandOutput }
                      : {}
                  )}
                  workspaceDir={selectedSession?.workspaceDir}
                  workspaceFileUrl={workspacePort.workspaceFileUrl}
                  onOpenFile={openTranscriptFile}
                  onOpenTurnReview={openTranscriptTurnReview}
                  {...(initialMessages ? { initialMessages } : {})}
                  transcriptCommands={transcriptCommandsWithForkNavigation}
                  answerPlanBuild={planReviewWorkflow.answerPlanBuild}
                  onOpenPlanFile={openTranscriptPlanFile}
                  resolveActivityResource={resolveActivityResource}
                /></WebuiZoneBoundary></div> : null}
              </>}
              progressPanel={progressPanelContent}
              workspacePanel={workspacePanel.open ? <WebuiZoneBoundary zone="workspace"><WebuiWorkspacePanel
                state={workspacePanel} dispatch={dispatchWorkspacePanel} sessionId={selectedSessionId}
                workspaceDir={selectedSession?.workspaceDir} workspaceFileUrl={workspacePort.workspaceFileUrl}
                terminal={terminalOwner} onClose={closeWorkspacePanel}
                onManageMiniApps={manageMiniApps}
                extensionOwner={extensionOwner}
                onCreateMiniApp={openAppsForCreation}
                onOpenDesignSession={(id) => { selectSession(id); dispatchShellSurface({ type: "show-conversation" }); }}
                onMiniAppMountTarget={setMiniAppMountTarget}
                onMiniAppToolbarTarget={setMiniAppToolbarTarget}
                onMiniAppFileOpen={openMiniAppWithFile}
              /></WebuiZoneBoundary> : undefined}
            />
          </WebuiPage>}
          </main>
        </div>
      </div>
    </div>
      {visibleMiniApp ? <MiniAppView
        key={visibleMiniApp.pluginId}
        pluginId={visibleMiniApp.pluginId}
        sessionId={visibleMiniApp.sessionId}
        toolbarTarget={activeMiniApp?.pluginId === visibleMiniApp.pluginId ? miniAppToolbarTarget : null}
        mountTarget={miniAppMountTarget}
        onWindowModeChange={onMiniAppWindowModeChange}
        hostNavigation={hostNavigation}
        onHostOpen={onHostOpen}
        pendingFileOpen={pendingMiniAppFileOpen}
        onFileOpenConsumed={consumeMiniAppFileOpen}
      /> : null}
      {settingsOverlay.open && settingsPortalTarget ? createPortal(
        <SettingsModal
          open
          initialTab={settingsOverlay.initialTab ?? "general"}
          onClose={() => setSettingsOverlay({ open: false })}
          dataDir={dataDir}
          version={runtimeVersion}
          sessionId={selectedSessionId}
          workspaceDir={selectedSession?.workspaceDir}
          onOpenFileLine={(path, line) => {
            if (!selectedSessionId || !selectedSession?.workspaceDir) return;
            dispatchWorkspacePanel({ type: "open-file", sessionId: selectedSessionId, workspaceDir: selectedSession.workspaceDir, path, lineStart: line, lineEnd: line });
          }}
        />,
        settingsPortalTarget,
      ) : null}
    </ArchonShell>
    </WebuiApplicationProvider>
    </WebuiSessionWorkflowsProvider>
    </WebuiPluginWorkflowsProvider>
    </WebuiConnectorWorkflowsProvider>
    </WebuiMiniAppWorkflowsProvider>
    </WebuiSettingsWorkflowsProvider>
    </WebuiModelsWorkflowsProvider>
    </WebuiAccountWorkflowsProvider>
    </WebuiWorkspaceQueriesProvider>
    </WebuiBrowserAuthorizationProvider>
      </WebuiLanHiveOwnerProvider>
      </WebuiLanDesktopOwnerProvider>
      </WebuiRemoteControlOwnerProvider>
      </WebuiSshOwnerProvider>
      </WebuiPortSlicesProvider>
    </>
  );
}

export default WebuiClientFoundationApp;
