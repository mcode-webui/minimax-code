import { WebuiErrorCode } from "../../shared/envelope.js";
import type { WebuiExtensionRequest } from "../../shared/contracts/extension.js";
import { EXTENSION_OPERATION_NAME } from "../../shared/operation-names.js";
import type { WebuiOperation } from "./operation-contract.js";

const EXTENSION_UI_ACTIONS = new Set<WebuiExtensionRequest["action"]>([
  "read",
  "press",
  "closePane",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function invalid(message: string) {
  return { ok: false as const, code: WebuiErrorCode.invalidBody, message };
}

export const extensionOperation: WebuiOperation<WebuiExtensionRequest, unknown> = {
  name: EXTENSION_OPERATION_NAME,
  validate: (body) => {
    if (!isRecord(body)) return invalid("extension body must be an object");
    const action = body.action;
    if (typeof action !== "string" || !EXTENSION_UI_ACTIONS.has(action as WebuiExtensionRequest["action"])) {
      return invalid("extension action is invalid");
    }
    const allowed = new Set<string>(["action", "sessionId"]);
    if (action === "press") {
      allowed.add("pluginId");
      allowed.add("handle");
      allowed.add("value");
      allowed.add("gesture");
    } else if (action === "closePane") {
      allowed.add("pluginId");
      allowed.add("paneId");
    }
    const unknown = Object.keys(body).find((key) => !allowed.has(key));
    if (unknown) return invalid(`extension field is not valid for ${action}: ${unknown}`);
    if (!nonEmpty(body.sessionId)) return invalid("extension sessionId must be a non-empty string");
    if (action === "read") {
      return { ok: true, body: { action: "read", sessionId: body.sessionId as string } };
    }
    if (!nonEmpty(body.pluginId)) return invalid("extension pluginId must be a non-empty string");
    if (action === "press") {
      if (typeof body.handle !== "number" || !Number.isInteger(body.handle) || body.handle < 0) {
        return invalid("extension handle must be a non-negative integer");
      }
      if (
        body.value !== undefined &&
        typeof body.value !== "string" &&
        typeof body.value !== "boolean"
      ) {
        return invalid("extension value must be a string or boolean");
      }
      if (
        body.gesture !== undefined &&
        (typeof body.gesture !== "string" ||
          !["press", "input", "select", "change"].includes(body.gesture))
      ) {
        return invalid("extension gesture is invalid");
      }
      return {
        ok: true,
        body: {
          action: "press",
          sessionId: body.sessionId as string,
          pluginId: body.pluginId as string,
          handle: body.handle,
          ...(body.value === undefined ? {} : { value: body.value }),
          ...(body.gesture === undefined
            ? {}
            : { gesture: body.gesture as "press" | "input" | "select" | "change" }),
        },
      };
    }
    if (!nonEmpty(body.paneId)) return invalid("extension paneId must be a non-empty string");
    return {
      ok: true,
      body: {
        action: "closePane",
        sessionId: body.sessionId as string,
        pluginId: body.pluginId as string,
        paneId: body.paneId as string,
      },
    };
  },
};
