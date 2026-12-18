import { readExpectedAccountRevision, readModelSource, type ModelSource } from './model-source.js';
import { readExecutionRoute, type ExecutionRoute } from './execution-route.js';

/** Non-secret execution identity accepted with one model selection. */
export interface AcceptedAccountBinding {
  readonly modelSource: ModelSource;
  readonly executionRoute: ExecutionRoute;
}

/** Raw wire intent carried from the request model into Turn admission. */
export interface RawAccountRequest {
  readonly modelSource?: unknown;
  readonly expectedAccountRevision?: unknown;
}

const ACCOUNT_REQUEST_FIELD = 'accountRequest';
const ACCOUNT_BINDING_FIELD = 'accountBinding';

export function attachAccountRequest<T extends object>(
  selection: T,
  request: RawAccountRequest,
): T {
  if (request.modelSource === undefined && request.expectedAccountRevision === undefined) {
    return selection;
  }
  return {
    ...selection,
    [ACCOUNT_REQUEST_FIELD]: {
      ...(request.modelSource !== undefined ? { modelSource: request.modelSource } : {}),
      ...(request.expectedAccountRevision !== undefined
        ? { expectedAccountRevision: request.expectedAccountRevision }
        : {}),
    },
  };
}

export function readAccountRequest(model: unknown): RawAccountRequest | undefined {
  if (!isRecord(model)) return undefined;
  const raw = model[ACCOUNT_REQUEST_FIELD];
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw new Error('accountRequest must be an object');
  return {
    ...(raw.modelSource !== undefined ? { modelSource: raw.modelSource } : {}),
    ...(raw.expectedAccountRevision !== undefined
      ? { expectedAccountRevision: raw.expectedAccountRevision }
      : {}),
  };
}

export function attachAccountBinding<T extends object>(
  model: T,
  binding: AcceptedAccountBinding,
): T {
  return { ...model, [ACCOUNT_BINDING_FIELD]: binding };
}

export function stripAccountBinding<T extends object>(model: T): T {
  if (!Object.hasOwn(model, ACCOUNT_BINDING_FIELD)) return model;
  const { [ACCOUNT_BINDING_FIELD]: _removed, ...rest } = model as T & {
    readonly [ACCOUNT_BINDING_FIELD]?: unknown;
  };
  void _removed;
  return rest as T;
}

export function readAccountBinding(model: unknown): AcceptedAccountBinding | undefined {
  if (!isRecord(model)) return undefined;
  const raw = model[ACCOUNT_BINDING_FIELD];
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) throw new Error('accountBinding must be an object');
  return {
    modelSource: readModelSource(raw.modelSource, 'accountBinding.modelSource') ?? assertSource(raw.modelSource),
    executionRoute: readExecutionRoute(raw.executionRoute) ?? assertRoute(raw.executionRoute),
  };
}

/** Reads only the wire intent from a raw request model, ignoring unrelated fields. */
export function readWireAccountRequest(model: unknown): RawAccountRequest | undefined {
  if (!isRecord(model)) return undefined;
  const source = model.modelSource;
  const expected = model.expectedAccountRevision;
  if (source === undefined && expected === undefined) return undefined;
  return {
    ...(source !== undefined ? { modelSource: source } : {}),
    ...(expected !== undefined ? { expectedAccountRevision: expected } : {}),
  };
}

export function validateRawAccountRequest(request: RawAccountRequest | undefined): {
  readonly modelSource?: ModelSource;
  readonly expectedAccountRevision?: number;
} {
  if (!request) return {};
  return {
    ...(request.modelSource !== undefined
      ? { modelSource: readModelSource(request.modelSource) }
      : {}),
    ...(request.expectedAccountRevision !== undefined
      ? {
          expectedAccountRevision: readExpectedAccountRevision(
            request.expectedAccountRevision,
          ),
        }
      : {}),
  };
}

export function stripAccountRequest<T extends object>(model: T): T {
  if (!Object.hasOwn(model, ACCOUNT_REQUEST_FIELD)) return model;
  const { [ACCOUNT_REQUEST_FIELD]: _removed, ...rest } = model as T & {
    readonly [ACCOUNT_REQUEST_FIELD]?: unknown;
  };
  void _removed;
  return rest as T;
}

function assertSource(value: unknown): ModelSource {
  if (value === undefined) throw new Error('accountBinding.modelSource is required');
  const source = readModelSource(value, 'accountBinding.modelSource');
  if (!source) throw new Error('accountBinding.modelSource is required');
  return source;
}

function assertRoute(value: unknown): ExecutionRoute {
  if (value === undefined) throw new Error('accountBinding.executionRoute is required');
  const route = readExecutionRoute(value);
  if (!route) throw new Error('accountBinding.executionRoute is required');
  return route;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
