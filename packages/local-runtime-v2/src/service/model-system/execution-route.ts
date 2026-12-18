import type { PrincipalBinding } from './managed-accounts-contract.js';
import type { ModelSource } from './model-source.js';

/** 一次已接受请求的不可变执行路由（非秘密，可随队列持久化）。 */
export type ExecutionRoute =
  | { readonly kind: 'managed'; readonly principal: PrincipalBinding }
  | {
      readonly kind: 'provider-owned';
      readonly providerId: string;
      readonly routeRevision: string;
    };

export interface AcceptedModelChoice {
  readonly providerId: string;
  readonly modelId: string;
  readonly modelSource: ModelSource;
  readonly executionRoute: ExecutionRoute;
}

export function isManagedExecutionRoute(
  route: ExecutionRoute,
): route is Extract<ExecutionRoute, { readonly kind: 'managed' }> {
  return route.kind === 'managed';
}

export function isProviderOwnedExecutionRoute(
  route: ExecutionRoute,
): route is Extract<ExecutionRoute, { readonly kind: 'provider-owned' }> {
  return route.kind === 'provider-owned';
}

export function executionRoutesEqual(left: ExecutionRoute, right: ExecutionRoute): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'managed' && right.kind === 'managed') {
    return (
      left.principal.accountRef === right.principal.accountRef &&
      left.principal.authorizationRevision === right.principal.authorizationRevision
    );
  }
  if (left.kind === 'provider-owned' && right.kind === 'provider-owned') {
    return left.providerId === right.providerId && left.routeRevision === right.routeRevision;
  }
  return false;
}

export function readExecutionRoute(value: unknown): ExecutionRoute | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('executionRoute must be an object');
  }
  const record = value as Record<string, unknown>;
  if (record.kind === 'managed') {
    const principal = record.principal;
    if (typeof principal !== 'object' || principal === null || Array.isArray(principal)) {
      throw new Error('executionRoute.principal must be an object');
    }
    const fields = principal as Record<string, unknown>;
    if (
      typeof fields.accountRef !== 'string' ||
      !fields.accountRef ||
      typeof fields.authorizationRevision !== 'string' ||
      !fields.authorizationRevision
    ) {
      throw new Error('executionRoute.principal is invalid');
    }
    return {
      kind: 'managed',
      principal: {
        accountRef: fields.accountRef,
        authorizationRevision: fields.authorizationRevision,
      },
    };
  }
  if (record.kind === 'provider-owned') {
    if (
      typeof record.providerId !== 'string' ||
      !record.providerId ||
      typeof record.routeRevision !== 'string' ||
      !record.routeRevision
    ) {
      throw new Error('executionRoute provider-owned fields are invalid');
    }
    return {
      kind: 'provider-owned',
      providerId: record.providerId,
      routeRevision: record.routeRevision,
    };
  }
  throw new Error('executionRoute.kind is invalid');
}
