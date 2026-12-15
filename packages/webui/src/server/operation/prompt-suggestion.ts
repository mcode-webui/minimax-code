/**
 * Prompt-suggestion reads/cancels and the two suggestion switches.
 *
 * Reads are pure cache lookups; cancels record a tombstone so a late result
 * can never be restored. The switches are a single validated boolean each, so
 * the config writer keeps its whitelist and sibling-key safety.
 */
import {
  WebuiErrorCode,
  type WebuiErrorCodeValue,
} from "../../shared/envelope.js";
import type { WebuiOperation } from "./operation-contract.js";
import {
  CANCEL_PROMPT_SUGGESTION_OPERATION_NAME,
  GET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME,
  GET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME,
  GET_PROMPT_SUGGESTION_OPERATION_NAME,
  SET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME,
  SET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME,
} from "../../shared/operation-names.js";
import type {
  WebuiPromptSuggestionRequest,
  WebuiPromptSuggestionResult,
  WebuiCancelPromptSuggestionResult,
} from "../../shared/contracts/suggestions.js";

function validatePromptSuggestionRequest(
  operation: string,
  body: unknown,
):
  | { readonly ok: true; readonly body: WebuiPromptSuggestionRequest }
  | {
      readonly ok: false;
      readonly code: WebuiErrorCodeValue;
      readonly message: string;
    } {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return {
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation} body must be an object`,
    };
  }
  const record = body as Record<string, unknown>;
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const turnId = typeof record.turnId === "string" ? record.turnId.trim() : "";
  if (!id) {
    return {
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation} requires a non-empty session id`,
    };
  }
  if (!turnId) {
    return {
      ok: false,
      code: WebuiErrorCode.invalidBody,
      message: `${operation} requires a non-empty turnId`,
    };
  }
  return { ok: true, body: { id, turnId } };
}

export const getPromptSuggestionOperation: WebuiOperation<
  WebuiPromptSuggestionRequest,
  WebuiPromptSuggestionResult
> = {
  name: GET_PROMPT_SUGGESTION_OPERATION_NAME,
  validate: (body) =>
    validatePromptSuggestionRequest(GET_PROMPT_SUGGESTION_OPERATION_NAME, body),
};

export const cancelPromptSuggestionOperation: WebuiOperation<
  WebuiPromptSuggestionRequest,
  WebuiCancelPromptSuggestionResult
> = {
  name: CANCEL_PROMPT_SUGGESTION_OPERATION_NAME,
  validate: (body) =>
    validatePromptSuggestionRequest(
      CANCEL_PROMPT_SUGGESTION_OPERATION_NAME,
      body,
    ),
};

function validateNoBody(operation: string) {
  return (body: unknown) => {
    if (
      body !== undefined &&
      (body === null || typeof body !== "object" || Array.isArray(body))
    ) {
      return {
        ok: false as const,
        code: WebuiErrorCode.invalidBody,
        message: `${operation} does not take a body`,
      };
    }
    return { ok: true as const, body: undefined };
  };
}

function validateEnabledBody(operation: string) {
  return (body: unknown) => {
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return {
        ok: false as const,
        code: WebuiErrorCode.invalidBody,
        message: `${operation} body must be an object`,
      };
    }
    const record = body as Record<string, unknown>;
    if (typeof record.enabled !== "boolean") {
      return {
        ok: false as const,
        code: WebuiErrorCode.invalidBody,
        message: "enabled must be a boolean",
      };
    }
    return { ok: true as const, body: { enabled: record.enabled } };
  };
}

export const getPromptSuggestionEnabledOperation: WebuiOperation<
  undefined,
  unknown
> = {
  name: GET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME,
  validate: validateNoBody(GET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME),
};

export const setPromptSuggestionEnabledOperation: WebuiOperation<
  { readonly enabled: boolean },
  unknown
> = {
  name: SET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME,
  validate: validateEnabledBody(SET_PROMPT_SUGGESTION_ENABLED_OPERATION_NAME),
};

export const getMiniAppSuggestionEnabledOperation: WebuiOperation<
  undefined,
  unknown
> = {
  name: GET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME,
  validate: validateNoBody(GET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME),
};

export const setMiniAppSuggestionEnabledOperation: WebuiOperation<
  { readonly enabled: boolean },
  unknown
> = {
  name: SET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME,
  validate: validateEnabledBody(SET_MINIAPP_SUGGESTION_ENABLED_OPERATION_NAME),
};
