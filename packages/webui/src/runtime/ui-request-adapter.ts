import type { GlobalEventInput } from "@mavis/shared/global-events";

import type { WebuiUsageQuotaResult } from "../shared/contracts/usage-quota.js";
import type {
  WebuiUiRequestAdapter,
  WebuiUiRequestInput,
  WebuiUiRequestResult,
} from "./harness/host-contract.js";

/**
 * The WebUI's answer to the Runtime desktop tools' UI-dependent operations.
 *
 * The usage quota lives in the WebUI assembly (credential-backed), so this
 * adapter reads it through the same client the account page uses. The panel
 * and session navigation actions belong to whichever browser tab is showing
 * the app, so they are published on the runtime event channel as `ui.request`
 * events and the client performs them; nothing is mutated server-side.
 */
export function createWebuiUiRequestAdapter(options: {
  readonly appVersion: () => string;
  readonly getUsageQuota?: () => Promise<WebuiUsageQuotaResult>;
  readonly publishGlobalEvent: (event: GlobalEventInput) => void;
}): WebuiUiRequestAdapter {
  return {
    async request(input: WebuiUiRequestInput): Promise<WebuiUiRequestResult> {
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
            typeof target.sessionId === "string" ? target.sessionId : undefined;
          if (!sessionId) {
            return {
              ok: false,
              code: "INVALID_ARGUMENT",
              message: "session.open needs a target session id.",
            };
          }
          publishUiRequest(options.publishGlobalEvent, input, target);
          return { ok: true, data: { session_id: sessionId } };
        }
        case "panel.open_file":
        case "panel.open_review": {
          publishUiRequest(options.publishGlobalEvent, input, target);
          return {
            ok: true,
            data: {
              ...(typeof target.path === "string" ? { path: target.path } : {}),
              requested: true,
            },
          };
        }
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

function publishUiRequest(
  publishGlobalEvent: (event: GlobalEventInput) => void,
  input: WebuiUiRequestInput,
  target: Readonly<Record<string, unknown>>,
): void {
  publishGlobalEvent({
    type: "ui.request",
    payload: {
      operation: input.operation,
      sessionId: input.sessionId,
      target: { ...target },
    },
  });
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
