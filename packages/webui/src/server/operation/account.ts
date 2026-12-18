// The account descriptors.
//
// One file for the account domain's request validation: the account catalog,
// switching, sign-in panel, claim, sign-out, device-login flow, usage quota and
// account status reads. The descriptor names are declared once in
// `shared/operation-names.ts`; `operations.ts` fixes the registry order.

import { WebuiErrorCode } from "../../shared/envelope.js";
import type { WebuiOperation, WebuiOperationValidation } from "./operation-contract.js";
import { validateOptionalObjectBody } from "./common.js";
import { validateOptionalAccountTargetFields } from "./model-selection.js";
import {
  BEGIN_ACCOUNT_LOGIN_OPERATION_NAME,
  CANCEL_ACCOUNT_LOGIN_OPERATION_NAME,
  CLAIM_SIGNIN_OPERATION_NAME,
  GET_ACCOUNT_LOGIN_STATUS_OPERATION_NAME,
  GET_ACCOUNT_PROFILE_OPERATION_NAME,
  GET_ACCOUNT_STATUS_OPERATION_NAME,
  GET_ACCOUNT_USAGE_SUMMARY_OPERATION_NAME,
  GET_CREDIT_FALLBACK_OPERATION_NAME,
  GET_SIGNIN_PANEL_OPERATION_NAME,
  GET_USAGE_QUOTA_OPERATION_NAME,
  LIST_ACCOUNTS_OPERATION_NAME,
  LIST_RESET_CARDS_OPERATION_NAME,
  QUERY_RESET_CARD_FLOWS_OPERATION_NAME,
  SET_CREDIT_FALLBACK_OPERATION_NAME,
  SIGN_OUT_OPERATION_NAME,
  SWITCH_ACCOUNT_OPERATION_NAME,
  USE_RESET_CARD_OPERATION_NAME,
} from "../../shared/operation-names.js";
import type {
  WebuiAccountLoginRequest,
  WebuiAccountLoginStatusRequest,
  WebuiAccountLoginView,
  WebuiAccountSnapshot,
  WebuiAccountTargetRequest,
  WebuiCancelAccountLoginRequest,
  WebuiSignOutRequest,
  WebuiSignOutResult,
} from "../../shared/contracts/account.js";

function emptyBody(name: string) {
  return (body: unknown): WebuiOperationValidation<Record<string, never>> => {
    if (body === null || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0)
      return { ok: false, code: WebuiErrorCode.invalidBody, message: `${name} body must be an empty object` };
    return { ok: true, body: {} };
  };
}

/**
 * Validates an optional account target plus the operation's own allowed fields.
 * Unknown fields are rejected so a typo cannot silently address the active
 * account instead of the one the caller named.
 */
function validateTargetBody(
  name: string,
  body: unknown,
  allowedFields: readonly string[],
): WebuiOperationValidation<Record<string, unknown>> {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${name} body must be an object`,
    };
  }
  const value = validateOptionalObjectBody(name, body);
  if (!value.ok) return value;
  for (const key of Object.keys(value.body)) {
    if (key !== "accountRef" && key !== "expectedRevision" && !allowedFields.includes(key)) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: `${name} body has unknown field ${key}`,
      };
    }
  }
  const target = validateOptionalAccountTargetFields(name, value.body);
  if (!target.ok) return target;
  return { ok: true, body: { ...value.body, ...target.body } };
}

export const getSigninPanelOperation: WebuiOperation<
  WebuiAccountTargetRequest,
  unknown
> = {
  name: GET_SIGNIN_PANEL_OPERATION_NAME,
  validate: (body) => validateTargetBody(GET_SIGNIN_PANEL_OPERATION_NAME, body, []),
};

export const claimSigninOperation: WebuiOperation<
  WebuiAccountTargetRequest,
  unknown
> = {
  name: CLAIM_SIGNIN_OPERATION_NAME,
  validate: (body) => validateTargetBody(CLAIM_SIGNIN_OPERATION_NAME, body, []),
};

export const signOutOperation: WebuiOperation<
  WebuiSignOutRequest,
  WebuiSignOutResult
> = {
  name: SIGN_OUT_OPERATION_NAME,
  validate: (body) => {
    const value = validateOptionalObjectBody(SIGN_OUT_OPERATION_NAME, body);
    if (!value.ok) return value;
    for (const key of Object.keys(value.body)) {
      if (!["accountRef", "expectedRevision", "scope"].includes(key)) {
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `signOut body has unknown field ${key}`,
        };
      }
    }
    const accountRef =
      typeof value.body.accountRef === "string" ? value.body.accountRef.trim() : "";
    if (!accountRef) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "signOut body requires a non-empty accountRef",
      };
    }
    const expectedRevision = value.body.expectedRevision;
    if (
      typeof expectedRevision !== "number" ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    ) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "signOut expectedRevision must be a non-negative safe integer",
      };
    }
    const scope = value.body.scope;
    if (scope !== "local" && scope !== "remote") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "signOut scope must be local or remote",
      };
    }
    return { ok: true, body: { accountRef, expectedRevision, scope } };
  },
};

export const beginAccountLoginOperation: WebuiOperation<
  WebuiAccountLoginRequest,
  WebuiAccountLoginView
> = {
  name: BEGIN_ACCOUNT_LOGIN_OPERATION_NAME,
  validate: (body) => {
    const value = validateOptionalObjectBody(BEGIN_ACCOUNT_LOGIN_OPERATION_NAME, body);
    if (!value.ok) return value;
    for (const key of Object.keys(value.body)) {
      if (key !== "intent" && key !== "accountRef") {
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `beginAccountLogin body has unknown field ${key}`,
        };
      }
    }
    const intent = value.body.intent ?? "add";
    if (intent !== "add" && intent !== "reauth") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "beginAccountLogin intent must be add or reauth",
      };
    }
    const rawRef = value.body.accountRef;
    let accountRef: string | undefined;
    if (rawRef !== undefined) {
      if (typeof rawRef !== "string" || !rawRef.trim()) {
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: "beginAccountLogin accountRef must be a non-empty string",
        };
      }
      accountRef = rawRef.trim();
    }
    if (intent === "reauth" && !accountRef) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "beginAccountLogin reauth requires accountRef",
      };
    }
    if (intent === "add" && accountRef) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "beginAccountLogin add does not accept accountRef",
      };
    }
    return {
      ok: true,
      body: {
        intent,
        ...(accountRef !== undefined ? { accountRef } : {}),
      },
    };
  },
};

export const getAccountLoginStatusOperation: WebuiOperation<
  WebuiAccountLoginStatusRequest,
  WebuiAccountLoginView
> = {
  name: GET_ACCOUNT_LOGIN_STATUS_OPERATION_NAME,
  validate: (body) => {
    const value = validateOptionalObjectBody(
      GET_ACCOUNT_LOGIN_STATUS_OPERATION_NAME,
      body,
    );
    if (!value.ok) return value;
    for (const key of Object.keys(value.body)) {
      if (key !== "attemptId") {
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `getAccountLoginStatus body has unknown field ${key}`,
        };
      }
    }
    const raw = value.body.attemptId;
    if (raw !== undefined && (typeof raw !== "string" || !raw.trim())) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "getAccountLoginStatus attemptId must be a non-empty string",
      };
    }
    return { ok: true, body: raw !== undefined ? { attemptId: raw.trim() } : {} };
  },
};

export const cancelAccountLoginOperation: WebuiOperation<
  WebuiCancelAccountLoginRequest,
  { readonly ok: true }
> = {
  name: CANCEL_ACCOUNT_LOGIN_OPERATION_NAME,
  validate: (body) => {
    const value = validateOptionalObjectBody(
      CANCEL_ACCOUNT_LOGIN_OPERATION_NAME,
      body,
    );
    if (!value.ok) return value;
    for (const key of Object.keys(value.body)) {
      if (key !== "attemptId") {
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `cancelAccountLogin body has unknown field ${key}`,
        };
      }
    }
    const raw = value.body.attemptId;
    if (typeof raw !== "string" || !raw.trim()) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "cancelAccountLogin body requires a non-empty attemptId",
      };
    }
    return { ok: true, body: { attemptId: raw.trim() } };
  },
};

export const listAccountsOperation: WebuiOperation<
  Record<string, never>,
  WebuiAccountSnapshot
> = {
  name: LIST_ACCOUNTS_OPERATION_NAME,
  validate: emptyBody("listAccounts"),
};

export const switchAccountOperation: WebuiOperation<
  { readonly accountRef: string; readonly expectedRevision: number },
  WebuiAccountSnapshot
> = {
  name: SWITCH_ACCOUNT_OPERATION_NAME,
  validate: (body) => {
    const value = validateOptionalObjectBody(SWITCH_ACCOUNT_OPERATION_NAME, body);
    if (!value.ok) return value;
    for (const key of Object.keys(value.body)) {
      if (key !== "accountRef" && key !== "expectedRevision") {
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `switchAccount body has unknown field ${key}`,
        };
      }
    }
    const accountRef =
      typeof value.body.accountRef === "string" ? value.body.accountRef.trim() : "";
    if (!accountRef) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "switchAccount body requires a non-empty accountRef",
      };
    }
    const expectedRevision = value.body.expectedRevision;
    if (
      typeof expectedRevision !== "number" ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0
    ) {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "switchAccount expectedRevision must be a non-negative safe integer",
      };
    }
    return { ok: true, body: { accountRef, expectedRevision } };
  },
};

export const getUsageQuotaOperation: WebuiOperation<
  WebuiAccountTargetRequest & { readonly forceRefresh?: boolean },
  unknown
> = {
  name: GET_USAGE_QUOTA_OPERATION_NAME,
  validate: (body) => {
    const value = validateOptionalObjectBody(GET_USAGE_QUOTA_OPERATION_NAME, body);
    if (!value.ok) return value;
    for (const key of Object.keys(value.body)) {
      if (
        key !== "forceRefresh" &&
        key !== "accountRef" &&
        key !== "expectedRevision"
      ) {
        return {
          ok: false,
          code: WebuiErrorCode.invalidBody,
          message: `getUsageQuota body has unknown field ${key}`,
        };
      }
    }
    if (
      value.body.forceRefresh !== undefined &&
      typeof value.body.forceRefresh !== "boolean"
    )
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "forceRefresh must be a boolean",
      };
    const target = validateOptionalAccountTargetFields(
      GET_USAGE_QUOTA_OPERATION_NAME,
      value.body,
    );
    if (!target.ok) return target;
    return {
      ok: true,
      body: {
        ...(value.body.forceRefresh === true ? { forceRefresh: true } : {}),
        ...target.body,
      },
    };
  },
};

export const getAccountStatusOperation: WebuiOperation<
  { readonly sessionId?: string },
  Record<string, unknown>
> = {
  name: GET_ACCOUNT_STATUS_OPERATION_NAME,
  validate: (body) => {
    const value = validateOptionalObjectBody(
      GET_ACCOUNT_STATUS_OPERATION_NAME,
      body,
    );
    if (!value.ok) return value;
    if (
      value.body.sessionId !== undefined &&
      typeof value.body.sessionId !== "string"
    )
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "sessionId must be a string",
      };
    return {
      ok: true,
      body: value.body.sessionId ? { sessionId: value.body.sessionId } : {},
    };
  },
};

export const getCreditFallbackOperation: WebuiOperation<
  WebuiAccountTargetRequest,
  import("../../shared/contracts/account-billing.js").WebuiCreditFallbackView
> = {
  name: GET_CREDIT_FALLBACK_OPERATION_NAME,
  validate: (body) => validateTargetBody(GET_CREDIT_FALLBACK_OPERATION_NAME, body, []),
};

export const setCreditFallbackOperation: WebuiOperation<
  WebuiAccountTargetRequest & { readonly enabled: boolean },
  import("../../shared/contracts/account-billing.js").WebuiCreditFallbackView
> = {
  name: SET_CREDIT_FALLBACK_OPERATION_NAME,
  validate: (body) => {
    const value = validateTargetBody(
      SET_CREDIT_FALLBACK_OPERATION_NAME,
      body,
      ["enabled"],
    );
    if (!value.ok) return value;
    if (typeof value.body.enabled !== "boolean") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "enabled must be a boolean",
      };
    }
    return {
      ok: true,
      body: {
        enabled: value.body.enabled,
        ...(typeof value.body.accountRef === "string"
          ? { accountRef: value.body.accountRef }
          : {}),
        ...(typeof value.body.expectedRevision === "number"
          ? { expectedRevision: value.body.expectedRevision }
          : {}),
      },
    };
  },
};

export const listResetCardsOperation: WebuiOperation<
  WebuiAccountTargetRequest & { readonly page?: number; readonly size?: number },
  import("../../shared/contracts/account-billing.js").WebuiResetCardListResult
> = {
  name: LIST_RESET_CARDS_OPERATION_NAME,
  validate: (body) => {
    const value = validateTargetBody(LIST_RESET_CARDS_OPERATION_NAME, body, [
      "page",
      "size",
    ]);
    if (!value.ok) return value;
    const page = readPositiveInteger(value.body.page);
    if (page === "invalid") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "page must be a positive integer",
      };
    }
    const size = readPositiveInteger(value.body.size);
    if (size === "invalid") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "size must be a positive integer",
      };
    }
    return {
      ok: true,
      body: {
        ...(page !== undefined ? { page } : {}),
        ...(size !== undefined ? { size } : {}),
        ...(typeof value.body.accountRef === "string"
          ? { accountRef: value.body.accountRef }
          : {}),
        ...(typeof value.body.expectedRevision === "number"
          ? { expectedRevision: value.body.expectedRevision }
          : {}),
      },
    };
  },
};

export const useResetCardOperation: WebuiOperation<
  WebuiAccountTargetRequest & { readonly sourceType?: string; readonly outBizNo?: string },
  import("../../shared/contracts/account-billing.js").WebuiResetCardUseResult
> = {
  name: USE_RESET_CARD_OPERATION_NAME,
  validate: (body) => {
    const value = validateTargetBody(USE_RESET_CARD_OPERATION_NAME, body, [
      "sourceType",
      "outBizNo",
    ]);
    if (!value.ok) return value;
    const sourceType = value.body.sourceType;
    const outBizNo = value.body.outBizNo;
    if (sourceType !== undefined && typeof sourceType !== "string") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "sourceType must be a string",
      };
    }
    if (outBizNo !== undefined && typeof outBizNo !== "string") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "outBizNo must be a string",
      };
    }
    return {
      ok: true,
      body: {
        ...(sourceType !== undefined ? { sourceType } : {}),
        ...(outBizNo !== undefined ? { outBizNo } : {}),
        ...(typeof value.body.accountRef === "string"
          ? { accountRef: value.body.accountRef }
          : {}),
        ...(typeof value.body.expectedRevision === "number"
          ? { expectedRevision: value.body.expectedRevision }
          : {}),
      },
    };
  },
};

export const queryResetCardFlowsOperation: WebuiOperation<
  WebuiAccountTargetRequest & {
    readonly page?: number;
    readonly size?: number;
    readonly createTimeMs?: number;
  },
  import("../../shared/contracts/account-billing.js").WebuiResetCardFlowsResult
> = {
  name: QUERY_RESET_CARD_FLOWS_OPERATION_NAME,
  validate: (body) => {
    const value = validateTargetBody(QUERY_RESET_CARD_FLOWS_OPERATION_NAME, body, [
      "page",
      "size",
      "createTimeMs",
    ]);
    if (!value.ok) return value;
    const page = readPositiveInteger(value.body.page);
    if (page === "invalid") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "page must be a positive integer",
      };
    }
    const size = readPositiveInteger(value.body.size);
    if (size === "invalid") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "size must be a positive integer",
      };
    }
    const createTimeMs = readFiniteNumber(value.body.createTimeMs);
    if (createTimeMs === "invalid") {
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "createTimeMs must be a number",
      };
    }
    return {
      ok: true,
      body: {
        ...(page !== undefined ? { page } : {}),
        ...(size !== undefined ? { size } : {}),
        ...(createTimeMs !== undefined ? { createTimeMs } : {}),
        ...(typeof value.body.accountRef === "string"
          ? { accountRef: value.body.accountRef }
          : {}),
        ...(typeof value.body.expectedRevision === "number"
          ? { expectedRevision: value.body.expectedRevision }
          : {}),
      },
    };
  },
};

export const getAccountUsageSummaryOperation: WebuiOperation<
  WebuiAccountTargetRequest,
  import("../../shared/contracts/account-usage.js").WebuiUsageSummaryView
> = {
  name: GET_ACCOUNT_USAGE_SUMMARY_OPERATION_NAME,
  validate: (body) => validateTargetBody(GET_ACCOUNT_USAGE_SUMMARY_OPERATION_NAME, body, []),
};

export const getAccountProfileOperation: WebuiOperation<
  WebuiAccountTargetRequest,
  import("../../shared/contracts/account-usage.js").WebuiAccountProfileView
> = {
  name: GET_ACCOUNT_PROFILE_OPERATION_NAME,
  validate: (body) => validateTargetBody(GET_ACCOUNT_PROFILE_OPERATION_NAME, body, []),
};

/**
 * Reads a positive integer field. `"invalid"` separates "not a number" from
 * "absent", so an absent field stays absent in the validated body.
 */
function readPositiveInteger(
  value: unknown,
): number | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    return "invalid";
  }
  return value;
}

function readFiniteNumber(value: unknown): number | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) return "invalid";
  return value;
}
