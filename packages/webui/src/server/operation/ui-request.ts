// The operation descriptors for the browser -> runtime UI-request reply.
//
// `ui.request` events travel runtime -> browser; the browser answers through
// this unary operation so the waiting desktop tool sees the real outcome (for
// example `SESSION_NOT_ACTIVE` when the calling conversation is not on screen).
import { invalidBody, requireRecord } from "./operation-contract.js";
import type {
  WebuiOperation,
  WebuiOperationValidation,
} from "./operation-contract.js";
import type {
  WebuiUiRequestReply,
  WebuiUiRequestReplyRequest,
  WebuiUiRequestReplyResult,
} from "../../shared/contracts/stream.js";
import { REPLY_UI_REQUEST_OPERATION_NAME } from "../../shared/operation-names.js";

function validateReply(value: unknown): WebuiUiRequestReply | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const reply = value as Record<string, unknown>;
  if (reply.ok === true) {
    if (reply.data !== undefined && (reply.data === null || typeof reply.data !== "object" || Array.isArray(reply.data))) {
      return undefined;
    }
    return reply.data === undefined
      ? { ok: true }
      : { ok: true, data: reply.data as Record<string, unknown> };
  }
  if (reply.ok === false) {
    if (typeof reply.code !== "string" || !reply.code.trim()) return undefined;
    if (reply.message !== undefined && typeof reply.message !== "string") return undefined;
    return {
      ok: false,
      code: reply.code.trim(),
      ...(typeof reply.message === "string" ? { message: reply.message } : {}),
    };
  }
  return undefined;
}

export const replyUiRequestOperation: WebuiOperation<
  WebuiUiRequestReplyRequest,
  WebuiUiRequestReplyResult
> = {
  name: REPLY_UI_REQUEST_OPERATION_NAME,
  validate: (body): WebuiOperationValidation<WebuiUiRequestReplyRequest> => {
    const record = requireRecord(REPLY_UI_REQUEST_OPERATION_NAME, body);
    if (!record.ok) return record;
    const requestId = record.body.requestId;
    if (typeof requestId !== "string" || !requestId.trim()) {
      return invalidBody("replyUiRequest requires a non-empty requestId");
    }
    const reply = validateReply(record.body.reply);
    if (!reply) {
      return invalidBody(
        "replyUiRequest requires a reply object: { ok: true, data? } or { ok: false, code, message? }",
      );
    }
    return { ok: true, body: { requestId: requestId.trim(), reply } };
  },
};
