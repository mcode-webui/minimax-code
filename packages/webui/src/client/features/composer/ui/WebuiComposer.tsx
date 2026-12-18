// SessionComposer — the message composer: slash palette, model picker,
// permission/questionnaire panels, goal banner, and submit
// pipeline.
//
// The shell imports `WebuiComposer` from this business module directly; there
// is no central component re-export layer.
//
// The component reads the stream/sending slices through the application
// bindings (`useWebuiSessionState` / `useWebuiSessionCommands`), which subscribe
// to the one application store and submit purpose-named commands and turn
// intents; the component holds no store writer and no sink factory.

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  WebuiComposerEditorStaging,
  type WebuiComposerMentionChoice,
} from "./ComposerEditorStaging.js";
import { WebuiComposerMenus } from "./ComposerMenus.js";
import {
  WebuiComposerModePills,
  WebuiComposerSubmitButton,
} from "./ComposerSubmissionControls.js";
import { WebuiComposerPermissionControl } from "./ComposerPermissionControl.js";
import { WebuiComposerProjectRow } from "./ComposerProjectRow.js";
import { WebuiFileInput, WebuiTextarea } from "../../../ui/field.js";
import { randomId } from "../../../../shared/random-id.js";
import { FeedbackBusy } from "../../../ui/feedback.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiMotionSlot } from "../../../ui/page.js";
import { WebuiCard } from "../../../ui/card.js";
import { readContextUsageFromPage } from "../contracts/context-usage.js";
import {
  readWebuiComposerModelRefusal,
  readWebuiComposerSubmitGate,
} from "../projection/submission-gate.js";
import {
  type WebuiComposerSeed,
} from "../projection/seed-application.js";
import {
  breakdownSegmentPercent,
  breakdownShareLabel,
  breakdownSwatchStyle,
  contextBreakdownRows,
  drawableBreakdownRows,
} from "../projection/context-breakdown.js";
import { isTokenPlanModel } from "../../../features/models/projection/token-plan-model.public.js";
import type {
  WebuiComposerUrlReference,
} from "../projection/composer-interactions.js";
import {
  useWebuiSessionCommands,
  useWebuiSessionGoal,
  useWebuiSessionPermissions,
  useWebuiSessionQuestionnaire,
  useWebuiSessionSending,
  useWebuiSessionQueueSends,
  useWebuiSessionRefusal,
  useWebuiSessionTranscriptIncomplete,
  useWebuiSessionContextUsage,
  useWebuiSessionTranscriptPage,
} from "../../../bindings/use-session-state.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { ContextUsageIndicator } from "./ContextUsageIndicator.js";
import {
  useWebuiModelsWorkflows,
  useWebuiModelsWorkflowsState,
} from "../../../bindings/use-query-state.js";
import { useWebuiGoalOwner } from "../../../features/goal/bindings/goal-owner.public.js";
import { useWebuiInteractionOwner } from "../../../features/interactions/bindings/interaction-owner.public.js";
import { useComposerCatalogue } from "../bindings/use-composer-catalogue.js";
import { useComposerController } from "../bindings/use-composer-controller.js";
import { useComposerGoalMode } from "../bindings/use-composer-goal-mode.js";
import { useComposerPermissionMode } from "../bindings/use-composer-permission-mode.js";
import { useComposerSubmission } from "../bindings/use-composer-submission.js";
import { useComposerLayout } from "../bindings/use-composer-layout.js";
import { useComposerInput } from "../bindings/use-composer-input.js";
import { useComposerAttachments } from "../bindings/use-composer-attachments.js";
import { useComposerPromptSuggestion } from "../bindings/use-composer-prompt-suggestion.js";
import { ComposerPromptSuggestion } from "./ComposerPromptSuggestion.js";
import {
  isWebuiPromptSuggestionVisible,
  resolveWebuiPromptSuggestionKeyAction,
} from "../projection/prompt-suggestion-visibility.js";
import {
  useWebuiApplicationOptional,
} from "../../../bindings/application-context.js";
import {
  useWebuiAccountWorkflows,
  useWebuiAccountWorkflowsState,
} from "../../../features/account/bindings/use-account-workflows.public.js";

import type {
  WebuiGoal,
  WebuiGoalCreateRequest,
  WebuiGoalEnabledResult,
  WebuiGoalSessionRequest,
} from "../../../../shared/contracts/goal.js";
import type {
  WebuiInteractionReplyResult,
  WebuiPendingPermission,
  WebuiQuestionnaireAnswer,
  WebuiQuestionnaireRequest,
} from "../../../../shared/contracts/interactions.js";
import type {
  WebuiModelEntry,
  WebuiModelSelection,
} from "../../../../shared/contracts/models.js";
import {
  webuiModelForActiveAccountDisplay,
  type WebuiModelSelectionRequest,
} from "../../../features/models/contracts/model-view.js";
import type { WebuiQueueItem } from "../../../../shared/contracts/queue.js";
import type { WebuiUsageQuotaResult } from "../../../../shared/contracts/usage-quota.js";
import { formatUsageResetLabel } from "../../../features/account/projection/usage.public.js";
import { WebuiGoalBanner } from "../../../features/goal/ui/GoalBanner.public.js";
import { WebuiInteractionPanel } from "../../../features/interactions/ui/InteractionPanel.public.js";
import { WebuiQueuePanel } from "./QueuePanel.js";
import {
  WebuiModelPicker,
  type WebuiModelPickerDraft,
} from "../../../features/models/ui/ModelPicker.public.js";
import {
  WebuiIconAttach,
  WebuiIconSkillGeneric,
} from "../../../shell/icons.js";
import { OutputError } from "../../../features/transcript/ui/OutputError.public.js";
import { isTurnLive } from "../../turn/contracts/stream-state.js";
import { WebuiDropdown } from "../../../ui/Dropdown.js";
import { WebuiIconButton } from "../../../ui/button.js";
import { useWebuiToast, useWebuiToastError } from "../../../ui/toast.js";

import {
} from "../../../features/sessions/projection/action-requests.public.js";
import {
  buildWebuiModelSelectionRequest,
  toWebuiWireModelSelection,
} from "../../../features/models/contracts/model-selection.js";
import {
  hasInvalidWebuiModelSource,
  webuiModelAccountLabel,
  webuiModelResolvedAccountRef,
  webuiModelSourceOf,
} from "../../../features/models/contracts/model-source.js";
import { formatWebuiError } from "../../../contracts/value-readers.js";
import {
  findWebuiMentionRange,
  findWebuiSlashRange,
  insertWebuiMention,
  removeWebuiSlashToken,
  replaceWebuiSlashToken,
  webuiTextAttachmentDataUrl,
} from "../projection/composer-interactions.js";
import {
  slashSkillSummaryToEntry,
  WEBUI_BUILTIN_COMMANDS,
  type SlashCommandEntry,
} from "./slash-palette.js";
import {
  isWebuiRunnableCommand,
  rankWebuiSlashPalette,
  sectionWebuiSlashPalette,
} from "../contracts/slash-command.js";
import { planWebuiRetryResend } from "../application/turn-retry.js";

const WEBUI_SLASH_FALLBACK_SECTIONED: SlashCommandEntry[] = await (async () => {
  const { resolveWebuiSlashSkills } = await import("./slash-palette.js");
  const resolved = await resolveWebuiSlashSkills();
  return sectionWebuiSlashPalette(WEBUI_BUILTIN_COMMANDS, resolved.skills);
})();

const NO_EXTENSION_SUBSCRIBE = (): (() => void) => () => undefined;
const EMPTY_EXTENSION_SNAPSHOT = Object.freeze({
  status: "idle" as const,
  band: null,
  panes: [],
  commands: [],
});
const EMPTY_EXTENSION_SNAPSHOT_GET = () => EMPTY_EXTENSION_SNAPSHOT;

// The viewport stays pinned through the short hand-off window where
// the live turn is replaced by the refreshed historical transcript.

function WebuiComposerGoalPanel({
  children,
  enabled,
}: {
  readonly children: ReactNode;
  readonly enabled: boolean;
}): ReactElement {
  if (!enabled) return <div>{children}</div>;
  return (
    <WebuiCard as="section" className="webui-goal-composer-panel" data-webui-goal-composer-panel="true">
      {children}
    </WebuiCard>
  );
}



/** Default for `recentWorkspaceDirs`. A module constant, not an inline `[]`, so
 *  the prop keeps one identity across renders when the parent does not supply
 *  it — an inline default would be a fresh array every render. */
const EMPTY_WORKSPACE_DIRS: readonly string[] = [];

export function WebuiComposer({
  sessionId,
  sessionLayout = false,
  usageQuota,
  agentName,
  homeAgentName,
  createSessionWorkspaceDir,
  onWorkspaceChange,
  workspaceMenuOpen,
  setWorkspaceMenuOpen,
  recentWorkspaceDirs = EMPTY_WORKSPACE_DIRS,
  draft,
  onDraftChange,
  inputHistory = [],
  onNeedsSession,
  onSessionCreated,
  teamModeOff,
  workspaceDir,
  onOpenPluginManagement,
  onDismissPluginRecommendation,
  onCheckPluginReadiness,
  onInstallPlugin,
  onEnablePlugin,
  onConnectPluginApp,
  seedAttachment,
}: {
  readonly sessionId?: string;
  readonly sessionLayout?: boolean;
  readonly usageQuota?: WebuiUsageQuotaResult;
  readonly agentName: string;
  readonly homeAgentName?: string;
  readonly createSessionWorkspaceDir?: string;
  readonly onWorkspaceChange: (workspaceDir?: string) => void;
  /** Open state for the workspace picker; owned by the parent so the
   *  parent's workspace-change handler can also close the popover. */
  readonly workspaceMenuOpen: boolean;
  readonly setWorkspaceMenuOpen: (open: boolean) => void;
  /** Workspace directories offered as `最近`, newest first. Derived from
   *  session history by `deriveRecentWorkspaceDirs`; empty when the user has
   *  no project sessions yet. */
  readonly recentWorkspaceDirs?: readonly string[];

  /** Authoritative active-turn probe; resolves the `recheck` case and the
   * missed-event gap that a reconnect or a slow subscribe can open. */

  /** The draft lives on the shell so it survives silent first-session creation. */
  readonly draft: string;
  readonly onDraftChange: (next: string) => void;
  /**
   * A file dropped into the composer from outside it — 记忆摘要's 「在会话中创建」
   * hands the memory file over this way, because the composer is the only
   * surface that can render an attachment chip and the only one that can put it
   * on the wire.
   *
   * One-shot by `token`: the shell keeps the seed around across the view switch
   * that opens the composer, so an effect keyed on anything else would re-attach
   * the same 74KB file on every re-render of this component.
   */
  readonly seedAttachment?: WebuiComposerSeed;
  /**
   * Submitted-input history for ↑ recall. Keyed by session on the shell; the composer
   * only walks it with the pure helpers from `composer-history.ts`.
   */
  readonly inputHistory?: readonly string[];
  /** Records one committed submission into the shell's history store. */
  readonly onInputSubmitted?: (text: string) => void;
  readonly onNeedsSession?: (draft: string) => void;
  /**
   * The created session, whether the navigation claim that started the creation is
   * still current, and the Agent Team choice the request was submitted with. The
   * third value is the captured one, not the default reached at completion, so a
   * default changed while the creation was in flight does not rewrite it.
   */
  readonly onSessionCreated?: (sessionId: string, selected: boolean, teamModeOff: boolean) => void;
  readonly teamModeOff: boolean;
  /**
   * What is installed, and what the agent can run, answered by the plugins
   * business. The composer used to hold `pluginManagement` and `listSkills`
   * itself and dispatch a raw wire verb from an effect; it now asks a question
   * and receives rows it already recognises.
   */
  readonly workspaceDir?: string;
  readonly onOpenPluginManagement?: (area: "plugins" | "skills") => void;
  readonly onDismissPluginRecommendation?: (pluginName: string) => Promise<void>;
  readonly onCheckPluginReadiness?: (
    pluginName: string,
    requiredApps?: readonly string[],
  ) => Promise<import("../../../../shared/contracts/interactions.js").WebuiPluginPreparationReadiness>;
  readonly onInstallPlugin?: (pluginName: string) => Promise<void>;
  readonly onEnablePlugin?: (pluginName: string) => Promise<void>;
  readonly onConnectPluginApp?: (
    pluginName: string,
    requiredApps?: readonly string[],
  ) => Promise<import("../../../../shared/contracts/interactions.js").WebuiPluginPreparationReadiness>;
}): ReactElement {

  const { dom } = useWebuiBrowserCapabilities();
  const accountWorkflows = useWebuiAccountWorkflows();
  const pendingHomeModelSelectionRef = useRef<WebuiModelSelectionRequest | undefined>(undefined);
  // A model picked on the blank home draft lives here until the first send
  // creates its session; the selection travels with that create request, never
  // through the global default.
  const [homeDraftModel, setHomeDraftModel] = useState<WebuiModelEntry | undefined>(undefined);
  useEffect(() => {
    if (sessionId) {
      pendingHomeModelSelectionRef.current = undefined;
      setHomeDraftModel(undefined);
    }
  }, [sessionId]);
  const sending = useWebuiSessionSending(sessionId);
  const streamRefusal = useWebuiSessionRefusal(sessionId);
  const transcriptIncomplete = useWebuiSessionTranscriptIncomplete(sessionId);
  const liveContextUsage = useWebuiSessionContextUsage(sessionId);
  const transcriptPage = useWebuiSessionTranscriptPage(sessionId);
  const latestAssistantTurnId = useMemo(() => {
    const messages = transcriptPage?.messages ?? [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (
        message &&
        message.role !== "user" &&
        typeof message.turnId === "string" &&
        message.turnId.trim().length > 0
      ) {
        return message.turnId.trim();
      }
    }
    return undefined;
  }, [transcriptPage?.messages]);
  const turnCommands = useWebuiSessionCommands(sessionId);
  // The per-session effects registry the shell provides. The composer registers
  // this session's event handlers here so the application event coordinator —
  // the sole consumer of the process-event channel — runs them for events
  // addressed to this session; it holds no channel and registers nothing when no
  // provider is mounted (SSR, tests).
  // The interaction slices live on the one application store, read here through
  // selectors and kept nowhere else. The commands write through the store's
  // interaction writer; the composer holds no store writer and no local copy
  // of permissions, questionnaire or goal.
  const permissions = useWebuiSessionPermissions(sessionId);
  const questionnaire = useWebuiSessionQuestionnaire(sessionId);
  const goal = useWebuiSessionGoal(sessionId);
  // The interaction flows
  // (`client/features/interactions/application/interaction-coordinator.ts`).
  // The policy — what counts as an accepted reply, what state transition follows
  // it, which permissions a re-read keeps — lives there. This component supplies
  // the wiring and keeps the one error slot that every other flow in this file
  // also writes, which is why the flows return an outcome instead of an error.
  // The two fence cells come from the application, not from this component:
  // the composer owns neither the goal's fence nor interactions' late-read
  // protection. Bumped by every write, so a steering re-read that lands after a
  // newer update can tell it is stale and stand down; EVERY goal writer must go
  // through `applyGoal`, because a direct store write would let an in-flight
  // read resurrect the state it was meant to replace. The policy is each
  // coordinator's; the cell has to outlive a render, which is why the application
  // creates it — a counter inside a per-render coordinator would
  // reset and silently disable the guard it protects. Both fences are the
  // owners' now, so this component reads neither.
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  // The interaction owner is the application's, keyed by session: this
  // component reads the one for the session it is showing instead of
  // constructing one, so an event re-reads and a reply commits whether or not
  // this view is mounted, and each session has its own fence.
  const interactionCoordinator = useWebuiInteractionOwner(sessionId);
  // The goal owner is the application's, keyed by session: this component
  // reads the one for the session it is showing instead of constructing one, so a
  // goal event commits whether or not this view is mounted and each session has
  // its own fence.
  const goalCoordinator = useWebuiGoalOwner(sessionId);
  const applyGoal = goalCoordinator.applyGoal;
  // The composer's owner, read once for everything this component keeps in it:
  // the input modes, the retry record, the queue and the may-write cell for
  // the staging. One store, one subscription.
  const { controller: composerController, snapshot: controllerSnapshot, isAttachedTo } = useComposerController(sessionId);
  if (!composerController || !controllerSnapshot) {
    throw new Error("WebuiComposer requires the application-owned composer controller");
  }
  const observedCreationTicketRef = useRef<number>();
  useEffect(() => {
    const created = controllerSnapshot.createdSession;
    if (!created || observedCreationTicketRef.current === created.ticketId) return;
    observedCreationTicketRef.current = created.ticketId;
    if (isAttachedTo(sessionId)) onSessionCreated?.(created.sessionId, created.selected, teamModeOff);
  }, [controllerSnapshot.createdSession, isAttachedTo, onSessionCreated, sessionId, teamModeOff]);
  // Sessions' published create command, read from its owner rather than relayed
  // through a prop. The composer's own command workflows and the substrate's
  // capability slice are the same: both are published by the assembly rather
  // than relayed through props.
  const application = useWebuiApplicationOptional();
  const promptSuggestion = useComposerPromptSuggestion(sessionId);
  // Published by the plugins/composer owner; a read model the composer consumes
  // rather than a prop the shell relays.
  const pluginCatalogue = application?.composerPluginCatalogue;
  const extensionOwner = application?.extensionOwner;
  const extensionSnapshot = useSyncExternalStore(
    extensionOwner ? extensionOwner.subscribe : NO_EXTENSION_SUBSCRIBE,
    extensionOwner ? extensionOwner.getSnapshot : EMPTY_EXTENSION_SNAPSHOT_GET,
    extensionOwner ? extensionOwner.getSnapshot : EMPTY_EXTENSION_SNAPSHOT_GET,
  );
  useEffect(() => {
    if (!extensionOwner || !sessionId) return;
    void extensionOwner.read(sessionId);
  }, [extensionOwner, sessionId]);
  const extensionCommands =
    extensionSnapshot.sessionId === sessionId ? extensionSnapshot.commands : [];
  const extensionCommandEntries = useMemo<SlashCommandEntry[]>(
    () =>
      extensionCommands.map((command) => ({
        name: command.name,
        displayName: command.name,
        label: command.name,
        description: command.description,
        source_type: 1 as const,
        paletteSection: "skills" as const,
        supported: true,
        extensionCommand: true,
        icon: WebuiIconSkillGeneric,
        searchTerms: [command.pluginId],
      })),
    [extensionCommands],
  );
  const toast = useWebuiToast();
  const composerSnapshot = controllerSnapshot.composer;
  // The input modes are the composer's own state, kept by its owner.
  const goalMode = composerSnapshot.modes.goal;
  const planMode = composerSnapshot.modes.plan;
  const setGoalMode = composerController.setGoalMode;
  const setPlanMode = composerController.setPlanMode;
  const goalSubmitting = controllerSnapshot.goalSubmitting;
  const [localInteractionError, setLocalInteractionError] = useState<string>();
  const interactionError = controllerSnapshot.interactionError ?? localInteractionError;
  const setInteractionError = useCallback((error: string | undefined) => {
    setLocalInteractionError(error);
    if (error === undefined) composerController.clearError();
  }, [composerController]);
  // The permission mode: read from the settings owner, written back through it,
  // with the popover's own open/busy/unavailable state. The composer supplies
  // the error slot every other flow here also writes.
  const permission = useComposerPermissionMode({ reportError: setInteractionError });
  // The queue mirror is the composer's own state, and its owner is the composer
  // store. It is live state: not persisted, and not per-slot, because unlike
  // the draft it does not survive a session switch.
  const queueState = composerSnapshot.queue;
  const queueSends = useWebuiSessionQueueSends(sessionId);
  const queueItems = queueState.items.filter((item) => !queueSends?.some((entry) => entry.itemId === item.itemId));
  const queuePaused = queueState.paused;
  // The model catalogue is the models owner's cached read:
  // the composer used to hold a second copy fed by its own 2s poll of the raw
  // `listModels` port method.
  const modelsWorkflows = useWebuiModelsWorkflows();
  // The subscription, not the value: the models owner publishes on every
  // catalogue commit, and this component reads its own session's entry below.
  // The subscription is what makes that read current.
  useWebuiModelsWorkflowsState();
  /**
   * The catalogue of the session on screen.
   *
   * It used to be the owner's SELECTED catalogue, gated on a scope the composer
   * kept of its own — two facts that had to agree, and when they did not, the
   * list came out empty: the chip fell back to the literal "Model" and the
   * trigger went inert until a reload. Asking the owner for THIS session's
   * entry removes the agreement: the entry is keyed by the session, so one
   * session's models can never be rendered as another's, and the last good
   * answer stands in while the next read is in flight.
   */
  const models: readonly WebuiModelEntry[] =
    modelsWorkflows?.readModelsFor(sessionId).value ?? [];
  const modelsScope = controllerSnapshot.inspectionSessionId;
  // The account status is the account owner's answer, not this component's copy
  // of an RPC result. The owner drops a superseded read.
  const accountSnapshot = useWebuiAccountWorkflowsState();
  // Same scope guard the catalogue read uses: an answer the owner holds for
  // another session must not bleed into this one, and on home nothing shows.
  const accountStatus =
    modelsScope === sessionId ? accountSnapshot.account.value : undefined;
  const commandOutput = controllerSnapshot.commandOutput;
  const commandRunning = controllerSnapshot.commandRunning;
  const commandName = controllerSnapshot.commandName;
  const compactCommand = commandName === "compact";
  // The staged attachments and URL references are the composer's own state, kept
  // by its owner module and read from the same snapshot as the queue.
  const attachments = composerSnapshot.staging.attachments;
  const urlReferences = composerSnapshot.staging.urlReferences;
  const attachmentBusy = composerSnapshot.staging.busy;
  const setUrlReferences = useCallback(
    (
      next:
        | readonly WebuiComposerUrlReference[]
        | ((current: readonly WebuiComposerUrlReference[]) => readonly WebuiComposerUrlReference[]),
    ) => {
      composerController.setUrlReferences((current) => typeof next === "function" ? next(current) : next);
    },
    [composerController],
  );
  const [composerMenu, setComposerMenu] = useState<"root" | "skills" | "plugins">();
  // The mention range is the composer's own state; the slash range is derived
  // (`commandRange` below), so only this half is state.
  const mentionRange = composerSnapshot.mentionRange;
  const setMentionRange = composerController.setMentionRange;
  // What the composer can offer: the installed plugins and the runtime's skill
  // roster, each with its own loading and failure state. The menu section and an
  // `@` mention decide which of them is read; the palette below decides how the
  // roster is presented.
  const composerCatalogue = useComposerCatalogue({
    catalogue: pluginCatalogue,
    sessionId,
    workspaceDir,
    menu: composerMenu,
    wantsMentionChoices: mentionRange !== undefined,
  });
  const composerInput = useComposerInput(draft, sessionId);
  const { mentionIndex, setMentionIndex, commandIndex, setCommandIndex, historyBrowse, setHistoryBrowse } = composerInput;
  useEffect(() => {
    if (!sessionId || !latestAssistantTurnId || sending) return;
    if (promptSuggestion.enabled === false || promptSuggestion.suggestionText) return;
    void promptSuggestion.owner?.restore(sessionId, latestAssistantTurnId);
  }, [
    latestAssistantTurnId,
    promptSuggestion.enabled,
    promptSuggestion.owner,
    promptSuggestion.suggestionText,
    sending,
    sessionId,
  ]);
  useEffect(() => {
    if (!sessionId || !sending) return;
    promptSuggestion.owner?.submitted(sessionId);
  }, [promptSuggestion.owner, sending, sessionId]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  // The slash palette follows the caret, so its position is state rather than a
  // ref: a click or an arrow key that only moves the caret still has to
  // re-derive whether a slash token is under it.
  const composerCaret = composerInput.caret;
  const textareaRef = composerInput.textareaRef;
  // The goal and plan input modes, with the enable probe, the goal re-read and
  // the one piece of state they need.
  const goalInput = useComposerGoalMode({
    sessionId,
    goal,
    goalCoordinator,
    goalMode,
    planMode,
    setGoalMode,
    setPlanMode,
    onDraftChange,
    textareaRef,
  });
  const composerRegionRef = useRef<HTMLDivElement | null>(null);
  // The composer's input box — the frame the textarea and the staging row sit
  // in. The mention list and the command palette hang off it, because it is
  // the box a reader sees; a caret has no rectangle to measure.
  const composerInputContainerRef = useRef<HTMLDivElement | null>(null);
  const fieldId = useId();
  // The session's context-window reading, and the two records that own half of
  // it each.
  //
  //   - the LIVE turn's own reading — the snapshot the runtime attaches to a
  //     frame. It is the fresher one while a turn runs, and the only one that
  //     carries the per-category breakdown.
  //   - the HISTORY's reading — the transcript page's context snapshot. It is
  //     what a reloaded session has, and the transcript's own record of it.
  //
  // The readout reads both and writes neither. It used to read the history and
  // WRITE it into the live turn's record, and that copy was the bug: a turn
  // starting again reset the record and took the reading with it; a page read
  // that lost its race with a refresh left nothing to write and nothing to
  // retry it, so the ring stayed blank for the rest of the session's life with
  // no error anywhere; and the write replaced the live snapshot's breakdown
  // with the history's plainer one. Reading the owners has no copy to lose —
  // the ring follows the live turn while one runs, and the page whenever the
  // transcript commits it.
  const historyContextUsage = readContextUsageFromPage(transcriptPage);
  const contextUsage = liveContextUsage ?? historyContextUsage;





  const handlePermission = async (
    permission: WebuiPendingPermission,
    decision: "allowOnce" | "allowAlways" | "deny",
  ) => {
    setInteractionError(undefined);
    const outcome = await interactionCoordinator.replyPermission(
      permission,
      decision,
    );
    if (!outcome.ok) setInteractionError(outcome.error);
  };

  const handleQuestionnaire = async (
    request: WebuiQuestionnaireRequest,
    answers: readonly WebuiQuestionnaireAnswer[],
  ) => {
    setInteractionError(undefined);
    // The composer knows the session's agent (it is a prop from the session
    // list), so it names the requester itself rather than relying on the owner's
    // fallback reader.
    const outcome = await interactionCoordinator.answerQuestionnaire(
      request,
      answers,
      agentName,
    );
    if (!outcome.ok) setInteractionError(outcome.error);
  };

  const handleDismiss = async (request: WebuiQuestionnaireRequest) => {
    setInteractionError(undefined);
    const outcome = await interactionCoordinator.dismissQuestionnaire(request);
    if (!outcome.ok) setInteractionError(outcome.error);
  };

  const handleStop = async () => {
    if (!sessionId) return;
    setInteractionError(undefined);
    try {
      // The stop capability comes from the application's turn capability
      // slice, inside the owner; this component invokes the command only.
      await turnCommands?.stop();
    } catch (error) {
      setInteractionError(
        error instanceof Error ? error.message : String(error),
      );
    }
  };

  const handleDeleteQueueItem = async (item: WebuiQueueItem) => {
    if (!sessionId) return;
    setInteractionError(undefined);
    await composerController.removeQueued({ sessionId, itemId: item.itemId });
  };

  const handleSendQueueItemNow = async (item: WebuiQueueItem) => {
    if (!sessionId || item.sessionId !== sessionId || item.status !== "queued") return;
    setInteractionError(undefined);
    try {
      // The runtime atomically claims and steers this queued item. Stopping the
      // turn and deleting the item separately races the queue dispatcher: it can
      // consume the item between those two operations.
      await composerController.steerQueued({ sessionId, itemId: item.itemId });
    } catch (error) {
      setInteractionError(error instanceof Error ? error.message : String(error));
    }
  };

  const directorySnapshot = accountSnapshot.directory.snapshot;
  const directoryAccounts = directorySnapshot?.accounts ?? [];
  const queueModelAccountLabel = useCallback(
    (accountRef: string): string | undefined =>
      directoryAccounts
        .find((account) => account.accountRef === accountRef)
        ?.displayName?.trim() || undefined,
    [directoryAccounts],
  );
  const activeAccountRef = directorySnapshot?.activeRef;
  const activeAccountLabel = activeAccountRef
    ? directoryAccounts.find((account) => account.accountRef === activeAccountRef)?.displayName?.trim()
    : undefined;
  const accountRevision = directorySnapshot?.activeRef ? directorySnapshot.revision : undefined;

  const handleSelectModel = async (
    model: WebuiModelEntry,
    draft: WebuiModelPickerDraft,
  ) => {
    setInteractionError(undefined);
    try {
      const request = buildWebuiModelSelectionRequest(model, draft, sessionId, {
        ...(accountRevision !== undefined ? { expectedAccountRevision: accountRevision } : {}),
      });
      if (!sessionId) {
        // No session exists yet: keep the choice as a draft. Writing it to the
        // global default would silently move every future session onto an
        // account the user picked only for this draft.
        pendingHomeModelSelectionRef.current = request;
        setHomeDraftModel({
          ...model,
          ...(draft.variant !== undefined ? { variant: draft.variant } : {}),
          ...(draft.contextLimit !== undefined ? { contextLimit: draft.contextLimit } : {}),
          ...(draft.thinkingEffort === undefined
            ? {}
            : draft.thinkingEffort === null
              ? { thinking: {} }
              : { thinking: { effort: draft.thinkingEffort } }),
          selected: true,
        });
        return;
      }
      if (!modelsWorkflows) return;
      // The owner checks the runtime's own success flag and re-reads the
      // catalogue, so the marked row follows the write.
      await modelsWorkflows.selectModel(request);
    } catch (error) {
      setInteractionError(formatWebuiError(error));
    }
  };

  const selectedModel =
    !sessionId && homeDraftModel ? homeDraftModel : models.find((model) => model.selected);
  const selectedModelSource = selectedModel ? webuiModelSourceOf(selectedModel) : undefined;
  // A follow-active model resolves to whoever is active now. Never let the
  // account label captured when the row was picked outlive an account switch.
  const selectedModelForDisplay = selectedModel
    ? webuiModelForActiveAccountDisplay(
        selectedModel,
        activeAccountRef,
        activeAccountLabel,
      )
    : undefined;
  const modelEnforcedAccounts =
    accountWorkflows?.canManageAccounts === true &&
    (directorySnapshot === undefined ||
      directoryAccounts.length > 0 ||
      models.some((model) => model.modelSource !== undefined));
  const selectedPinnedAccountRef =
    selectedModelSource?.kind === "pinned"
      ? selectedModelSource.accountRef
      : undefined;
  const selectedPinnedAccount =
    selectedPinnedAccountRef === undefined
      ? undefined
      : directoryAccounts.find(
          (account) => account.accountRef === selectedPinnedAccountRef,
        );
  const selectedModelStatusError =
    typeof selectedModel?.status?.lastErrorMessage === "string" &&
    selectedModel.status.lastErrorMessage.trim().length > 0
      ? selectedModel.status.lastErrorMessage
      : undefined;
  const modelSubmissionError = readWebuiComposerModelRefusal({
    managedAccounts: modelEnforcedAccounts,
    directorySnapshotPresent: directorySnapshot !== undefined,
    selectedModelPresent: selectedModel !== undefined,
    invalidSource:
      selectedModel !== undefined && hasInvalidWebuiModelSource(selectedModel),
    modelUnavailable: selectedModel?.available === false,
    ...(selectedModelStatusError !== undefined
      ? { statusError: selectedModelStatusError }
      : {}),
    ...(selectedModelSource ? { sourceKind: selectedModelSource.kind } : {}),
    ...(activeAccountRef !== undefined ? { activeAccountRef } : {}),
    ...(selectedPinnedAccountRef !== undefined
      ? {
          pinnedAccountKnown: selectedPinnedAccount !== undefined,
          pinnedAccountReady: selectedPinnedAccount?.status === "ready",
        }
      : {}),
    ...(selectedModelSource?.kind !== "pinned" &&
    selectedModelSource?.kind !== "provider-owned" &&
    accountStatus?.available === false
      ? { accountUnavailable: true }
      : {}),
  });
  const resolvedModelAccountRef = selectedModel
    ? selectedModelSource?.kind === "pinned"
      ? selectedModelSource.accountRef
      : webuiModelResolvedAccountRef(selectedModel) ??
        (selectedModelSource?.kind === "follow-active" ? activeAccountRef : undefined)
    : undefined;
  /** Official (follow or pinned) models show the quota of the account that serves them. */
  const modelQuotaAccountRef =
    selectedModelSource && selectedModelSource.kind !== "provider-owned"
      ? resolvedModelAccountRef
      : undefined;
  useEffect(() => {
    if (!modelQuotaAccountRef || modelQuotaAccountRef === activeAccountRef) return;
    void accountWorkflows?.loadUsageForAccount(modelQuotaAccountRef);
  }, [
    accountWorkflows,
    modelQuotaAccountRef,
    activeAccountRef,
    directorySnapshot?.revision,
  ]);
  const resolvedUsageState = modelQuotaAccountRef
    ? modelQuotaAccountRef !== activeAccountRef
      ? accountSnapshot.usageByAccount[modelQuotaAccountRef]
      : accountSnapshot.usage
    : undefined;
  const effectiveUsageQuota = modelQuotaAccountRef
    ? resolvedUsageState?.result
    : usageQuota;
  const selectedAccountLabel =
    selectedModelSource?.kind === "follow-active"
      ? activeAccountLabel
      : modelQuotaAccountRef
        ? (selectedModel ? webuiModelAccountLabel(selectedModel) : undefined) ??
          directoryAccounts.find((account) => account.accountRef === modelQuotaAccountRef)?.displayName?.trim()
        : undefined;
  const modelSelection = useMemo<WebuiModelSelection | undefined>(() => {
    // A damaged explicit source is never repaired into a derived default here:
    // omit the selection so the server rejects the stored source instead.
    if (!selectedModel || hasInvalidWebuiModelSource(selectedModel)) return undefined;
    return toWebuiWireModelSelection(
      buildWebuiModelSelectionRequest(selectedModel, {}, sessionId, {
        ...(accountRevision !== undefined ? { expectedAccountRevision: accountRevision } : {}),
      }),
    );
  }, [selectedModel, sessionId, accountRevision]);
  const enabledModels = models.filter((model) => model.enabled !== false);
  // The slash token the caret sits in, found the same way as an `@` mention.
  // Every slash opens the palette, not only one at the start of the draft:
  // `findWebuiSlashRange` anchors on the caret and on `(?:^|\s)`, so `帮我 /pl`
  // ranks commands exactly like `/pl` while `http://x` stays a URL. Reading the
  // un-trimmed draft keeps the panel closed once the user types the trailing
  // space after a command — trimming would re-open it, because "/name "
  // trims to "/name" and matches again.
  const commandRange = findWebuiSlashRange(draft, composerCaret);
  const commandQuery = commandRange?.query ?? "";
  const slashSkillsPool = [
    ...composerCatalogue.skills.map(slashSkillSummaryToEntry),
    ...extensionCommandEntries,
  ];
  const slashSectioned = slashSkillsPool.length
    ? sectionWebuiSlashPalette(
        WEBUI_BUILTIN_COMMANDS,
        slashSkillsPool,
      )
    : WEBUI_SLASH_FALLBACK_SECTIONED;
  const commandSuggestions = commandRange
    ? rankWebuiSlashPalette(slashSectioned, commandQuery).filter((entry) =>
        commandQuery.trim().length > 0 ||
        entry.name === "goal" ||
        entry.name === "plan" ||
        entry.name === "compact" ||
        entry.paletteSection === "skills",
      )
    : [];
  const mentionQuery = mentionRange?.query.toLocaleLowerCase() ?? "";
  const mentionSuggestions: readonly WebuiComposerMentionChoice[] = mentionRange
    ? [
        ...composerCatalogue.plugins
          .filter((plugin) => `${plugin.displayName} ${plugin.name}`.toLocaleLowerCase().includes(mentionQuery))
          .map((plugin) => ({ kind: "plugin" as const, name: plugin.name, label: plugin.displayName, detail: plugin.description, section: "插件" })),
        { kind: "local-file" as const, label: "添加本地文件", section: "本地资源" },
        { kind: "local-folder" as const, label: "添加本地文件夹", section: "本地资源" },
      ]
    : [];
  useEffect(() => {
    setMentionIndex((current) => mentionSuggestions.length === 0 ? 0 : Math.min(current, mentionSuggestions.length - 1));
  }, [mentionRange?.query, mentionSuggestions.length]);
  useEffect(() => {
    setCommandIndex((current) =>
      commandSuggestions.length === 0
        ? 0
        : Math.min(current, commandSuggestions.length - 1),
    );
  }, [commandRange?.query, commandSuggestions.length]);
  // TipTap suggestion-plugin behaviour: while the slash
  // popover is open, a pointerdown outside the composer region cancels the
  // slash invocation. The Escape handler above already does the same thing
  // for the keyboard. Without this, the popover stays pinned above the
  // composer until the user types a space or deletes the "/" by hand. We keep
  // refs to `draft` and the current range so the listener always sees the
  // latest values without re-attaching on every keystroke.
  const slashPanelOpen = commandRange !== undefined;
  // The `+` menu, the permission popover, the mention list and the command
  // palette are all dropdowns now: the shared skeleton dismisses them on a
  // press outside the region they belong to and on Escape. The mention list and
  // the palette have no trigger of their own — a keystroke in the textarea
  // opens them — so they name the composer's region as the place a press
  // inside is not a dismissal, and the composer still owns their cursors.
  //
  // Which side the palette opens on is NOT decided here. The palette's own
  // height decides it, and its height is only known where it is measured and
  // placed — the placement rule, which is handed the panel's measured size and
  // the viewport and answers with the side that has room for it. A guess made
  // here is a guess about a number this file does not have, and a wrong guess
  // put the palette below the input box with its rows running off the bottom
  // of the screen.
  // Attachment acquisition, the seed decision and the wire projection are one
  // responsibility; the store owns the staged state, this binding owns the flow.
  const { addFiles, removeAttachment, attachmentWire } = useComposerAttachments({
    setStagedAttachments: composerController.setStagedAttachments,
    setAttachmentBusy: composerController.setAttachmentBusy,
    consumeSeed: composerController.consumeSeed,
    attachments,
    seedToken: composerSnapshot.staging.seedToken,
    ...(seedAttachment ? { seedAttachment } : {}),
    setInteractionError,
  });
  const replaceMention = (insertion: string) => {
    if (!mentionRange) return;
    const result = insertWebuiMention(draft, mentionRange, insertion);
    composerInput.setPendingCaret(result.caret);
    onDraftChange(result.value);
    setMentionRange(undefined);
  };
  const insertAtCaret = (insertion: string) => {
    const caret = textareaRef.current?.selectionStart ?? draft.length;
    const before = draft.slice(0, caret);
    const prefix = before.length > 0 && !/\s$/u.test(before) ? " " : "";
    const inserted = `${prefix}${insertion} `;
    composerInput.setPendingCaret(before.length + inserted.length);
    onDraftChange(`${before}${inserted}${draft.slice(caret)}`);
  };
  const chooseMention = (choice: WebuiComposerMentionChoice) => {
    setMentionRange(undefined);
    if (choice.kind === "plugin") {
      replaceMention(`@${choice.name}`);
      return;
    }
    if (choice.kind === "local-file") {
      replaceMention("");
      fileInputRef.current?.click();
      return;
    }
    if (choice.kind === "local-folder") {
      replaceMention("");
      folderInputRef.current?.click();
      return;
    }
  };
  const handleDraftChange = (next: string) => {
    if (next.trim().toLowerCase() === "/goal") {
      goalInput.activateGoalMode();
      return;
    }
    onDraftChange(next);
  };
  const chooseCommand = (command: string) => {
    if (command === "goal") {
      goalInput.activateGoalMode();
      return;
    }
    if (command === "plan") {
      goalInput.activatePlanMode();
      return;
    }
    const insertion = `/${command} `;
    // Rewrite only the token the caret sits in. The draft can already hold an
    // earlier "/skill" the user picked; replacing the whole draft wiped it.
    if (!commandRange) {
      onDraftChange(insertion);
      composerInput.setPendingCaret(insertion.length);
      textareaRef.current?.focus();
      return;
    }
    const result = replaceWebuiSlashToken(draft, commandRange, insertion);
    onDraftChange(result.value);
    // The caret has to land after the trailing space: the palette is open for
    // any token under the caret, so leaving it inside "/command" would pop the
    // panel straight back open.
    composerInput.setPendingCaret(result.caret);
    textareaRef.current?.focus();
  };
  const commandInvocation = /^\/([^\s/]+)(?:\s+([\s\S]*))?$/u.exec(
    draft.trim(),
  );
  const extensionCommandMatch = commandInvocation
    ? extensionCommandEntries.find((entry) => entry.name === commandInvocation[1])
    : undefined;
  const commandCanRun = Boolean(
    commandInvocation &&
    sessionId &&
    controllerSnapshot.canRunCommand &&
    (slashSectioned.some(
      (entry) => entry.name === commandInvocation[1] && isWebuiRunnableCommand(entry),
    ) ||
      (extensionCommandMatch && extensionOwner)),
  );
  const credentialMessage = modelSubmissionError;
  const directoryRefusalPending =
    modelEnforcedAccounts &&
    directorySnapshot === undefined &&
    (accountSnapshot.directory.status === "idle" ||
      accountSnapshot.directory.status === "loading") &&
    (selectedModel === undefined ||
      (!hasInvalidWebuiModelSource(selectedModel) &&
        selectedModel.available !== false &&
        selectedModelStatusError === undefined));
  // The credentials are missing: the composer says it once and the input row
  // keeps the room it needs.
  useWebuiToastError(
    credentialMessage === undefined || directoryRefusalPending
      ? undefined
      : `Model credentials unavailable: ${credentialMessage}`,
  );
  // Typing is always available: composing a message does not need a target yet.
  // The first send creates the target session silently, using the selected project.
  const canCompose = controllerSnapshot.canCompose;
  const canQueue = controllerSnapshot.canQueue;
  // Turn phase remains part of session runtime state; the transcript owns all
  // visible messages for both the live and settled phases.
  // `isTurnLive` is the single source of truth for the three-value phase
  // predicate; the application session record (`application/state.ts`) carries
  // `sending` as a separate submit-lifecycle boolean the reducer deliberately
  // does NOT merge with `phase` — `submitWebuiComposerTurn` relies on the two
  // staying distinct.
  useComposerLayout(sessionLayout, composerRegionRef);
  const messageDraft = [draft.trim(), ...urlReferences.map((reference) => reference.url.trim()).filter(Boolean)].filter(Boolean).join("\n");
  // The button and Enter read one gate; its rule and its matrix live in the projection.
  const { submitBlocked } = readWebuiComposerSubmitGate({
    canCompose,
    canQueue,
    commandCanRun,
    draft: messageDraft,
    attachmentCount: attachments.length,
    commandRunning,
    goalSubmitting,
    modelBlocked: modelSubmissionError !== undefined,
  });
  const recordedTurn = composerSnapshot.retry;
  const retryPlan = planWebuiRetryResend({
    refusal: streamRefusal,
    recordedSession: recordedTurn?.session,
    session: sessionId,
    lastSubmittedText: recordedTurn?.message,
  });
  // A pending Plan review rejects sends while it owns the session. Keep that
  // refusal in the stream state, but do not show a transcript error or retry
  // action for a request the user can send again after the review completes.
  const hidePlanReviewInProgressRefusal =
    streamRefusal === "Plan review processing must finish before this request can run";
  // The two outbound requests: the ordinary submit and the retry of a refused
  // turn. The composer supplies its current input; the binding assembles the
  // intent and acts on the owner's outcome.
  const commandMatch = commandInvocation
    ? slashSectioned.find((item) => item.name === commandInvocation[1])
    : undefined;
  const submitWithExtensionCommand = (event: FormEvent<HTMLFormElement>): void => {
    if (extensionCommandMatch && sessionId && extensionOwner) {
      event.preventDefault();
      const args = commandInvocation?.[2] ?? "";
      onDraftChange("");
      void extensionOwner
        .runCommand(sessionId, extensionCommandMatch.name, args)
        .then((text) => {
          if (text) toast.info(text);
        })
        .catch((error: unknown) => {
          setInteractionError(error instanceof Error ? error.message : String(error));
        });
      return;
    }
    if (modelSubmissionError !== undefined && !commandCanRun) {
      event.preventDefault();
      setInteractionError(modelSubmissionError);
      return;
    }
    if (sessionId) promptSuggestion.owner?.submitted(sessionId);
    submission.submit(event);
  };
  const submission = useComposerSubmission({
    controller: composerController,
    sessionId,
    messageDraft,
    ...(commandMatch ? { commandMatch } : {}),
    ...(commandInvocation?.[2] !== undefined ? { commandInvocationInput: commandInvocation[2] } : {}),
    attachments: attachmentWire,
    sending,
    planMode,
    goalEnabled: goalInput.goalEnabled,
    agentName,
    ...(homeAgentName ? { homeAgentName } : {}),
    ...(createSessionWorkspaceDir ? { createSessionWorkspaceDir } : {}),
    teamModeOff,
    pendingHomeModelSelection: pendingHomeModelSelectionRef,
    ...(modelSelection ? { modelSelection } : {}),
    refusal: streamRefusal,
    recordedTurn,
    isAttachedTo,
    ...(onSessionCreated ? { onSessionCreated } : {}),
    ...(onNeedsSession ? { onNeedsSession } : {}),
    onHistoryReset: () => setHistoryBrowse(undefined),
    onGoalSettled: goalInput.settleGoalEdit,
    reportError: setInteractionError,
  });
  const clearLocalGoal = () => {
    applyGoal(undefined);
    setGoalMode(false);
  };
  // A request that sets `replaceComposer` owns the composer's slot: the
  // runtime sets it on every ordinary questionnaire and on the plan review
  // (only feature-enable requests leave it false), and the interaction card
  // is drawn exactly where the input would be. The input therefore
  // yields its place rather than sitting under the card, and comes back the
  // moment the request is answered — which is the whole point of the flag.
  const composerReplaced =
    questionnaire !== undefined &&
    (questionnaire.presentation?.replaceComposer ?? true);
  const promptSuggestionVisible = isWebuiPromptSuggestionVisible({
    enabled: promptSuggestion.enabled,
    suggestionText: promptSuggestion.suggestionText,
    draft,
    attachmentCount: attachments.length,
    urlReferenceCount: urlReferences.length,
    sending,
    goalMode,
    planMode,
    hasInteraction: questionnaire !== undefined || permissions.length > 0,
    disabled: !canCompose && !canQueue,
    overlayOpen:
      composerMenu !== undefined ||
      permission.menuOpen ||
      mentionRange !== undefined ||
      commandRange !== undefined,
  });
  const acceptPromptSuggestion = (): void => {
    const text = promptSuggestion.suggestionText;
    if (!text || !promptSuggestionVisible) return;
    if (sessionId) promptSuggestion.owner?.accept(sessionId);
    composerInput.setPendingCaret(text.length);
    onDraftChange(text);
  };
  return (
    <section
      aria-label="Compose message"
      className={`w-full ${sessionLayout ? "webui-session-composer" : ""}`}
      data-webui-session-composer={sessionLayout ? "true" : undefined}
    >
      {sessionId ? (
        <WebuiInteractionPanel
          sessionId={sessionId}
          permissions={permissions}
          questionnaire={questionnaire}
          onPermission={handlePermission}
          onQuestionnaire={handleQuestionnaire}
          onDismiss={handleDismiss}
          interactionError={interactionError}
          {...(onOpenPluginManagement
            ? { onOpenPluginManagement }
            : {})}
          {...(onDismissPluginRecommendation
            ? { onDismissPluginRecommendation }
            : {})}
          {...(onCheckPluginReadiness
            ? { onCheckPluginReadiness }
            : {})}
          {...(onInstallPlugin ? { onInstallPlugin } : {})}
          {...(onEnablePlugin ? { onEnablePlugin } : {})}
          {...(onConnectPluginApp ? { onConnectPluginApp } : {})}
        />
      ) : null}
      {!sessionLayout ? (
        <WebuiQueuePanel
          items={queueItems}
          paused={sessionId ? queuePaused : false}
          accountLabelFor={queueModelAccountLabel}
          onRemove={handleDeleteQueueItem}
          onSendNow={handleSendQueueItemNow}
        />
      ) : null}
      {streamRefusal && !hidePlanReviewInProgressRefusal ? (
        <OutputError
          variant="output_error"
          text={streamRefusal}
          errorAt={Date.now()}
          {...(retryPlan.kind === "resend"
            ? {
                onRetry: () => {
                  if (modelSubmissionError !== undefined) {
                    setInteractionError(modelSubmissionError);
                    return;
                  }
                  void submission.retryRefusedTurn();
                },
              }
            : {})}
        />
      ) : null}
      {commandOutput && !compactCommand ? (
        <pre
          className="mt-3 w-full whitespace-pre-wrap text-text_default_secondary text-size_12 leading-line_height_16"
          data-webui-command-output="true"
        >
          {commandOutput}
        </pre>
      ) : null}
      {commandRunning && !compactCommand ? (
        // The row is the command's own marker for the suite; the announcement
        // itself comes from the shared busy family, so the client decides how a
        // running command is said instead of this surface inventing a live region.
        <div
          className="mt-3 w-full text-text_default_secondary text-size_12 leading-line_height_16"
          data-webui-command-running="true"
        >
          <FeedbackBusy label={`正在执行 ${commandName ? `/${commandName}` : "斜杠命令"}…`} />
        </div>
      ) : null}
      {transcriptIncomplete ? (
        <p
          data-webui-transcript-incomplete="true"
          className="text-text_default_secondary text-size_14 leading-line_height_20"
        >
          The displayed transcript may be incomplete; the last update failed
          before all frames could be applied.
        </p>
      ) : null}

      <div
        ref={composerRegionRef}
        className={`${sessionLayout ? "mt-0 webui-session-composer-overlay" : "relative mt-8"} w-full`}
        data-webui-composer-region="true"
        // The mention and command menus are managed layers whose region is this
        // element: a press anywhere in the composer is inside them, so typing does
        // not dismiss the menu the way a press elsewhere does.
        data-overlay-layer="composer-mention composer-command"
        data-webui-session-composer-overlay={sessionLayout ? "true" : undefined}
      >
        <WebuiFileInput
          ref={fileInputRef}
          multiple
          aria-label="添加文件或图片"
          onChange={(event) => { void addFiles(event.currentTarget.files); event.currentTarget.value = ""; }}
        />
        <WebuiFileInput
          ref={folderInputRef}
          multiple
          aria-label="添加本地文件夹"
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          onChange={(event) => { void addFiles(event.currentTarget.files); event.currentTarget.value = ""; }}
        />
        <WebuiComposerGoalPanel
          enabled={Boolean(
            sessionLayout &&
              ((sessionId && goalInput.goalEnabled && goal) || queueItems.length > 0 || queuePaused),
          )}
        >
          {sessionLayout ? (
            <WebuiQueuePanel
              items={queueItems}
              paused={sessionId ? queuePaused : false}
              accountLabelFor={queueModelAccountLabel}
              onRemove={handleDeleteQueueItem}
              onSendNow={handleSendQueueItemNow}
            />
          ) : null}
          {sessionId && goalInput.goalEnabled && goal ? (
            <WebuiGoalBanner
              goal={goal}
              patchGoal={goalCoordinator.patchGoal}
              clearGoal={goalCoordinator.clearGoal}
              onEditGoal={goalInput.editGoalInComposer}
              onCleared={clearLocalGoal}
              interactionBlocked={Boolean(questionnaire || permissions.length > 0)}
            />
          ) : null}
        {!composerReplaced ? (
        <form
          onSubmit={submitWithExtensionCommand}
          onDragOver={(event) => { if (event.dataTransfer.files.length) event.preventDefault(); }}
          onDrop={(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); void addFiles(event.dataTransfer.files); } }}
          data-webui-composer="true"
          className="w-full"
        >
          <WebuiStack gap="compact" align="center" className="message-input-home-container rounded-[20px] bg-bg_default_scrim pb-2">
            <div className="w-full rounded-[20px] border border-border_default bg-bg_grouped_secondary_elevated p-3 webui-composer-card">
              {sessionLayout && sessionId ? (
                <picture className="webui-composer-mascot" aria-hidden="true">
                  <source
                    srcSet="/assets/img/minimax-octopus-composer.webp"
                    type="image/webp"
                    media="(prefers-reduced-motion: no-preference)"
                  />
                  <img
                    src="/assets/img/minimax-octopus-composer-poster.png"
                    width={512}
                    height={384}
                    className="block w-full"
                    alt=""
                    draggable="false"
                  />
                </picture>
              ) : null}
              <WebuiMotionSlot kind="feedback">
              <div ref={composerInputContainerRef} className="message-input-container relative">
                <WebuiTextarea
                  ref={textareaRef}
                  textSize="large"
                  id={`${fieldId}-content`}
                  aria-label="Message"
                  name="content"
                  rows={2}
                  value={draft}
                  onChange={(event) => {
                    composerInput.edit({
                      value: event.target.value,
                      caret: event.target.selectionStart,
                      changeDraft: handleDraftChange,
                      mentionRange,
                      setMentionRange,
                      setComposerMenu,
                      setPermissionMenuOpen: permission.setMenuOpen,
                    });
                  }}
                  onPaste={(event) => {
                    const pastedFiles = Array.from(event.clipboardData.items).flatMap((item) => item.kind === "file" ? [item.getAsFile()].filter((file): file is File => file !== null) : []);
                    if (pastedFiles.length) { event.preventDefault(); void addFiles(pastedFiles); return; }
                    const pastedText = event.clipboardData.getData("text/plain").trim();
                    if (/^https?:\/\/\S+$/iu.test(pastedText)) {
                      event.preventDefault();
                      const start = event.currentTarget.selectionStart;
                      const end = event.currentTarget.selectionEnd;
                      composerInput.setPendingCaret(start);
                      onDraftChange(`${draft.slice(0, start)}${draft.slice(end)}`);
                      setUrlReferences((current) => [...current, { id: randomId(), url: pastedText }]);
                    }
                  }}
                  onClick={(event) => {
                    const caret = event.currentTarget.selectionStart;
                    composerInput.updateCaret(event.currentTarget.value, caret, mentionRange, setMentionRange);
                    const nextMentionRange = findWebuiMentionRange(event.currentTarget.value, caret);
                    if (nextMentionRange) {
                      setComposerMenu(undefined);
                      permission.closeMenu();
                    }
                    setMentionRange(nextMentionRange);
                  }}
                  onKeyUp={(event) => {
                    if (["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key)) return;
                    composerInput.updateCaret(event.currentTarget.value, event.currentTarget.selectionStart, mentionRange, setMentionRange);
                  }}
                  onKeyDown={(event) => {
                    const action = resolveWebuiPromptSuggestionKeyAction(
                      {
                        key: event.key,
                        shiftKey: event.shiftKey,
                        ctrlKey: event.ctrlKey,
                        metaKey: event.metaKey,
                        altKey: event.altKey,
                        isComposing: event.nativeEvent.isComposing,
                      },
                      promptSuggestionVisible,
                    );
                    if (action === "accept") {
                      event.preventDefault();
                      acceptPromptSuggestion();
                      return;
                    }
                    if (action === "dismiss") {
                      event.preventDefault();
                      if (sessionId) promptSuggestion.owner?.dismiss(sessionId);
                      return;
                    }
                    composerInput.handleKeyDown(event, {
                      draft,
                      history: inputHistory,
                      mentionRange,
                      mentionCount: mentionSuggestions.length,
                      commandRange,
                      commandCount: commandSuggestions.length,
                      submitCommand: commandCanRun,
                      composerMenu,
                      permissionMenuOpen: permission.menuOpen,
                      goalMode,
                      planMode,
                      submitBlocked,
                      setMentionRange,
                      setComposerMenu,
                      setPermissionMenuOpen: permission.setMenuOpen,
                      onDraftChange,
                      onHistoryDraftChange: handleDraftChange,
                      onCancelGoal: goalInput.cancelGoalMode,
                      onCancelPlan: goalInput.cancelPlanMode,
                      chooseMention: (index) => { const choice = mentionSuggestions[index]; if (choice) chooseMention(choice); },
                      chooseCommand: (index) => { const command = commandSuggestions[index]; if (command) chooseCommand(command.name); },
                    });
                  }}
                  disabled={!canCompose && !canQueue}
                  placeholder={promptSuggestionVisible ? "" : goalMode ? "描述你想完成的目标" : planMode ? "描述需要规划的任务..." : "输入消息…（输入 / 唤起命令）"}
                  aria-describedby={promptSuggestionVisible ? `${fieldId}-prompt-suggestion` : undefined}
                  className="webui-composer-input"
                  data-webui-composer-input="true"
                />
                {promptSuggestionVisible && promptSuggestion.suggestionText ? (
                  <ComposerPromptSuggestion
                    id={`${fieldId}-prompt-suggestion`}
                    text={promptSuggestion.suggestionText}
                    onAccept={acceptPromptSuggestion}
                  />
                ) : null}
                <WebuiComposerEditorStaging
                  attachments={attachments}
                  urlReferences={urlReferences}
                  attachmentBusy={attachmentBusy}
                  onRemoveAttachment={(id) =>
                    removeAttachment(id)
                  }
                  onChangeReference={(id, url) =>
                    setUrlReferences((current) =>
                      current.map((item) => (item.id === id ? { ...item, url } : item)),
                    )
                  }
                  onRemoveReference={(id) =>
                    setUrlReferences((current) => current.filter((item) => item.id !== id))
                  }
                  mention={
                    mentionRange && mentionSuggestions.length > 0
                      ? {
                          choices: mentionSuggestions,
                          index: mentionIndex,
                          onIndexChange: setMentionIndex,
                          onChoose: chooseMention,
                        }
                      : undefined
                  }
                  commands={commandSuggestions}
                  commandIndex={commandIndex}
                  onCommandIndexChange={setCommandIndex}
                  onChooseCommand={chooseCommand}
                  anchorRef={composerInputContainerRef}
                  onDismissMention={() => setMentionRange(undefined)}
                  onDismissCommand={() => {
                    if (!commandRange) return;
                    onDraftChange(removeWebuiSlashToken(draft, commandRange));
                  }}
                />
              </div>
              </WebuiMotionSlot>
              <WebuiInline
                gap="medium"
                className="w-full px-3 pt-1"
                data-webui-composer-toolbar="true"
              >
                <WebuiDropdown
          managed
          managedLayerId="composer-tools"
                  open={composerMenu !== undefined}
                  onOpen={() => {
                    permission.closeMenu();
                    setMentionRange(undefined);
                    setComposerMenu("root");
                  }}
                  onClose={() => setComposerMenu(undefined)}
                  role="presentation"
                  triggerHasPopup="menu"
                  side="top"
                  align="start"
                  offset={8}
                  collision="clamp"
                  wrapperClassName="webui-composer-add-wrap"
                  className="webui-composer-menu-stack"
                  trigger={(triggerProps) => (
                    <WebuiIconButton
                      {...triggerProps}
                      label="添加附件或技能"
                      data-testid="composer-add-menu"
                      className="webui-composer-add-button text-icon_default_tertiary"
                    >
                      <WebuiIconAttach />
                    </WebuiIconButton>
                  )}
                >
        <WebuiComposerMenus
          menu={composerMenu}
          onMenuChange={setComposerMenu}
          skills={composerCatalogue.skills}
          skillsLoading={composerCatalogue.skillsLoading}
          skillsError={composerCatalogue.skillsError}
          plugins={composerCatalogue.plugins}
          pluginsLoading={composerCatalogue.pluginsLoading}
          pluginsError={composerCatalogue.pluginsError}
          pluginsAvailable={composerCatalogue.available}
          onOpenPluginManagement={onOpenPluginManagement}
          onAttach={() => fileInputRef.current?.click()}
          onGoal={goalInput.activateGoalMode}
          onPlan={() => chooseCommand("plan")}
          onInsertSkill={(name) => { insertAtCaret(`/${name}`); textareaRef.current?.focus(); }}
          onInsertPlugin={(name) => { insertAtCaret(`@${name}`); textareaRef.current?.focus(); }}
        />
                </WebuiDropdown>
                <WebuiComposerPermissionControl
                  mode={permission.mode}
                  busy={permission.busy}
                  unavailable={permission.unavailable}
                  menuOpen={permission.menuOpen}
                  onToggleRequest={() => {
                    setComposerMenu(undefined);
                    setMentionRange(undefined);
                    permission.toggleMenu();
                  }}
                  onClose={permission.closeMenu}
                  onChangeMode={(mode) => void permission.changeMode(mode)}
                />
                <WebuiComposerModePills
                  goalActive={goalInput.goalActive}
                  goalSubmitting={goalSubmitting}
                  planActive={planMode}
                  interactionBlocked={Boolean(questionnaire || permissions.length > 0)}
                  onCancelGoal={goalInput.cancelGoalMode}
                  onCancelPlan={goalInput.cancelPlanMode}
                />
                {/* 3.2px, written as an arbitrary value on purpose. The
                 * spacing scale is a fixed enumeration, so `gap-0.8` is not a
                 * class that exists and would silently render a ZERO gap
                 * instead of the 3.2px asked for — a spacing change that
                 * quietly becomes "controls touching" is worse than no change.
                 *
                 * This cluster got here by measurement, across three passes:
                 * 12px → 6px → 4px → 3.2px, each visibly looser than the last
                 * next to controls this small. 3.2 is the floor: the hit areas
                 * are neighbouring 28px squares, and 0 or 2px stops reading as
                 * separate controls at all. */}
                <div className="webui-composer-toolbar-actions flex items-center gap-[3.2px]">
                  <ContextUsageIndicator
                    usage={contextUsage}
                    usageQuota={effectiveUsageQuota}
                    planModel={selectedModelForDisplay}
                    {...(selectedAccountLabel ? { planAccountLabel: selectedAccountLabel } : {})}
                  />
                  <WebuiModelPicker
                    models={enabledModels}
                    selected={selectedModelForDisplay}
                    sourceContext={{
                      ...(activeAccountRef ? { activeAccountRef } : {}),
                      ...(activeAccountLabel ? { activeAccountLabel } : {}),
                      ...(directoryAccounts.length > 0
                        ? {
                            accounts: directoryAccounts.map((account) => ({
                              accountRef: account.accountRef,
                              displayName: account.displayName,
                              ...(account.avatarUrl ? { avatarUrl: account.avatarUrl } : {}),
                              status: account.status,
                            })),
                          }
                        : {}),
                    }}
                    onSelect={(model, draft) =>
                      void handleSelectModel(model, draft)
                    }
                    onSettingChange={(model, draft) =>
                      void handleSelectModel(model, draft)
                    }
                  />
                  <WebuiComposerSubmitButton
                    sending={sending}
                    submitBlocked={submitBlocked}
                    onStop={() => void handleStop()}
                  />
                </div>
              </WebuiInline>
            </div>

        {!sessionLayout ? (
          <WebuiComposerProjectRow
            projectDir={createSessionWorkspaceDir}
            recentDirs={recentWorkspaceDirs}
            menuOpen={workspaceMenuOpen}
            onMenuOpenChange={setWorkspaceMenuOpen}
            onSelectProject={onWorkspaceChange}
          />
        ) : null}
          </WebuiStack>
        </form>
        ) : null}
        </WebuiComposerGoalPanel>
      </div>
    </section>
  );
}
