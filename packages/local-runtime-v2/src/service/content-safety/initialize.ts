import type { RuntimeContentSafetyCapability } from '@mavis/shared/local-runtime-safety';
import { SafetyCheckV2Error } from '@mavis/shared/safety-check-v2';
import { createContentSafetyChecker } from './transport/checker.js';
import {
  isUsableScopedAuth,
  readScopedAuth,
  readScopedInvalidator,
  resolveScopedAuth,
} from '../model-system/turn-auth-context.js';
import { callSafetyApi } from './transport/api.js';
import { callLocalSafetyCheckV2 } from './transport/api-v2.js';
import {
  CONTENT_REVIEW_MODE_CONFIG_KEY,
  createContentReviewModeProbe,
} from './transport/review-mode.js';
import { createCommonConfigStore } from '../model-system/index.js';
import {
  ContentSafetyService,
  type ContentSafetyServiceOptions,
} from './content-safety.service.js';

export function initializeContentSafetyService(
  options: ContentSafetyServiceOptions,
): ContentSafetyService {
  return new ContentSafetyService(options);
}

export function initializeManagedContentSafetyService(
  options: Parameters<typeof createContentSafetyChecker>[0] & {
    bind(owner: RuntimeContentSafetyCapability): () => void;
  },
): ContentSafetyService {
  let closed = false;
  let unbind: (() => void) | undefined;
  const pending = new Set<Promise<unknown>>();
  const run = async <T>(action: () => Promise<T>): Promise<T> => {
    if (closed) throw new Error('Content safety owner has been closed');
    const work = action();
    pending.add(work);
    try {
      return await work;
    } finally {
      pending.delete(work);
    }
  };
  const checker = createContentSafetyChecker(options);
  // runtime 启动时读一次 common_config，之后定时刷新；开关只读存储里的值，不在轮次里发请求。
  const commonConfig = createCommonConfigStore({ keys: [CONTENT_REVIEW_MODE_CONFIG_KEY] });
  commonConfig.start();
  const reviewMode = createContentReviewModeProbe(commonConfig);
  const service = initializeContentSafetyService({
    review: (content, scene) => run(() => checker(content, scene)),
    serverReviewEnabled: reviewMode.serverReviewEnabled,
    close: async () => {
      closed = true;
      commonConfig.close();
      unbind?.();
      await Promise.allSettled([...pending]);
    },
  });
  const transport = () => ({
    authContext: readScopedAuth(options.authContextGetter),
    routingContext: options.routingContextGetter?.(),
    fetchImpl: options.fetchImpl ?? fetch,
    region: options.region,
    buildEnv: options.buildEnv,
  });
  const refreshAuthContext = async (
    rejectedToken: string | undefined,
    loginEpoch: string | undefined,
  ) => {
    const invalidator = readScopedInvalidator(options.authContextInvalidator);
    if (!rejectedToken || !invalidator) return undefined;
    const currentScoped = resolveScopedAuth(readScopedAuth(options.authContextGetter));
    if (currentScoped.bounded && !isUsableScopedAuth(currentScoped.auth)) return undefined;
    const currentEpoch = currentScoped.auth?.loginEpoch;
    if (currentEpoch !== undefined && currentEpoch !== loginEpoch) return undefined;
    await invalidator(rejectedToken, loginEpoch);
    const freshScoped = resolveScopedAuth(readScopedAuth(options.authContextGetter));
    if (freshScoped.bounded && !isUsableScopedAuth(freshScoped.auth)) return undefined;
    const freshAuth = freshScoped.auth;
    if (freshAuth?.loginEpoch !== loginEpoch) return undefined;
    const freshToken =
      freshAuth?.accessToken?.trim() ||
      (freshScoped.bounded ? undefined : process.env.MAVIS_ACCESS_TOKEN?.trim());
    if (!freshToken || freshToken === rejectedToken) return undefined;
    return freshAuth;
  };
  unbind = options.bind({
    review: service.review,
    reviewText: (input) =>
      run(async () => {
        const currentTransport = transport();
        const scoped = resolveScopedAuth(currentTransport.authContext);
        if (scoped.bounded && !isUsableScopedAuth(scoped.auth)) {
          return {
            pass: false,
            reason: 'Bound account authorization is unavailable',
            errorKind: 'auth_error' as const,
          };
        }
        const authContext = scoped.auth;
        const loginEpoch = authContext?.loginEpoch;
        const rejectedToken =
          authContext?.accessToken?.trim() ||
          (scoped.bounded ? undefined : process.env.MAVIS_ACCESS_TOKEN?.trim());
        const effectiveTransport = scoped.bounded
          ? { ...currentTransport, authContext }
          : currentTransport;
        const result = await callSafetyApi({ ...effectiveTransport, ...input });
        if (result.errorKind !== 'auth_error') return result;
        try {
          const freshAuth = await refreshAuthContext(rejectedToken, loginEpoch);
          if (!freshAuth) return result;
          return await callSafetyApi({ ...effectiveTransport, authContext: freshAuth, ...input });
        } catch {
          return result;
        }
      }),
    reviewV2: (request) =>
      run(async () => {
        const currentTransport = transport();
        const scoped = resolveScopedAuth(currentTransport.authContext);
        if (scoped.bounded && !isUsableScopedAuth(scoped.auth)) {
          throw new SafetyCheckV2Error('auth');
        }
        const authContext = scoped.auth;
        const loginEpoch = authContext?.loginEpoch;
        const rejectedToken =
          authContext?.accessToken?.trim() ||
          (scoped.bounded ? undefined : process.env.MAVIS_ACCESS_TOKEN?.trim());
        const effectiveTransport = scoped.bounded
          ? { ...currentTransport, authContext }
          : currentTransport;
        try {
          return await callLocalSafetyCheckV2({ ...effectiveTransport, request });
        } catch (error) {
          if (!(error instanceof SafetyCheckV2Error) || error.kind !== 'auth') {
            throw error;
          }
          const freshAuth = await refreshAuthContext(rejectedToken, loginEpoch);
          if (!freshAuth) throw error;
          return await callLocalSafetyCheckV2({
            ...effectiveTransport,
            authContext: freshAuth,
            request,
          });
        }
      }),
  });
  return service;
}
