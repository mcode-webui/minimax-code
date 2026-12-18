// The WebUI's account runtime facade.
//
// The directory (`runtime/account-directory.ts`) owns the versioned account
// registry, isolated credential slots, per-account OAuth cores and the active
// projection. This module keeps the composition surface the assembly and
// existing tests consume: `authContext`, `oauthCore`, `usageQuota`,
// `invalidateAuth`, `start`, `watch` and `dispose`, plus the account and
// current-identity operations the wire layer forwards.

import type { ManagedAccountsPort } from "@mavis/local-runtime-v2/process-local";

import type {
  WebuiAccountLoginRequest,
  WebuiAccountLoginStatusRequest,
  WebuiAccountLoginView,
  WebuiAccountSnapshot,
  WebuiAccountTargetRequest,
  WebuiCancelAccountLoginRequest,
  WebuiClaimSigninView,
  WebuiSignOutRequest,
  WebuiSignOutResult,
  WebuiSigninPanelView,
} from "../shared/contracts/account.js";
import type {
  WebuiCreditFallbackView,
  WebuiResetCardFlowsResult,
  WebuiResetCardListResult,
  WebuiResetCardUseResult,
} from "../shared/contracts/account-billing.js";
import type {
  WebuiAccountProfileView,
  WebuiUsageSummaryView,
} from "../shared/contracts/account-usage.js";
import type { WebuiUsageQuotaResult } from "../shared/contracts/usage-quota.js";
import type { WebuiRuntimeEvent } from "../shared/contracts/stream.js";
import {
  createWebuiAccountDirectory,
  type WebuiAccountBuildEnv,
  type WebuiAccountCoreFactoryInput,
  type WebuiAccountDirectory,
  type WebuiAccountOAuthCore,
  type WebuiAccountRegion,
} from "./account-directory.js";
import {
  createWebuiAuthContextReader,
  type WebuiAuthContextReader,
} from "./auth-context.js";
import type { UsageQuotaClient } from "./usage-quota.js";

export interface WebuiAuthSessionOptions {
  readonly dataDir: string;
  readonly region: WebuiAccountRegion;
  readonly buildEnv: WebuiAccountBuildEnv;
  readonly appVersion?: string;
  readonly nowMs?: () => number;
  readonly fetchImpl?: typeof fetch;
  readonly createCore?: (input: WebuiAccountCoreFactoryInput) => WebuiAccountOAuthCore;
  readonly identityTimeoutMs?: number;
  readonly profileTimeoutMs?: number;
  readonly promptCaptureTimeoutMs?: number;
}

export interface WebuiAuthCredential {
  readonly accessToken?: string;
  readonly realUserID?: string;
}

export interface WebuiAuthSession {
  /** The credential getter/invalidator pair the runtime host consumes. */
  readonly authContext: WebuiAuthContextReader;
  /** The OAuth core of the active account (or the legacy shared slot). */
  readonly oauthCore: WebuiAccountOAuthCore;
  /** The usage-quota client of the active account (or the shared fallback). */
  readonly usageQuota: UsageQuotaClient;
  /** Propagates a rejected token to the matching account and refreshes it. */
  readonly invalidateAuth: (
    rejectedAccessToken?: string,
    loginEpoch?: string,
  ) => void;
  /** Reads the first lease and recovers the directory before the host is built. */
  readonly start: () => Promise<void>;
  /** Arms the active account watch and refreshes once after the host exists. */
  readonly watch: () => void;
  /** Stops watches/timers and clears the active projection. */
  readonly dispose: () => void;
  readonly managedAccounts: () => ManagedAccountsPort;
  readonly watchAccountEvents: (
    signal?: AbortSignal,
  ) => AsyncIterable<WebuiRuntimeEvent>;
  readonly listAccounts: () => Promise<WebuiAccountSnapshot>;
  readonly switchAccount: (request: {
    readonly accountRef: string;
    readonly expectedRevision: number;
  }) => Promise<WebuiAccountSnapshot>;
  readonly beginAccountLogin: (
    request?: WebuiAccountLoginRequest,
  ) => Promise<WebuiAccountLoginView>;
  readonly getAccountLoginStatus: (
    request?: WebuiAccountLoginStatusRequest,
  ) => Promise<WebuiAccountLoginView>;
  readonly cancelAccountLogin: (
    request: WebuiCancelAccountLoginRequest,
  ) => Promise<void>;
  readonly signOutAccount: (request: WebuiSignOutRequest) => Promise<WebuiSignOutResult>;
  readonly getUsageQuota: (
    request?: WebuiAccountTargetRequest & { readonly forceRefresh?: boolean },
  ) => Promise<WebuiUsageQuotaResult>;
  readonly getCreditFallback: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiCreditFallbackView>;
  readonly setCreditFallback: (
    request: WebuiAccountTargetRequest & { readonly enabled: boolean },
  ) => Promise<WebuiCreditFallbackView>;
  readonly listResetCards: (
    request?: WebuiAccountTargetRequest & {
      readonly page?: number;
      readonly size?: number;
    },
  ) => Promise<WebuiResetCardListResult>;
  readonly useResetCard: (
    request: WebuiAccountTargetRequest & {
      readonly sourceType?: string;
      readonly outBizNo?: string;
    },
  ) => Promise<WebuiResetCardUseResult>;
  readonly queryResetCardFlows: (
    request?: WebuiAccountTargetRequest & {
      readonly page?: number;
      readonly size?: number;
      readonly createTimeMs?: number;
    },
  ) => Promise<WebuiResetCardFlowsResult>;
  readonly getAccountUsageSummary: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiUsageSummaryView>;
  readonly getAccountProfile: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiAccountProfileView>;
  readonly getSigninPanel: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiSigninPanelView>;
  readonly claimSignin: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiClaimSigninView>;
  readonly getAuthCredential: () => Promise<WebuiAuthCredential | undefined>;
}

export function createWebuiAuthSession(
  options: WebuiAuthSessionOptions,
): WebuiAuthSession {
  const authContext = createWebuiAuthContextReader();
  const directory: WebuiAccountDirectory = createWebuiAccountDirectory({
    dataDir: options.dataDir,
    region: options.region,
    buildEnv: options.buildEnv,
    ...(options.appVersion ? { appVersion: options.appVersion } : {}),
    ...(options.nowMs ? { nowMs: options.nowMs } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.createCore ? { createCore: options.createCore } : {}),
    ...(options.identityTimeoutMs !== undefined
      ? { identityTimeoutMs: options.identityTimeoutMs }
      : {}),
    ...(options.profileTimeoutMs !== undefined
      ? { profileTimeoutMs: options.profileTimeoutMs }
      : {}),
    ...(options.promptCaptureTimeoutMs !== undefined
      ? { promptCaptureTimeoutMs: options.promptCaptureTimeoutMs }
      : {}),
    authContext,
  });

  const getAuthCredential = async (): Promise<WebuiAuthCredential | undefined> => {
    // Only a projected current identity may sign a pairing request. After a
    // local detach of the shared CLI slot the directory still has the CLI core
    // (its credential must survive), but the WebUI no longer acts as it.
    if (!authContext.getter()) return undefined;
    try {
      const lease = await directory.oauthCore.getAccessToken({
        requiredScopes: ["agent.default"],
        minValidityMs: 30_000,
      });
      const realUserID =
        authContext.getter()?.realUserID?.trim() ||
        directory.usageQuota
          .resolveAccountIdentity(lease.accessToken)
          .then((identity) => identity.realUserID)
          .catch(() => undefined);
      const resolved = typeof realUserID === "string" ? realUserID : await realUserID;
      return {
        accessToken: lease.accessToken,
        ...(resolved ? { realUserID: resolved } : {}),
      };
    } catch {
      return undefined;
    }
  };

  return {
    authContext,
    get oauthCore() {
      return directory.oauthCore;
    },
    get usageQuota() {
      return directory.usageQuota;
    },
    invalidateAuth: (rejectedAccessToken, loginEpoch) => {
      directory.invalidateAuth(rejectedAccessToken, loginEpoch);
    },
    start: () => directory.start(),
    watch: () => directory.watch(),
    dispose: () => directory.dispose(),
    managedAccounts: () => directory.managedAccountsPort(),
    watchAccountEvents: (signal) => directory.watchAccountEvents(signal),
    listAccounts: () => directory.listAccounts(),
    switchAccount: (request) => directory.switchAccount(request),
    beginAccountLogin: (request) => directory.beginAccountLogin(request),
    getAccountLoginStatus: (request) => directory.getAccountLoginStatus(request),
    cancelAccountLogin: (request) => directory.cancelAccountLogin(request),
    signOutAccount: (request) => directory.signOut(request),
    getUsageQuota: (request) => directory.getUsageQuota(request),
    getCreditFallback: (request) => directory.getCreditFallback(request),
    setCreditFallback: (request) => directory.setCreditFallback(request),
    listResetCards: (request) => directory.listResetCards(request),
    useResetCard: (request) => directory.useResetCard(request),
    queryResetCardFlows: (request) => directory.queryResetCardFlows(request),
    getAccountUsageSummary: (request) => directory.getAccountUsageSummary(request),
    getAccountProfile: (request) => directory.getAccountProfile(request),
    getSigninPanel: (request) => directory.getSigninPanel(request),
    claimSignin: (request) => directory.claimSignin(request),
    getAuthCredential,
  };
}
