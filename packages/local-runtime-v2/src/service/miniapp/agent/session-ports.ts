import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';

import type { GlobalEvent } from '@mavis/shared/global-events';
import type {
  AskQuestionnaireReplyAnswer,
  AskQuestionnaireRequest,
} from '@mavis/shared/questionnaire';

import type {
  DisplayMessageRecord,
  InternalSessionCreateInput,
  ResumeSessionInput,
  SessionFrame,
  SessionRecord,
} from '../../session-system/index.js';
import {
  isManagedProviderRoute,
  modelSourcesEqual,
  ModelRouteError,
  type LocalConversationRuntimeConfig,
  type ModelProviderModelEntry,
  type ModelRouteCoordinator,
  type ModelSource,
} from '../../model-system/index.js';
import type { AbortTurnResult, TurnService } from '../../turn-system/index.js';
import {
  MINIAPP_AGENT_NAME,
  MINIAPP_AGENT_PURPOSE_PREFIX,
  MiniAppAgentError,
  type MiniAppAgentBusyReason,
  type MiniAppAgentErrorCode,
  type MiniAppAgentModelSelection,
  type MiniAppAgentObserveEvent,
  type MiniAppAgentPermissionDecision,
  type MiniAppAgentRunEvent,
  type MiniAppAgentRunResult,
  type MiniAppAgentSessionContext,
  type MiniAppAgentSessions,
  type MiniAppAgentSessionPorts,
  type MiniAppPermissionAsk,
} from './contracts.js';
import { modelSelectionFromRecord, sessionModelFields } from './model-selection.js';
import {
  createAgentTurnSession,
  resolveAgentTurnModel,
  resolveDefaultAgentTurnModel,
} from '../../agent-turn/session-turn.js';
import type { AgentTurnSessionOptions } from '../../agent-turn/contracts.js';
import { createFrameProjector } from './session-ports-projection.js';

/** Session fields the Mini App Agent reads: user session listing/reading and turn observation. */
type MiniAppUserSessionRecord = Pick<
  SessionRecord,
  | 'sessionId'
  | 'purpose'
  | 'sessionType'
  | 'sessionKind'
  | 'visibility'
  | 'archived'
  | 'status'
  | 'errorMessage'
  | 'title'
  | 'createdAtMs'
  | 'updatedAtMs'
  | 'agentName'
  | 'parentSessionId'
  | 'originCronId'
  | 'workspaceDir'
  | 'isDefaultWorkspace'
  | 'effectiveModel'
  | 'effectiveModelVariant'
  | 'effectiveModelThinking'
  | 'modelSource'
>;

export interface MiniAppAgentSessionPortsOptions {
  readonly records: {
    createInternalSession(input: InternalSessionCreateInput): Promise<SessionRecord>;
  };
  /** Writes through the lifecycle owner, so a model change reaches open views as `model-updated`. */
  readonly lifecycle: {
    mutateSession(sessionId: string, fields: SessionModelSwitchFields): Promise<unknown>;
  };
  readonly repository: {
    get(sessionId: string): Promise<MiniAppUserSessionRecord | undefined>;
    /**
     * Desktop's session-list query (`listObservableSessions`): no sessionType or
     * default-workspace filter, so root/branch sessions in any workspace are listed.
     */
    listPage(input: {
      readonly archived: boolean;
      readonly includeHidden: boolean;
      readonly parentSessionId: null;
      readonly excludeSessionKinds: readonly SessionRecord['sessionKind'][];
      readonly originCronId: null;
      readonly excludePurposePrefix: string;
      readonly limit: number;
    }): Promise<{ readonly sessions: readonly MiniAppUserSessionRecord[] }>;
  };
  readonly turns: Pick<TurnService, 'steer' | 'abort'>;
  readonly stream: {
    resume(input: ResumeSessionInput): AsyncIterableIterator<SessionFrame>;
  };
  readonly messages: {
    listTurn(sessionId: string, turnId: string): Promise<readonly DisplayMessageRecord[]>;
    listRecent(sessionId: string, options: { readonly limit: number; readonly role?: string }): Promise<readonly DisplayMessageRecord[]>;
  };
  /** Settling a questionnaire also starts its continuation turn. */
  readonly questionnaires: {
    getPending(input: {
      agentName: string;
      sessionId: string;
    }): Promise<AskQuestionnaireRequest | undefined>;
    reply(input: {
      agentName: string;
      requestId: string;
      answers: AskQuestionnaireReplyAnswer[];
      submittedAt: number;
    }): Promise<QuestionnaireReplyResult>;
  };
  readonly permissions: {
    listPending(): Promise<readonly { readonly requestId: string; readonly sessionId: string }[]>;
    reply(input: {
      requestIds: readonly string[];
      decision: MiniAppAgentPermissionDecision;
    }): Promise<{ readonly processed: readonly string[] }>;
  };
  readonly eventBus: {
    subscribe(subscriber: { next(event: GlobalEvent): void }): () => void;
  };
  readonly logger: {
    warn(fields: Record<string, unknown>, message: string): void;
  };
  /** The runtime's current model configuration; read per call so default changes apply. */
  readonly modelConfig: () => LocalConversationRuntimeConfig;
  /** Trusted account routing; Mini App input never supplies an accountRef itself. */
  readonly modelRouting?: ModelRouteCoordinator;
  readonly models: { list(): Promise<readonly ModelProviderModelEntry[]> };
  /** `AgentApplication.list`, declared structurally to keep the agent module out of this seam. */
  readonly agents: {
    list(options: {
      readonly includeAliases: boolean;
    }): Promise<readonly { readonly canonicalViewName: string; readonly displayName?: string }[]>;
  };
  readonly nowMs: () => number;
}

/**
 * What a model switch writes: the selection, and the limits of the model it replaces cleared
 * (as the composer does), so they are not read as the new model's.
 */
type SessionModelSwitchFields = ReturnType<typeof sessionModelFields> & {
  readonly effectiveModelContextWindow?: null;
  readonly effectiveModelMaxOutputTokens?: null;
  readonly modelSource?: ModelSource;
};

/** `injected: false` means the answer was saved but no continuation turn was started. */
interface QuestionnaireReplyResult {
  readonly ok: true;
  readonly injected?: boolean;
}

/** Upper bound on delegated-session hops walked to find a Mini App root. */
const MAX_MINIAPP_ROOT_HOPS = 16;

/** Kinds the user's own session list leaves out (Desktop's UNLISTED_SESSION_KINDS). */
const UNLISTED_USER_SESSION_KINDS: readonly SessionRecord['sessionKind'][] = ['peek', 'cron'];

/** Most recently updated user sessions the Mini App API lists (Desktop limit). */
const MINIAPP_USER_SESSION_LIST_LIMIT = 50;

/**
 * Why a session is not one of the user's own conversations, in the Desktop
 * `unlistedReason` order. Mini App sessions are hidden records tagged with the
 * purpose prefix; there is no structured origin field on this build's records.
 */
function unlistedReason(
  record: Pick<
    MiniAppUserSessionRecord,
    'visibility' | 'parentSessionId' | 'purpose' | 'sessionKind' | 'originCronId' | 'archived'
  >,
): string | undefined {
  if (record.visibility === 'hidden') return 'hidden';
  if (record.parentSessionId) return 'child';
  if (pluginIdFromPurpose(record.purpose)) return 'miniapp-origin';
  if (UNLISTED_USER_SESSION_KINDS.includes(record.sessionKind)) return 'session-kind';
  if (record.originCronId) return 'cron-origin';
  if (record.archived) return 'archived';
  return undefined;
}

function isListedUserSession(
  record: Pick<
    MiniAppUserSessionRecord,
    'visibility' | 'parentSessionId' | 'purpose' | 'sessionKind' | 'originCronId' | 'archived'
  >,
): boolean {
  return unlistedReason(record) === undefined;
}

/** Binds the Mini App Agent gateway to SessionSystem records/stream and TurnSystem steering. */
export function createMiniAppAgentSessionPorts(
  options: MiniAppAgentSessionPortsOptions,
): MiniAppAgentSessionPorts {
  const turnSession = createAgentTurnSession(miniAppTurnSessionOptions(options));
  return {
    async createSession({
      pluginId,
      agentName,
      workspaceDir,
      createDir,
      model,
      contextWindow,
      modelSource: inheritedSource,
    }) {
      const modelSource = await resolveMiniAppModelSource(options, {
        mode: 'create',
        model,
        ...(inheritedSource === undefined ? {} : { inheritedSource }),
      });
      if (createDir) await mkdir(workspaceDir, { recursive: true });
      const session = await options.records.createInternalSession({
        agentName,
        sessionType: 'branch',
        sessionKind: 'conversation',
        visibility: 'hidden',
        // Ownership is this label: the record has no structured Mini App origin here, and the
        // prefix is what `getOwner` / `resolveMiniAppRoot` read back.
        purpose: `${MINIAPP_AGENT_PURPOSE_PREFIX}${pluginId}`,
        workspaceDir,
        isDefaultWorkspace: false,
        // Shown as the side-panel tab label; the gateway has no plugin display name.
        title: pluginId,
        ...sessionModelFields(model),
        ...(modelSource === undefined ? {} : { modelSource }),
        ...(contextWindow === undefined ? {} : { effectiveModelContextWindow: contextWindow }),
      });
      return { sessionId: session.sessionId };
    },
    listModels: () => listModelOptions(options),
    listAgents: () => listAgentOptions(options),
    listUserSessions: async (): Promise<MiniAppAgentSessions> => {
      const page = await beforeDispatch(options, { stage: 'list-user-sessions', sessionId: 'user-sessions' }, () =>
        options.repository.listPage({
          archived: false,
          includeHidden: false,
          parentSessionId: null,
          excludeSessionKinds: UNLISTED_USER_SESSION_KINDS,
          originCronId: null,
          excludePurposePrefix: MINIAPP_AGENT_PURPOSE_PREFIX,
          limit: MINIAPP_USER_SESSION_LIST_LIMIT,
        }),
      );
      return {
        sessions: page.sessions
          .filter((session) => isListedUserSession(session))
          .map((session) => projectSessionContext(session)),
      };
    },
    readUserSession: async (sessionId) => {
      const session = await beforeDispatch(
        options,
        { stage: 'read-user-session', sessionId },
        () => options.repository.get(sessionId),
      );
      if (!session || !isListedUserSession(session)) return undefined;
      const [latest] = await beforeDispatch(options, { stage: 'read-user-session-message', sessionId }, () =>
        options.messages.listRecent(sessionId, { limit: 1, role: 'assistant' }),
      );
      const lastAssistantText = latest ? assistantMessageText(latest) : undefined;
      return projectSessionContext(session, lastAssistantText);
    },
    readMiniAppSession: async (sessionId) => {
      const session = await beforeDispatch(
        options,
        { stage: 'read-miniapp-session', sessionId },
        () => options.repository.get(sessionId),
      );
      if (!session || !session.purpose?.startsWith(MINIAPP_AGENT_PURPOSE_PREFIX)) return undefined;
      const [latest] = await beforeDispatch(options, { stage: 'read-miniapp-session-message', sessionId }, () =>
        options.messages.listRecent(sessionId, { limit: 1, role: 'assistant' }),
      );
      return projectSessionContext(session, latest ? assistantMessageText(latest) : undefined);
    },
    defaultSessionModel: () => resolveDefaultSessionModel(options),
    resolveModel: async (requested) =>
      requested
        ? resolveRequestedModel(options, requested)
        : (await resolveDefaultSessionModel(options)).selection,
    readSessionModel: (sessionId) => readSessionModel(options, sessionId),
    setSessionModel: (sessionId, model) =>
      beforeDispatch(options, { stage: 'set-session-model', sessionId }, async () => {
        const record = await options.repository.get(sessionId);
        const modelSource = await resolveMiniAppModelSource(options, {
          mode: 'switch',
          model,
          ...(record === undefined ? {} : { existing: { modelSource: record.modelSource } }),
        });
        await options.lifecycle.mutateSession(sessionId, {
          ...sessionModelFields(model),
          ...(modelSource === undefined ? {} : { modelSource }),
          effectiveModelContextWindow: null,
          effectiveModelMaxOutputTokens: null,
        });
      }),
    async getOwner(sessionId) {
      return pluginIdFromPurpose((await options.repository.get(sessionId))?.purpose);
    },
    resolveMiniAppRoot: (sessionId) => resolveMiniAppRoot(options, sessionId),
    resolveHostSession: (sessionId) =>
      beforeDispatch(options, { stage: 'resolve-host-session', sessionId }, async () => {
        const session = await options.repository.get(sessionId);
        if (!session) return undefined;
        const { agentName, workspaceDir, isDefaultWorkspace } = session;
        // Same reading as the session wire projection: only an explicit `true` is the default.
        const model = modelSelectionFromRecord(session);
        return {
          agentName,
          workspaceDir,
          isDefaultWorkspace: isDefaultWorkspace === true,
          model,
          ...(session.modelSource === undefined ? {} : { modelSource: session.modelSource }),
        };
      }),
    runTurn: async (input) => {
      await ensureMiniAppSessionModelSource(options, input.sessionId);
      return turnSession.run(input);
    },
    answerQuestion: async (input) => {
      await ensureMiniAppSessionModelSource(options, input.sessionId);
      return turnSession.answer(input);
    },
    observeSessions: (input) => observeAllSessions(options, input),
    observeSession: (input) => observeOneSession(options, input),
    replyPermission: (input) => replyMiniAppAgentPermission(options, input),
    subscribePermissionAsks: (listener) =>
      options.eventBus.subscribe({
        next(event) {
          if (event.type === 'permission.ask') listener(projectPermissionAsk(event.payload));
        },
      }),
  };
}

/**
 * Resolves the trusted model source written to a Mini App session. Mini App input carries
 * provider/model/variant only, never an accountRef: the source comes from the trusted host chat
 * session, the existing session binding, or the host's default active account policy.
 *
 * - New session: inherit a compatible host-chat source; a managed official model defaults to the
 *   active account pinned to this session at creation; provider-owned models stay provider-owned.
 * - Existing session switch/run: inherit the session's trusted source when compatible; an official
 *   model on a session without a managed binding (or whose session was provider-owned) is rejected
 *   so an untrusted Mini App cannot start spend on an arbitrary account.
 */
async function resolveMiniAppModelSource(
  options: MiniAppAgentSessionPortsOptions,
  input: {
    readonly mode: 'create' | 'switch' | 'run';
    readonly model: MiniAppAgentModelSelection;
    readonly inheritedSource?: ModelSource;
    readonly existing?: { readonly modelSource?: ModelSource };
  },
): Promise<ModelSource | undefined> {
  const routing = options.modelRouting;
  if (!routing) return undefined;
  const config = options.modelConfig();
  const managed = isManagedProviderRoute(config, input.model.providerId);
  const managedHost = routing.hasManagedAccountsHost;
  const providerId = input.model.providerId;
  const modelId = input.model.modelId;

  if (!managed) {
    // Local/provider-owned models never consume an account credential; an inherited
    // official source is cleared instead of being carried or rejected.
    const resolved = await mapMiniAppSourceError(() =>
      routing.resolveSelection({
        providerId,
        modelId,
        modelSource: { kind: 'provider-owned' },
      }),
    );
    return resolved.modelSource;
  }

  if (!managedHost) {
    // Single-account hosts never had per-account sources; keep legacy sessions unchanged, while
    // validating an explicit inherited/existing source through the single-account coordinator.
    const source =
      input.mode === 'create' ? input.inheritedSource : input.existing?.modelSource;
    if (!source) return undefined;
    const resolved = await mapMiniAppSourceError(() =>
      routing.resolveSelection({ providerId, modelId, modelSource: source }),
    );
    return resolved.modelSource;
  }

  if (input.mode === 'create') {
    if (input.inheritedSource) {
      if (input.inheritedSource.kind === 'provider-owned') {
        throw miniAppSourceMismatch(
          'The host chat uses a provider-owned source that cannot be carried to an official model.',
        );
      }
      const resolved = await mapMiniAppSourceError(() =>
        routing.resolveSelection({
          providerId,
          modelId,
          modelSource: input.inheritedSource,
        }),
      );
      return pinManagedSource(resolved, managedHost);
    }
    const resolved = await mapMiniAppSourceError(() =>
      routing.resolveSelection({
        providerId,
        modelId,
        modelSource: { kind: 'follow-active' },
      }),
    );
    return pinManagedSource(resolved, managedHost);
  }

  const existingSource = input.existing?.modelSource;
  if (!existingSource) {
    throw miniAppSourceMismatch(
      'Mini App cannot use an official model without a trusted session account binding; choose the account in the main composer.',
    );
  }
  if (existingSource.kind === 'provider-owned') {
    throw miniAppSourceMismatch(
      'Mini App cannot select an official account for a provider-owned session; choose the account in the main composer.',
    );
  }
  const resolved = await mapMiniAppSourceError(() =>
    routing.resolveSelection({
      providerId,
      modelId,
      modelSource: existingSource,
    }),
  );
  return pinManagedSource(resolved, managedHost);
}

function pinManagedSource(
  resolved: Awaited<ReturnType<ModelRouteCoordinator['resolveSelection']>>,
  managedHost: boolean,
): ModelSource {
  if (
    managedHost &&
    resolved.modelSource.kind === 'follow-active' &&
    resolved.executionRoute.kind === 'managed'
  ) {
    return {
      kind: 'pinned',
      accountRef: resolved.executionRoute.principal.accountRef,
    };
  }
  return resolved.modelSource;
}

function miniAppSourceMismatch(message: string): ModelRouteError {
  return new ModelRouteError({
    status: 409,
    code: 'MODEL_SOURCE_UNAVAILABLE',
    message,
  });
}

async function mapMiniAppSourceError<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ModelRouteError) throw error;
    if (error instanceof Error) throw error;
    throw miniAppSourceMismatch('Mini App model source is unavailable');
  }
}

async function ensureMiniAppSessionModelSource(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
): Promise<void> {
  if (!options.modelRouting) return;
  await beforeDispatch(
    options,
    { stage: 'resolve-session-model-source', sessionId },
    async () => {
      const session = await options.repository.get(sessionId);
      if (!session) return;
      const model =
        modelSelectionFromRecord(session) ??
        (await resolveDefaultSessionModel(options)).selection;
      const modelSource = await resolveMiniAppModelSource(options, {
        mode: 'run',
        model,
        ...(session.modelSource === undefined
          ? {}
          : { existing: { modelSource: session.modelSource } }),
      });
      if (
        modelSource !== undefined &&
        !modelSourcesEqual(session.modelSource, modelSource)
      ) {
        await options.lifecycle.mutateSession(sessionId, { modelSource });
      }
    },
  );
}

/** The Mini App adapter over the neutral turn seam: only its own error type is added. */
function miniAppTurnSessionOptions(
  options: MiniAppAgentSessionPortsOptions,
): AgentTurnSessionOptions {
  return {
    source: 'miniapp',
    repository: options.repository,
    turns: options.turns,
    stream: options.stream,
    messages: options.messages,
    questionnaires: options.questionnaires,
    logger: options.logger,
    modelConfig: options.modelConfig,
    nowMs: options.nowMs,
    createError: (code, message, retryable = false, reason) =>
      new MiniAppAgentError(code as MiniAppAgentErrorCode, message, retryable, reason as MiniAppAgentBusyReason),
    isError: (error) => error instanceof MiniAppAgentError,
  };
}

function projectSessionContext(
  session: Pick<SessionRecord,
    | 'sessionId' | 'status' | 'errorMessage' | 'title' | 'createdAtMs' | 'updatedAtMs'
    | 'agentName' | 'workspaceDir' | 'isDefaultWorkspace' | 'effectiveModel'
    | 'effectiveModelVariant' | 'effectiveModelThinking'
  >,
  lastAssistantText?: string,
): MiniAppAgentSessionContext {
  const model = modelSelectionFromRecord(session);
  return {
    sessionId: session.sessionId,
    agent: session.agentName,
    workspaceDir: session.workspaceDir,
    isDefaultWorkspace: session.isDefaultWorkspace === true,
    createdAtMs: session.createdAtMs,
    updatedAtMs: session.updatedAtMs,
    ...(session.title ? { title: session.title } : {}),
    status:
      session.status === 'started'
        ? 'running'
        : session.status === 'error'
          ? 'error'
          : session.status === 'aborted' || session.status === 'interrupted'
            ? 'aborted'
            : 'idle',
    ...(session.status === 'error' && session.errorMessage
      ? { error: { message: session.errorMessage } }
      : {}),
    ...(model ? { model } : {}),
    ...(lastAssistantText ? { lastAssistantText } : {}),
  };
}

function assistantMessageText(message: DisplayMessageRecord): string | undefined {
  const content = message.msg_content ?? message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  const text = content.flatMap((part) => {
    if (!part || typeof part !== 'object' || Array.isArray(part)) return [];
    const value = (part as Record<string, unknown>).text;
    return typeof value === 'string' ? [value] : [];
  }).join('');
  return text || undefined;
}

type RunTurnInput = Parameters<MiniAppAgentSessionPorts['runTurn']>[0];
type AnswerQuestionInput = Parameters<MiniAppAgentSessionPorts['answerQuestion']>[0];
type RunTurnResult = Omit<MiniAppAgentRunResult, 'sessionId'>;
type PendingQuestion = NonNullable<MiniAppAgentRunResult['pendingQuestion']>;

async function listModelOptions(
  options: MiniAppAgentSessionPortsOptions,
): ReturnType<MiniAppAgentSessionPorts['listModels']> {
  return (await options.models.list())
    .filter((entry) => entry.enabled)
    .map((entry) => ({
      providerId: entry.providerId,
      modelId: entry.modelId,
      displayName: entry.displayName,
      ...(entry.supportedVariants?.length ? { variants: [...entry.supportedVariants] } : {}),
      ...(entry.effortOptions?.length
        ? {
            thinking: {
              efforts: [...entry.effortOptions],
              ...(entry.defaultEffort ? { default: entry.defaultEffort } : {}),
            },
          }
        : {}),
    }));
}

async function listAgentOptions(
  options: MiniAppAgentSessionPortsOptions,
): ReturnType<MiniAppAgentSessionPorts['listAgents']> {
  const byName = new Map<string, { name: string; displayName: string; primary: boolean }>();
  for (const agent of await options.agents.list({ includeAliases: false })) {
    const name = agent.canonicalViewName;
    if (byName.has(name)) continue;
    byName.set(name, {
      name,
      displayName: agent.displayName || name,
      primary: name === MINIAPP_AGENT_NAME,
    });
  }
  return [...byName.values()];
}

/** Same validation as the composer. */
async function resolveRequestedModel(
  options: MiniAppAgentSessionPortsOptions,
  requested: MiniAppAgentModelSelection,
): Promise<MiniAppAgentModelSelection> {
  return (await resolveSelection(options, requested)).selection;
}

/**
 * The runtime default as the turn system would run it with no session model: the global
 * variant, thinking and context window apply (`variant: ''` is thinking off and is kept).
 */
async function resolveDefaultSessionModel(
  options: MiniAppAgentSessionPortsOptions,
): ReturnType<MiniAppAgentSessionPorts['defaultSessionModel']> {
  return resolveDefaultAgentTurnModel(miniAppTurnSessionOptions(options));
}

async function resolveSelection(
  options: MiniAppAgentSessionPortsOptions,
  requested: Parameters<typeof resolveAgentTurnModel>[1],
): Promise<{ readonly selection: MiniAppAgentModelSelection; readonly contextWindow?: number }> {
  return resolveAgentTurnModel(miniAppTurnSessionOptions(options), requested);
}

function readSessionModel(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
): Promise<MiniAppAgentModelSelection | undefined> {
  return beforeDispatch(options, { stage: 'read-session-model', sessionId }, async () => {
    const record = await options.repository.get(sessionId);
    return record ? modelSelectionFromRecord(record) : undefined;
  });
}

/**
 * The model a turn is about to be dispatched with. A record predating the model snapshot has
 * none stored, so the turn runs on the runtime default, which is what it is reported as.
 */
async function modelBeforeDispatch(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
): Promise<MiniAppAgentModelSelection> {
  const recorded = await readSessionModel(options, sessionId);
  return (
    recorded ??
    beforeDispatch(options, { stage: 'resolve-default-model', sessionId }, async () => {
      return (await resolveDefaultSessionModel(options)).selection;
    })
  );
}

/** A failure before anything was dispatched: nothing ran, so the caller may retry. */
async function beforeDispatch<T>(
  options: MiniAppAgentSessionPortsOptions,
  context: { readonly stage: string; readonly sessionId: string; readonly requestId?: string },
  lookup: () => Promise<T>,
): Promise<T> {
  try {
    return await lookup();
  } catch (error) {
    if (error instanceof MiniAppAgentError) throw error;
    options.logger.warn(
      { ...context, ...errorFields(error) },
      'Mini App Agent lookup failed before dispatch',
    );
    throw new MiniAppAgentError('AGENT_UNAVAILABLE', 'Mini App Agent session is unavailable', true);
  }
}

/** Unknown outcome: something may have run or been recorded, so a blind retry is not safe. */
function outcomeUnknown(message: string): MiniAppAgentError {
  return new MiniAppAgentError('AGENT_OUTCOME_UNKNOWN', message);
}

function errorFields(error: unknown): { readonly errorName: string; readonly error: string } {
  return error instanceof Error
    ? { errorName: error.name, error: error.message }
    : { errorName: typeof error, error: String(error) };
}

/** Walks delegated child sessions up to the Mini App session that owns them (bounded, cycle-safe). */
async function resolveMiniAppRoot(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
): ReturnType<MiniAppAgentSessionPorts['resolveMiniAppRoot']> {
  const seen = new Set<string>();
  let current: string | null | undefined = sessionId;
  while (current) {
    if (seen.has(current) || seen.size > MAX_MINIAPP_ROOT_HOPS) {
      options.logger.warn(
        { sessionId, hops: seen.size, cycle: seen.has(current) },
        'Mini App root lookup stopped at the hop limit or a cycle',
      );
      return undefined;
    }
    seen.add(current);
    const record = await options.repository.get(current);
    const pluginId = pluginIdFromPurpose(record?.purpose);
    if (pluginId) return { rootSessionId: current, pluginId };
    current = record?.parentSessionId;
  }
  return undefined;
}

/**
 * The owning plugin of a Mini App session, read from the `purpose` label this module writes.
 *
 * The shipped generation stored a structured `miniAppOrigin` on the session record; this build's
 * record has no such field, and `purpose` is the persisted label it already carries.
 */
function pluginIdFromPurpose(purpose: string | undefined): string | undefined {
  if (!purpose || !purpose.startsWith(MINIAPP_AGENT_PURPOSE_PREFIX)) return undefined;
  const pluginId = purpose.slice(MINIAPP_AGENT_PURPOSE_PREFIX.length);
  return pluginId.length > 0 ? pluginId : undefined;
}

async function replyMiniAppAgentPermission(
  options: MiniAppAgentSessionPortsOptions,
  input: Parameters<MiniAppAgentSessionPorts['replyPermission']>[0],
): Promise<'processed' | 'skipped'> {
  // Nothing is decided until `permissions.reply`; a failed lookup before it may be retried.
  const decidable = await beforeDispatch(
    options,
    { stage: 'reply-lookup', sessionId: input.sessionId, requestId: input.requestId },
    () => isRaisedUnderSameRoot(options, input),
  );
  if (!decidable) return 'skipped';
  const result = await options.permissions.reply({
    requestIds: [input.requestId],
    decision: input.decision,
  });
  return result.processed.includes(input.requestId) ? 'processed' : 'skipped';
}

/** Approval request ids are global; only a request raised under the same root may be decided. */
async function isRaisedUnderSameRoot(
  options: MiniAppAgentSessionPortsOptions,
  input: { readonly sessionId: string; readonly requestId: string },
): Promise<boolean> {
  const root = await resolveMiniAppRoot(options, input.sessionId);
  if (!root) return false;
  const pending = await options.permissions.listPending();
  const request = pending.find((entry) => entry.requestId === input.requestId);
  if (!request) return false;
  // Raised by the named session or the root itself: its root is already known.
  if (request.sessionId === input.sessionId || request.sessionId === root.rootSessionId) {
    return true;
  }
  const owner = await resolveMiniAppRoot(options, request.sessionId);
  return owner?.rootSessionId === root.rootSessionId;
}

function projectPermissionAsk(
  payload: Extract<GlobalEvent, { type: 'permission.ask' }>['payload'],
): MiniAppPermissionAsk {
  return {
    sessionId: payload.sessionId,
    requestId: payload.requestId,
    toolName: payload.toolName,
    reason: payload.reason,
    ...(payload.turnId ? { turnId: payload.turnId } : {}),
    ...(payload.toolInput === undefined ? {} : { toolInput: payload.toolInput }),
  };
}

// ---------------------------------------------------------------------------
// Session observation (Desktop 3.1.24 `session-observe.js` baseline)
// ---------------------------------------------------------------------------

/** Placeholder passed to the neutral projector; omitted from emitted observed events. */
const OBSERVED_MODEL_PLACEHOLDER: MiniAppAgentModelSelection = {
  providerId: 'unknown',
  modelId: 'unknown',
};

/** Runtime error sources are forwarded only when they are short identifiers, never free text. */
const TURN_ERROR_CODE_PATTERN = /^[A-Za-z][\w.-]{0,63}$/;

interface MiniAppObservedTerminal {
  readonly status: 'finished' | 'error' | 'aborted';
  readonly error?: { readonly code: string; readonly message: string };
}

type MiniAppLifecycleEvent = Extract<
  GlobalEvent,
  { readonly type: 'session.start' | 'session.finish' | 'session.error' | 'session.abort' }
>;

function isLifecycleEvent(event: GlobalEvent): event is MiniAppLifecycleEvent {
  return (
    event.type === 'session.start' ||
    event.type === 'session.finish' ||
    event.type === 'session.error' ||
    event.type === 'session.abort'
  );
}

/** The terminal a global terminal event reports; `session.error` carries its error source. */
function lifecycleTerminal(
  event: Exclude<MiniAppLifecycleEvent, { readonly type: 'session.start' }>,
): MiniAppObservedTerminal {
  if (event.type === 'session.finish') return { status: 'finished' };
  if (event.type === 'session.abort') return { status: 'aborted' };
  return (
    readTurnTerminal({ status: 'failed', errorSource: event.payload.errorSource }) ?? {
      status: 'aborted',
    }
  );
}

/** Undefined when the terminal data carries no known status. */
function readTurnTerminal(data: unknown): MiniAppObservedTerminal | undefined {
  if (!isRecord(data)) return undefined;
  if (data.status === 'completed') return { status: 'finished' };
  if (data.status === 'aborted') return { status: 'aborted' };
  if (data.status !== 'failed') return undefined;
  const code =
    typeof data.errorSource === 'string' && TURN_ERROR_CODE_PATTERN.test(data.errorSource)
      ? data.errorSource
      : 'TURN_FAILED';
  return { status: 'error', error: { code, message: 'The Agent turn failed.' } };
}

function finalAssistantText(messages: readonly DisplayMessageRecord[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.role !== 'assistant') continue;
    const body = message.msg_content ?? message.msgContent ?? message.content;
    if (typeof body === 'string' && body.trim()) return body;
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Delivers events while `isOpen()`. A subscriber failure never ends the subscription; the
 * first one is logged so a broken handler is visible on the Host.
 */
function createEventSink(
  options: MiniAppAgentSessionPortsOptions,
  onEvent: (event: MiniAppAgentObserveEvent) => void,
  isOpen: () => boolean,
): (event: MiniAppAgentObserveEvent) => void {
  let reported = false;
  return (event) => {
    if (!isOpen()) return;
    try {
      onEvent(event);
    } catch (error) {
      if (reported) return;
      reported = true;
      options.logger.warn(
        { stage: 'observe-deliver', sessionId: event.sessionId, ...errorFields(error) },
        'Mini App Agent session observer subscriber threw; later failures are not logged',
      );
    }
  };
}

/**
 * Projects turn lifecycle of every listed session from the global events until `signal`
 * aborts. Events are projected one at a time so each session's turns keep their order.
 */
function observeAllSessions(
  options: MiniAppAgentSessionPortsOptions,
  input: {
    readonly signal: AbortSignal;
    readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
  },
): Promise<void> {
  const { signal } = input;
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let open = true;
    let tail: Promise<void> = Promise.resolve();
    const deliver = createEventSink(options, input.onEvent, () => open);
    const unsubscribe = options.eventBus.subscribe({
      next(event) {
        if (!open || !isLifecycleEvent(event)) return;
        tail = projectAfter(tail, () => projectLifecycle(options, event, deliver));
      },
    });
    signal.addEventListener(
      'abort',
      () => {
        open = false;
        unsubscribe();
        resolve();
      },
      { once: true },
    );
  });
}

async function projectAfter(
  previous: Promise<void>,
  next: () => Promise<void>,
): Promise<void> {
  await previous;
  await next();
}

async function projectLifecycle(
  options: MiniAppAgentSessionPortsOptions,
  event: MiniAppLifecycleEvent,
  deliver: (event: MiniAppAgentObserveEvent) => void,
): Promise<void> {
  const { sessionId, turnId } = event.payload;
  if (!turnId) return;
  try {
    const record = await options.repository.get(sessionId);
    if (!record || !isListedUserSession(record)) return;
    const titled = record.title ? { title: record.title } : {};
    if (event.type === 'session.start') {
      const model = modelSelectionFromRecord(record);
      deliver({
        type: 'turn.started',
        sessionId,
        turnId,
        ...(model ? { model } : {}),
        ...titled,
      });
      return;
    }
    await deliverTerminal(
      options,
      { sessionId, turnId, titled },
      lifecycleTerminal(event),
      deliver,
    );
  } catch (error) {
    options.logger.warn(
      {
        stage: 'observe-lifecycle',
        sessionId,
        turnId,
        eventType: event.type,
        ...errorFields(error),
      },
      'Mini App Agent session observer could not project an event',
    );
  }
}

async function deliverTerminal(
  options: MiniAppAgentSessionPortsOptions,
  turn: { readonly sessionId: string; readonly turnId: string; readonly titled: { readonly title?: string } },
  terminal: MiniAppObservedTerminal,
  deliver: (event: MiniAppAgentObserveEvent) => void,
): Promise<void> {
  const { sessionId, turnId, titled } = turn;
  const text = await readFinalText(options, sessionId, turnId, terminal);
  if (text) deliver({ type: 'message.committed', sessionId, turnId, text, ...titled });
  deliver({
    type: 'turn.finished',
    sessionId,
    turnId,
    status: terminal.status,
    ...(terminal.error ? { error: terminal.error } : {}),
    ...(text ? { text } : {}),
    ...titled,
  });
}

/**
 * The final reply of a finished turn; nothing for other outcomes. The reply is optional: a
 * failed read still lets the turn finish, just without text.
 */
async function readFinalText(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
  turnId: string,
  terminal: MiniAppObservedTerminal,
): Promise<string | undefined> {
  if (terminal.status !== 'finished') return undefined;
  try {
    return finalAssistantText(await options.messages.listTurn(sessionId, turnId));
  } catch (error) {
    options.logger.warn(
      { stage: 'observe-final-text', sessionId, turnId, ...errorFields(error) },
      'Mini App Agent session observer could not read the final reply',
    );
    return undefined;
  }
}

const STOPPED = Symbol('stopped');

/**
 * Follows every turn of one session until `signal` aborts or its stream ends (the session
 * was deleted or the runtime is closing). Each resume iterator closes on a turn terminal, so
 * the next turn is picked up by resuming from that terminal's cursor. Every read races the
 * signal, and nothing is delivered once it aborted.
 */
async function observeOneSession(
  options: MiniAppAgentSessionPortsOptions,
  input: {
    readonly sessionId: string;
    readonly signal: AbortSignal;
    readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
  },
): Promise<void> {
  if (input.signal.aborted) return;
  const follower = createSessionFollower(options, input);
  try {
    if (!(await follower.stillExists())) return;
    for (;;) {
      const frame = await follower.next();
      if (!frame || !(await follower.handle(frame))) return;
    }
  } finally {
    await follower.close();
  }
}

interface ObservedTurnState {
  readonly turnId: string;
  readonly model?: MiniAppAgentModelSelection;
  readonly projector: ReturnType<typeof createFrameProjector>;
}

/** One single-session subscription: the resume iterator, the turn it is in, and the stop race. */
function createSessionFollower(
  options: MiniAppAgentSessionPortsOptions,
  input: {
    readonly sessionId: string;
    readonly signal: AbortSignal;
    readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
  },
) {
  const { sessionId, signal } = input;
  const stopped = stopPromise(signal);
  const untilStopped = <T>(work: Promise<T>): Promise<T | typeof STOPPED> =>
    Promise.race([work, stopped.promise]);
  const deliver = createEventSink(options, input.onEvent, () => !signal.aborted);
  const resume = (afterCursor?: string) =>
    options.stream.resume({
      sessionId,
      ...(afterCursor ? { afterCursor } : {}),
      waitForTerminal: true,
    });
  let source = resume(undefined);
  let pending: Promise<IteratorResult<SessionFrame>> | undefined;
  let turn: ObservedTurnState | undefined;

  // Checked after each resume: resuming a deleted session would wait forever, while a
  // session deleted after the check ends the iterator just opened.
  const stillExists = async (): Promise<boolean> =>
    (await untilStopped(sessionExists(options, sessionId))) === true;

  const reopen = async (afterCursor?: string): Promise<boolean> => {
    await source.return?.();
    pending = undefined;
    turn = undefined;
    source = resume(afterCursor);
    return stillExists();
  };

  /** The turn a frame belongs to; the model is read as the turn starts (a run may switch it). */
  const enterTurn = async (turnId: string): Promise<ObservedTurnState | undefined> => {
    if (turn?.turnId === turnId) return turn;
    const model = await untilStopped(readObservedSessionModel(options, sessionId));
    if (model === STOPPED) return undefined;
    const selected = model;
    const next: ObservedTurnState = {
      turnId,
      ...(selected ? { model: selected } : {}),
      projector: createFrameProjector(
        sessionId,
        turnId,
        selected ?? OBSERVED_MODEL_PLACEHOLDER,
      ),
    };
    turn = next;
    return next;
  };

  const deliverProjected = (current: ObservedTurnState, frame: SessionFrame): void => {
    for (const event of current.projector.project(frame)) {
      if (event.type === 'turn.started') {
        deliver({
          type: 'turn.started',
          sessionId: event.sessionId,
          turnId: event.turnId,
          ...(current.model ? { model: current.model } : {}),
        });
        continue;
      }
      if (
        event.type === 'text.delta' ||
        event.type === 'message.committed' ||
        event.type === 'tool.started' ||
        event.type === 'tool.finished'
      ) {
        deliver(event);
      }
    }
  };

  return {
    stillExists,
    /** The next frame; undefined once stopped or the stream ended. */
    async next(): Promise<SessionFrame | undefined> {
      pending ??= source.next();
      const next = await untilStopped(pending);
      pending = undefined;
      return next === STOPPED || next.done ? undefined : next.value;
    },
    /** False once the subscription is over. */
    async handle(frame: SessionFrame): Promise<boolean> {
      if (frame.kind === 'resync-required') return reopen(undefined);
      if (frame.turnId === undefined) return true;
      const current = await enterTurn(frame.turnId);
      if (!current) return false;
      if (frame.kind !== 'turn-terminal') {
        deliverProjected(current, frame);
        return true;
      }
      const finished = await untilStopped(
        readTurnFinished(options, sessionId, current.turnId, frame.data),
      );
      if (finished === STOPPED) return false;
      if (finished) deliver(finished);
      return reopen(frame.cursor);
    },
    async close(): Promise<void> {
      stopped.dispose();
      await source.return?.();
    },
  };
}

/** A failed lookup counts as present: the stream itself ends if the session is gone. */
async function sessionExists(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
): Promise<boolean> {
  try {
    return (await options.repository.get(sessionId)) !== undefined;
  } catch (error) {
    options.logger.warn(
      { stage: 'observe-session', sessionId, ...errorFields(error) },
      'Mini App Agent session observer could not confirm the session',
    );
    return true;
  }
}

/** The session's current model; undefined when it cannot be read, so `turn.started` omits it. */
async function readObservedSessionModel(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
): Promise<MiniAppAgentModelSelection | undefined> {
  try {
    const record = await options.repository.get(sessionId);
    return record ? modelSelectionFromRecord(record) : undefined;
  } catch (error) {
    options.logger.warn(
      { stage: 'observe-model', sessionId, ...errorFields(error) },
      'Mini App Agent session observer could not read the session model',
    );
    return undefined;
  }
}

/** `turn.finished` with the final reply of a finished turn; undefined for unknown terminal data. */
async function readTurnFinished(
  options: MiniAppAgentSessionPortsOptions,
  sessionId: string,
  turnId: string,
  data: unknown,
): Promise<MiniAppAgentObserveEvent | undefined> {
  const terminal = readTurnTerminal(data);
  if (!terminal) return undefined;
  const text = await readFinalText(options, sessionId, turnId, terminal);
  return {
    type: 'turn.finished',
    sessionId,
    turnId,
    status: terminal.status,
    ...(terminal.error ? { error: terminal.error } : {}),
    ...(text ? { text } : {}),
  };
}

function stopPromise(signal: AbortSignal): {
  readonly promise: Promise<typeof STOPPED>;
  dispose(): void;
} {
  let onAbort: () => void = () => undefined;
  const promise = new Promise<typeof STOPPED>((resolve) => {
    onAbort = () => resolve(STOPPED);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  return { promise, dispose: () => signal.removeEventListener('abort', onAbort) };
}
