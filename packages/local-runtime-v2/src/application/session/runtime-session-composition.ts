import type { RuntimeOwnerPolicy } from '@mavis/local-runtime';
import { openBunnyStoreLazily, type LazyBunnyStoreClient } from '../../infra/db/bunny-store-open.js';
import type { BunnyDb } from '../../infra/db/bunny-store.js';
import { createAssignmentTaskRepository } from '../../service/session-system/assignment-tasks/index.js';
import { ArtifactLibraryService } from '../../service/session-system/files/library/service.js';
import {
  createBunnyStoreSearchSpaceLinks,
  storedMediaDescriptions,
} from '../../service/bunny/index.js';
import { initializeBunnySpaceReview } from '../../service/write-review/index.js';
import { BUNNY_AGENT_NAME } from '@mavis/shared/agent-avatar';
import { isLocalSourceProvenanceEnabled } from '@mavis/config';
import type { InternalTurnPromptReadRegistry } from '@mavis/agent-runtime';
import type { GlobalEventInput } from '@mavis/shared/global-events';

import type { V1SessionCompatibility } from '../../compat/v1/session.js';
import { AgentServiceError, type LocalAgentService } from '../../service/agent/index.js';
import type { BrowserUseService } from '../../service/browser-use/index.js';
import type { ContentSafetyService } from '../../service/content-safety/index.js';
import type { CronMetricsClient } from '../../service/cron/index.js';
import type { ComposedInspector } from '../../service/llm-context-inspector/index.js';
import {
  initializeModelSystem,
  freezeManagedQueueModel,
  resolveRequestedSessionModel,
  LocalModelProviderError,
  ModelRouteError,
  resolveBuiltinAgentModelGroup,
  previewAgentModelSelection,
  resolveEffectiveAgentModelSelection,
  AgentModelSelectionError,
  type ModelSystemConfigPort,
  type ModelSystemOwner,
} from '../../service/model-system/index.js';
import {
  createImportedSessionPinCallback,
  initializePinService,
  type PinService,
} from '../../service/pin/index.js';
import type { PluginServiceLogger } from '../../service/plugin-system/index.js';
import {
  createCanonicalRecoveryLoggerAdapter,
  createMessageSearchIndexObserver,
  initializeSessionSystem,
  QueueServiceError,
  type CoordinatorRoster,
  type SessionAgentDefinitionBackfillSkip,
  type SessionBackfillDiagnostics,
  type SessionSystemFactPorts,
  type SessionSystemOwner,
} from '../../service/session-system/index.js';
import {
  createFileApiRuntime,
  createProductionAgentPreparation,
  createPtcStoreDecision,
  createProductionRootArchiveTitleModel,
  createProductionSessionTitleModel,
  createSessionModelRepair,
  type GlobalInstructions,
  type ProductionAgentPreparation,
  type ProductionAgentProductCapabilities,
  type SystemPromptOverrides,
} from '../../service/turn-system/index.js';
import type { AgentSessionPorts } from '../agent/agent-application.js';
import { createRuntimeAgentProduct } from '../agent/runtime-agent-product.js';
import { withAdvisorAgentProduct } from './advisor-agent-product.js';
import {
  createApplicationFactPorts,
  createCommittedModelProviderSessionPort,
} from './fact-ports.js';
import { ModelProviderApplication } from './model-provider-application.js';
import {
  createModelRouteCoordinator,
  type ModelRouteCoordinator,
} from '../../service/model-system/index.js';
import type { ManagedAccountsPort } from '../../service/model-system/managed-accounts-contract.js';
import { createRuntimeCompactionFactSink } from './runtime-compaction-facts.js';
import { describeError } from './turn-message-delivery.js';
import { queryCollapseSteeringProjection } from '../conversation/index.js';
import { createSessionTitlePolicy } from './session-title-policy.js';
import { createSessionToolCallModePolicy } from './session-tool-call-mode-policy.js';
import { createPtcWebuiSessionPolicy } from './ptc-webui-default-policy.js';
import { toolCallModePolicyForOwner } from './session-tool-call-mode-owner-policy.js';
import type { PtcWebuiDefaultPort } from './ptc-webui-default-policy.js';
import { createPtcWebuiResolver } from './ptc-webui-default-resolver.js';
import { createPtcWebuiDefaultState, subjectFingerprintKey } from './ptc-webui-default-state.js';
import type { PtcWebuiSubject } from './ptc-webui-default-resolver.js';

export interface ProductionSessionComposition {
  readonly bunnyStore: LazyBunnyStoreClient;
  readonly bunnyDb: BunnyDb;
  readonly product: ProductionAgentProductCapabilities;
  readonly preparation: ProductionAgentPreparation;
  readonly modelSystem: ModelSystemOwner;
  readonly modelProviderApplication: ModelProviderApplication;
  readonly modelRouting: ModelRouteCoordinator;
  readonly sessionSystem: SessionSystemOwner;
  readonly pinService: PinService;
  readonly globalInstructions: GlobalInstructions;
  readonly archiveTitleModel: ReturnType<typeof createProductionRootArchiveTitleModel>;
  readonly facts: SessionSystemFactPorts;
  /**
   * The PTC switch surface backed by the same resolver the Session policy uses,
   * so the Settings read and a new Session cannot report different decisions.
   * Absent when this owner has no injected WebUI port.
   */
  readonly ptcWebuiDefault?: {
    get(): Promise<{
      mode: 'ptc' | 'native';
      source: 'user' | 'build' | 'remote-webui';
      explicit?: boolean;
      remote?: string;
    }>;
  };
}

export interface RuntimeSessionCompositionInput {
  readonly db: Parameters<typeof initializeSessionSystem>[0]['db'];
  readonly dataDir: string;
  readonly baseProduct: Omit<ProductionAgentProductCapabilities, 'agents'>;
  readonly compatibility: V1SessionCompatibility;
  readonly agentSessionPorts: AgentSessionPorts;
  readonly agentService: LocalAgentService;
  /** Built-in coordinator Agents, read once from the bundled catalog. */
  readonly coordinatorRoster?: CoordinatorRoster;
  readonly agentReferenceProjection: NonNullable<
    ProductionAgentProductCapabilities['inputPreparation']['agentReferenceProjection']
  >;
  readonly modelConfig: ModelSystemConfigPort;
  readonly managedAccounts?: ManagedAccountsPort;
  readonly authContextGetter?: () => import('../../infra/config/auth-context.js').LocalRuntimeAuthContext | undefined;
  readonly authContextInvalidator?: (
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ) => void | Promise<void>;
  readonly refreshOfficialModels?: () => Promise<void>;
  readonly safety: ContentSafetyService;
  readonly logger: PluginServiceLogger;
  readonly metrics?: CronMetricsClient;
  readonly runtimeOwnerKind?: string;
  readonly capabilityProfile?: 'cli';
  /** Policy resolved once by the composition root. */
  readonly ownerPolicy: RuntimeOwnerPolicy;
  readonly systemPromptOverrides?: SystemPromptOverrides;
  readonly runtimeOwnerIdentity: Parameters<
    typeof initializeSessionSystem
  >[0]['runtimeOwnerIdentity'];
  readonly inspector: ComposedInspector | undefined;
  readonly promptSnapshots?: ProductionAgentProductCapabilities['promptSnapshots'];
  readonly internalTurnPromptReads: InternalTurnPromptReadRegistry;
  readonly miniappAvailable: boolean;
  readonly browserUse: BrowserUseService;
  readonly globalInstructions: GlobalInstructions;
  readonly publishGlobalEvent: (event: GlobalEventInput) => void;
  readonly nowMs: () => number;
  /**
   * The WebUI-only remote PTC default. Injected by the WebUI runtime; omitted by
   * every other owner, which keeps Desktop/TUI/CLI on the plain config policy.
   */
  readonly ptcWebuiDefault?: PtcWebuiDefaultPort;
}

export function createProductionSessionComposition(
  input: RuntimeSessionCompositionInput,
): ProductionSessionComposition {
  const tuiProductPolicy = input.ownerPolicy.execution.reviewPolicy === 'tui';
  let executionSessionSystem: SessionSystemOwner | undefined;
  const modelRouting = createModelRouteCoordinator({
    config: () => input.modelConfig.read(),
    ...(input.managedAccounts ? { managedAccounts: input.managedAccounts } : {}),
    ...(input.authContextGetter ? { authContextGetter: input.authContextGetter } : {}),
    ...(input.authContextInvalidator
      ? { authContextInvalidator: input.authContextInvalidator }
      : {}),
    readSession: async (sessionId) => {
      const session = executionSessionSystem
        ? await executionSessionSystem.repositories.sessions.get(sessionId)
        : undefined;
      return session
        ? {
            ...(session.modelSource ? { modelSource: session.modelSource } : {}),
            effectiveModel: session.effectiveModel,
          }
        : undefined;
    },
  });
  // The one decision every Session creation and post-compaction refresh reads.
  // Desktop wires this exact policy; a fork that omits it creates every Session
  // as `native`, so `run_code` and the whole PTC transcript path never appear.
  const ptcWebuiDefaultState = input.ptcWebuiDefault
    ? createPtcWebuiDefaultState(input.db, { nowMs: input.nowMs })
    : undefined;
  const ptcWebuiSubject = (): PtcWebuiSubject | undefined => {
    const port = input.ptcWebuiDefault;
    const state = ptcWebuiDefaultState;
    if (!port || !state) return undefined;
    const account = port.currentAccount();
    if (!account) return undefined;
    const { fingerprint, key } = subjectFingerprintKey(state.readInstallSalt(), account.uid);
    return { fingerprint, key, epoch: account.epoch };
  };
  const ptcWebuiResolver = input.ptcWebuiDefault
    ? createPtcWebuiResolver({
        state: ptcWebuiDefaultState!,
        readConfig: input.modelConfig.read,
        subject: ptcWebuiSubject,
        subjectsVerified: input.ptcWebuiDefault.subjectsVerified,
        verifySubject: input.ptcWebuiDefault.verifySubject
          ? () => {
              const port = input.ptcWebuiDefault!;
              const account = port.currentAccount();
              return account && port.verifySubject
                ? port.verifySubject(account)
                : Promise.resolve(false);
            }
          : undefined,
        readRemoteDefault: () => {
          const account = input.ptcWebuiDefault!.currentAccount();
          return account
            ? input.ptcWebuiDefault!.readRemoteDefault(account)
            : Promise.resolve(undefined);
        },
        nowMs: input.nowMs,
        appVersion: input.ptcWebuiDefault.appVersion,
        logger: input.logger,
      })
    : undefined;
  const webuiPtc = ptcWebuiResolver
    ? createPtcWebuiSessionPolicy({
        resolver: ptcWebuiResolver,
        logger: input.logger,
        ...(input.metrics ? { metrics: input.metrics } : {}),
      })
    : undefined;
  const ptcWebuiDefault = ptcWebuiResolver
    ? {
        async get() {
          const decision = await ptcWebuiResolver.describe();
          // The config port's declared type is the local runtime config; the
          // field itself is present on the parsed config every reader receives.
          const explicit = (input.modelConfig.read() as { explicitPtc?: boolean }).explicitPtc;
          return {
            mode: decision.mode,
            source: decision.source,
            ...(typeof explicit === 'boolean' ? { explicit } : {}),
            remote: decision.remote,
          };
        },
      }
    : undefined;
  const toolCallMode =
    webuiPtc ??
    toolCallModePolicyForOwner(input.runtimeOwnerKind, () =>
      createSessionToolCallModePolicy(input.modelConfig.read, input.logger, {
        ...(input.metrics ? { metrics: input.metrics } : {}),
      }),
    );
  // Warm the snapshot now so the first Session already sees the decision instead
  // of the build default; the read is authenticated and fails closed.
  if (webuiPtc) void webuiPtc.prime().catch(() => undefined);
  const rawProduct = createRuntimeAgentProduct({
    baseProduct: input.baseProduct,
    agentService: input.agentService,
    ensureSessionAgentDefinition: async (sessionId) => {
      const sessionSystem = executionSessionSystem;
      if (!sessionSystem)
        throw new Error(
          'Session Agent definition reader is unavailable during runtime composition.',
        );
      return await sessionSystem.sessions.records.ensureSessionAgentDefinition(sessionId);
    },
    modelConfig: input.modelConfig,
    logger: input.logger,
    nowMs: input.nowMs,
    runtimeOwnerKind: input.runtimeOwnerKind,
    capabilityProfile: input.capabilityProfile,
    ownerPolicy: input.ownerPolicy,
    miniappAvailable: input.miniappAvailable,
    browserUse: input.browserUse,
    implicitCustomProviderThinking: tuiProductPolicy,
    ...(input.systemPromptOverrides ? { systemPromptOverrides: input.systemPromptOverrides } : {}),
    agentReferenceProjection: input.agentReferenceProjection,
    ...(input.inspector ? { inspector: input.inspector } : {}),
    internalTurnPromptReads: input.internalTurnPromptReads,
    globalInstructions: input.globalInstructions,
    ...(input.promptSnapshots ? { promptSnapshots: input.promptSnapshots } : {}),
  });
  const product = withAdvisorAgentProduct(rawProduct, {
    preparation: () => preparation,
    sessions: () => {
      const owner = executionSessionSystem;
      if (!owner) throw new Error('Session system is unavailable for the advisor tool.');
      return {
        getExecutionSnapshot: (sessionId) =>
          owner.sessions.execution.getExecutionSnapshot(sessionId),
        recordUsage: (record: any) => owner.usage.projector.record(record),
      };
    },
    fileApi: createFileApiRuntime({ db: input.db, nowMs: input.nowMs, product: rawProduct.fileApi }),
    logger: input.logger,
    nowMs: input.nowMs,
  });
  const modelSystem = initializeModelSystem({
    config: input.modelConfig,
    resolverOptions: product.preparation.modelResolver,
    ...(product.fileApi?.fetchImpl ? { fetchImpl: product.fileApi.fetchImpl } : {}),
    ...(tuiProductPolicy ? { implicitCustomProviderThinking: true } : {}),
  });
  input.agentService.bindBuiltinModelGroupResolver(async ({ previous, bundled }) =>
    resolveBuiltinAgentModelGroup({ config: input.modelConfig.read(), previous, bundled }),
  );
  bindAgentConfigModelPorts({
    agentService: input.agentService,
    modelConfig: input.modelConfig,
    logger: input.logger,
  });
  const preparation = createProductionAgentPreparation({
    configBuilder: {
      ...product.preparation.configBuilder,
      // One decision for this whole assembly: the Agent Host's store and the PTC
      // prompt line that names it read this same getter, so they cannot disagree.
      ptcStoreRequested: createPtcStoreDecision(product.preparation.configBuilder.config()),
    },
    modelResolver: modelSystem.resolver,
    modelRouting,
  });
  const bunnyStore = openBunnyStoreLazily({ dataDir: input.dataDir, nowMs: input.nowMs });
  const bunnyDb = bunnyStore.db;
  const facts = createApplicationFactPorts({ publish: input.publishGlobalEvent });
  const archiveTitleModel = createProductionRootArchiveTitleModel(
    { agents: product.agents, preparation, safety: input.safety },
    input.nowMs,
  );
  const importedSessionPin = createImportedSessionPinCallback();
  const sessionSystem = initializeSessionSystem({
    db: input.db,
    assignmentTasks: createAssignmentTaskRepository({
      db: bunnyDb,
      sessions: input.db,
      storeHasData: () => bunnyStore.hasData(),
      nowMs: input.nowMs,
    }),
    artifactLibrary: new ArtifactLibraryService(input.db, bunnyDb, input.dataDir, {
      rootAgents: [BUNNY_AGENT_NAME],
      ...initializeBunnySpaceReview({ review: input.safety }),
    }),
    ...(input.coordinatorRoster ? { coordinatorRoster: input.coordinatorRoster } : {}),
    sourceProjectionEnabled: isLocalSourceProvenanceEnabled(input.runtimeOwnerKind),
    messageWriteObservers: [
      createMessageSearchIndexObserver({
        spaces: createBunnyStoreSearchSpaceLinks(bunnyDb),
        descriptions: storedMediaDescriptions(bunnyDb),
      }),
    ],
    dataDir: input.dataDir,
    agents: input.agentSessionPorts.directory,
    rootAgents: input.agentSessionPorts.roots,
    defaultWorkspaceDir: input.compatibility.workspace.defaultDirectory,
    titlePolicy: createSessionTitlePolicy({
      runtimeOwnerKind: input.runtimeOwnerKind,
      ownerPolicy: input.ownerPolicy,
      config: input.modelConfig.read,
      safety: input.safety,
      readDefinition: (sessionId) =>
        sessionSystem.repositories.sessions.getSessionAgentDefinition(sessionId),
    }),
    resolveRequestedModel: (model) => resolveRequestedSessionModel(input.modelConfig.read(), model),
    toolCallMode,
    backfillDiagnostics: createSessionBackfillDiagnostics({
      logger: input.logger,
      reportFailure: product.executor.reportFailure,
    }),
    ...createProjectHistoryRepairOptions(input),
    legacyMigration: {
      ...input.compatibility.legacyMigration,
      onCanonicalRecovery: createCanonicalRecoveryLoggerAdapter(input.logger),
    },
    inputNavigationDiffs: input.compatibility.diff.inputNavigation,
    storageRetention: {
      pruneTurnDiffs: input.compatibility.diff.pruneExpired,
      logger: input.logger,
    },
    steeringProjection: (queryKey) => ({ ...queryCollapseSteeringProjection(queryKey) }),
    onPinnedSessionImported: importedSessionPin.onImported,
    facts: facts.session,
    conversationFacts: facts.conversation,
    queueFacts: facts.queue,
    resolveQueueModel: async (session, model, _input, explicitModelUpdate) => {
      if (explicitModelUpdate && model === undefined) return undefined;
      const config = input.modelConfig.read();
      if (!executionSessionSystem)
        throw new Error('Session model reader unavailable before composition completes');
      const binding = model
        ? undefined
        : await executionSessionSystem.repositories.sessions.getSessionAgentDefinition(
            session.sessionId,
          );
      const frozenModel =
        binding?.definition.definitionVersion === 2 ? binding.definition.model : undefined;
      let frozen: ReturnType<typeof freezeManagedQueueModel>;
      try {
        frozen = freezeManagedQueueModel(config, session, model, frozenModel);
      } catch (error) {
        if (error instanceof ModelRouteError) throw error;
        if (error instanceof LocalModelProviderError)
          throw new QueueServiceError('model-invalid', error.message);
        throw error;
      }
      const target = queueAccountTarget(config, session, model, frozen);
      if (!target) return frozen;
      const shouldBind = Boolean(
        model?.accountModelSource ||
          model?.expectedAccountRevision !== undefined ||
          model?.accountExecutionRoute ||
          modelRouting.hasManagedAccountsHost ||
          session.modelSource,
      );
      if (!shouldBind) return frozen;
      if (model?.accountExecutionRoute && model?.accountModelSource) {
        const persisted = withoutExpectedRevision(frozen ?? model);
        return {
          ...persisted,
          provider_id: persisted.provider_id ?? target.providerId,
          model_id: persisted.model_id ?? target.modelId,
          accountModelSource: model.accountModelSource,
          accountExecutionRoute: model.accountExecutionRoute,
        };
      }
      const resolved = await modelRouting.resolveSelection({
        providerId: target.providerId,
        modelId: target.modelId,
        ...(model?.accountModelSource !== undefined
          ? { modelSource: model.accountModelSource }
          : {}),
        ...(model?.expectedAccountRevision !== undefined
          ? { expectedAccountRevision: model.expectedAccountRevision }
          : {}),
        ...(session.modelSource ? { previousSource: session.modelSource } : {}),
        ...(session.effectiveModel ? { previousModelKey: session.effectiveModel } : {}),
      });
      const base = frozen ?? model ?? synthesizeQueueModelSelection(config, session, target);
      return {
        ...withoutExpectedRevision(base),
        provider_id: base.provider_id ?? target.providerId,
        model_id: base.model_id ?? target.modelId,
        accountModelSource: resolved.modelSource,
        accountExecutionRoute: resolved.executionRoute,
      };
    },
    compactionFacts: createRuntimeCompactionFactSink(input.inspector, input.publishGlobalEvent),
    ...(input.metrics ? { compactionMetrics: input.metrics } : {}),
    title: {
      model: createProductionSessionTitleModel(
        { agents: product.agents, preparation },
        input.nowMs,
      ),
      ...(input.metrics
        ? {
            onOutcome: (outcome) =>
              input.metrics?.counter('session_title_generation_total', 1, { outcome }),
          }
        : {}),
      // Title failures stay Session-scoped diagnostics, never runtime turn failures.
      onFailure: ({ stage, sessionId, error }) =>
        input.logger.warn(
          { sessionId, stage, reason: `session_title_${stage}_failed:${describeError(error)}` },
          'session title generation failed',
        ),
    },
    nowMs: input.nowMs,
    runtimeOwnerIdentity: input.runtimeOwnerIdentity,
  });
  executionSessionSystem = sessionSystem;
  const pinService = createRuntimePinService(input, sessionSystem);
  importedSessionPin.bind(pinService);
  input.compatibility.bindSessionPinReader((sessionId) => pinService.isSessionPinned(sessionId));
  preparation.bindSessionModelRepair(
    createSessionModelRepair(sessionSystem.sessions.records, input.logger),
  );
  preparation.bindTaskSessionBindings(sessionSystem.sessions.records);
  const modelProviderApplication = new ModelProviderApplication({
    publish: input.publishGlobalEvent,
    tuiProductPolicy,
    modelRouting,
    config: input.modelConfig.read,
    providers: modelSystem.providers,
    sessions: createCommittedModelProviderSessionPort({
      get: async (sessionId) => {
        const session = await sessionSystem.repositories.sessions.get(sessionId);
        if (!session) return undefined;
        const binding =
          await sessionSystem.repositories.sessions.getSessionAgentDefinition(sessionId);
        const frozenModel =
          binding?.definition.definitionVersion === 2 ? binding.definition.model : undefined;
        return { ...session, frozenModel };
      },
      update: (sessionId, fields) =>
        sessionSystem.sessions.records.mutateSession(sessionId, fields),
      onCommittedUpdate: (session) => facts.session.handle({ kind: 'model-updated', session }),
    }),
    setDefaultModel: input.modelConfig.setDefaultModel,
    setDefaultAdvisor: input.modelConfig.setDefaultAdvisor,
    refreshOfficialModels: input.refreshOfficialModels,
    ...(tuiProductPolicy ? { implicitCustomProviderThinking: true } : {}),
  });
  return {
    bunnyStore,
    bunnyDb,
    product,
    preparation,
    modelSystem,
    modelProviderApplication,
    modelRouting,
    sessionSystem,
    pinService,
    globalInstructions: input.globalInstructions,
    archiveTitleModel,
    facts,
    ...(ptcWebuiDefault ? { ptcWebuiDefault } : {}),
  };
}

function createSessionBackfillDiagnostics(input: {
  readonly logger: PluginServiceLogger;
  readonly reportFailure: ((scope: string, message: string) => void) | undefined;
}): SessionBackfillDiagnostics {
  return {
    reportAgentDefinitionSkip: (entry: SessionAgentDefinitionBackfillSkip) => {
      input.logger.warn(
        {
          code: entry.code,
          reason: entry.reason,
          sessionId: entry.sessionId,
          agentName: entry.agentName,
          status: entry.status,
          sessionKind: entry.sessionKind,
        },
        'startup_backfill_agent_definition_skipped',
      );
      input.reportFailure?.(
        'startup-backfill',
        `owner=session-system;stage=startup-backfill;reason=${entry.reason};code=${entry.code};sessionId=${entry.sessionId};agentName=${entry.agentName}`,
      );
    },
  };
}

function createProjectHistoryRepairOptions(
  input: Pick<RuntimeSessionCompositionInput, 'agentService' | 'logger'>,
) {
  return {
    rootProjectHistoryRepairDiagnostics: createRootProjectHistoryRepairDiagnostics({
      logger: input.logger,
    }),
    legacyDefaultProjectHistoryRepairDiagnostics:
      createLegacyDefaultProjectHistoryRepairDiagnostics({ logger: input.logger }),
    getAgentOwnerIdentity: createAgentOwnerIdentityReader(input.agentService),
  };
}

function createAgentOwnerIdentityReader(
  agentService: LocalAgentService,
): NonNullable<Parameters<typeof initializeSessionSystem>[0]['getAgentOwnerIdentity']> {
  return async (agentName) => {
    try {
      const document = await agentService.getConfigDocument(`agent:${agentName}`);
      return {
        exactOwnerName: document.exactOwnerName,
        ownerKind: document.ownerKind,
        ...(document.ownerInstanceId ? { ownerInstanceId: document.ownerInstanceId } : {}),
      };
    } catch {
      // Historical repair is evidence-bound: an unreadable current owner is not proof.
      return undefined;
    }
  };
}

function createRootProjectHistoryRepairDiagnostics(input: {
  readonly logger: PluginServiceLogger;
}): NonNullable<
  Parameters<typeof initializeSessionSystem>[0]['rootProjectHistoryRepairDiagnostics']
> {
  return {
    reportSummary: (summary) =>
      input.logger.info(
        {
          scanned: summary.scanned,
          repaired: summary.repaired,
          repairedSessionIds: summary.repairedSessionIds,
          failed: summary.failed,
          skipped: summary.skipped,
        },
        'startup_root_project_history_repair_summary',
      ),
    reportFailure: (entry) =>
      input.logger.warn(
        {
          stage: entry.stage,
          error: entry.error,
          ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
          ...(entry.agentName ? { agentName: entry.agentName } : {}),
        },
        'startup_root_project_history_repair_failed',
      ),
  };
}

function createLegacyDefaultProjectHistoryRepairDiagnostics(input: {
  readonly logger: PluginServiceLogger;
}): NonNullable<
  Parameters<typeof initializeSessionSystem>[0]['legacyDefaultProjectHistoryRepairDiagnostics']
> {
  return {
    reportSummary: (summary) =>
      input.logger.info(
        {
          scanned: summary.scanned,
          repaired: summary.repaired,
          repairedSessionIds: summary.repairedSessionIds,
          failed: summary.failed,
          skipped: summary.skipped,
        },
        'startup_legacy_default_project_history_repair_summary',
      ),
    reportFailure: (entry) =>
      input.logger.warn(
        {
          stage: entry.stage,
          reason: entry.reason,
          ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
          ...(entry.agentName ? { agentName: entry.agentName } : {}),
        },
        'startup_legacy_default_project_history_repair_failed',
      ),
  };
}

function createRuntimePinService(
  input: RuntimeSessionCompositionInput,
  sessionSystem: SessionSystemOwner,
): PinService {
  return initializePinService({
    db: input.db,
    agents: {
      get: async (agentName) => {
        let exactOwnerName: string;
        try {
          exactOwnerName = await input.agentService.requireExactAgentKey(agentName);
        } catch (error) {
          if (error instanceof AgentServiceError && error.code === 'AGENT_NOT_FOUND')
            return undefined;
          throw error;
        }
        const agent = await input.agentService.getPersistedOwner(exactOwnerName);
        if (!agent) return undefined;
        return {
          agentName: agentName.toLowerCase().startsWith('agent:')
            ? `agent:${exactOwnerName}`
            : agent.requestRef,
          ...(agent.rootSessionId ? { rootSessionId: agent.rootSessionId } : {}),
          ...(agent.displayName ? { displayName: agent.displayName } : {}),
          ...(agent.defaultWorkspaceDir ? { defaultWorkspaceDir: agent.defaultWorkspaceDir } : {}),
          ...(agent.agentRole ? { agentRole: agent.agentRole } : {}),
          ...(agent.avatar ? { avatar: agent.avatar } : {}),
        };
      },
    },
    sessions: sessionSystem.repositories.sessions,
    projects: sessionSystem.projects.service,
    projectRepository: sessionSystem.repositories.projects,
    ...(input.compatibility.legacyMigration?.readPinnedItemsOrder
      ? { legacyOrder: input.compatibility.legacyMigration.readPinnedItemsOrder }
      : {}),
    legacyPinnedAgents: () => input.agentService.listLegacyPinnedAgentRefs(),
    nowMs: input.nowMs,
  });
}

/**
 * Binds the three Agent-model ports the Agent service needs from ModelSystem.
 *
 * Extracted from `createProductionSessionComposition` to keep that function
 * within its size budget; the binding order carries no meaning, but all three
 * must be bound before the HTTP surface accepts Agent reads or writes.
 *
 * - preview diagnostics: observability for reads that degraded silently
 * - effective resolver: best-effort preview, degrades to `undefined`
 * - candidate validator: strict save gate, rejects instead of degrading
 */
function bindAgentConfigModelPorts(ports: {
  readonly agentService: RuntimeSessionCompositionInput['agentService'];
  readonly modelConfig: RuntimeSessionCompositionInput['modelConfig'];
  readonly logger: RuntimeSessionCompositionInput['logger'];
}): void {
  // Unexpected preview failures are invisible to the user by design (the
  // Config GET still succeeds with no effective model), so this sink is the
  // only way a degraded Agent detail page can be diagnosed after the fact.
  ports.agentService.bindConfigPreviewDiagnostics((event) => {
    ports.logger.warn(
      {
        event: 'agent_config_effective_model_preview_failed',
        agent_name: event.exactOwnerName,
        stage: event.stage,
        error_name: event.errorName,
        error_message: event.errorMessage,
        ...(event.errorStack === undefined ? {} : { error_stack: event.errorStack }),
      },
      'Agent Config effective-model preview failed; returning the configuration without it',
    );
  });
  ports.agentService.bindEffectiveConfigResolver(async ({ profile, configuredModelSelection }) => {
    const selection = profile.configSelection?.model
      ? profile.configSelection
      : configuredModelSelection;
    const resolved = previewAgentModelSelection({
      config: ports.modelConfig.read(),
      sources: selection.model
        ? [
            {
              source: 'agent-config-preview',
              selection,
              requireCatalog: true,
              allowCustomProviderPrefixFallback: true,
              defaultMissingEffortOff: true,
            },
          ]
        : [],
    });
    return resolved
      ? {
          providerId: resolved.providerId,
          modelId: resolved.modelId,
          ...(resolved.effort ? { effort: resolved.effort } : {}),
          ...(resolved.contextWindow === undefined
            ? {}
            : { contextWindow: resolved.contextWindow }),
          ...(resolved.maxOutputTokens === undefined
            ? {}
            : { maxOutputTokens: resolved.maxOutputTokens }),
        }
      : undefined;
  });
  // Strict counterpart of the preview resolver above. Same catalog rules and
  // the same `sources: []` fallback, but it reports *why* the selection is
  // unusable instead of degrading to `undefined`, so a save can be rejected
  // with an actionable message.
  ports.agentService.bindCandidateModelValidator(
    async ({ exactOwnerName, configuredModelSelection }) => {
      // An absent `model` is NOT an error: the Agent inherits the runtime
      // default, which is how `definitionOnly` Agents and most Custom Agents
      // are created. Passing no source lets the resolver apply that default,
      // and only a runtime with no default at all yields `undefined`.
      const sources = configuredModelSelection.model
        ? [
            {
              source: 'agent-config-save',
              selection: configuredModelSelection,
              requireCatalog: true,
              allowCustomProviderPrefixFallback: true,
              defaultMissingEffortOff: true,
            },
          ]
        : [];
      // `resolveEffectiveAgentModelSelection` returns `undefined` only for
      // MODEL_SELECTION_INCOMPLETE (nothing configured anywhere) and throws
      // `AgentModelSelectionError` when a selection is present but unusable
      // — removed model, disabled catalog entry, missing provider. Both are
      // user-fixable and become a 422; anything else is a genuine defect and
      // is deliberately left to propagate.
      try {
        const resolved = resolveEffectiveAgentModelSelection({
          config: ports.modelConfig.read(),
          sources,
        });
        if (resolved) return { ok: true };
        ports.logger.warn(
          {
            event: 'agent_config_model_rejected',
            agent_name: exactOwnerName,
            reason: 'not_configured',
            has_explicit_model: Boolean(configuredModelSelection.model),
          },
          'Rejecting Agent write: no Agent model and no runtime default are configured',
        );
        return { ok: false, reason: 'not_configured' };
      } catch (error) {
        if (!(error instanceof AgentModelSelectionError)) throw error;
        ports.logger.warn(
          {
            event: 'agent_config_model_rejected',
            agent_name: exactOwnerName,
            reason: 'unavailable',
            model: configuredModelSelection.model,
            selection_error_code: error.code,
          },
          'Rejecting Agent write: selected model cannot be resolved against the current catalog',
        );
        return { ok: false, reason: 'unavailable', detail: error.message };
      }
    },
  );
}


function withoutExpectedRevision<T extends object>(model: T): T {
  if (!Object.hasOwn(model, 'expectedAccountRevision')) return model;
  const { expectedAccountRevision: _ignored, ...rest } = model as T & {
    readonly expectedAccountRevision?: unknown;
  };
  void _ignored;
  return rest as T;
}

interface QueueAccountTarget {
  readonly providerId: string;
  readonly modelId: string;
}

function queueAccountTarget(
  config: ReturnType<ModelSystemConfigPort['read']>,
  session: { readonly effectiveModel?: string | null },
  model: { readonly provider_id?: string; readonly model_id?: string } | undefined,
  frozen: { readonly provider_id?: string; readonly model_id?: string } | undefined,
): QueueAccountTarget | undefined {
  const explicit = model?.provider_id && model.model_id
    ? { providerId: model.provider_id, modelId: model.model_id }
    : undefined;
  if (explicit) return explicit;
  const frozenTarget = frozen?.provider_id && frozen.model_id
    ? { providerId: frozen.provider_id, modelId: frozen.model_id }
    : undefined;
  if (frozenTarget) return frozenTarget;
  const key = session.effectiveModel?.trim() || config.defaultModel?.trim() || '';
  const slash = key.indexOf('/');
  if (slash <= 0 || slash === key.length - 1) return undefined;
  return { providerId: key.slice(0, slash), modelId: key.slice(slash + 1) };
}

function synthesizeQueueModelSelection(
  config: ReturnType<ModelSystemConfigPort['read']>,
  session: {
    readonly effectiveModel?: string | null;
    readonly effectiveModelVariant?: string | null;
    readonly effectiveModelThinking?: { readonly effort?: string } | null;
    readonly effectiveModelContextWindow?: number | null;
  },
  target: QueueAccountTarget,
) {
  const fromSession = Boolean(session.effectiveModel?.trim());
  const variant = fromSession
    ? session.effectiveModelVariant
    : config.defaultModelVariant;
  const thinking = fromSession
    ? session.effectiveModelThinking
    : config.defaultModelThinking;
  const contextLimit = fromSession
    ? session.effectiveModelContextWindow
    : config.defaultModelContextWindow;
  return {
    provider_id: target.providerId,
    model_id: target.modelId,
    ...(variant !== undefined && variant !== null ? { variant } : {}),
    ...(thinking ? { thinking: { ...(thinking.effort !== undefined ? { effort: thinking.effort } : {}) } } : {}),
    ...(typeof contextLimit === 'number' && Number.isSafeInteger(contextLimit) && contextLimit > 0
      ? { context_limit: contextLimit }
      : {}),
  };
}
