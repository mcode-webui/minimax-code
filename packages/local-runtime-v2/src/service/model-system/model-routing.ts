import type { LocalRuntimeAuthContext } from '../../infra/config/auth-context.js';
import { LocalModelProviderError } from './contracts.js';
import type { LocalRuntimeConfig } from './contracts.js';
import {
  MANAGED_ACCOUNTS_ERROR_CODES,
  ManagedAccountsPortError,
  SINGLE_ACCOUNT_AUTHORIZATION_REVISION,
  SINGLE_ACCOUNT_HOST_REF,
  type BoundAuth,
  type ManagedAccountsPort,
  type ManagedAccountsSnapshot,
  type ManagedAccountsErrorCode,
  type PrincipalBinding,
  type ManagedSource,
} from './managed-accounts-contract.js';
import {
  isManagedExecutionRoute,
  isProviderOwnedExecutionRoute,
  type ExecutionRoute,
} from './execution-route.js';
import {
  isManagedProviderRoute,
  legacyModelSourceForRoute,
  providerOwnedRouteRevision,
  readExpectedAccountRevision,
  readModelSource,
  type ModelSource,
} from './model-source.js';
import { parseSourceQualifiedModelKey } from './resolution/model-key.js';
import type { BoundAuthScope } from './turn-auth-context.js';

export interface ModelRouteErrorDetails {
  readonly snapshot?: ManagedAccountsSnapshot;
  readonly accountRef?: string;
  readonly authorizationRevision?: string;
}

/** Domain error for account/source failures; preserves structured reasonCode for callers. */
export class ModelRouteError extends LocalModelProviderError {
  readonly snapshot?: ManagedAccountsSnapshot;
  readonly accountRef?: string;
  readonly authorizationRevision?: string;
  readonly reasonCode: string;

  constructor(input: {
    readonly status: number;
    readonly code: string;
    readonly message: string;
    readonly snapshot?: ManagedAccountsSnapshot;
    readonly accountRef?: string;
    readonly authorizationRevision?: string;
  }) {
    super(input.status, input.message, input.code);
    this.name = 'ModelRouteError';
    this.reasonCode = input.code;
    this.snapshot = input.snapshot;
    this.accountRef = input.accountRef;
    this.authorizationRevision = input.authorizationRevision;
  }
}

export interface TurnAccountContext {
  readonly route: ExecutionRoute;
  readonly modelSource: ModelSource;
  readonly bound?: BoundAuth;
  readonly scope: BoundAuthScope;
}

export interface ModelRouteCoordinator {
  /** True only when the host injected a real multi-account port. */
  readonly hasManagedAccountsHost: boolean;
  /** Bind an accepted selection to an immutable execution route. */
  resolveSelection(input: {
    readonly providerId: string;
    readonly modelId?: string;
    readonly modelSource?: unknown;
    readonly expectedAccountRevision?: unknown;
    readonly previousSource?: ModelSource;
    readonly previousModelKey?: string;
  }): Promise<{ readonly modelSource: ModelSource; readonly executionRoute: ExecutionRoute }>;
  /** Re-check an accepted route against current provider configuration before execution. */
  verifyAcceptedRoute(input: {
    readonly route: ExecutionRoute;
    readonly providerId: string;
    readonly modelId?: string;
  }): void;
  /** Open a route to a credential projection bound to the same authorization round. */
  open(route: ExecutionRoute): Promise<BoundAuth | undefined>;
  /** Account snapshot for catalog rows; only explicit hosts list accounts. */
  accountSnapshot(): Promise<ManagedAccountsSnapshot | undefined>;
  /** Active turn route lookup for derived official calls. */
  activeRoute(sessionId: string): ExecutionRoute | undefined;
  registerActiveRoute(sessionId: string, route: ExecutionRoute): () => void;
  registerTurnScope(
    turnId: string,
    context: TurnAccountContext,
    release?: () => void,
  ): void;
  turnScope(turnId: string): BoundAuthScope | undefined;
  releaseTurnScope(turnId: string): void;
  /**
   * Resolve the credential projection for one model call:
   * 1. the exact Turn binding when present,
   * 2. the active parent route for derived official calls,
   * 3. otherwise a fresh binding from the Session's stored source.
   */
  authForExecution(input: {
    readonly sessionId: string;
    readonly turnId?: string;
    readonly providerId: string;
    readonly modelId?: string;
    readonly route?: ExecutionRoute;
  }): Promise<{
    readonly modelSource: ModelSource;
    readonly executionRoute: ExecutionRoute;
    readonly bound?: BoundAuth;
  }>;
}

export interface CreateModelRouteCoordinatorOptions {
  readonly config: () => LocalRuntimeConfig;
  readonly managedAccounts?: ManagedAccountsPort;
  readonly authContextGetter?: () => LocalRuntimeAuthContext | undefined;
  readonly authContextInvalidator?: (
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ) => void | Promise<void>;
  readonly readSession?: (sessionId: string) => Promise<
    | {
        readonly modelSource?: ModelSource;
        readonly effectiveModel?: string | null;
      }
    | undefined
  >;
}

export function createModelRouteCoordinator(
  options: CreateModelRouteCoordinatorOptions,
): ModelRouteCoordinator {
  const explicitPort = options.managedAccounts;
  const port = explicitPort ?? createSingleAccountPort(options);
  const activeRoutes = new Map<
    string,
    Array<{ readonly entry: object; readonly route: ExecutionRoute }>
  >();
  const turnScopes = new Map<
    string,
    { readonly context: TurnAccountContext; readonly release?: () => void }
  >();

  const snapshot = async (): Promise<ManagedAccountsSnapshot | undefined> => {
    if (!explicitPort) return undefined;
    try {
      return await explicitPort.snapshot();
    } catch {
      // Account catalog failure must not take down local or provider-owned rows.
      return undefined;
    }
  };

  return {
    hasManagedAccountsHost: explicitPort !== undefined,
    async resolveSelection(input) {
      const config = options.config();
      const source = normalizeModelSource({
        config,
        providerId: input.providerId,
        modelId: input.modelId,
        modelSource: input.modelSource,
        previousSource: input.previousSource,
        previousModelKey: input.previousModelKey,
      });
      const expectedRevision = readExpectedAccountRevision(input.expectedAccountRevision);
      if (isManagedProviderRoute(config, input.providerId, input.modelId)) {
        const principal = await bindManagedSource(port, explicitPort !== undefined, source, expectedRevision);
        return {
          modelSource: source,
          executionRoute: { kind: 'managed', principal },
        };
      }
      return {
        modelSource: source,
        executionRoute: providerOwnedRoute(config, input.providerId, input.modelId),
      };
    },
    verifyAcceptedRoute(input) {
      const config = options.config();
      const managed = isManagedProviderRoute(config, input.providerId, input.modelId);
      if (isManagedExecutionRoute(input.route)) {
        if (!managed) {
          throw new ModelRouteError({
            status: 409,
            code: 'MODEL_SOURCE_UNAVAILABLE',
            message:
              'This model channel changed after the request was accepted; select the model again.',
            accountRef: input.route.principal.accountRef,
            authorizationRevision: input.route.principal.authorizationRevision,
          });
        }
        return;
      }
      if (isProviderOwnedExecutionRoute(input.route)) {
        if (managed) {
          throw new ModelRouteError({
            status: 409,
            code: 'MODEL_SOURCE_UNAVAILABLE',
            message:
              'This model channel changed after the request was accepted; select the model again.',
          });
        }
        const current = providerOwnedRouteRevision(config, input.providerId, input.modelId);
        if (input.route.routeRevision !== current) {
          throw new ModelRouteError({
            status: 409,
            code: 'MODEL_SOURCE_UNAVAILABLE',
            message:
              'The provider configuration changed after the request was accepted; select the model again.',
          });
        }
      }
    },
    async open(route) {
      const config = options.config();
      if (isProviderOwnedExecutionRoute(route)) {
        // Provider-owned routes are re-verified against provider/model config by
        // verifyAcceptedRoute before open; they carry no host account credentials.
        void config;
        return undefined;
      }
      let bound: BoundAuth;
      try {
        bound = await port.open(route.principal);
      } catch (error) {
        throw routeErrorFrom(error);
      }
      if (
        bound.binding.accountRef !== route.principal.accountRef ||
        bound.binding.authorizationRevision !== route.principal.authorizationRevision
      ) {
        throw new ModelRouteError({
          status: 409,
          code: 'AUTHORIZATION_CHANGED',
          message: 'The account authorization changed; re-authorize before sending again.',
          accountRef: route.principal.accountRef,
          authorizationRevision: route.principal.authorizationRevision,
        });
      }
      return bound;
    },
    accountSnapshot: snapshot,
    activeRoute(sessionId) {
      const entries = activeRoutes.get(sessionId);
      return entries?.[entries.length - 1]?.route;
    },
    registerActiveRoute(sessionId, route) {
      const entry = {};
      const entries = activeRoutes.get(sessionId) ?? [];
      entries.push({ entry, route });
      activeRoutes.set(sessionId, entries);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const current = activeRoutes.get(sessionId);
        if (!current) return;
        const index = current.findIndex((candidate) => candidate.entry === entry);
        if (index < 0) return;
        current.splice(index, 1);
        if (current.length === 0) activeRoutes.delete(sessionId);
      };
    },
    registerTurnScope(turnId, context, release) {
      turnScopes.set(turnId, { context, ...(release ? { release } : {}) });
    },
    turnScope(turnId) {
      return turnScopes.get(turnId)?.context.scope;
    },
    releaseTurnScope(turnId) {
      const current = turnScopes.get(turnId);
      if (!current) return;
      turnScopes.delete(turnId);
      current.release?.();
    },
    async authForExecution(input) {
      const config = options.config();
      const managed = isManagedProviderRoute(config, input.providerId, input.modelId);
      if (input.route) {
        this.verifyAcceptedRoute({
          route: input.route,
          providerId: input.providerId,
          ...(input.modelId ? { modelId: input.modelId } : {}),
        });
        const bound = await this.open(input.route);
        return {
          modelSource: modelSourceOfRoute(input.route),
          executionRoute: input.route,
          ...(bound ? { bound } : {}),
        };
      }
      const turnAccount = input.turnId
        ? turnScopes.get(input.turnId)?.context
        : undefined;
      if (turnAccount) {
        const turnManaged = isManagedExecutionRoute(turnAccount.route);
        if (turnManaged === managed) {
          if (turnManaged) {
            this.verifyAcceptedRoute({
              route: turnAccount.route,
              providerId: input.providerId,
              ...(input.modelId ? { modelId: input.modelId } : {}),
            });
          }
          return {
            modelSource: turnAccount.modelSource,
            executionRoute: turnAccount.route,
            ...(turnAccount.bound ? { bound: turnAccount.bound } : {}),
          };
        }
        // A provider-owned parent Turn cannot silently fund an official auxiliary
        // model from whichever account happens to be active.
        if (managed && !turnManaged) {
          throw unconfirmedAuxiliarySourceError();
        }
      }
      const activeEntries = activeRoutes.get(input.sessionId);
      const active = activeEntries?.[activeEntries.length - 1]?.route;
      if (active && isProviderOwnedExecutionRoute(active) && managed) {
        throw unconfirmedAuxiliarySourceError();
      }
      if (managed && active && isManagedExecutionRoute(active)) {
        this.verifyAcceptedRoute({
          route: active,
          providerId: input.providerId,
          ...(input.modelId ? { modelId: input.modelId } : {}),
        });
        const bound = await this.open(active);
        return {
          modelSource: modelSourceOfRoute(active),
          executionRoute: active,
          ...(bound ? { bound } : {}),
        };
      }
      const session = await options.readSession?.(input.sessionId);
      const sessionSource =
        session?.modelSource ??
        legacySourceFromSessionModel(config, session?.effectiveModel);
      if (managed && sessionSource?.kind === 'provider-owned') {
        throw unconfirmedAuxiliarySourceError();
      }
      const inheritedSource =
        sessionSource &&
        ((managed &&
          (sessionSource.kind === 'pinned' || sessionSource.kind === 'follow-active')) ||
          (!managed && sessionSource.kind === 'provider-owned'))
          ? sessionSource
          : undefined;
      const resolved = await this.resolveSelection({
        providerId: input.providerId,
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(inheritedSource ? { modelSource: inheritedSource } : {}),
        ...(session?.modelSource ? { previousSource: session.modelSource } : {}),
        ...(session?.effectiveModel ? { previousModelKey: session.effectiveModel } : {}),
      });
      const bound = await this.open(resolved.executionRoute);
      return {
        modelSource: resolved.modelSource,
        executionRoute: resolved.executionRoute,
        ...(bound ? { bound } : {}),
      };
    },
  };
}

function unconfirmedAuxiliarySourceError(): ModelRouteError {
  return new ModelRouteError({
    status: 409,
    code: 'MODEL_SOURCE_UNAVAILABLE',
    message:
      'An official auxiliary model is unavailable for a provider-owned session; select an official source before using it.',
  });
}

function legacySourceFromSessionModel(
  config: LocalRuntimeConfig,
  effectiveModel: string | null | undefined,
): ModelSource | undefined {
  if (!effectiveModel) return undefined;
  const parsed = parseSourceQualifiedModelKey(effectiveModel);
  if (!parsed) return undefined;
  return legacyModelSourceForRoute(config, parsed.providerId, parsed.modelId);
}

function normalizeModelSource(input: {
  readonly config: LocalRuntimeConfig;
  readonly providerId: string;
  readonly modelId?: string;
  readonly modelSource?: unknown;
  readonly previousSource?: ModelSource;
  readonly previousModelKey?: string;
}): ModelSource {
  const managed = isManagedProviderRoute(input.config, input.providerId, input.modelId);
  let explicit: ModelSource | undefined;
  try {
    explicit = readModelSource(input.modelSource);
  } catch (error) {
    throw new ModelRouteError({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: error instanceof Error ? error.message : 'Invalid model source',
    });
  }
  if (explicit) {
    if (managed && explicit.kind === 'provider-owned') {
      throw new ModelRouteError({
        status: 400,
        code: 'MODEL_SOURCE_UNAVAILABLE',
        message: 'An official managed model cannot use a provider-owned source.',
      });
    }
    if (!managed && explicit.kind !== 'provider-owned') {
      throw new ModelRouteError({
        status: 400,
        code: 'MODEL_SOURCE_UNAVAILABLE',
        message: 'A local or provider-owned model cannot bind an official account source.',
      });
    }
    return explicit;
  }
  const modelKey = input.modelId
    ? `${input.providerId}/${input.modelId}`
    : undefined;
  if (
    input.previousSource &&
    modelKey !== undefined &&
    input.previousModelKey === modelKey
  ) {
    const previous = input.previousSource;
    const compatible =
      (managed &&
        (previous.kind === 'follow-active' || previous.kind === 'pinned')) ||
      (!managed && previous.kind === 'provider-owned');
    if (compatible) return previous;
    // The same saved model moved to an incompatible channel (for example an
    // official model configured as API-key, or a local model moved to official).
    // Never silently fall back to follow-active/provider-owned and charge someone:
    // ask the user to confirm the new channel/source explicitly.
    throw new ModelRouteError({
      status: 409,
      code: 'MODEL_SOURCE_UNAVAILABLE',
      message:
        'The model channel changed for the saved session; choose the model source again before sending.',
    });
  }
  return legacyModelSourceForRoute(input.config, input.providerId, input.modelId);
}

async function bindManagedSource(
  port: ManagedAccountsPort,
  explicitHost: boolean,
  source: ModelSource,
  expectedRevision: number | undefined,
): Promise<PrincipalBinding> {
  const managedSource: ManagedSource =
    source.kind === 'pinned' ? source : { kind: 'follow-active' };
  let principal: PrincipalBinding;
  try {
    principal = await port.bind(managedSource, expectedRevision);
  } catch (error) {
    throw routeErrorFrom(error);
  }
  if (
    typeof principal?.accountRef !== 'string' ||
    !principal.accountRef.trim() ||
    typeof principal?.authorizationRevision !== 'string' ||
    !principal.authorizationRevision.trim()
  ) {
    throw new ModelRouteError({
      status: 409,
      code: 'IDENTITY_UNVERIFIED',
      message: 'The host returned an invalid account binding.',
    });
  }
  if (managedSource.kind === 'pinned' && principal.accountRef !== managedSource.accountRef) {
    throw new ModelRouteError({
      status: 409,
      code: 'ACCOUNT_UNAVAILABLE',
      message: 'The pinned account binding did not match the selected account.',
      accountRef: managedSource.accountRef,
    });
  }
  if (!explicitHost && principal.accountRef !== SINGLE_ACCOUNT_HOST_REF) {
    throw new ModelRouteError({
      status: 409,
      code: 'MODEL_SOURCE_UNAVAILABLE',
      message: 'Pinned account sources require a multi-account host.',
    });
  }
  return {
    accountRef: principal.accountRef,
    authorizationRevision: principal.authorizationRevision,
  };
}

function providerOwnedRoute(
  config: LocalRuntimeConfig,
  providerId: string,
  modelId?: string,
): ExecutionRoute {
  return {
    kind: 'provider-owned',
    providerId,
    routeRevision: providerOwnedRouteRevision(config, providerId, modelId),
  };
}

function routeErrorFrom(error: unknown): ModelRouteError {
  if (error instanceof ModelRouteError) return error;
  if (error instanceof ManagedAccountsPortError) {
    const code: ManagedAccountsErrorCode = MANAGED_ACCOUNTS_ERROR_CODES.has(error.code)
      ? error.code
      : 'ACCOUNT_UNAVAILABLE';
    return new ModelRouteError({
      status: statusForManagedError(code),
      code,
      message: error.message,
      ...(error.snapshot ? { snapshot: error.snapshot } : {}),
      ...(error.accountRef ? { accountRef: error.accountRef } : {}),
      ...(error.authorizationRevision
        ? { authorizationRevision: error.authorizationRevision }
        : {}),
    });
  }
  const code = readErrorCode(error);
  if (code && MANAGED_ACCOUNTS_ERROR_CODES.has(code as ManagedAccountsErrorCode)) {
    const domainCode = code as ManagedAccountsErrorCode;
    return new ModelRouteError({
      status: statusForManagedError(domainCode),
      code: domainCode,
      message: error instanceof Error ? error.message : 'Account binding failed',
    });
  }
  return new ModelRouteError({
    status: 409,
    code: 'ACCOUNT_UNAVAILABLE',
    message: error instanceof Error ? error.message : 'Account binding failed',
  });
}

function readErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = Reflect.get(error, 'code');
  return typeof code === 'string' && code ? code : undefined;
}

function statusForManagedError(code: ManagedAccountsErrorCode): number {
  switch (code) {
    case 'ACTIVE_ACCOUNT_CHANGED':
    case 'ACCOUNT_UNAVAILABLE':
    case 'AUTHORIZATION_CHANGED':
      return 409;
    case 'REAUTH_REQUIRED':
      return 401;
    case 'IDENTITY_UNVERIFIED':
      return 503;
    case 'MODEL_SOURCE_UNAVAILABLE':
      return 400;
  }
}

function createSingleAccountPort(options: CreateModelRouteCoordinatorOptions): ManagedAccountsPort {
  const snapshot = (): ManagedAccountsSnapshot => {
    const auth = options.authContextGetter?.();
    const ready =
      Boolean(auth?.accessToken?.trim()) &&
      auth?.authState !== 'logged_out' &&
      auth?.authState !== 'pending';
    return {
      revision: 0,
      ...(ready ? { activeRef: SINGLE_ACCOUNT_HOST_REF } : {}),
      accounts: [],
    };
  };
  return {
    snapshot: async () => snapshot(),
    async bind(source, expectedRevision) {
      if (source.kind === 'pinned') {
        throw new ManagedAccountsPortError({
          code: 'MODEL_SOURCE_UNAVAILABLE',
          message: 'Pinned account sources require a multi-account host.',
          accountRef: source.accountRef,
        });
      }
      if (expectedRevision !== undefined && expectedRevision !== 0) {
        throw new ManagedAccountsPortError({
          code: 'ACTIVE_ACCOUNT_CHANGED',
          message: 'The active account changed; refresh and confirm before sending again.',
          snapshot: snapshot(),
        });
      }
      return {
        accountRef: SINGLE_ACCOUNT_HOST_REF,
        authorizationRevision: SINGLE_ACCOUNT_AUTHORIZATION_REVISION,
      };
    },
    async open(binding) {
      if (
        binding.accountRef !== SINGLE_ACCOUNT_HOST_REF ||
        binding.authorizationRevision !== SINGLE_ACCOUNT_AUTHORIZATION_REVISION
      ) {
        throw new ManagedAccountsPortError({
          code: 'AUTHORIZATION_CHANGED',
          message: 'The account authorization changed; re-authorize before sending again.',
          accountRef: binding.accountRef,
          authorizationRevision: binding.authorizationRevision,
        });
      }
      const getter = options.authContextGetter ?? (() => undefined);
      const invalidator = options.authContextInvalidator ?? (() => undefined);
      return {
        binding,
        authContextGetter: () => getter(),
        authContextInvalidator: (rejected, loginEpoch) => invalidator(rejected, loginEpoch),
      };
    },
  };
}

function modelSourceOfRoute(route: ExecutionRoute): ModelSource {
  if (route.kind === 'provider-owned') return { kind: 'provider-owned' };
  return { kind: 'follow-active' };
}
