// The Launchpad's record reads and creation commands.
//
// Creation runs as an ordinary Session, so these operations never build an app
// themselves: start opens the authoring Session and records it, stop aborts that
// Session's turn, remove drops the record. The account is the server's; a body
// that named one would be a client choosing whose records to touch.
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationMaintenanceInput,
  WebuiMiniAppCreationLookup,
  WebuiMiniAppCreationMutation,
  WebuiMiniAppIdeasResult,
  WebuiMiniAppLaunchpadState,
  WebuiMiniAppSuggestionMutation,
  WebuiMiniAppSuggestionReviewRequest,
  WebuiMiniAppSuggestionReviewResult,
} from "../../shared/contracts/miniapp-launchpad.js";
import {
  CANCEL_MINI_APP_SUGGESTION_OPERATION_NAME,
  DISMISS_MINI_APP_SUGGESTION_OPERATION_NAME,
  GET_MINI_APP_CREATION_OPERATION_NAME,
  LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME,
  MAINTAIN_MINI_APP_CREATION_OPERATION_NAME,
  REMOVE_MINI_APP_CREATION_OPERATION_NAME,
  REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME,
  START_MINI_APP_CREATION_OPERATION_NAME,
  STOP_MINI_APP_CREATION_OPERATION_NAME,
  SUGGEST_MINI_APP_CREATION_IDEAS_OPERATION_NAME,
} from "../../shared/operation-names.js";
import { WebuiErrorCode, type WebuiErrorCodeValue } from "../../shared/envelope.js";
import type {
  WebuiOperation,
  WebuiOperationValidation,
} from "./operation-contract.js";

const MAX_ID = 128;
const MAX_REQUIREMENTS = 12_000;
const MAX_SUMMARY = 12_000;
const MAX_PATH = 4_096;
const ID_PATTERN = /^[a-zA-Z0-9_.:-]+$/;
const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

function invalid(operation: string, message: string): {
  readonly ok: false;
  readonly code: WebuiErrorCodeValue;
  readonly message: string;
} {
  return { ok: false, code: WebuiErrorCode.invalidBody, message: `${operation} ${message}` };
}

function validateId(operation: string, value: unknown): boolean {
  return typeof value === "string" && value.length <= MAX_ID && ID_PATTERN.test(value);
}

function validateCreationId(
  operation: string,
  body: unknown,
): WebuiOperationValidation<{ readonly creationId: string }> {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return invalid(operation, "body must be an object");
  const creationId = (body as Record<string, unknown>).creationId;
  if (!validateId(operation, creationId))
    return invalid(operation, "body requires a valid creationId");
  return { ok: true, body: { creationId: creationId as string } };
}

/** Lists the signed-in account's creation records; no body. */
export const listMiniAppLaunchpadOperation: WebuiOperation<
  undefined,
  WebuiMiniAppLaunchpadState
> = {
  name: LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME,
  validate: (body) =>
    body === undefined
      ? { ok: true, body: undefined }
      : invalid(LIST_MINI_APP_LAUNCHPAD_OPERATION_NAME, "does not accept a body"),
};

/** One record, by creation id or by the Session it authorises. */
export const getMiniAppCreationOperation: WebuiOperation<
  WebuiMiniAppCreationLookup,
  WebuiMiniAppCreation
> = {
  name: GET_MINI_APP_CREATION_OPERATION_NAME,
  validate: (body): WebuiOperationValidation<WebuiMiniAppCreationLookup> => {
    if (!body || typeof body !== "object" || Array.isArray(body))
      return invalid(GET_MINI_APP_CREATION_OPERATION_NAME, "body must be an object");
    const record = body as Record<string, unknown>;
    const creationId = record.creationId;
    const sessionId = record.sessionId;
    const hasCreation = creationId !== undefined;
    const hasSession = sessionId !== undefined;
    if (hasCreation === hasSession)
      return invalid(
        GET_MINI_APP_CREATION_OPERATION_NAME,
        "body requires exactly one of creationId or sessionId",
      );
    if (hasCreation && !validateId(GET_MINI_APP_CREATION_OPERATION_NAME, creationId))
      return invalid(GET_MINI_APP_CREATION_OPERATION_NAME, "creationId is invalid");
    if (hasSession && !validateId(GET_MINI_APP_CREATION_OPERATION_NAME, sessionId))
      return invalid(GET_MINI_APP_CREATION_OPERATION_NAME, "sessionId is invalid");
    return {
      ok: true,
      body: {
        ...(hasCreation ? { creationId: creationId as string } : {}),
        ...(hasSession ? { sessionId: sessionId as string } : {}),
      },
    };
  },
};

/** Starts one authoring Session; the runtime owns the Session and its turn. */
export const startMiniAppCreationOperation: WebuiOperation<
  {
    readonly requestId: string;
    readonly requirements: string;
    readonly workspaceDir?: string;
    readonly sourceSessionId?: string;
    readonly sourceSummary?: string;
    readonly recommendationId?: string;
  },
  WebuiMiniAppCreation
> = {
  name: START_MINI_APP_CREATION_OPERATION_NAME,
  validate: (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body))
      return invalid(START_MINI_APP_CREATION_OPERATION_NAME, "body must be an object");
    const record = body as Record<string, unknown>;
    const { requestId, requirements, workspaceDir, sourceSessionId, sourceSummary, recommendationId } =
      record;
    if (!validateId(START_MINI_APP_CREATION_OPERATION_NAME, requestId))
      return invalid(START_MINI_APP_CREATION_OPERATION_NAME, "requestId is invalid");
    if (typeof requirements !== "string" || requirements.length > MAX_REQUIREMENTS)
      return invalid(START_MINI_APP_CREATION_OPERATION_NAME, "requirements is invalid");
    if (!requirements.trim() && sourceSessionId === undefined)
      return invalid(
        START_MINI_APP_CREATION_OPERATION_NAME,
        "requirements or sourceSessionId is required",
      );
    if (
      workspaceDir !== undefined &&
      (typeof workspaceDir !== "string" || workspaceDir.length > MAX_PATH || workspaceDir.includes("\0"))
    )
      return invalid(START_MINI_APP_CREATION_OPERATION_NAME, "workspaceDir is invalid");
    if (sourceSessionId !== undefined && !validateId(START_MINI_APP_CREATION_OPERATION_NAME, sourceSessionId))
      return invalid(START_MINI_APP_CREATION_OPERATION_NAME, "sourceSessionId is invalid");
    if (
      sourceSummary !== undefined &&
      (sourceSessionId === undefined ||
        typeof sourceSummary !== "string" ||
        sourceSummary.length > MAX_SUMMARY)
    )
      return invalid(START_MINI_APP_CREATION_OPERATION_NAME, "sourceSummary is invalid");
    if (recommendationId !== undefined && !validateId(START_MINI_APP_CREATION_OPERATION_NAME, recommendationId))
      return invalid(START_MINI_APP_CREATION_OPERATION_NAME, "recommendationId is invalid");
    return {
      ok: true,
      body: {
        requestId: requestId as string,
        requirements,
        ...(workspaceDir !== undefined ? { workspaceDir: workspaceDir as string } : {}),
        ...(sourceSessionId !== undefined
          ? { sourceSessionId: sourceSessionId as string }
          : {}),
        ...(sourceSummary !== undefined ? { sourceSummary: sourceSummary as string } : {}),
        ...(recommendationId !== undefined
          ? { recommendationId: recommendationId as string }
          : {}),
      },
    };
  },
};

/** Stops the authoring turn and records the creation as interrupted. */
export const stopMiniAppCreationOperation: WebuiOperation<
  { readonly creationId: string },
  WebuiMiniAppCreationMutation
> = {
  name: STOP_MINI_APP_CREATION_OPERATION_NAME,
  validate: (body) => validateCreationId(STOP_MINI_APP_CREATION_OPERATION_NAME, body),
};

/** Drops the record; a finished creation is not removable. */
export const removeMiniAppCreationOperation: WebuiOperation<
  { readonly creationId: string },
  WebuiMiniAppCreationMutation
> = {
  name: REMOVE_MINI_APP_CREATION_OPERATION_NAME,
  validate: (body) => validateCreationId(REMOVE_MINI_APP_CREATION_OPERATION_NAME, body),
};

/** Proposes up to two ideas from the signed-in account's recent conversations. */
export const suggestMiniAppCreationIdeasOperation: WebuiOperation<
  { readonly language: "zh" | "en" },
  WebuiMiniAppIdeasResult
> = {
  name: SUGGEST_MINI_APP_CREATION_IDEAS_OPERATION_NAME,
  validate: (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body))
      return invalid(SUGGEST_MINI_APP_CREATION_IDEAS_OPERATION_NAME, "body must be an object");
    const record = body as Record<string, unknown>;
    if (Object.keys(record).some((key) => key !== "language"))
      return invalid(SUGGEST_MINI_APP_CREATION_IDEAS_OPERATION_NAME, "accepts only language");
    if (record.language !== "zh" && record.language !== "en")
      return invalid(SUGGEST_MINI_APP_CREATION_IDEAS_OPERATION_NAME, "language must be zh or en");
    return { ok: true, body: { language: record.language } };
  },
};

/** Opens or recovers the maintenance conversation of one existing local Mini App. */
export const maintainMiniAppCreationOperation: WebuiOperation<
  WebuiMiniAppCreationMaintenanceInput,
  WebuiMiniAppCreation
> = {
  name: MAINTAIN_MINI_APP_CREATION_OPERATION_NAME,
  validate: (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body))
      return invalid(MAINTAIN_MINI_APP_CREATION_OPERATION_NAME, "body must be an object");
    const record = body as Record<string, unknown>;
    if (Object.keys(record).some((key) => key !== "pluginId" && key !== "recover"))
      return invalid(
        MAINTAIN_MINI_APP_CREATION_OPERATION_NAME,
        "accepts only pluginId and recover",
      );
    if (
      typeof record.pluginId !== "string" ||
      record.pluginId.length > 80 ||
      !PLUGIN_ID_PATTERN.test(record.pluginId)
    )
      return invalid(MAINTAIN_MINI_APP_CREATION_OPERATION_NAME, "pluginId is invalid");
    if (typeof record.recover !== "boolean")
      return invalid(MAINTAIN_MINI_APP_CREATION_OPERATION_NAME, "recover must be a boolean");
    return {
      ok: true,
      body: { pluginId: record.pluginId, recover: record.recover },
    };
  },
};

/** Reviews and admits one Mini App suggestion card. */
export const reviewMiniAppSuggestionOperation: WebuiOperation<
  WebuiMiniAppSuggestionReviewRequest,
  WebuiMiniAppSuggestionReviewResult
> = {
  name: REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME,
  validate: (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body))
      return invalid(REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME, "body must be an object");
    const record = body as Record<string, unknown>;
    if (
      Object.keys(record).some(
        (key) =>
          key !== "requestId" &&
          key !== "sessionId" &&
          key !== "sourceMessageId" &&
          key !== "prepareOnly",
      )
    )
      return invalid(REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME, "body has unknown fields");
    for (const key of ["requestId", "sessionId", "sourceMessageId"] as const) {
      if (!validateId(REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME, record[key]))
        return invalid(REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME, `${key} is invalid`);
    }
    if (record.prepareOnly !== undefined && typeof record.prepareOnly !== "boolean")
      return invalid(REVIEW_MINI_APP_SUGGESTION_OPERATION_NAME, "prepareOnly must be a boolean");
    return {
      ok: true,
      body: {
        requestId: record.requestId as string,
        sessionId: record.sessionId as string,
        sourceMessageId: record.sourceMessageId as string,
        ...(record.prepareOnly !== undefined
          ? { prepareOnly: record.prepareOnly as boolean }
          : {}),
      },
    };
  },
};

function validateSuggestionIdOperation(
  operation: typeof DISMISS_MINI_APP_SUGGESTION_OPERATION_NAME | typeof CANCEL_MINI_APP_SUGGESTION_OPERATION_NAME,
  body: unknown,
): WebuiOperationValidation<{ readonly requestId: string }> {
  if (!body || typeof body !== "object" || Array.isArray(body))
    return invalid(operation, "body must be an object");
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "requestId"))
    return invalid(operation, "accepts only requestId");
  if (!validateId(operation, record.requestId))
    return invalid(operation, "requestId is invalid");
  return { ok: true, body: { requestId: record.requestId as string } };
}

export const dismissMiniAppSuggestionOperation: WebuiOperation<
  { readonly requestId: string },
  WebuiMiniAppSuggestionMutation
> = {
  name: DISMISS_MINI_APP_SUGGESTION_OPERATION_NAME,
  validate: (body) =>
    validateSuggestionIdOperation(DISMISS_MINI_APP_SUGGESTION_OPERATION_NAME, body),
};

export const cancelMiniAppSuggestionOperation: WebuiOperation<
  { readonly requestId: string },
  WebuiMiniAppSuggestionMutation
> = {
  name: CANCEL_MINI_APP_SUGGESTION_OPERATION_NAME,
  validate: (body) =>
    validateSuggestionIdOperation(CANCEL_MINI_APP_SUGGESTION_OPERATION_NAME, body),
};
