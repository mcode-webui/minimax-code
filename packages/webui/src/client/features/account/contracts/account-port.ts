// Account capability port.
//
// Account login/quota/check-in/sign-out. Split from the monolithic
// `WebuiTransport` in the former `client/contracts.ts`; `transport.ts`
// composes it. Every method stays optional — `undefined` means "the operation
// is not wired".

import type {
  WebuiClaimSigninView,
  WebuiSigninPanelView,
} from "../../../../shared/contracts/account.js";
import type {
  WebuiAccountLoginIntent,
  WebuiAccountLoginView,
  WebuiAccountSnapshot,
  WebuiAccountTargetRequest,
  WebuiLegacySignOutResult,
  WebuiSignOutRequest,
  WebuiSignOutResult,
} from "./account-directory.js";
import type {
  WebuiCreditFallbackView,
  WebuiResetCardFlowsResult,
  WebuiResetCardListResult,
  WebuiResetCardUseResult,
} from "../../../../shared/contracts/account-billing.js";
import type {
  WebuiAccountProfileView,
  WebuiUsageSummaryView,
} from "../../../../shared/contracts/account-usage.js";
import type { WebuiUsageQuotaResult } from "../../../../shared/contracts/usage-quota.js";

export interface AccountPort {
  /** The whole account directory snapshot: revisions, active pointer, summaries. */
  readonly listAccounts?: (request?: Record<string, never>) => Promise<WebuiAccountSnapshot>;
  /** Switch the active account with a revision guard; conflicts answer the latest snapshot. */
  readonly switchAccount?: (request: {
    readonly accountRef: string;
    readonly expectedRevision: number;
  }) => Promise<WebuiAccountSnapshot>;
  readonly getUsageQuota?: (request?: {
    readonly forceRefresh?: boolean;
    readonly accountRef?: string;
    readonly expectedRevision?: number;
  }) => Promise<WebuiUsageQuotaResult>;
  /** Whether chat usage may fall back to credits once the plan quota is spent. */
  readonly getCreditFallback?: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiCreditFallbackView>;
  /** Turns the credit fallback on or off; the answer is the account's verdict. */
  readonly setCreditFallback?: (request: {
    readonly enabled: boolean;
    readonly accountRef?: string;
    readonly expectedRevision?: number;
  }) => Promise<WebuiCreditFallbackView>;
  /** One page of the account's redeemable reset cards. */
  readonly listResetCards?: (request?: {
    readonly page?: number;
    readonly size?: number;
    readonly accountRef?: string;
    readonly expectedRevision?: number;
  }) => Promise<WebuiResetCardListResult>;
  /** Redeems one reset card. */
  readonly useResetCard?: (request: {
    readonly sourceType?: string;
    readonly outBizNo?: string;
    readonly accountRef?: string;
    readonly expectedRevision?: number;
  }) => Promise<WebuiResetCardUseResult>;
  /** One page of the reset-card history. */
  readonly queryResetCardFlows?: (request?: {
    readonly page?: number;
    readonly size?: number;
    readonly createTimeMs?: number;
    readonly accountRef?: string;
    readonly expectedRevision?: number;
  }) => Promise<WebuiResetCardFlowsResult>;
  /** The account page's calendar: the lifetime token usage. */
  readonly getAccountUsageSummary?: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiUsageSummaryView>;
  /** The account page's profile: the display name, the avatar, the phone. */
  readonly getAccountProfile?: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiAccountProfileView>;
  readonly getSigninPanel?: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiSigninPanelView>;
  readonly claimSignin?: (
    request?: WebuiAccountTargetRequest,
  ) => Promise<WebuiClaimSigninView>;
  /** Account login (device authorization) and its polling/cancel pair.
   *  Optional like every capability: an un-wired host shows no login entry. */
  readonly beginAccountLogin?: (request?: {
    readonly intent?: WebuiAccountLoginIntent;
    readonly accountRef?: string;
  }) => Promise<WebuiAccountLoginView>;
  readonly getAccountLoginStatus?: (request?: {
    readonly attemptId?: string;
  }) => Promise<WebuiAccountLoginView>;
  readonly cancelAccountLogin?: (request?: {
    readonly attemptId: string;
  }) => Promise<{ readonly ok: true }>;
  readonly getAccountStatus?: (request?: {
    readonly sessionId?: string;
  }) => Promise<Record<string, unknown>>;
  readonly signOut?: (
    request?: WebuiSignOutRequest,
  ) => Promise<WebuiSignOutResult | WebuiLegacySignOutResult>;
  /** Credential-status reads. They answer *which* credential the runtime holds,
   *  so they belong to the Account lifetime, not to the settings surface that
   *  happens to render them. */
  readonly getMiniMaxApiKeyStatus?: () => Promise<Record<string, unknown>>;
  readonly getCodexOAuthStatus?: () => Promise<Record<string, unknown>>;
}
