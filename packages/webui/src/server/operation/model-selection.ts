// Wire validation for the model-source fields shared by model selection,
// session creation, send and enqueue. The shapes are the contract in
// `shared/contracts/models.ts`; keeping one validator here means every entry
// accepts the same fields and rejects the same malformed source.

import { WebuiErrorCode } from "../../shared/envelope.js";
import type {
  WebuiModelSelection,
  WebuiModelSource,
} from "../../shared/contracts/models.js";
import type { WebuiOperationValidation } from "./operation-contract.js";
import { invalidBody } from "./operation-contract.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateModelSource(
  value: unknown,
): { readonly ok: true; readonly source: WebuiModelSource } | {
  readonly ok: false;
  readonly code: typeof WebuiErrorCode.invalidBody;
  readonly message: string;
} {
  if (!isRecord(value)) return invalidBody("modelSource must be an object");
  const kind = value.kind;
  if (kind === "follow-active") return { ok: true, source: { kind: "follow-active" } };
  if (kind === "provider-owned") return { ok: true, source: { kind: "provider-owned" } };
  if (kind === "pinned") {
    const raw = value.accountRef;
    const accountRef = typeof raw === "string" ? raw.trim() : "";
    if (!accountRef) {
      return invalidBody("modelSource.accountRef must be a non-empty string");
    }
    return { ok: true, source: { kind: "pinned", accountRef } };
  }
  return invalidBody("modelSource.kind must be follow-active, pinned or provider-owned");
}

function readOptionalAccountRevision(
  value: unknown,
): { readonly ok: true; readonly revision?: number } | {
  readonly ok: false;
  readonly code: typeof WebuiErrorCode.invalidBody;
  readonly message: string;
} {
  if (value === undefined) return { ok: true };
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return invalidBody("expectedAccountRevision must be a non-negative safe integer");
  }
  return { ok: true, revision: value };
}

function readOptionalString(value: unknown, field: string):
  | { readonly ok: true; readonly value?: string }
  | { readonly ok: false; readonly code: typeof WebuiErrorCode.invalidBody; readonly message: string } {
  if (value === undefined) return { ok: true };
  if (typeof value !== "string") return invalidBody(`${field} must be a string`);
  return { ok: true, value };
}

function readOptionalThinking(value: unknown):
  | { readonly ok: true; readonly value?: { readonly effort?: string } | null }
  | { readonly ok: false; readonly code: typeof WebuiErrorCode.invalidBody; readonly message: string } {
  if (value === undefined) return { ok: true };
  if (value === null) return { ok: true, value: null };
  if (!isRecord(value) || typeof value.effort !== "string" || !value.effort.trim()) {
    return invalidBody("thinking must be null or an object with an effort string");
  }
  return { ok: true, value: { effort: value.effort } };
}

function readOptionalContextLimit(value: unknown):
  | { readonly ok: true; readonly value?: number }
  | { readonly ok: false; readonly code: typeof WebuiErrorCode.invalidBody; readonly message: string } {
  if (value === undefined) return { ok: true };
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    return invalidBody("contextLimit must be a positive safe integer");
  }
  return { ok: true, value };
}

/** Validates and normalises one complete model selection object. */
export function validateModelSelectionValue(
  operation: string,
  value: unknown,
): WebuiOperationValidation<WebuiModelSelection> {
  if (!isRecord(value)) return invalidBody(`${operation} model must be an object`);
  const providerId = typeof value.providerId === "string" ? value.providerId.trim() : "";
  const modelId = typeof value.modelId === "string" ? value.modelId.trim() : "";
  if (!providerId || !modelId) {
    return invalidBody(`${operation} model requires providerId and modelId`);
  }
  const variant = readOptionalString(value.variant, "variant");
  if (!variant.ok) return variant;
  if (value.reasoning !== undefined && typeof value.reasoning !== "boolean") {
    return invalidBody(`${operation} reasoning must be a boolean`);
  }
  const contextLimit = readOptionalContextLimit(value.contextLimit);
  if (!contextLimit.ok) return contextLimit;
  const thinking = readOptionalThinking(value.thinking);
  if (!thinking.ok) return thinking;
  const revision = readOptionalAccountRevision(value.expectedAccountRevision);
  if (!revision.ok) return revision;
  let modelSource: WebuiModelSource | undefined;
  if (value.modelSource !== undefined) {
    const source = validateModelSource(value.modelSource);
    if (!source.ok) return source;
    modelSource = source.source;
  }
  return {
    ok: true,
    body: {
      providerId,
      modelId,
      ...(variant.value !== undefined ? { variant: variant.value } : {}),
      ...(typeof value.reasoning === "boolean" ? { reasoning: value.reasoning } : {}),
      ...(contextLimit.value !== undefined ? { contextLimit: contextLimit.value } : {}),
      ...(thinking.value !== undefined ? { thinking: thinking.value } : {}),
      ...(modelSource !== undefined ? { modelSource } : {}),
      ...(revision.revision !== undefined
        ? { expectedAccountRevision: revision.revision }
        : {}),
    },
  };
}

export function validateOptionalModelSelectionValue(
  operation: string,
  value: unknown,
): WebuiOperationValidation<WebuiModelSelection | undefined> {
  if (value === undefined) return { ok: true, body: undefined };
  const result = validateModelSelectionValue(operation, value);
  if (!result.ok) return result;
  return { ok: true, body: result.body };
}

/** The source/revision fields that ride beside an existing flat model
 *  selection (`selectModel`). */
export function validateModelSourceFields(
  operation: string,
  value: unknown,
): WebuiOperationValidation<{
  readonly modelSource?: WebuiModelSource;
  readonly expectedAccountRevision?: number;
}> {
  if (!isRecord(value)) return invalidBody(`${operation} body must be an object`);
  const revision = readOptionalAccountRevision(value.expectedAccountRevision);
  if (!revision.ok) return revision;
  let modelSource: WebuiModelSource | undefined;
  if (value.modelSource !== undefined) {
    const source = validateModelSource(value.modelSource);
    if (!source.ok) return source;
    modelSource = source.source;
  }
  return {
    ok: true,
    body: {
      ...(modelSource !== undefined ? { modelSource } : {}),
      ...(revision.revision !== undefined
        ? { expectedAccountRevision: revision.revision }
        : {}),
    },
  };
}

export function validateOptionalAccountTargetFields(
  operation: string,
  value: Record<string, unknown>,
): WebuiOperationValidation<{
  readonly accountRef?: string;
  readonly expectedRevision?: number;
}> {
  let accountRef: string | undefined;
  if (value.accountRef !== undefined) {
    if (typeof value.accountRef !== "string" || !value.accountRef.trim()) {
      return invalidBody(`${operation} accountRef must be a non-empty string`);
    }
    accountRef = value.accountRef.trim();
  }
  let expectedRevision: number | undefined;
  if (value.expectedRevision !== undefined) {
    if (
      typeof value.expectedRevision !== "number" ||
      !Number.isSafeInteger(value.expectedRevision) ||
      value.expectedRevision < 0
    ) {
      return invalidBody(`${operation} expectedRevision must be a non-negative safe integer`);
    }
    expectedRevision = value.expectedRevision;
  }
  return {
    ok: true,
    body: {
      ...(accountRef !== undefined ? { accountRef } : {}),
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
    },
  };
}
