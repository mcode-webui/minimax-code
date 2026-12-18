/**
 * Data model shared by local CLI/TUI. This module defines no routes, clients, accounts, or RPC
 * envelopes. Applications validate inputs; timestamps use Unix milliseconds. Numeric enums preserve
 * compatibility when reading saved sessions.
 */

export const SessionResultSyncState = {
  Unknown: 0,
  Ready: 1,
  Approved: 2,
  Completed: 3,
  Failed: 4,
} as const;

export type SessionResultSyncState =
  (typeof SessionResultSyncState)[keyof typeof SessionResultSyncState];

export const TurnContinuationState = {
  Unavailable: 0,
  Available: 1,
  Running: 2,
  WaitingForUser: 3,
} as const;

export type TurnContinuationState =
  (typeof TurnContinuationState)[keyof typeof TurnContinuationState];

export const SessionActivityState = {
  Idle: 0,
  Running: 1,
  WaitingForUser: 2,
  Scheduled: 3,
} as const;

export type SessionActivityState =
  (typeof SessionActivityState)[keyof typeof SessionActivityState];

export const SessionActivityKind = {
  Turn: 1,
  QueuedMessages: 2,
  BackgroundTask: 3,
  TaskNotification: 4,
  ThreadGoal: 5,
  TeamPlan: 6,
  CronRun: 7,
  CronSchedule: 8,
  Questionnaire: 9,
  Permission: 10,
  PausedQueue: 11,
} as const;

export type SessionActivityKind =
  (typeof SessionActivityKind)[keyof typeof SessionActivityKind];

export const SessionTypeView = {
  Branch: 0,
  Root: 1,
} as const;

export type SessionTypeView =
  (typeof SessionTypeView)[keyof typeof SessionTypeView];

export const SessionStatusView = {
  Idle: 0,
  Started: 1,
  Error: 2,
  Abort: 3,
} as const;

export type SessionStatusView =
  (typeof SessionStatusView)[keyof typeof SessionStatusView];

export const SessionInteractionModeView = {
  Default: 0,
  Plan: 1,
  Goal: 2,
} as const;

export type SessionInteractionModeView =
  (typeof SessionInteractionModeView)[keyof typeof SessionInteractionModeView];

export const MCODE_CONTEXT_MODES = ['standard', 'lightweight'] as const;
export type McodeContextMode = (typeof MCODE_CONTEXT_MODES)[number];

/**
 * Immutable marker for an explicitly created lightweight root Session.
 *
 * Purpose is already persisted with Sessions and intentionally does not flow
 * into child Sessions, which have their own task/side-session purpose.
 */
export const LIGHTWEIGHT_SESSION_PURPOSE = 'context-mode:lightweight';

export const SessionKind = {
  Unknown: 0,
  Conversation: 1,
  Task: 2,
  Peek: 3,
  Channel: 4,
  Cron: 5,
} as const;

export type SessionKind = (typeof SessionKind)[keyof typeof SessionKind];

export const SessionCollaborationKind = {
  LocalCloudHandoff: 1,
} as const;

export type SessionCollaborationKind =
  (typeof SessionCollaborationKind)[keyof typeof SessionCollaborationKind];

export const DriveNodeType = {
  Folder: 1,
  File: 2,
} as const;

export type DriveNodeType = (typeof DriveNodeType)[keyof typeof DriveNodeType];

export const DriveNodeSource = {
  UserUpload: 1,
  AgentDeliverable: 2,
  SystemGenerated: 3,
} as const;

export type DriveNodeSource =
  (typeof DriveNodeSource)[keyof typeof DriveNodeSource];

export const PluginInstallationPolicy = {
  USER_MANAGED: 1,
  DEFAULT_INSTALLED_UNREMOVABLE: 2,
} as const;

export type PluginInstallationPolicy =
  (typeof PluginInstallationPolicy)[keyof typeof PluginInstallationPolicy];

export const InstalledPluginSource = {
  OFFICIAL: 1,
  LOCAL: 2,
} as const;

export type InstalledPluginSource =
  (typeof InstalledPluginSource)[keyof typeof InstalledPluginSource];

export const PluginCapabilityType = {
  APP: 1,
  MCP: 2,
  SKILL: 3,
} as const;

export type PluginCapabilityType =
  (typeof PluginCapabilityType)[keyof typeof PluginCapabilityType];

export const PluginMarketplaceSourceKind = {
  OFFICIAL: 1,
  LOCAL: 2,
  GIT: 3,
  DIRECTORY: 4,
} as const;

export type PluginMarketplaceSourceKind =
  (typeof PluginMarketplaceSourceKind)[keyof typeof PluginMarketplaceSourceKind];

export interface PluginMarketplaceSource {
  kind: PluginMarketplaceSourceKind;
  /** Git sources only. */
  url?: string;
  ref?: string;
  sparsePaths?: string[];
  /** Directory sources only. */
  path?: string;
}

export interface PluginMarketplaceInfo {
  name: string;
  displayName?: string;
  description?: string;
  source: PluginMarketplaceSource;
  builtIn: boolean;
  autoUpdate: boolean;
  pluginCount?: number;
  installedPlugins: string[];
  lastSyncedAtMs?: number;
  lastErrorCode?: string;
}

export interface ListPluginMarketplacesInput {}

export interface ListPluginMarketplacesResult {
  marketplaces: PluginMarketplaceInfo[];
}

export interface AddPluginMarketplaceInput {
  source: string;
  ref?: string;
  sparsePaths?: string[];
}

export interface AddPluginMarketplaceResult {
  marketplace: PluginMarketplaceInfo;
  alreadyAdded: boolean;
}

export interface RefreshPluginMarketplacesInput {
  marketplaceName?: string;
}

export interface RefreshPluginMarketplacesResult {
  marketplaces: PluginMarketplaceInfo[];
}

export interface SetPluginMarketplaceAutoUpdateInput {
  marketplaceName: string;
  autoUpdate: boolean;
}

export interface SetPluginMarketplaceAutoUpdateResult {
  marketplace: PluginMarketplaceInfo;
}

export interface RemovePluginMarketplaceInput {
  marketplaceName: string;
}

export interface RemovedMarketplacePluginFailure {
  pluginId: string;
  errorCode: string;
}

export interface RemovePluginMarketplaceResult {
  removed: boolean;
  uninstalledPlugins: string[];
  failedPlugins: RemovedMarketplacePluginFailure[];
}

export const SkillScope = {
  AGENT: 1,
  GLOBAL: 2,
} as const;

export type SkillScope = (typeof SkillScope)[keyof typeof SkillScope];

export const SkillSourceType = {
  MINIMAX_OFFICIAL: 1,
  USER_CONTRIBUTION: 2,
} as const;

export type SkillSourceType =
  (typeof SkillSourceType)[keyof typeof SkillSourceType];

export const SkillSortType = {
  USE_COUNT: 1,
  CREATE_TIME_ASC: 2,
  CREATE_TIME_DESC: 3,
} as const;

export type SkillSortType = (typeof SkillSortType)[keyof typeof SkillSortType];

export const MarketplaceCategory = {
  OTHER: 0,
  OFFICE: 1,
  STUDIO: 2,
  DESIGN_AND_SITES: 3,
  CODE: 4,
  BUSINESS: 5,
  SALES: 6,
  PRODUCTIVITY: 7,
  TOOLS: 8,
  SCIENCE_AND_HEALTHCARE: 9,
  EDUCATION: 10,
} as const;

export type MarketplaceCategory =
  (typeof MarketplaceCategory)[keyof typeof MarketplaceCategory];

export const AgentCreationSource = {
  UnknownCreationSource: 0,
  Manual: 1,
  Auto: 2,
  Builtin: 3,
} as const;

export type AgentCreationSource =
  (typeof AgentCreationSource)[keyof typeof AgentCreationSource];

export const ScheduleKind = {
  Recurring: 0,
  Once: 1,
} as const;

export type ScheduleKind = (typeof ScheduleKind)[keyof typeof ScheduleKind];

export const PermissionReply = {
  AllowOnce: 0,
  AllowAlways: 1,
  Deny: 2,
} as const;

export type PermissionReply =
  (typeof PermissionReply)[keyof typeof PermissionReply];

export const QuestionnaireSelectionMode = {
  Single: 0,
  Multiple: 1,
} as const;

export type QuestionnaireSelectionMode =
  (typeof QuestionnaireSelectionMode)[keyof typeof QuestionnaireSelectionMode];

export const QuestionnairePurpose = {
  General: 0,
  Goal: 1,
} as const;

export type QuestionnairePurpose =
  (typeof QuestionnairePurpose)[keyof typeof QuestionnairePurpose];

export const QuestionnaireStatus = {
  Pending: 0,
  Answered: 1,
  Expired: 2,
  Superseded: 3,
  Dismissed: 4,
} as const;

export type QuestionnaireStatus =
  (typeof QuestionnaireStatus)[keyof typeof QuestionnaireStatus];

export interface AttachmentMeta {
  attachmentType?: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface LocalAttachmentRef {
  assetId?: string;
  filePath?: string;
  dataUrl?: string;
  desktopPath?: string;
}

export interface RemoteAttachmentRef {
  url?: string;
  dataUrl?: string;
}

export interface AttachmentInput {
  meta?: AttachmentMeta;
  local?: LocalAttachmentRef;
  cloud?: RemoteAttachmentRef;
}

export interface ModelThinkingBudgetsInput {
  minimal?: number;
  low?: number;
  medium?: number;
  high?: number;
}

export interface ModelThinkingInput {
  effort?: string;
  offBehavior?: string;
  budgets?: ModelThinkingBudgetsInput;
}

export interface ModelSelectionInput {
  providerId?: string;
  modelId?: string;
  variant?: string;
  reasoning?: boolean;
  thinking?: ModelThinkingInput;
  contextLimit?: number;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface AttachmentView {
  meta?: AttachmentMeta;
  local?: LocalAttachmentRef;
  cloud?: RemoteAttachmentRef;
  previewUrl?: string;
  status?: string;
}

export interface SessionToolCallView {
  toolName: string;
  toolCallId: string;
  toolCallStatus?: number;
  toolCallArgs?: string;
  toolCallResultData?: string;
  /**
   * Set when this call was dispatched from inside a PTC program: the id of the
   * outer `run_code` call. The transcript groups such calls under their program
   * instead of rendering them at top level, on both the live stream and a
   * reloaded history, so the history view has to carry the field too.
   */
  parentToolCallId?: string;
  pluginProvenances?: PluginCapabilityProvenance[];
  toolCallResultOriginalBytes?: number;
}

export interface SessionMessageUsageView {
  totalTokens?: number;
  contextWindow?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface SessionMessageContextUsageComponentView {
  kind?: string;
  tokens?: number;
}

export interface SessionMessageContextUsageView {
  contextWindowTokens?: number;
  usedTokens?: number;
  totalCountSource?: string;
  components?: SessionMessageContextUsageComponentView[];
}

export interface SessionMessageActionCapabilities {
  fork?: boolean;
  rewind?: boolean;
}

export interface SessionMessageActionDeltaView {
  messageId: string;
  actions: SessionMessageActionCapabilities;
}

export interface SessionResultChangeView {
  relativePath: string;
  kind: string;
  previousPath?: string;
  baseSha256?: string;
  cloudSha256?: string;
  sizeBytes?: number;
  sensitive: boolean;
  preview?: FileDiffInfoView;
}

export interface SessionResultSyncView {
  state: SessionResultSyncState;
  syncRequestId?: string;
  selectedPaths?: string[];
  failedPaths?: string[];
  failureMessage?: string;
  updatedAt: number;
}

export interface SessionTurnResultView {
  resultId: string;
  turnId: string;
  baseRevisionId: string;
  cloudRevisionId: string;
  fileChanges?: SessionResultChangeView[];
  artifacts?: AttachmentView[];
  sync: SessionResultSyncView;
  expiresAt: number;
}

export interface SessionConversationCapabilities {
  fork: boolean;
  rewind: boolean;
}

export interface SessionFeatures {
  backgroundTasks?: boolean;
  manualCompaction?: boolean;
  sessionUsage?: boolean;
  questionnaireContextImages?: boolean;
}

export interface SessionForkOriginView {
  sourceSessionId: string;
  sourceMessageId: string;
  sourceTitle: string;
}

export interface MemoryReferenceView {
  kind: string;
  displayName: string;
  path: string;
}

export interface SessionMessageView {
  msgId: string;
  /** Canonical user text for editing when display text omits plugin identities. */
  editContent?: string;
  parentMsgId?: string;
  timestamp?: number;
  msgContent?: string;
  msgType?: number;
  role?: string;
  thinkingContent?: string;
  thinkingDurationMs?: number;
  finishReason?: string;
  toolCalls?: SessionToolCallView[];
  attachments?: AttachmentView[];
  usage?: SessionMessageUsageView;
  source?: string;
  kind?: string;
  originJson?: string;
  communicationInfosJson?: string;
  rawJson?: string;
  sourceMessageId?: string;
  turnId?: string;
  queryKey?: string;
  actions?: SessionMessageActionCapabilities;
  forkOrigin?: SessionForkOriginView;
  memoryReferences?: MemoryReferenceView[];
  contextUsage?: SessionMessageContextUsageView;
}

export interface QueryCollapseView {
  queryKey: string;
  currentTurnId: string;
  forceExpanded: boolean;
  processingStartedAtMs: number;
  processingFinishedAtMs?: number;
}

export interface SessionStreamFrameView {
  cursor?: string;
  eventJson?: string;
  dataJson?: string;
  messageActionDeltas?: SessionMessageActionDeltaView[];
}

export interface SessionStreamErrorBody {
  sseErrorCode: number;
  code: number;
  key: string;
  message: string;
  detail?: string;
}

export interface GetMessagesInput {
  id: string;
  limit?: number;
  before?: string;
  source?: string;
  systemEventsOnly?: boolean;
  toolResultInlineBytes?: number;
  includeAttachmentReadUrls?: boolean;
}

export interface GetMessagesResult {
  messages?: SessionMessageView[];
  nextCursor?: string;
  lastMsgId?: string;
  hasMore?: boolean;
  todosJson?: string;
  queryCollapseViews?: QueryCollapseView[];
  turnResults?: SessionTurnResultView[];
}

export interface GetSessionForkOptionsInput {
  id: string;
  assistantMessageId?: string;
}

export interface GetSessionForkOptionsResult {
  canFork: boolean;
  unavailableReason?: string;
  suggestedTitle?: string;
  nextForkOrdinal?: number;
  sourceTitle?: string;
  worktreeVisible: boolean;
  worktreeEligible: boolean;
  worktreeUnavailableReason?: string;
}

export interface ForkSessionInput {
  id: string;
  assistantMessageId?: string;
  clientRequestId: string;
  title?: string;
  useSuggestedTitle: boolean;
  createIsolatedWorktree: boolean;
}

export interface ForkSessionResult {
  session?: SessionInfoView;
  forkOriginMessageId?: string;
  sourceDisplayMessageId?: string;
  displayRevision?: string;
  historyRevision?: string;
}

export interface GetSessionRewindPreviewInput {
  id: string;
  userMessageId: string;
}

export interface TurnDiffRewindPreviewFile {
  filePath: string;
  action: string;
  skipped: boolean;
}

export interface TurnDiffRewindPreviewTurn {
  turnId: string;
  files: TurnDiffRewindPreviewFile[];
}

export interface GetSessionRewindPreviewResult {
  turns: TurnDiffRewindPreviewTurn[];
}

export interface RewindSessionInput {
  id: string;
  userMessageId: string;
  clientRequestId: string;
  rewindTurnDiff?: boolean;
}

export interface TurnDiffRewindOutcome {
  status: string;
  revertedTurnIds?: string[];
  errorCode?: string;
}

export interface RewindSessionResult {
  rewound: boolean;
  displayRevision?: string;
  historyRevision?: string;
  deletedMessageIds?: string[];
  turnDiffRewind?: TurnDiffRewindOutcome;
}

export interface EditSessionMessageInput {
  id: string;
  userMessageId: string;
  clientRequestId: string;
  content: string;
  attachments?: AttachmentInput[];
  rewindTurnDiff?: boolean;
}

export interface EditSessionMessageResult {
  rewound: boolean;
  turnId?: string;
  userMessageId?: string;
  displayRevision?: string;
  historyRevision?: string;
  deletedMessageIds?: string[];
}

export interface SessionMessageHeadView {
  msgId: string;
  contentHead?: string;
  timestamp: number;
}

export interface SessionInputSummaryView {
  userInput: SessionMessageHeadView;
  assistantResponse?: SessionMessageHeadView;
  artifacts?: DriveNode[];
  fileChangeCount: number;
}

export interface ListSessionInputSummariesInput {
  id: string;
  limit?: number;
  before?: string;
}

export interface ListSessionInputSummariesResult {
  summaries?: SessionInputSummaryView[];
  total?: number;
  nextCursor?: string;
  hasMore?: boolean;
}

export interface SessionSourceRecordView {
  sourceId: string;
  resourceType: string;
  resourceDataJson: string;
  resourceDataVersion: number;
  msgId: string;
  toolCallId: string;
  resourceOrdinal: number;
  createdAt: number;
}

export interface SessionSourceTurnView {
  turnId: string;
  sourceStartedAt: number;
  sources: SessionSourceRecordView[];
}

export interface ListSessionSourceHistoryInput {
  id: string;
  limit?: number;
  before?: string;
}

export interface ListSessionSourceHistoryResult {
  sourcedTurnCount: number;
  sourceCount: number;
  recentSources: SessionSourceRecordView[];
  turns: SessionSourceTurnView[];
  nextCursor?: string;
  hasMore?: boolean;
}

export interface GetSessionSourceDetailInput {
  id: string;
  msgId: string;
  toolCallId: string;
}

export interface SessionSourceDetailView {
  msgId: string;
  toolCall: SessionToolCallView;
}

export interface GetSessionSourceDetailResult {
  detail?: SessionSourceDetailView;
}

export interface SendMessageInput {
  id: string;
  content?: string;
  model?: ModelSelectionInput;
  attachments?: AttachmentInput[];
  turnId?: string;
  clientIntent?: string;
  enableTeam?: boolean;
  reviewRequest?: ReviewRequest;
}

export interface ResumeSessionInput {
  id: string;
  afterMsgId?: string;
  afterCursor?: string;
  drainQueued?: boolean;
  continuePausedQueue?: boolean;
  includeAttachmentReadUrls?: boolean;
}

export interface InspectTurnContinuationInput {
  id: string;
}

export interface InspectTurnContinuationResult {
  state: TurnContinuationState;
}

export interface ContinueTurnInput {
  id: string;
}

export interface AbortSessionInput {
  id: string;
  turnId?: string;
  reason?: string;
}

export interface AbortSessionResult {
  success?: boolean;
}

export type PromptSuggestionReadStatus =
  | "ready"
  | "absent"
  | "cancelled"
  | "expired"
  | "disabled"
  | "other_account";

export interface GetPromptSuggestionInput {
  id: string;
  turnId: string;
}

export interface PromptSuggestionUsageView {
  inputTokens: number;
  outputTokens: number;
}

export interface GetPromptSuggestionResult {
  status: PromptSuggestionReadStatus;
  suggestion?: string;
  promptVersion?: string;
  generatedAt?: number;
  elapsedMs?: number;
  usage?: PromptSuggestionUsageView;
}

export interface CancelPromptSuggestionInput {
  id: string;
  turnId: string;
}

export interface CancelPromptSuggestionResult {
  cancelled: boolean;
}

export interface SteerSessionInput {
  id: string;
  queueItemId?: string;
}

export interface SteerSessionResult {
  success: boolean;
  queueItemId?: string;
  turnId?: string;
}

export interface SessionTokenUsageSummaryView {
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  turns?: number;
}

export interface SessionTokenUsageRowView {
  id?: number;
  sessionId?: string;
  agentName?: string;
  frameworkType?: string;
  turnId?: string;
  model?: string;
  ts?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  costUsd?: number;
  rawJson?: string;
}

export interface ModelThinkingConfigView {
  mode?: string;
  defaultValue?: string;
}

export type ModelInfoSourceView =
  | { readonly kind: 'follow-active' }
  | { readonly kind: 'pinned'; readonly accountRef: string }
  | { readonly kind: 'provider-owned' };

export interface ModelInfoView {
  providerId?: string;
  modelId?: string;
  variant?: string;
  displayName?: string;
  contextLimit?: number;
  supportedVariants?: string[];
  thinkingConfig?: ModelThinkingConfigView;
  reasoning?: boolean;
  thinking?: ModelThinkingInput;
  /** Accepted payment source when the runtime projects one (for example queued input). */
  modelSource?: ModelInfoSourceView;
  /** Account that actually serves the accepted route; never the authorization revision. */
  resolvedAccountRef?: string;
}

export interface SessionAdvisorView {
  enabled: boolean;
  providerId?: string;
  modelId?: string;
  thinking?: ModelThinkingInput;
  contextLimit?: number;
}

export interface SessionStatusInfoView {
  statusType?: SessionStatusView;
  message?: string;
  errorCode?: number;
  errorSource?: string;
  errorDetail?: string;
  errorProviderId?: string;
}

export interface RunLocationView {
  mode?: string;
  resolvedDir?: string;
  resolvedBranch?: string;
  parentRepoDir?: string;
  createdAt?: number;
}

export interface RunLocationInput {
  mode?: string;
  worktreeDir?: string;
  branch?: string;
  newWorktreeBranch?: string;
  newWorktreeBase?: string;
}

export interface SessionMemoryPolicyInput {
  recallEnabled?: boolean;
  writeEnabled?: boolean;
}

export interface SessionMemoryPolicyView {
  recallEnabled: boolean;
  writeEnabled: boolean;
  recallLocked: boolean;
  recallLockedAtMs?: number;
}

export interface SessionCollaborationView {
  kind: SessionCollaborationKind;
  dispatchId: string;
  canDownloadResult?: boolean;
  canOverwriteWorkspace?: boolean;
  canBrowseCloudWorkspace?: boolean;
}

export interface SessionInfoView {
  sessionId?: string;
  agentName?: string;
  sessionType?: SessionTypeView;
  title?: string;
  parentSessionId?: string;
  archived?: boolean;
  status?: SessionStatusInfoView;
  createdAt?: number;
  updatedAt?: number;
  model?: ModelInfoView;
  teamMode?: boolean;
  workspaceDir?: string;
  frameworkType?: string;
  isDefaultWorkspace?: boolean;
  visibility?: string;
  purpose?: string;
  effectiveModel?: string;
  effectiveModelVariant?: string;
  lastActiveAt?: number;
  runLocation?: RunLocationView;
  sessionKind?: SessionKind;
  interactionMode?: SessionInteractionModeView;
  conversationCapabilities?: SessionConversationCapabilities;
  memoryPolicy?: SessionMemoryPolicyView;
  collaboration?: SessionCollaborationView;
  projectId?: number;
  advisor?: SessionAdvisorView;
  /**
   * The tool-call mode this Session was created (or compacted) with. Read-only:
   * the switch only takes effect on a new Session or the next `llm_checkpoint`,
   * so this is the fact the client displays rather than a settable field.
   */
  toolCallMode?: 'ptc' | 'native';
  features?: SessionFeatures;
}

export interface SessionTreeChildView {
  sessionId?: string;
  agentName?: string;
  frameworkType?: string;
  title?: string;
  createdAt?: number;
  updatedAt?: number;
  archived?: boolean;
  compressed?: boolean;
  status?: SessionStatusInfoView;
  sessionKind?: SessionKind;
}

export interface QueuedMessageItemView {
  itemId: string;
  sessionId: string;
  status: string;
  source?: string;
  content?: string;
  attachments?: AttachmentView[];
  modelInfo?: ModelInfoView;
  createdAt?: number;
  expiresAt?: number;
  startedAt?: number;
  finishedAt?: number;
  failedReason?: string;
  reviewRequest?: ReviewRequest;
}

export interface FileDiffHunkView {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines?: string[];
}

export interface FileDiffInfoPatchView {
  oldFileName: string;
  newFileName: string;
  hunks?: FileDiffHunkView[];
}

export interface FileDiffInfoView {
  file: string;
  additions: number;
  deletions: number;
  status?: string;
  diff?: string;
  patch?: FileDiffInfoPatchView;
  previewState?: string;
  external?: boolean;
}

export interface TurnDiffView {
  fileChanges?: FileDiffInfoView[];
  sourceMessageId?: string;
  changeSetId?: string;
  status?: string;
  revertedAt?: number;
  undoable?: boolean;
  canUndo?: boolean;
  canReapply?: boolean;
}

export interface GetRootSessionInput {
  name: string;
}

export interface GetRootSessionResult {
  session?: SessionInfoView;
}

export interface ReplaceRootSessionInput {
  name: string;
  sessionId: string;
}

export interface ReplaceRootSessionResult {
  ok?: boolean;
}

export interface CreateSessionInput {
  name: string;
  workspaceDir?: string;
  parentSessionId?: string;
  title?: string;
  visibility?: string;
  purpose?: string;
  teamModeOff?: boolean;
  model?: ModelSelectionInput;
  runLocation?: RunLocationInput;
  appMode?: string;
  projectId?: number;
  sessionKind?: SessionKind;
  expectedAgentInstanceId?: string;
}

export interface CreateSessionResult {
  agentName?: string;
  sessionId?: string;
  session?: SessionInfoView;
}

export interface UpdateSessionInput {
  id: string;
  title?: string;
  memoryPolicy?: SessionMemoryPolicyInput;
  projectId?: number;
}

export interface UpdateSessionResult {
  session?: SessionInfoView;
}

export interface GetSessionUsageInput {
  id: string;
  fromMs?: number;
  toMs?: number;
}

export interface GetSessionUsageResult {
  summary?: SessionTokenUsageSummaryView;
  rows?: SessionTokenUsageRowView[];
}

export interface GetPeekContextInput {
  id: string;
}

export interface GetPeekContextResult {
  context?: string;
}

export interface GetSessionDiffInput {
  id: string;
  messageId?: string;
}

export interface GetSessionDiffResult {
  diffs?: FileDiffInfoView[];
  changeSetId?: string;
}

export interface DeleteSessionInput {
  id: string;
}

export interface DeleteSessionResult {
  success?: boolean;
}

export interface ArchiveSessionInput {
  id: string;
  archived?: boolean;
}

export interface ArchiveSessionResult {
  success?: boolean;
}

export interface CompressSessionInput {
  id: string;
  archived?: boolean;
}

export interface CompressSessionResult {
  success?: boolean;
}

export interface ListQueueMessagesInput {
  id: string;
}

export interface ListQueueMessagesResult {
  items?: QueuedMessageItemView[];
  paused?: boolean;
  pendingCount?: number;
}

export interface GetQueueItemInput {
  id: string;
  itemId: string;
}

export interface GetQueueItemResult {
  item?: QueuedMessageItemView;
}

export interface EnqueueMessageInput {
  id: string;
  content?: string;
  model?: ModelSelectionInput;
  attachments?: AttachmentInput[];
  clientRequestId?: string;
  expiresAt?: number;
  reviewRequest?: ReviewRequest;
  clientIntent?: string;
}

export interface EnqueueMessageResult {
  itemId?: string;
  status?: string;
  position?: number;
}

export interface UpdateQueueItemInput {
  id: string;
  itemId: string;
  content?: string;
  model?: ModelSelectionInput;
  attachments?: AttachmentInput[];
  expiresAt?: number;
}

export interface UpdateQueueItemResult {
  item?: QueuedMessageItemView;
}

export interface ReorderQueueInput {
  id: string;
  itemIds: string[];
}

export interface ReorderQueueResult {
  items?: QueuedMessageItemView[];
}

export interface DeleteQueueItemInput {
  id: string;
  itemId: string;
}

export interface DeleteQueueItemResult {
  item?: QueuedMessageItemView;
}

export interface GetTurnDiffInput {
  id: string;
  assistantMessageId?: string;
}

export interface GetTurnDiffResult {
  fileChanges?: FileDiffInfoView[];
  sourceMessageId?: string;
  changeSetId?: string;
  status?: string;
  revertedAt?: number;
  undoable?: boolean;
  canUndo?: boolean;
  canReapply?: boolean;
}

export interface RequestCompactionInput {
  name: string;
  id: string;
  reason?: string;
  customInstructions?: string;
}

export interface RequestCompactionResult {
  success: boolean;
  sessionId?: string;
  compactionId?: string;
  messagesBefore?: number;
  messagesAfter?: number;
  tokensBefore?: number;
  tokensAfter?: number;
  error?: string;
  code?: string;
}

export interface RevertTurnDiffInput {
  id: string;
  changeSetId?: string;
  assistantMessageId?: string;
}

export interface RevertTurnDiffResult {
  success?: boolean;
  error?: string;
  turnDiff?: TurnDiffView;
}

export interface ReapplyTurnDiffInput {
  id: string;
  changeSetId?: string;
  assistantMessageId?: string;
  turnId?: string;
}

export interface ReapplyTurnDiffResult {
  success: boolean;
  error?: string;
  fileChanges?: FileDiffInfoView[];
  sourceMessageId?: string;
  changeSetId?: string;
  status?: string;
  revertedAt?: number;
  undoable?: boolean;
  canUndo?: boolean;
  canReapply?: boolean;
}

export interface ListSessionFilesInput {
  id: string;
  limit?: number;
  cursor?: string;
}

export interface ListSessionFilesResult {
  nodes?: DriveNode[];
  nextCursor?: string;
  hasMore?: boolean;
}

export interface DriveNode {
  nodeId?: string;
  nodeType?: DriveNodeType;
  parentId?: string;
  name?: string;
  fileExt?: string;
  category?: string;
  mimeType?: string;
  sizeBytes?: number;
  cdnUrl?: string;
  source?: DriveNodeSource;
  sessionId?: string;
  childCount?: number;
  createdAt?: number;
  updatedAt?: number;
  isFavorited?: boolean;
  frontPageScreenshot?: string;
  path?: string;
}

export interface ConnectorActionState {
  canConnect?: boolean;
  canDisconnect?: boolean;
  connectButtonText?: string;
  disabledReason?: string;
}

export interface ConnectorConnectionView {
  status?: string;
  connectedAtMs?: number;
  expiresAtMs?: number;
  lastUsedAtMs?: number;
  statusReason?: string;
}

/**
 * One Connector application as the management surface reads it.
 *
 * Wider than {@link PluginAppInfo} (the decoration an App row joins by
 * `provider`): the detail adds the sign-in method and, for a credential
 * provider, the fields its form is built from. Absent fields stay absent —
 * "not stated by the read" is not the same as "false".
 */
export interface ConnectorAppInfo {
  provider: string;
  displayName?: string;
  logoUrl?: string;
  darkLogoUrl?: string;
  description?: string;
  /** `connected` | `needs_reconnect` | `error` | any provider-owned state. */
  status?: string;
  statusReason?: string;
  connection?: ConnectorConnectionView;
  actions?: ConnectorActionState;
  /** `oauth_mcp` | `platform_managed` | `credential_mcp`. */
  authType?: string;
  credentialFields?: readonly ConnectorCredentialField[];
  permissions?: readonly string[];
}

export interface ConnectorCredentialField {
  name: string;
  label?: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
}

/** One credential field value a person submits to connect a credential provider. */
export interface ConnectorCredentialEntry {
  name: string;
  value: string;
}

/**
 * Starting a connection. The server builds the OAuth completion `return_url`
 * from its own console base; the browser only names the context the completion
 * page records (`origin`, plugin identity when opened from a plugin detail).
 */
export interface ConnectorConnectRequest {
  provider: string;
  origin: 'management' | 'plugin';
  appDisplayName: string;
  pluginName?: string;
  pluginDisplayName?: string;
  clientRequestId: string;
}

/**
 * The connect answer, keyed by what the cloud's answer says the caller must do
 * next: fill credential fields, open `authorizationUrl` and poll, or accept a
 * platform-managed status directly.
 */
export interface ConnectorConnectOutcome {
  kind: 'credential_required' | 'oauth' | 'platform_managed' | 'credential';
  connector?: ConnectorAppInfo;
  authorizationUrl?: string;
  status?: string;
  /** A provider-owned reason beside a generic status (waiting steps stay visible). */
  statusReason?: string;
  /** Desktop's callback spelling of a provider-owned waiting reason. */
  errorReason?: string;
  connection?: ConnectorConnectionView;
  actions?: ConnectorActionState;
}

/** The disconnect answer; `revoked` is the GitHub provider's grant revocation verdict. */
export interface ConnectorDisconnectOutcome {
  status: string;
  revoked?: boolean;
  connection?: ConnectorConnectionView;
  actions?: ConnectorActionState;
}

/** The status read: a connection state, without the surrounding app detail. */
export interface ConnectorAppStatus {
  status: string;
  connection?: ConnectorConnectionView;
  actions?: ConnectorActionState;
  statusReason?: string;
}

/** One tool a provider exposes, as the read-only detail lists it. */
export interface ConnectorToolInfo {
  name: string;
  displayName?: string;
  description?: string;
  inputSchemaJson?: string;
}

export interface ReviewRequest {
  scope: string;
}

export interface PluginPackageVersion {
  name: string;
  version: string;
  archiveSha256: string;
  contentDigest: string;
}

export interface PluginCapabilitySummary {
  appCount: number;
  mcpServerCount: number;
  skillCount: number;
  hookCount?: number;
  agentCount?: number;
}

export interface PluginMarketplaceTag {
  key: string;
  displayName: string;
}

export interface PluginAppInfo {
  provider: string;
  displayName?: string;
  logoUrl?: string;
  status?: string;
  connection?: ConnectorConnectionView;
  actions?: ConnectorActionState;
  darkLogoUrl?: string;
}

export interface PluginMcpServerInfo {
  name: string;
  transport: string;
  description?: string;
  configJson: string;
}

export interface PluginSkillInfo {
  name: string;
  displayName?: string;
  description?: string;
  content: string;
}

/** Inline media a showcase case carries: a video, or the images a page of it shows. */
export interface PluginShowcaseMedia {
  type: string;
  url: string;
  posterUrl?: string;
  alt?: string;
  pageUrls?: string[];
  fileUrl?: string;
  fileName?: string;
}

/** A reference image or file the case hands the conversation with the prompt. */
export interface PluginShowcaseReference {
  url: string;
  fileName?: string;
  mimeType?: string;
  sizeBytes?: number;
}

/** One showcase case: the prompt a card offers, and the media that presents it. */
export interface PluginShowcase {
  id: string;
  text: string;
  query: string;
  media?: PluginShowcaseMedia;
  referenceImages?: PluginShowcaseReference[];
  referenceFiles?: PluginShowcaseReference[];
}

export interface PluginShowcaseConfig {
  items: PluginShowcase[];
}

/** A subagent the plugin ships, shown in the detail's Subagents section. */
export interface PluginAgentInfo {
  name: string;
  description?: string;
  content: string;
}

/**
 * The action a package asks the client to offer after installation.
 *
 * `type` decides what the button does — open a URL, or open a settings page —
 * and the client offers it only when the plugin is installed and enabled, so a
 * catalogue description cannot become a call to action on its own.
 */
export interface PluginPostInstallAction {
  type: string;
  label: string;
  url?: string;
  browser?: string;
  settingsPage?: string;
}

export interface PluginMarketplaceSummary {
  name: string;
  tags?: PluginMarketplaceTag[];
  version?: string;
  displayName?: string;
  description?: string;
  author?: string;
  iconUrl?: string;
  capabilities: PluginCapabilitySummary;
  installExists: boolean;
  enabled: boolean;
  category?: MarketplaceCategory;
  darkIconUrl?: string;
  installationPolicy?: PluginInstallationPolicy;
  marketplace?: string;
  nameOwner?: string;
  unavailableReason?: string;
  /** The cloud's comparison of this install's version with the catalogue's. */
  updateAvailable?: boolean;
  /** Absent when the local package cannot be compared with an installed digest. */
  hasLocalChanges?: boolean;
}

export interface PluginMarketplaceDetail {
  summary: PluginMarketplaceSummary;
  apps: PluginAppInfo[];
  mcpServers: PluginMcpServerInfo[];
  skills: PluginSkillInfo[];
  exampleQueries?: string[];
  showcaseConfig?: PluginShowcaseConfig;
  agents?: PluginAgentInfo[];
  dependencies?: string[];
  postInstall?: PluginPostInstallAction;
  /**
   * Present when the plugin ships a Mini App.
   *
   * The detail renders the Host's permission switches only for a package that
   * has one, and the switches are keyed by this id rather than by the plugin name
   * so a rename cannot point them at another package.
   */
  miniapp?: { pluginId: string };
  /** Manifest declarations on an uninstalled package, not effective grants. */
  previewMiniappPermissions?: string[];
  /** Package fields or capabilities the local reader could not accept. */
  diagnostics?: Array<{ code: string; capability?: string }>;
}

export interface GithubPluginSource {
  repositoryUrl: string;
  commitSha: string;
  subPath?: string;
}

export interface PluginImportDiagnostic {
  code: string;
  capability?: string;
  name?: string;
}

export interface PreviewGithubPluginInput {
  url: string;
}

export interface GithubPluginPreview {
  summary: PluginMarketplaceSummary;
  skillCount: number;
  mcpServerCount: number;
  hasStdioMcp: boolean;
}

export interface PreviewGithubPluginResult {
  source: GithubPluginSource;
  plugin: GithubPluginPreview;
  diagnostics: PluginImportDiagnostic[];
  packageSizeBytes: number;
  canImport: boolean;
}

export interface ImportGithubPluginInput {
  source: GithubPluginSource;
}

export interface ImportGithubPluginResult {
  plugin: PluginMarketplaceSummary;
}

export interface PluginCapabilityProvenance {
  pluginName: string;
  pluginVersion?: string;
  source: InstalledPluginSource;
  capabilityType: PluginCapabilityType;
  capabilityName: string;
  iconUrl?: string;
  darkIconUrl?: string;
}

export interface InstalledPluginSummary {
  name: string;
  version?: string;
  displayName?: string;
  description?: string;
  author?: string;
  iconUrl?: string;
  capabilities: PluginCapabilitySummary;
  source: InstalledPluginSource;
  enabled: boolean;
  category?: MarketplaceCategory;
  darkIconUrl?: string;
  installationPolicy?: PluginInstallationPolicy;
  marketplace?: string;
  nameOwner?: string;
  unavailableReason?: string;
  updateAvailable?: boolean;
  hasLocalChanges?: boolean;
}

export interface ListMarketplacePluginsInput {
  cursor?: string;
  limit?: number;
  keyword?: string;
  category?: MarketplaceCategory;
  skillCursor?: string;
  skillLimit?: number;
  source?: InstalledPluginSource;
  marketplace?: string;
  skillSourceType?: SkillSourceType;
  skillSortType?: SkillSortType;
}

export interface ListMarketplacePluginsResult {
  plugins: PluginMarketplaceSummary[];
  tagDefinitions?: PluginMarketplaceTag[];
  nextCursor?: string;
  hasMore?: boolean;
  marketplaceSkills?: SkillHubItem[];
  skillNextCursor?: string;
  skillHasMore?: boolean;
  pluginTotal?: number;
  cursorResetRequired?: boolean;
}

export interface GetMarketplacePluginInput {
  pluginName: string;
  source?: InstalledPluginSource;
  /**
   * The marketplace the entry comes from, for a third-party source.
   *
   * The official catalogue reads without one; a user marketplace resolves the
   * name against the source the client names, so omitting it for such an entry
   * would look the plugin up in the wrong catalogue.
   */
  marketplace?: string;
}

export interface GetMarketplacePluginResult {
  plugin?: PluginMarketplaceDetail;
}

export interface ListInstalledPluginsInput {
  cursor?: string;
  limit?: number;
  keyword?: string;
}

export interface ListInstalledPluginsResult {
  plugins: InstalledPluginSummary[];
  nextCursor?: string;
  hasMore: boolean;
}

export interface EnabledPluginSummary {
  name: string;
  displayName?: string;
  iconUrl?: string;
  darkIconUrl?: string;
}

export interface ListEnabledPluginsInput {}

export interface ListEnabledPluginsResult {
  plugins: EnabledPluginSummary[];
}

export interface MutatePluginInput {
  pluginName: string;
  source?: InstalledPluginSource;
  marketplace?: string;
}

/**
 * A Connector side effect left unfinished after an official Plugin uninstall.
 *
 * Desktop's `uninstall_app_disconnect_failed` and
 * `uninstall_github_revocation_incomplete` warnings: the Plugin is gone, but
 * cleanup that may depend on the registry's uninstall contract is not proven.
 */
export type PluginUninstallWarning =
  | "uninstall_app_disconnect_failed"
  | "uninstall_github_revocation_incomplete";

export interface MutatePluginResult {
  source: InstalledPluginSource;
  installExists: boolean;
  enabled: boolean;
  package?: PluginPackageVersion;
  installationPolicy?: PluginInstallationPolicy;
  /** Present only when uninstall completed but a linked Connector side effect did not. */
  uninstallWarning?: PluginUninstallWarning;
}

export interface CreatorInfo {
  userId?: string;
  userName?: string;
  avatarUrl?: string;
}

export interface SkillInfo {
  name: string;
  displayName?: string;
  description?: string;
  displayDescription?: string;
  scope?: SkillScope;
  sourceType?: SkillSourceType;
  agentName?: string;
  url?: string;
  id?: number;
  createdAt?: number;
  updatedAt?: number;
  creatorInfo?: CreatorInfo;
  locationUri?: string;
  displayNames?: Record<string, string>;
  descriptions?: Record<string, string>;
  sourceKind?: string;
  enabled?: boolean;
  publisherSourceType?: SkillSourceType;
}

export interface SkillHubItem {
  id: number;
  name: string;
  displayName?: string;
  description?: string;
  displayDescription?: string;
  content?: string;
  sourceUrl?: string;
  sourceType?: SkillSourceType;
  creatorInfo?: CreatorInfo;
  useCount?: number;
  added?: boolean;
  createdAt?: number;
  updatedAt?: number;
  category?: MarketplaceCategory;
}

export interface SkillFileInfo {
  name: string;
  path: string;
  isDir?: boolean;
}

/**
 * A skill detail read, identified the way every other skill read is.
 *
 * `locationUri` disambiguates two skills of the same name in different roots;
 * `agentName` chooses whose private root to look in, and an unknown name answers
 * from the workspace's own skills rather than failing.
 */
export interface GetSkillInput {
  skillName: string;
  agentName?: string;
  locationUri?: string;
  /** Read the `SKILL.md` body too; a list-shaped read omits it. */
  includeBody?: boolean;
}

export interface GetSkillResult {
  skill?: SkillInfo;
  content?: string;
}

export interface ListSkillFilesInput {
  skillName: string;
  agentName?: string;
  locationUri?: string;
}

export interface ListSkillFilesResult {
  files?: SkillFileInfo[];
}

export interface ReadSkillFileInput {
  skillName: string;
  path: string;
  agentName?: string;
  locationUri?: string;
}

export interface ReadSkillFileResult {
  /** Absent when the path is outside the skill's root, a directory, or unreadable. */
  content?: string;
}

export interface ListRuntimeSkillsInput {
  agentName?: string;
  sessionId?: string;
  workspaceDir?: string;
  includePluginSkills?: boolean;
}

export interface ListRuntimeSkillsResult {
  skills?: SkillInfo[];
  refreshedAt?: number;
}

export interface AgentDetail {
  name?: string;
  displayName?: string;
  agentRole?: string;
  rootSessionId?: string;
  agentConfigDir?: string;
  createdAt?: number;
  updatedAt?: number;
  defaultWorkspaceDir?: string;
  userDefaultWorkspaceDir?: string;
  creationSource?: AgentCreationSource;
  avatar?: string;
  description?: string;
  persona?: string;
  systemPrompt?: string;
  model?: string;
}

export interface ListAgentsInput {
  limit?: number;
  offset?: number;
  search?: string;
  include?: string;
  excludePrimary?: boolean;
}

export interface ListAgentsResult {
  agents?: AgentDetail[];
}

export interface CreateAgentInput {
  name?: string;
  displayName?: string;
  persona?: string;
  systemPrompt?: string;
  description?: string;
  avatar?: string;
  defaultWorkspaceDir?: string;
  avatarObjectKey?: string;
  definitionOnly?: boolean;
  initialDefinition?: AgentConfiguredDefinition;
}

export interface CreateAgentResult {
  name?: string;
  rootSessionId?: string;
}

export interface GetAgentInput {
  name: string;
  include?: string;
}

export interface GetAgentResult {
  agent?: AgentDetail;
}

export interface UpdateAgentInput {
  name: string;
  displayName?: string;
  persona?: string;
  systemPrompt?: string;
  description?: string;
  avatar?: string;
  avatarObjectKey?: string;
}

export interface UpdateAgentResult {
  success?: boolean;
  agent?: AgentDetail;
}

export interface DeleteAgentInput {
  name: string;
}

export interface DeleteAgentResult {
  success?: boolean;
}

export interface AgentConfiguredMavisFields {
  displayName?: string;
  avatar?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  defaultWorkspaceDir?: string;
  extensionSkills?: string[];
}

export interface AgentConfiguredDefinition {
  name: string;
  description: string;
  model?: string;
  effort?: string;
  tools?: string[];
  disallowedTools?: string[];
  mcpServers?: string[];
  skills?: string[];
  mavis?: AgentConfiguredMavisFields;
  systemPrompt: string;
}

export interface CronSessionConfig {
  mode?: string;
  sessionId?: string;
  keepSessions?: number;
}

export interface ActiveHours {
  start?: string;
  end?: string;
}

export interface CronTask {
  cronId?: string;
  cronName?: string;
  agentName?: string;
  schedule?: string;
  timezone?: string;
  enabled?: boolean;
  prompt?: string;
  session?: CronSessionConfig;
  activeHours?: ActiveHours;
  status?: string;
  lastRun?: number;
  lastResult?: string;
  lastError?: string;
  nextRun?: number;
  projectId?: number;
  model?: ModelSelectionInput;
  scheduleKind?: ScheduleKind;
  runAt?: number;
  runCount?: number;
}

export interface CreateCronInput {
  name: string;
  cronName: string;
  schedule?: string;
  prompt?: string;
  timezone?: string;
  activeHours?: ActiveHours;
  session?: CronSessionConfig;
  enabled?: boolean;
  projectId?: number;
  model?: ModelSelectionInput;
  scheduleKind?: ScheduleKind;
  runAt?: number;
  runCount?: number;
}

export interface UpdateCronInput {
  cronId: string;
  enabled?: boolean;
  schedule?: string;
  timezone?: string;
  activeHours?: ActiveHours;
  prompt?: string;
  session?: CronSessionConfig;
  projectId?: number;
  model?: ModelSelectionInput;
  scheduleKind?: ScheduleKind;
  runAt?: number;
  runCount?: number;
}

export interface CronDeliveryRequest {
  cronId: string;
  runId: string;
  sessionId: string;
  text: string;
}

export interface CronDeliveryResult {
  delivered: boolean;
  errorCode?: string;
  error?: string;
}

export interface GoalVerificationSummary {
  backend?: string;
  verdict?: string;
  reason?: string;
  missing?: string[];
  notMetStreak?: number;
  at?: number;
}

export interface GoalExecutionState {
  waitReason?: string;
  waitSince?: number;
}

export interface GoalState {
  goalId?: string;
  sessionId?: string;
  objective?: string;
  status?: string;
  createdAt?: number;
  updatedAt?: number;
  tokensUsed?: number;
  timeUsedSeconds?: number;
  tokenBudget?: number;
  hasKickoffAttachments?: boolean;
  turnsUsed?: number;
  statusReason?: string;
  lastVerification?: GoalVerificationSummary;
  execution?: GoalExecutionState;
  objectiveResources?: AttachmentInput[];
}

export interface CreateGoalInput {
  sessionId: string;
  objective?: string;
  tokenBudget?: number;
  attachments?: AttachmentInput[];
  objectiveResources?: AttachmentInput[];
}

export interface PatchGoalInput {
  sessionId: string;
  status?: string;
  objective?: string;
  tokenBudget?: number;
  objectiveResources?: AttachmentInput[];
  expectedGoalId?: string;
  expectedUpdatedAt?: number;
}

export interface PendingPermissionItem {
  requestId?: string;
  toolName?: string;
  ruleContents?: string[];
  toolInput?: string;
  toolDescription?: string;
  reason?: string;
  sessionId?: string;
  agentName?: string;
  allowAlwaysSupported?: boolean;
  createdAt?: number;
}

export interface ReplyPermissionInput {
  name: string;
  requestId: string;
  reply: PermissionReply;
  message?: string;
}

export interface ReplyPermissionResult {
  success?: boolean;
}

export interface ListPendingPermissionsInput {}

export interface ListPendingPermissionsResult {
  requests?: PendingPermissionItem[];
}

export interface QuestionnaireImage {
  src: string;
  alt?: string;
  caption?: string;
  width?: number;
  height?: number;
}

export interface QuestionnaireOption {
  id: string;
  label: string;
  description?: string;
  image?: QuestionnaireImage;
  recommended?: boolean;
}

export interface QuestionnaireStep {
  id: string;
  header?: string;
  question: string;
  description?: string;
  image?: QuestionnaireImage;
  selectionMode: QuestionnaireSelectionMode;
  options?: QuestionnaireOption[];
  allowOther: boolean;
  otherPlaceholder: string;
  required: boolean;
}

export interface QuestionnaireToolCall {
  messageId: string;
  callId: string;
}

export interface QuestionnaireRequester {
  sessionId: string;
  runId?: string;
  toolCallId?: string;
  agentName?: string;
}

export interface QuestionnairePresentation {
  replaceComposer: boolean;
  showProgress: boolean;
  allowBackNavigation: boolean;
}

export interface QuestionnairePlanReviewView {
  markdown: string;
  path: string;
}

export interface QuestionnaireModePayload {
  featureKey?: string;
  planReview?: QuestionnairePlanReviewView;
}

export interface QuestionnaireRequestView {
  schemaVersion: number;
  id: string;
  title?: string;
  tool?: QuestionnaireToolCall;
  requester?: QuestionnaireRequester;
  presentation: QuestionnairePresentation;
  steps: QuestionnaireStep[];
  expiresAt?: number;
  status?: QuestionnaireStatus;
  createdAt?: number;
  mode?: string;
  modePayload?: QuestionnaireModePayload;
  purpose?: QuestionnairePurpose;
}

export interface QuestionnaireReplyAnswer {
  stepId: string;
  selectedOptionIds?: string[];
  selectedOther?: boolean;
  otherText?: string;
  skipped?: boolean;
}

export interface ReplyQuestionnaireInput {
  name: string;
  requestId: string;
  schemaVersion: number;
  answers: QuestionnaireReplyAnswer[];
  submittedAt?: number;
}

export interface ReplyQuestionnaireResult {
  ok: boolean;
  requestId: string;
  sessionId: string;
  agentName?: string;
  answeredAt: number;
}

export interface DismissQuestionnaireInput {
  name: string;
  requestId: string;
}

export interface DismissQuestionnaireResult {
  ok: boolean;
  requestId: string;
  sessionId: string;
  agentName?: string;
  dismissedAt: number;
}

export interface GetPendingQuestionnaireInput {
  name: string;
  sessionId: string;
}

export interface GetPendingQuestionnaireResult {
  request?: QuestionnaireRequestView;
}

export interface GetLatestPlanReviewInput {
  name: string;
  sessionId: string;
}

export interface GetQuestionnaireResult {
  request?: QuestionnaireRequestView;
  status?: QuestionnaireStatus;
  sessionId?: string;
  agentName?: string;
  createdAt?: number;
  answeredAt?: number;
  dismissedAt?: number;
}

export interface LocalMcpOAuthConfig {
  clientId?: string;
  scopes?: string[];
  callbackPort?: number;
  callbackHost?: string;
  authServerMetadataUrl?: string;
  clientSecretConfigured?: boolean;
}

export interface LocalMcpServerSummary {
  name: string;
  enabled: boolean;
  transport?: string;
  description?: string;
  configJson: string;
  endpoint?: string;
  authState?: string;
}

export interface ListLocalMcpServersInput {
  keyword?: string;
}

export interface ListLocalMcpServersResult {
  servers: LocalMcpServerSummary[];
}

export type McpAuthTarget =
  | { kind: "user"; serverName: string }
  | {
      kind: "project";
      serverName: string;
      sessionId: string;
      workspaceRoot: string;
    }
  | {
      kind: "plugin";
      serverName: string;
      pluginName: string;
      pluginMarketplace: string;
      pluginSource: string;
    };

export interface McpAuthStateView {
  target: McpAuthTarget;
  authState:
    | "unknown"
    | "not_required"
    | "static"
    | "needs_auth"
    | "authorizing"
    | "authorized"
    | "needs_reauth"
    | "failed";
  reason?: string;
  missingScopes?: string[];
  expiresAt?: number;
  serverOrigin?: string;
  issuer?: string;
  attemptId?: string;
  lastAttemptId?: string;
  lastAttemptOutcome?: "authorized" | "failed" | "cancelled" | "expired";
  lastAttemptErrorCode?: string;
}

export interface ListMcpAuthStatesInput {
  sessionId?: string;
  workspaceRoot?: string;
}

export interface ListMcpAuthStatesResult {
  states: McpAuthStateView[];
}

export interface StartMcpAuthInput {
  target: McpAuthTarget;
  force?: boolean;
}

export type StartMcpAuthResult =
  | {
      status: "pending";
      attemptId: string;
      authUrl: string;
      requiresConfirmation: boolean;
      confirmation?: {
        sourceLabel: string;
        serverOrigin: string;
        issuer: string;
        clientId: string;
        authorizationHost?: string;
      };
    }
  | { status: "already_authorized" }
  | { status: "unsupported"; errorCode: string }
  | { status: "failed"; errorCode: string };

export interface CompleteMcpAuthInput {
  attemptId: string;
  callbackUrl: string;
}

export interface CompleteMcpAuthResult {
  state: McpAuthStateView;
  errorCode?: string;
}

export interface CancelMcpAuthInput {
  attemptId: string;
}

export interface CancelMcpAuthResult {
  cancelled: boolean;
}

export interface SessionActivityItem {
  kind: SessionActivityKind;
  sessionId: string;
  refId?: string;
  status?: string;
  detail?: string;
  atMs?: number;
}

export interface GetSessionActivityInput {
  id: string;
}

export interface GetSessionActivityResult {
  state: SessionActivityState;
  items?: SessionActivityItem[];
  sessionCount?: number;
  truncated?: boolean;
  checkedAtMs?: number;
}

export interface SelectAdvisorModelInput {
  enabled: boolean;
  providerId?: string;
  modelId?: string;
  sessionId?: string;
  thinking?: ModelThinkingInput;
  contextLimit?: number;
}

export interface SelectAdvisorModelResult {
  advisor?: SessionAdvisorView;
}

export interface ApiKeyRest {
  reason: string;
  status?: number;
  until: number;
}

export interface ApiKeyProbe {
  ok: boolean;
  status?: number;
  error?: string;
  ms?: number;
  modelId?: string;
  at: number;
}

export interface ApiKeyInfo {
  id: string;
  name?: string;
  masked: string;
  enabled: boolean;
  rest?: ApiKeyRest;
  lastProbe?: ApiKeyProbe;
}

export interface ApiKeyDraft {
  id?: string;
  name?: string;
  key?: string;
  enabled: boolean;
}
