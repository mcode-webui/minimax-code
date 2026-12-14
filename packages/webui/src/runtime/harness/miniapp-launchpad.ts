// The Launchpad's read adapter.
//
// The runtime owns the records; this adapter is the one place the WebUI's DTO is
// shaped. Fields are copied one by one: a runtime field this wire does not
// publish must not reach a renderer by being spread.
import type { MiniAppLaunchpadResponse } from "@mavis/shared/miniapp-launchpad";

import { MINIAPP_CAPABILITY_ABSENT } from "../port.js";
import type { WebuiHarnessPort } from "../port.js";
import { WebuiCapabilityUnavailableError } from "../../shared/envelope.js";
import type { WebuiMiniAppLaunchpadState } from "../../shared/contracts/miniapp-launchpad.js";
import type { WebuiRuntimeHostHandle } from "./host-contract.js";
import { requireCliService } from "./requirements.js";

function toWebuiLaunchpadState(
  result: Extract<MiniAppLaunchpadResponse, { readonly ok: true; readonly state: unknown }>,
): WebuiMiniAppLaunchpadState {
  return {
    creations: result.state.creations.map((creation) => ({
      id: creation.id,
      pluginId: creation.pluginId,
      title: creation.title,
      status: creation.status,
      createdAt: creation.createdAt,
      ...(creation.sessionId !== undefined ? { sessionId: creation.sessionId } : {}),
      ...(creation.sourceSessionId !== undefined
        ? { sourceSessionId: creation.sourceSessionId }
        : {}),
      ...(creation.recommendationId !== undefined
        ? { recommendationId: creation.recommendationId }
        : {}),
    })),
  };
}

export function createMiniAppLaunchpadAdapter(
  host: WebuiRuntimeHostHandle,
): Pick<WebuiHarnessPort, "listMiniAppLaunchpad"> {
  return {
    async listMiniAppLaunchpad() {
      const cliService = requireCliService(host);
      const list = cliService.listMiniAppLaunchpad;
      if (typeof list !== "function")
        throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
      const result = await list.call(cliService);
      if (!result.ok)
        throw Object.assign(new Error(`Mini App Launchpad is unavailable: ${result.code}`), {
          code: result.code,
        });
      if (!("state" in result))
        throw Object.assign(new Error("Mini App Launchpad returned a record instead of a list"), {
          code: "harness_error",
        });
      return toWebuiLaunchpadState(result);
    },
  };
}
