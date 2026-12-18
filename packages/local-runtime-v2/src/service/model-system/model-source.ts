import { createHash } from 'node:crypto';

import { resolveProviderAuthMode } from '@mavis/config';

import type { LocalRuntimeConfig } from './contracts.js';
import { parseProviderId } from './resolution/model-key.js';
import { MANAGED_MINIMAX_PROVIDER_ID, MINIMAX_API_PROVIDER_ID } from './identity.js';

/** 跨端统一的模型来源意图；客户端传来的只是意图，路由类别由服务端判定。 */
export type ModelSource =
  | { readonly kind: 'follow-active' }
  | { readonly kind: 'pinned'; readonly accountRef: string }
  | { readonly kind: 'provider-owned' };

/** 选择、创建、发送与排队请求可携带的来源字段。 */
export interface ModelSourceRequestFields {
  readonly modelSource?: ModelSource;
  readonly expectedAccountRevision?: number;
}

const MAX_ACCOUNT_REF_LENGTH = 200;

export function readModelSource(
  value: unknown,
  field = 'modelSource',
): ModelSource | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ModelSourceValidationError(`${field} must be an object`);
  }
  const kind = (value as Record<string, unknown>).kind;
  if (kind === 'follow-active') return { kind: 'follow-active' };
  if (kind === 'provider-owned') return { kind: 'provider-owned' };
  if (kind === 'pinned') {
    const accountRef = readAccountRef((value as Record<string, unknown>).accountRef, field);
    return { kind: 'pinned', accountRef };
  }
  throw new ModelSourceValidationError(
    `${field}.kind must be one of follow-active, pinned or provider-owned`,
  );
}

export function isValidModelSource(value: unknown): value is ModelSource {
  try {
    readModelSource(value);
    return value !== undefined && value !== null;
  } catch {
    return false;
  }
}

export function modelSourcesEqual(
  left: ModelSource | undefined,
  right: ModelSource | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.kind !== right.kind) return false;
  return left.kind !== 'pinned' || right.kind !== 'pinned'
    ? true
    : left.accountRef === right.accountRef;
}

export function readExpectedAccountRevision(value: unknown, field = 'expectedAccountRevision'): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ModelSourceValidationError(`${field} must be a non-negative integer`);
  }
  return value;
}

export class ModelSourceValidationError extends Error {
  override name = 'ModelSourceValidationError';
}

function readAccountRef(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new ModelSourceValidationError(`${field}.accountRef must be a string`);
  }
  if (
    value.length === 0 ||
    value.length > MAX_ACCOUNT_REF_LENGTH ||
    value !== value.trim() ||
    /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new ModelSourceValidationError(`${field}.accountRef is invalid`);
  }
  return value;
}

/**
 * Whether a provider/model consumes the host's managed official account
 * credentials. Everything else (own API key, custom providers, OAuth
 * providers, local endpoints) is provider-owned and must never receive an
 * official account binding.
 */
export function isManagedProviderRoute(
  config: LocalRuntimeConfig,
  providerId: string,
  modelId?: string,
): boolean {
  if (!providerId || providerId === MINIMAX_API_PROVIDER_ID) return false;
  if (providerId === MANAGED_MINIMAX_PROVIDER_ID && config.minimaxModelSource === 'minimax_api_key') {
    return false;
  }
  const parsed = parseProviderId(providerId);
  if (parsed?.source === 'minimax_api' || parsed?.source === 'custom_provider') return false;
  const provider = config.provider?.[providerId];
  if (!provider) return false;
  if (
    providerId === MANAGED_MINIMAX_PROVIDER_ID &&
    isLegacyManagedBaseUrl(provider.options?.baseURL)
  ) {
    return false;
  }
  if (modelId !== undefined) {
    const model = provider.models?.[modelId];
    if (modelId && model && model.enabled === false) return false;
  }
  return (
    resolveProviderAuthMode({
      authMode: provider.options?.authMode,
      baseURL: provider.options?.baseURL,
    }).authMode === 'managed-login'
  );
}

function isLegacyManagedBaseUrl(baseUrl: string | undefined): boolean {
  const value = baseUrl?.trim().toLowerCase() ?? '';
  if (!value) return false;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host.includes('minimax-legacy');
  } catch {
    return value.includes('minimax-legacy');
  }
}

/**
 * Legacy rows/requests without an explicit source: official managed models
 * follow the active account; every other channel is provider-owned.
 */
export function legacyModelSourceForRoute(
  config: LocalRuntimeConfig,
  providerId: string,
  modelId?: string,
): ModelSource {
  return isManagedProviderRoute(config, providerId, modelId)
    ? { kind: 'follow-active' }
    : { kind: 'provider-owned' };
}

/**
 * Non-secret provider route revision. Tracks target, channel and configuration
 * identity only; never hashes API keys or header values.
 */
export function providerOwnedRouteRevision(
  config: LocalRuntimeConfig,
  providerId: string,
  modelId?: string,
): string {
  const parsed = parseProviderId(providerId);
  const provider = parsed?.source === 'custom_provider'
    ? config.custom_provider?.[parsed.providerKey]
    : config.provider?.[providerId];
  const auth = resolveProviderAuthMode({
    authMode: provider?.options?.authMode,
    baseURL: provider?.options?.baseURL,
  });
  const model = modelId ? provider?.models?.[modelId] : undefined;
  const identity = {
    providerId,
    providerKey: parsed?.providerKey,
    source: parsed?.source,
    api: parsed?.source === 'custom_provider' ? provider?.api : provider?.api,
    baseURL: provider?.options?.baseURL ?? config.minimax_api?.baseURL,
    authMode: auth.authMode,
    managedBaseUrl: auth.managedBaseURL,
    minimaxModelSource: config.minimaxModelSource,
    modelId: modelId ?? null,
    modelEnabled: model?.enabled !== false,
  };
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex').slice(0, 32);
}
