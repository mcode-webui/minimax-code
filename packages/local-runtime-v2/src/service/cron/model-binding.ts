import { decodeCronModel } from '@mavis/shared/cron-model';

import type { LocalRuntimeConfig } from '../model-system/contracts.js';
import {
  isManagedProviderRoute,
  ModelRouteError,
  parseSourceQualifiedModelKey,
  readExpectedAccountRevision,
  readModelSource,
  resolveLegacyMinimaxModel,
  type ModelRouteCoordinator,
  type ModelSource,
} from '../model-system/index.js';
import type { CronModelBindingPort } from './contracts.js';
import { CronRepositoryError } from './errors.js';

export interface CreateCronModelBindingPortOptions {
  readonly modelRouting: ModelRouteCoordinator;
  readonly config: () => LocalRuntimeConfig;
}

interface EffectiveCronModel {
  readonly providerId: string;
  readonly modelId: string;
  /** Route category decided by provider config, independent of a retired model id. */
  readonly managed: boolean;
}

/**
 * Scheduled-task binding over the shared model route coordinator.
 *
 * - Multi-account host: any official managed model is written as a concrete
 *   `pinned` accountRef. `follow-active` / omitted source binds the active account
 *   at write time. A legacy official row with no source (or a stored
 *   `follow-active`) is rejected at execution instead of following the current
 *   account.
 * - Single-account host: omitted source keeps legacy behavior; an explicit
 *   source is validated through the coordinator (pinned is rejected).
 * - Provider-owned models never bind or require an account.
 */
export function createCronModelBindingPort(
  options: CreateCronModelBindingPortOptions,
): CronModelBindingPort {
  const { modelRouting: routing, config: readConfig } = options;

  return {
    async bindWrite(input) {
      const config = readConfig();
      const managedHost = routing.hasManagedAccountsHost;
      const expectedRevision = readExpectedRevision(input.expectedAccountRevision);
      const sourceProvided = input.modelSource !== undefined && input.modelSource !== null;
      const explicitSource = sourceProvided
        ? parseSource(input.modelSource)
        : undefined;

      if (managedHost) await validateManagedRevision(routing, expectedRevision);
      else validateSingleHostRevision(expectedRevision);

      if (!managedHost) {
        if (input.mode === 'update' && !input.modelProvided && !sourceProvided) {
          return input.current?.modelSource;
        }
        const modelInput =
          input.mode === 'create' || input.modelProvided
            ? input.model
            : input.current?.model;
        const effective = readEffectiveModel(config, modelInput);
        if (sourceProvided) {
          if (!effective) {
            throw validationError('Scheduled task model is required to bind a source.');
          }
          return await resolveAndPersist({
            routing,
            managedHost: false,
            effective,
            intent: explicitSource as ModelSource,
            expectedRevision,
          });
        }
        // Single-account omission preserves legacy undefined source.
        return undefined;
      }

      if (input.mode === 'update' && !input.modelProvided && !sourceProvided) {
        return input.current?.modelSource;
      }
      const modelInput =
        input.mode === 'create' || input.modelProvided
          ? input.model
          : input.current?.model;
      const effective = readEffectiveModel(config, modelInput);
      if (!effective) {
        if (input.mode === 'create' || input.modelProvided || sourceProvided) {
          throw validationError(
            'Scheduled task model is required to bind an account source on a multi-account host.',
          );
        }
        return input.current?.modelSource;
      }

      if (explicitSource) {
        return await resolveAndPersist({
          routing,
          managedHost: true,
          effective,
          intent: explicitSource,
          expectedRevision,
        });
      }

      if (input.mode === 'create') {
        if (!effective.managed) return { kind: 'provider-owned' };
        return await resolveAndPersist({
          routing,
          managedHost: true,
          effective,
          intent: { kind: 'follow-active' },
          expectedRevision,
        });
      }

      // Update with an explicit model field but no source (or an update that
      // changes the model through an older client): preserve an existing
      // compatible fixed source instead of silently rebinding the active account.
      const previous = input.current?.modelSource;
      if (previous) {
        const compatible = effective.managed
          ? previous.kind === 'pinned' || previous.kind === 'follow-active'
          : previous.kind === 'provider-owned';
        if (compatible) {
          if (!effective.managed) return { kind: 'provider-owned' };
          return await resolveAndPersist({
            routing,
            managedHost: true,
            effective,
            intent: previous,
            expectedRevision,
          });
        }
      }
      if (!effective.managed) return { kind: 'provider-owned' };
      return await resolveAndPersist({
        routing,
        managedHost: true,
        effective,
        intent: { kind: 'follow-active' },
        expectedRevision,
      });
    },

    async bindExecution(input) {
      const config = readConfig();
      const managedHost = routing.hasManagedAccountsHost;
      const effective = readEffectiveModel(config, input.model);
      if (!managedHost) {
        if (input.modelSource === undefined) return undefined;
        if (!effective) {
          throw validationError('Scheduled task model is required to use its stored source.');
        }
        const resolved = await routing.resolveSelection({
          providerId: effective.providerId,
          modelId: effective.modelId,
          modelSource: input.modelSource,
        });
        return resolved.modelSource;
      }
      if (!effective) {
        throw new ModelRouteError({
          status: 409,
          code: 'MODEL_SOURCE_UNAVAILABLE',
          message: 'Scheduled task model is not configured.',
        });
      }
      if (input.modelSource === undefined) {
        if (!effective.managed) return { kind: 'provider-owned' };
        throw new ModelRouteError({
          status: 409,
          code: 'MODEL_SOURCE_UNAVAILABLE',
          message:
            'Scheduled task has no confirmed account for its official model; edit the task to choose an account before it runs.',
        });
      }
      if (!effective.managed) {
        if (input.modelSource.kind !== 'provider-owned') {
          throw new ModelRouteError({
            status: 409,
            code: 'MODEL_SOURCE_UNAVAILABLE',
            message: 'A local or provider-owned model cannot bind an official account source.',
          });
        }
        return { kind: 'provider-owned' };
      }
      if (input.modelSource.kind === 'follow-active') {
        throw new ModelRouteError({
          status: 409,
          code: 'MODEL_SOURCE_UNAVAILABLE',
          message:
            'Scheduled task follows the active account without a fixed account; edit the task to pin an account before it runs.',
        });
      }
      if (input.modelSource.kind !== 'pinned') {
        throw new ModelRouteError({
          status: 409,
          code: 'MODEL_SOURCE_UNAVAILABLE',
          message: 'An official managed model requires a pinned account source.',
        });
      }
      const resolved = await routing.resolveSelection({
        providerId: effective.providerId,
        modelId: effective.modelId,
        modelSource: input.modelSource,
      });
      return resolved.modelSource;
    },
  };
}

function parseSource(value: unknown): ModelSource {
  try {
    const source = readModelSource(value);
    if (!source) throw new Error('missing source');
    return source;
  } catch (error) {
    throw validationError(
      error instanceof Error ? error.message : 'Invalid scheduled task modelSource',
    );
  }
}

function validationError(message: string): ModelRouteError {
  return new ModelRouteError({
    status: 400,
    code: 'VALIDATION_ERROR',
    message,
  });
}

function readExpectedRevision(value: unknown): number | undefined {
  try {
    return readExpectedAccountRevision(value);
  } catch (error) {
    throw validationError(
      error instanceof Error ? error.message : 'Invalid expectedAccountRevision',
    );
  }
}

function readEffectiveModel(
  config: LocalRuntimeConfig,
  model: string | null | undefined,
): EffectiveCronModel | undefined {
  let key = model?.trim() || undefined;
  if (key) {
    try {
      key = decodeCronModel(key).modelKey;
    } catch {
      throw new CronRepositoryError(
        'CRON_INVALID',
        'Invalid scheduled task model configuration',
      );
    }
  } else {
    const fallback = parseSourceQualifiedModelKey(config.defaultModel);
    if (!fallback) return undefined;
    const legacy = resolveLegacyMinimaxModel(config, fallback) ?? fallback;
    key = `${legacy.providerId}/${legacy.modelId}`;
  }
  const parsed = parseSourceQualifiedModelKey(key);
  if (!parsed) {
    throw new CronRepositoryError(
      'CRON_INVALID',
      'Invalid scheduled task model configuration',
    );
  }
  const legacy = resolveLegacyMinimaxModel(config, parsed) ?? parsed;
  return {
    providerId: legacy.providerId,
    modelId: legacy.modelId,
    managed: isManagedProviderRoute(config, legacy.providerId),
  };
}

async function validateManagedRevision(
  routing: ModelRouteCoordinator,
  expectedRevision: number | undefined,
): Promise<void> {
  if (expectedRevision === undefined) return;
  const snapshot = await routing.accountSnapshot();
  if (!snapshot) {
    throw new ModelRouteError({
      status: 503,
      code: 'IDENTITY_UNVERIFIED',
      message: 'The account directory is unavailable; retry before saving the scheduled task.',
    });
  }
  if (snapshot.revision !== expectedRevision) {
    throw new ModelRouteError({
      status: 409,
      code: 'ACTIVE_ACCOUNT_CHANGED',
      message: 'The account list changed; review the scheduled task source and save again.',
      snapshot,
    });
  }
}

function validateSingleHostRevision(expectedRevision: number | undefined): void {
  if (expectedRevision === undefined || expectedRevision === 0) return;
  throw new ModelRouteError({
    status: 409,
    code: 'ACTIVE_ACCOUNT_CHANGED',
    message: 'The active account changed; refresh and confirm before saving again.',
  });
}

async function resolveAndPersist(input: {
  readonly routing: ModelRouteCoordinator;
  readonly managedHost: boolean;
  readonly effective: EffectiveCronModel;
  readonly intent: ModelSource;
  readonly expectedRevision: number | undefined;
}): Promise<ModelSource> {
  const { routing, managedHost, effective, intent, expectedRevision } = input;
  if (!managedHost) validateSingleHostRevision(expectedRevision);
  const resolved = await routing.resolveSelection({
    providerId: effective.providerId,
    modelId: effective.modelId,
    modelSource: intent,
    ...(expectedRevision !== undefined ? { expectedAccountRevision: expectedRevision } : {}),
  });
  if (!managedHost) return resolved.modelSource;
  if (!effective.managed) {
    if (resolved.modelSource.kind !== 'provider-owned') {
      throw new ModelRouteError({
        status: 400,
        code: 'MODEL_SOURCE_UNAVAILABLE',
        message: 'A local or provider-owned model cannot bind an official account source.',
      });
    }
    return { kind: 'provider-owned' };
  }
  if (resolved.modelSource.kind === 'pinned') return resolved.modelSource;
  if (
    resolved.modelSource.kind === 'follow-active' &&
    resolved.executionRoute.kind === 'managed'
  ) {
    return {
      kind: 'pinned',
      accountRef: resolved.executionRoute.principal.accountRef,
    };
  }
  throw new ModelRouteError({
    status: 400,
    code: 'MODEL_SOURCE_UNAVAILABLE',
    message: 'An official managed model requires an account source.',
  });
}
