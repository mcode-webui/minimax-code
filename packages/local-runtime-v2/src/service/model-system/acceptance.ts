import type { AgentHostUserInput } from '@mavis/harness';
import type { ConversationModelThinkingSelection } from '@mavis/conversation-contract';

import type { LocalRuntimeConfig } from './contracts.js';
import {
  ModelRouteError,
  type ModelRouteCoordinator,
} from './model-routing.js';
import { resolveLegacyMinimaxModel } from './catalog/model-selection.js';
import {
  attachAccountBinding,
  readAccountRequest,
  readWireAccountRequest,
  stripAccountBinding,
  stripAccountRequest,
  type AcceptedAccountBinding,
} from './account-binding.js';
import type { ModelSource } from './model-source.js';

export interface SessionModelSourceView {
  readonly modelSource?: ModelSource;
  readonly effectiveModel?: string | null;
  readonly effectiveModelVariant?: string | null;
  readonly effectiveModelThinking?: ConversationModelThinkingSelection | null;
  readonly effectiveModelContextWindow?: number | null;
}

export interface SubmissionModelResolverInput {
  readonly sessionId: string;
  readonly input: AgentHostUserInput;
  readonly provenance: unknown;
}

export type SubmissionModelResolver = (
  input: SubmissionModelResolverInput,
) => Promise<AgentHostUserInput>;

/**
 * Binds the model choice of an accepted submission to its immutable execution
 * route (account principal or provider revision) before it is persisted or
 * started. This is the single acceptance boundary for direct sends and queues.
 */
export function createSubmissionModelResolver(options: {
  readonly routing: ModelRouteCoordinator;
  readonly config: () => LocalRuntimeConfig;
  readonly readSession: (
    sessionId: string,
  ) => Promise<SessionModelSourceView | undefined>;
}): SubmissionModelResolver {
  return async ({ sessionId, input }) => {
    const incomingModel = input.model as (AgentHostUserInput['model'] & {
      readonly modelSource?: unknown;
    }) | undefined;
    // An accepted route is produced only at this server-side boundary. Never
    // trust a pre-attached binding supplied by a caller; resolve from the
    // declared intent/session and strip any leftover binding when returning.
    const model = incomingModel ? stripAccountBinding(incomingModel) : undefined;
    const sanitizedInput =
      incomingModel && model
        ? { ...input, model: model as AgentHostUserInput['model'] }
        : input;
    const session = await options.readSession(sessionId);
    const config = options.config();
    let rawRequest;
    try {
      rawRequest =
        readAccountRequest(model) ??
        readWireAccountRequest(model) ??
        undefined;
    } catch (error) {
      throw new ModelRouteError({
        status: 400,
        code: 'VALIDATION_ERROR',
        message: error instanceof Error ? error.message : 'Invalid model source',
      });
    }
    const explicit = model ? selectionFromExplicit(model) : undefined;
    const sessionSelection = session ? selectionFromSession(session) : undefined;
    const defaultSelection = selectionFromDefault(config);
    const target = explicit ?? sessionSelection ?? defaultSelection;
    if (!target?.providerId || !target.modelId) return sanitizedInput;
    const targetProviderId = target.providerId;
    const targetModelId = target.modelId;
    const shouldSynthesize = Boolean(
      explicit || session?.modelSource || options.routing.hasManagedAccountsHost,
    );
    if (!shouldSynthesize) return sanitizedInput;
    const previousSource = session?.modelSource;
    const previousModelKey = session?.effectiveModel ?? undefined;
    const legacy = resolveLegacyMinimaxModel(config, {
      providerId: targetProviderId,
      modelId: targetModelId,
    });
    const resolved = await options.routing.resolveSelection({
      providerId: legacy?.providerId ?? targetProviderId,
      modelId: legacy?.modelId ?? targetModelId,
      modelSource: rawRequest?.modelSource,
      expectedAccountRevision: rawRequest?.expectedAccountRevision,
      ...(previousSource ? { previousSource } : {}),
      ...(previousModelKey ? { previousModelKey } : {}),
    });
    const nextModel = attachAccountBinding(
      stripAccountRequest(explicit ?? target),
      { modelSource: resolved.modelSource, executionRoute: resolved.executionRoute },
    );
    return {
      ...sanitizedInput,
      model: nextModel as AgentHostUserInput['model'],
    };
  };
}

type SelectionFields = {
  providerId?: string;
  modelId?: string;
  [key: string]: unknown;
};

function selectionFromExplicit(
  model: NonNullable<AgentHostUserInput['model']>,
): SelectionFields | undefined {
  const rawProvider = model.providerId;
  const rawModel = model.modelId;
  const providerId = typeof rawProvider === 'string' ? rawProvider.trim() : '';
  const modelId = typeof rawModel === 'string' ? rawModel.trim() : '';
  if (!providerId || !modelId) return undefined;
  const out: SelectionFields = { providerId, modelId };
  if (model.variant !== undefined) out.variant = model.variant;
  if (model.reasoning !== undefined) out.reasoning = model.reasoning;
  if (model.contextLimit !== undefined) out.contextLimit = model.contextLimit;
  if (model.thinking !== undefined) out.thinking = model.thinking;
  const extended = model as unknown as Record<string, unknown>;
  if (extended.maxOutputTokens !== undefined) out.maxOutputTokens = extended.maxOutputTokens;
  if (extended.frozen === true) out.frozen = true;
  if (extended.parameterSnapshot !== undefined) out.parameterSnapshot = extended.parameterSnapshot;
  if (extended.modelSource === 'agent' || extended.modelSource === 'runtime-default') {
    out.modelSource = extended.modelSource;
  }
  return out;
}

function selectionFromSession(
  session: SessionModelSourceView,
): SelectionFields | undefined {
  const key = session.effectiveModel?.trim();
  if (!key) return undefined;
  const slash = key.indexOf('/');
  if (slash <= 0 || slash === key.length - 1) return undefined;
  const out: SelectionFields = {
    providerId: key.slice(0, slash),
    modelId: key.slice(slash + 1),
  };
  if (typeof session.effectiveModelVariant === 'string') {
    out.variant = session.effectiveModelVariant;
  }
  if (session.effectiveModelThinking != null) {
    out.thinking = {
      ...(session.effectiveModelThinking.effort !== undefined
        ? { effort: session.effectiveModelThinking.effort }
        : {}),
      ...(session.effectiveModelThinking.off_behavior !== undefined
        ? { offBehavior: session.effectiveModelThinking.off_behavior }
        : {}),
      ...(session.effectiveModelThinking.budgets !== undefined
        ? { budgets: session.effectiveModelThinking.budgets }
        : {}),
    };
  }
  if (session.effectiveModelContextWindow != null) {
    out.contextLimit = session.effectiveModelContextWindow;
  }
  return out;
}

function selectionFromDefault(
  config: LocalRuntimeConfig,
): SelectionFields | undefined {
  const key = config.defaultModel?.trim();
  if (!key) return undefined;
  const slash = key.indexOf('/');
  if (slash <= 0 || slash === key.length - 1) return undefined;
  const out: SelectionFields = {
    providerId: key.slice(0, slash),
    modelId: key.slice(slash + 1),
  };
  if (config.defaultModelVariant !== undefined) out.variant = config.defaultModelVariant;
  if (config.defaultModelThinking !== undefined) out.thinking = config.defaultModelThinking;
  if (config.defaultModelContextWindow !== undefined) {
    out.contextLimit = config.defaultModelContextWindow;
  }
  return out;
}

/** Attach a binding resolved by the coordinator to a harness model selection. */
export function bindAcceptedModelSelection<T extends object>(
  selection: T,
  binding: AcceptedAccountBinding,
): T {
  return attachAccountBinding(selection, binding);
}
