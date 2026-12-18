import type { MavisBuildEnv, MavisRegion } from '@mavis/config';
import type { ManagedBackendRoutingContext } from '@mavis/agent-tools/desktop';
import { SAFETY_SCENE, type SafetyScene, type SafetyCheckResult } from '../contracts.js';
import { callSafetyApi } from './api.js';
import { callTurnSafetyApi } from './turn-api.js';
import {
  isUsableScopedAuth,
  readScopedAuth,
  resolveScopedAuth,
  readScopedInvalidator,
} from '../../model-system/turn-auth-context.js';

type LocalRuntimeAuthContext = { accessToken?: string; loginEpoch?: string };
/**
 * A content-safety checker bound to one auth source at construction. Callers
 * (the runtime host's output review) create it once and then invoke it with only
 * the business payload — `content` + `scene` — never threading the access token
 * per call. Auth is resolved lazily inside the returned function so a refreshed
 * login (the daemon swaps its `authContext`) is always picked up, and `fetch` is
 * read at call time so a test `vi.spyOn(globalThis, 'fetch')` still intercepts.
 */
export type ContentSafetyChecker = (
  content: string,
  scene: SafetyScene,
) => Promise<SafetyCheckResult>;

interface ContentSafetyCheckerOptions {
  /** Explicit V2 routing opt-in; callers that omit it retain V1. */
  apiVersion?: 'v1' | 'v2';
  authContextGetter?: () => LocalRuntimeAuthContext | undefined;
  authContextInvalidator?: (
    rejectedAccessToken: string,
    loginEpoch?: string,
  ) => void | Promise<void>;
  routingContextGetter?: () => ManagedBackendRoutingContext | undefined;
  fetchImpl?: typeof fetch;
  region?: () => MavisRegion;
  buildEnv?: () => MavisBuildEnv;
  testBaseURLGetter?: () => string | undefined;
}

export function createContentSafetyChecker(
  deps: ContentSafetyCheckerOptions,
): ContentSafetyChecker {
  const callApi = deps.apiVersion === 'v2' ? callTurnSafetyApi : callSafetyApi;
  return async (content, scene) => {
    try {
      const scoped = resolveScopedAuth(readScopedAuth(deps.authContextGetter));
      if (scoped.bounded && !isUsableScopedAuth(scoped.auth)) {
        return boundAuthUnavailableResult();
      }
      const authContext = scoped.auth;
      const loginEpoch = authContext?.loginEpoch;
      const rejectedToken =
        authContext?.accessToken?.trim() ||
        (scoped.bounded ? undefined : process.env.MAVIS_ACCESS_TOKEN?.trim());
      const request = createRequest(deps, content, scene, authContext);
      const result = await callApi(request);
      if (
        result.errorKind !== 'auth_error' ||
        !rejectedToken ||
        !readScopedInvalidator(deps.authContextInvalidator)
      ) {
        return result;
      }
      return await retryAfterAuthRefresh({
        deps,
        rejectedToken,
        loginEpoch,
        request,
        result,
        callApi,
      });
    } catch {
      // callSafetyApi is designed never to throw (it maps transport / parse
      // failures to a `local_error` result). This is a defensive backstop — e.g.
      // the auth getter throwing — so the checker's contract is airtight: it
      // ALWAYS resolves to a SafetyCheckResult and never rejects. That lets every
      // caller trust `errorKind` + `reviewBlocks` and drop its own try/catch.
      return { pass: false, errorKind: 'local_error' };
    }
  };
}

function createRequest(
  deps: ContentSafetyCheckerOptions,
  content: string,
  scene: SafetyScene,
  authContext: LocalRuntimeAuthContext | undefined,
) {
  return {
    content,
    scene,
    authContext,
    routingContext: deps.routingContextGetter?.(),
    fetchImpl: deps.fetchImpl ?? fetch,
    ...(deps.region ? { region: deps.region } : {}),
    ...(deps.buildEnv ? { buildEnv: deps.buildEnv } : {}),
    ...(deps.testBaseURLGetter ? { testBaseURL: deps.testBaseURLGetter() } : {}),
  };
}

async function retryAfterAuthRefresh({
  deps,
  rejectedToken,
  loginEpoch,
  request,
  result,
  callApi,
}: {
  deps: ContentSafetyCheckerOptions;
  rejectedToken: string;
  loginEpoch: string | undefined;
  request: Parameters<typeof callSafetyApi>[0];
  result: SafetyCheckResult;
  callApi: typeof callSafetyApi;
}): Promise<SafetyCheckResult> {
  try {
    // A review belongs to the login that submitted its content, even across refresh.
    const currentScoped = resolveScopedAuth(readScopedAuth(deps.authContextGetter));
    if (currentScoped.bounded && !isUsableScopedAuth(currentScoped.auth)) return result;
    const currentEpoch = currentScoped.auth?.loginEpoch;
    if (currentEpoch !== undefined && currentEpoch !== loginEpoch) return result;
    await readScopedInvalidator(deps.authContextInvalidator)?.(rejectedToken, loginEpoch);
    const freshScoped = resolveScopedAuth(readScopedAuth(deps.authContextGetter));
    if (freshScoped.bounded && !isUsableScopedAuth(freshScoped.auth)) return result;
    const freshAuth = freshScoped.auth;
    if (freshAuth?.loginEpoch !== loginEpoch) return result;
    const freshToken =
      freshAuth?.accessToken?.trim() ||
      (freshScoped.bounded ? undefined : process.env.MAVIS_ACCESS_TOKEN?.trim());
    if (!freshToken || freshToken === rejectedToken) return result;
    const retryScene =
      result.retryWithV2 && request.scene === SAFETY_SCENE.StreamChunk
        ? SAFETY_SCENE.MessageOutput
        : request.scene;
    return await callApi({ ...request, scene: retryScene, authContext: freshAuth });
  } catch {
    return result;
  }
}


function boundAuthUnavailableResult(): SafetyCheckResult {
  return {
    pass: false,
    reason: 'Bound account authorization is unavailable',
    errorKind: 'auth_error',
  };
}
