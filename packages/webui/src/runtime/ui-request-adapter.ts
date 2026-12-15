import { randomUUID } from "node:crypto";

import type { GlobalEventInput } from "@mavis/shared/global-events";
import type { WebuiUiRequestReply } from "../shared/contracts/stream.js";

import type { WebuiUsageQuotaResult } from "../shared/contracts/usage-quota.js";
import type {
  WebuiUiRequestBroker,
  WebuiUiRequestAdapter,
  WebuiUiRequestInput,
  WebuiUiRequestResult,
} from "./harness/host-contract.js";
export type { WebuiUiRequestBroker } from "./harness/host-contract.js";

/**
 * The WebUI's answer to the Runtime desktop tools' UI-dependent operations.
 *
 * The usage quota lives in the WebUI assembly (credential-backed), so this
 * adapter reads it through the same client the account page uses. The panel and
 * session navigation actions belong to whichever browser tab is showing the
 * app, so they are published on the runtime event channel as `ui.request`
 * events and the client performs them and replies through `replyUiRequest`.
 * The tool therefore waits for the browser's real outcome — including
 * `SESSION_NOT_ACTIVE` when the calling conversation is not the one on screen —
 * instead of assuming the request was performed.
 */
const DEFAULT_TIMEOUT_MS = 10_000;
/** Composer queries are short-lived: a window that is not there is no composer. */
const COMPOSER_TIMEOUT_MS = 2_000;
/** Operations that leave the renderer to reach a remote service. */
const SLOW_TIMEOUT_MS = 30_000;
const SLOW_OPERATIONS = new Set(["usage.get", "app.update_check"]);
const COMPOSER_OPERATIONS = new Set([
  "composer.fill",
  "composer.suggest",
  "composer.read",
]);
/** How many settled ids stay remembered so a late second reply is not "unknown". */
const SETTLED_MEMORY = 200;

const KNOWN_FAILURE_CODES = new Set([
  "SKILL_REQUIRED",
  "UI_UNAVAILABLE",
  "UI_REQUEST_FAILED",
  "SESSION_NOT_ACTIVE",
  "CONTENT_BLOCKED",
  "CONTENT_REVIEW_UNAVAILABLE",
  "NOT_FOUND",
  "INVALID_ARGUMENT",
  "CONFLICT",
  "INTERNAL",
  "SESSION_CREATE_NO_CALLER",
  "SESSION_CREATE_INVALID_CONTENT",
  "SESSION_CREATE_INVALID_LOCATION",
  "SESSION_CREATE_INVALID_ARGUMENT",
  "SESSION_CREATE_INVALID_WORKSPACE",
  "SESSION_CREATE_UNKNOWN_PROJECT",
  "SESSION_CREATE_UNKNOWN_AGENT",
  "SESSION_CREATE_MODEL_UNRESOLVED",
  "SESSION_CREATE_ADMISSION_FAILED",
  "SESSION_CREATE_UNEXPECTED_ERROR",
]);

export function defaultUiRequestTimeoutMs(operation: string): number {
  if (COMPOSER_OPERATIONS.has(operation)) return COMPOSER_TIMEOUT_MS;
  return SLOW_OPERATIONS.has(operation) ? SLOW_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
}

export function createWebuiUiRequestBroker(options: {
  readonly publishGlobalEvent: (event: GlobalEventInput) => void;
  readonly newRequestId?: () => string;
  readonly timeoutMsFor?: (operation: string) => number;
}): WebuiUiRequestBroker {
  interface Pending {
    readonly operation: string;
    readonly settle: (outcome: WebuiUiRequestResult) => void;
    settled: boolean;
    readonly timer: ReturnType<typeof setTimeout>;
    readonly detachAbort: () => void;
  }
  const pending = new Map<string, Pending>();
  const settled = new Set<string>();
  const newRequestId = options.newRequestId ?? (() => `ui_${randomUUID()}`);
  const timeoutMsFor = options.timeoutMsFor ?? defaultUiRequestTimeoutMs;

  const finish = (requestId: string, outcome: WebuiUiRequestResult): void => {
    const entry = pending.get(requestId);
    if (!entry || entry.settled) return;
    entry.settled = true;
    clearTimeout(entry.timer);
    entry.detachAbort();
    pending.delete(requestId);
    settled.add(requestId);
    if (settled.size > SETTLED_MEMORY) {
      const oldest = settled.values().next().value;
      if (typeof oldest === "string") settled.delete(oldest);
    }
    entry.settle(outcome);
  };

  return {
    request(input, signal) {
      const requestId = newRequestId();
      const timeoutMs = timeoutMsFor(input.operation);
      return new Promise<WebuiUiRequestResult>((resolve) => {
        const onAbort = () => {
          finish(requestId, {
            ok: false,
            code: "UI_UNAVAILABLE",
            message: `The turn ended before the WebUI window answered ${input.operation}.`,
          });
        };
        const entry: Pending = {
          operation: input.operation,
          settle: resolve,
          settled: false,
          timer: setTimeout(() => {
            finish(requestId, {
              ok: false,
              code: "UI_UNAVAILABLE",
              message: `The WebUI window did not answer ${input.operation} within ${timeoutMs}ms.`,
            });
          }, timeoutMs),
          detachAbort: () => signal?.removeEventListener("abort", onAbort),
        };
        pending.set(requestId, entry);
        if (signal?.aborted === true) {
          onAbort();
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        try {
          options.publishGlobalEvent({
            type: "ui.request",
            payload: {
              requestId,
              operation: input.operation,
              sessionId: input.sessionId,
              target: { ...(input.target as Record<string, unknown>) },
            },
          });
        } catch (error) {
          finish(requestId, {
            ok: false,
            code: "UI_UNAVAILABLE",
            message:
              error instanceof Error
                ? error.message
                : `The WebUI event channel could not publish ${input.operation}.`,
          });
        }
      });
    },
    reply(requestId, reply) {
      if (settled.has(requestId)) return "already-settled";
      const entry = pending.get(requestId);
      if (!entry) return "unknown";
      if (entry.settled) return "already-settled";
      finish(requestId, toOutcome(reply, entry.operation));
      return "accepted";
    },
    pendingCount() {
      return pending.size;
    },
  };
}

function toOutcome(
  reply: WebuiUiRequestReply,
  operation: string,
): WebuiUiRequestResult {
  if (reply.ok) return { ok: true, data: reply.data ?? {} };
  const code = KNOWN_FAILURE_CODES.has(reply.code)
    ? (reply.code as Extract<WebuiUiRequestResult, { ok: false }>["code"])
    : "UI_REQUEST_FAILED";
  return {
    ok: false,
    code,
    message: reply.message ?? `The WebUI window could not run ${operation}.`,
  };
}

export function createWebuiUiRequestAdapter(options: {
  readonly appVersion: () => string;
  readonly getUsageQuota?: () => Promise<WebuiUsageQuotaResult>;
  readonly publishGlobalEvent: (event: GlobalEventInput) => void;
  readonly broker?: WebuiUiRequestBroker;
}): WebuiUiRequestAdapter {
  const broker =
    options.broker ??
    createWebuiUiRequestBroker({
      publishGlobalEvent: options.publishGlobalEvent,
    });
  return {
    async request(input, signal): Promise<WebuiUiRequestResult> {
      const target = input.target as Record<string, unknown>;
      switch (input.operation) {
        case "usage.get": {
          if (!options.getUsageQuota) {
            return {
              ok: false,
              code: "UI_UNAVAILABLE",
              message:
                "Usage quota is unavailable in this WebUI host (no signed-in account client).",
            };
          }
          try {
            const quota = await options.getUsageQuota();
            return { ok: true, data: toUsageData(quota) };
          } catch (error) {
            return {
              ok: false,
              code: "UI_REQUEST_FAILED",
              message:
                error instanceof Error
                  ? error.message
                  : "Failed to read the account usage quota.",
            };
          }
        }
        case "app.update_check":
          return {
            ok: true,
            data: {
              supported: false,
              available: false,
              current_version: options.appVersion(),
              reason:
                "WebUI is served by the local runtime and has no desktop application update channel.",
            },
          };
        case "session.open": {
          const sessionId =
            typeof target.sessionId === "string" ? target.sessionId.trim() : "";
          if (!sessionId) {
            return {
              ok: false,
              code: "INVALID_ARGUMENT",
              message: "session.open needs a target session id.",
            };
          }
          return broker.request(input, signal);
        }
        case "panel.open_file": {
          const path = typeof target.path === "string" ? target.path.trim() : "";
          if (!path) {
            return {
              ok: false,
              code: "INVALID_ARGUMENT",
              message: "panel.open_file needs a target path.",
            };
          }
          return broker.request(input, signal);
        }
        case "panel.open_review":
          return broker.request(input, signal);
        case "composer.fill": {
          const pluginId =
            typeof target.pluginId === "string" ? target.pluginId.trim() : "";
          const text = typeof target.text === "string" ? target.text : undefined;
          const mode = target.mode;
          if (
            !pluginId ||
            text === undefined ||
            (mode !== "replace" && mode !== "append")
          ) {
            return {
              ok: false,
              code: "INVALID_ARGUMENT",
              message: "composer.fill needs pluginId, text and mode.",
            };
          }
          return broker.request(input, signal);
        }
        case "composer.suggest": {
          const pluginId =
            typeof target.pluginId === "string" ? target.pluginId.trim() : "";
          if (!pluginId || typeof target.text !== "string") {
            return {
              ok: false,
              code: "INVALID_ARGUMENT",
              message: "composer.suggest needs pluginId and text.",
            };
          }
          return broker.request(input, signal);
        }
        case "composer.read":
          return broker.request(input, signal);
        case "session.mark_read":
          return {
            ok: false,
            code: "UI_REQUEST_FAILED",
            message:
              "WebUI does not expose a per-session read/unread marker, so it cannot mark a chat read or unread.",
          };
        case "sidebar.preferences.update":
          return {
            ok: false,
            code: "UI_REQUEST_FAILED",
            message:
              "WebUI's sidebar has a fixed project-grouped layout; per-Agent sidebar layout preferences are not available.",
          };
        default:
          return {
            ok: false,
            code: "UI_REQUEST_FAILED",
            message: "WebUI does not support this UI operation.",
          };
      }
    },
  };
}

function toUsageData(
  quota: WebuiUsageQuotaResult,
): Readonly<Record<string, unknown>> {
  if (!quota.signedIn) return { signed_in: false };
  return {
    signed_in: true,
    ...(quota.hasTokenPlan !== undefined
      ? { has_token_plan: quota.hasTokenPlan }
      : {}),
    ...(quota.creditBalance !== undefined
      ? { credit_balance: quota.creditBalance }
      : {}),
    ...(quota.tokenPlanTier !== undefined
      ? { token_plan_tier: quota.tokenPlanTier }
      : {}),
    ...(quota.planName !== undefined ? { plan_name: quota.planName } : {}),
    ...(quota.subscriptionType !== undefined
      ? { subscription_type: quota.subscriptionType }
      : {}),
    ...(quota.quota !== undefined ? { quota: quota.quota } : {}),
  };
}
