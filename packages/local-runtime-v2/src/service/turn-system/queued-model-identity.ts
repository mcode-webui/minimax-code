import {
  isManagedProviderRoute,
  parseSourceQualifiedModelKey,
  resolveLegacyMinimaxModel,
  type LocalRuntimeConfig,
  type ModelRouteCoordinator,
  type ModelSource,
} from '../model-system/index.js';
import type { QueueDispatchClaim } from '../session-system/index.js';

export interface QueuedModelIdentityValidatorOptions {
  readonly routing: ModelRouteCoordinator;
  readonly config: () => LocalRuntimeConfig;
  readonly readSession: (sessionId: string) => Promise<
    | {
        readonly modelSource?: ModelSource;
        readonly effectiveModel?: string | null;
      }
    | undefined
  >;
}

/**
 * Rejects legacy queue claims that lack an accepted account/provider execution route when
 * the effective model is official managed on a multi-account host. Provider-owned models do
 * not charge an account and are left for the Turn; a pinned trusted session binding may be
 * inherited when the queue row itself carries no model override. Everything else fails
 * closed with `policy:model-source-unconfirmed` instead of charging the current active account.
 */
export function createQueuedModelIdentityValidator(
  options: QueuedModelIdentityValidatorOptions,
): (claim: QueueDispatchClaim) => Promise<`policy:${string}` | undefined> {
  return async (claim) => {
    if (!options.routing.hasManagedAccountsHost) return undefined;
    const item = claim.item;
    const model = item.model;
    if (model?.accountExecutionRoute && model?.accountModelSource) return undefined;
    const config = options.config();
    const explicitModelKey =
      model?.provider_id && model?.model_id
        ? `${model.provider_id}/${model.model_id}`
        : undefined;
    const session = await options.readSession(claim.sessionId);
    const modelKey = explicitModelKey ?? session?.effectiveModel ?? config.defaultModel;
    const parsed = parseSourceQualifiedModelKey(modelKey);
    if (!parsed) return undefined;
    const legacy = resolveLegacyMinimaxModel(config, parsed) ?? parsed;
    if (!isManagedProviderRoute(config, legacy.providerId, legacy.modelId)) {
      return undefined;
    }
    const sessionOverride = explicitModelKey !== undefined || model?.frozen === true;
    if (!sessionOverride && session?.modelSource?.kind === 'pinned') {
      return undefined;
    }
    return 'policy:model-source-unconfirmed';
  };
}
