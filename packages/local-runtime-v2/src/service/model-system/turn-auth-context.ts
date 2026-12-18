import { AsyncLocalStorage } from 'node:async_hooks';

import type { LocalRuntimeAuthContext } from '../../infra/config/auth-context.js';

/** 一个 Turn 内共享的账号绑定认证投影。 */
export interface BoundAuthScope {
  readonly authContextGetter: () => LocalRuntimeAuthContext | undefined;
  readonly authContextInvalidator: (
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ) => void | Promise<void>;
  readonly accountRef?: string;
  readonly authorizationRevision?: string;
}

const boundAuthStorage = new AsyncLocalStorage<BoundAuthScope>();

/** 在指定账号绑定上下文中运行同一次模型请求派生的官方调用（安全审查、配额等）。 */
export function runWithBoundAuth<T>(scope: BoundAuthScope | undefined, action: () => T): T {
  return scope ? boundAuthStorage.run(scope, action) : action();
}

export function currentBoundAuth(): BoundAuthScope | undefined {
  return boundAuthStorage.getStore();
}

/** Resolve the authoritative auth for one request: a bound scope wins over caller snapshots. */
export function resolveScopedAuth(
  fallbackAuth: LocalRuntimeAuthContext | undefined,
): { readonly bounded: boolean; readonly auth: LocalRuntimeAuthContext | undefined } {
  const bound = boundAuthStorage.getStore();
  return bound
    ? { bounded: true, auth: bound.authContextGetter() }
    : { bounded: false, auth: fallbackAuth };
}

/** True inside a Turn/request that carries an explicit BoundAuth scope. */
export function hasScopedBoundAuth(): boolean {
  return boundAuthStorage.getStore() !== undefined;
}

/** A scoped credential is usable only when it still carries a live, non-pending token. */
export function isUsableScopedAuth(
  auth: LocalRuntimeAuthContext | undefined,
): auth is LocalRuntimeAuthContext & { readonly accessToken: string } {
  return (
    Boolean(auth?.accessToken?.trim()) &&
    auth?.authState !== 'pending' &&
    auth?.authState !== 'logged_out'
  );
}

/** 读取当前调用链的账号认证；存在绑定时不回读宿主全局身份。 */
export function readScopedAuth(
  fallback: (() => LocalRuntimeAuthContext | undefined) | undefined,
): LocalRuntimeAuthContext | undefined {
  const bound = boundAuthStorage.getStore();
  return bound ? bound.authContextGetter() : fallback?.();
}

export function readScopedInvalidator(
  fallback:
    | ((rejectedAccessToken: string, loginEpoch?: string) => void | Promise<void>)
    | undefined,
): ((rejectedAccessToken: string, loginEpoch?: string) => void | Promise<void>) | undefined {
  const bound = boundAuthStorage.getStore();
  return bound
    ? (rejectedAccessToken, loginEpoch) =>
        bound.authContextInvalidator(rejectedAccessToken, loginEpoch)
    : fallback;
}
