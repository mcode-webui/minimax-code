// Client contract for the account directory.
//
// Re-exports the shared WebUI wire types (shared/contracts/account.ts) and
// adds the client-side helpers that read them: every account is addressed by
// its stable `accountRef`, never by "whatever is active", and every
// directory-mutating call carries the revision it saw.
//
// No React, no I/O.

export type {
  WebuiAccountErrorReasonCode,
  WebuiAccountLoginIntent,
  WebuiAccountLoginPromptView,
  WebuiAccountLoginRequest,
  WebuiAccountLoginStatusRequest,
  WebuiAccountLoginView,
  WebuiAccountSnapshot,
  WebuiAccountStatus,
  WebuiAccountTargetRequest,
  WebuiAccountView,
  WebuiCancelAccountLoginRequest,
  WebuiSignOutRequest,
  WebuiSignOutResult,
  WebuiSignOutScope,
} from "../../../../shared/contracts/account.js";

import type {
  WebuiAccountSnapshot,
  WebuiAccountView,
} from "../../../../shared/contracts/account.js";

/** Legacy single-account sign-out answer, kept for hosts without a directory. */
export interface WebuiLegacySignOutResult {
  readonly success?: boolean;
}

/** The `accounts.changed` process event, carrying only the partition and revision. */
export const WEBUI_ACCOUNTS_CHANGED_EVENT = "accounts.changed" as const;

export interface WebuiAccountsChangedPayload {
  readonly scope?: { readonly region?: string; readonly buildEnv?: string };
  readonly revision?: number;
}

/** Read the revision an `accounts.changed` payload carries, if it carries one. */
export function readAccountsChangedRevision(payload: unknown): number | undefined {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const revision = (payload as { readonly revision?: unknown }).revision;
  return typeof revision === "number" && Number.isFinite(revision) && revision >= 0
    ? revision
    : undefined;
}

/** The active account entry of a snapshot, if it still resolves. */
export function activeAccountView(
  snapshot: WebuiAccountSnapshot | undefined,
): WebuiAccountView | undefined {
  if (!snapshot || snapshot.activeRef === undefined) return undefined;
  return snapshot.accounts.find((account) => account.accountRef === snapshot.activeRef);
}

/** Account refs are opaque; validate only that a wire value is a non-empty string. */
export function parseAccountRef(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * The structured failure codes account operations report (via `reasonCode` or
 * `code` on a wire refusal, per A's contract).
 */
export const WEBUI_ACCOUNT_ERROR_CODES = {
  activeAccountChanged: "ACTIVE_ACCOUNT_CHANGED",
  accountUnavailable: "ACCOUNT_UNAVAILABLE",
  identityUnverified: "IDENTITY_UNVERIFIED",
  reauthRequired: "REAUTH_REQUIRED",
  authorizationChanged: "AUTHORIZATION_CHANGED",
  modelSourceUnavailable: "MODEL_SOURCE_UNAVAILABLE",
} as const;

export type WebuiAccountErrorCode =
  (typeof WEBUI_ACCOUNT_ERROR_CODES)[keyof typeof WEBUI_ACCOUNT_ERROR_CODES];

function errorField(reason: unknown, field: "reasonCode" | "code"): string | undefined {
  if (!reason || typeof reason !== "object") return undefined;
  const value = (reason as Record<string, unknown>)[field];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Read the domain code a refusal carries: `reasonCode` first, then `code`. */
export function readAccountErrorCode(reason: unknown): string | undefined {
  return errorField(reason, "reasonCode") ?? errorField(reason, "code");
}

/** Product copy for a structured account failure; never a token or path. */
export function formatAccountError(reason: unknown, fallback = "操作未能完成"): string {
  const code = readAccountErrorCode(reason);
  switch (code) {
    case WEBUI_ACCOUNT_ERROR_CODES.activeAccountChanged:
      return "账号已发生变化，请刷新后重新确认。";
    case WEBUI_ACCOUNT_ERROR_CODES.accountUnavailable:
      return "该账号已不可用或已被移除。";
    case WEBUI_ACCOUNT_ERROR_CODES.identityUnverified:
      return "暂时无法验证账号身份，请稍后重试；现有凭据未被清除。";
    case WEBUI_ACCOUNT_ERROR_CODES.reauthRequired:
      return "该账号需要重新授权。";
    case WEBUI_ACCOUNT_ERROR_CODES.authorizationChanged:
      return "该账号的授权已变化，请重新授权。";
    case WEBUI_ACCOUNT_ERROR_CODES.modelSourceUnavailable:
      return "当前账号下没有可用的模型来源，请改选模型。";
    default:
      return reason instanceof Error && reason.message
        ? reason.message
        : typeof reason === "string" && reason
          ? reason
          : fallback;
  }
}

/** Whether a refusal is the stale-revision class that asks for a refreshed confirmation. */
export function isAccountRevisionConflict(reason: unknown): boolean {
  return readAccountErrorCode(reason) === WEBUI_ACCOUNT_ERROR_CODES.activeAccountChanged;
}
