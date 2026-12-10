/**
 * The PTC switch, read and written as its own narrow surface.
 *
 * Same argument as `memory-settings.ts`: the shared config file holds masked
 * plaintext keys, so a general config write would clobber them. This operation
 * accepts exactly the one boolean and the writer puts it under `beta`, which
 * deep-merges and leaves sibling beta keys alone.
 *
 * `beta.ptc` is the user's explicit choice. It does not retune an existing
 * Session: the mode a Session runs with is decided at creation and after an
 * `llm_checkpoint` compaction, so the answer here describes the next Session
 * (and the panel says so).
 */

import { WebuiErrorCode } from "../../shared/envelope.js";
import type { WebuiOperation } from "./operation-contract.js";
import {
  GET_PTC_SWITCH_OPERATION_NAME,
  SET_PTC_SWITCH_OPERATION_NAME,
} from "../../shared/operation-names.js";

export const getPtcSwitchOperation: WebuiOperation<undefined, unknown> = {
  name: GET_PTC_SWITCH_OPERATION_NAME,
  validate: (body) => {
    if (body !== undefined && (body === null || typeof body !== "object" || Array.isArray(body)))
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "getPtcSwitch does not take a body",
      };
    return { ok: true, body: undefined };
  },
};

export const setPtcSwitchOperation: WebuiOperation<
  { readonly enabled: boolean },
  unknown
> = {
  name: SET_PTC_SWITCH_OPERATION_NAME,
  validate: (body) => {
    if (body === null || typeof body !== "object" || Array.isArray(body))
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "setPtcSwitch body must be an object",
      };
    const record = body as Record<string, unknown>;
    if (typeof record.enabled !== "boolean")
      return {
        ok: false,
        code: WebuiErrorCode.invalidBody,
        message: "enabled must be a boolean",
      };
    return { ok: true, body: { enabled: record.enabled } };
  },
};
