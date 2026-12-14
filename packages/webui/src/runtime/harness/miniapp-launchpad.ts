// The Launchpad's runtime adapter.
//
// The runtime owns the records and runs the authoring Session; this adapter is
// the one place the WebUI's DTOs are shaped. Fields are copied one by one: a
// runtime field this wire does not publish must not reach a renderer by being
// spread. A refusal keeps the runtime's code — a capacity limit, a missing
// record — because the client's response differs per code.
import type {
  MiniAppCreation,
  MiniAppLaunchpadResponse,
} from "@mavis/shared/miniapp-launchpad";

import { MINIAPP_CAPABILITY_ABSENT } from "../port.js";
import type { WebuiHarnessPort } from "../port.js";
import { WebuiCapabilityUnavailableError } from "../../shared/envelope.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationLookup,
  WebuiMiniAppCreationMutation,
  WebuiMiniAppLaunchpadState,
} from "../../shared/contracts/miniapp-launchpad.js";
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

function toWebuiCreation(creation: MiniAppCreation): WebuiMiniAppCreation {
  return {
    id: creation.id,
    pluginId: creation.pluginId,
    requirements: creation.requirements,
    status: creation.status,
    createdAt: creation.createdAt,
    ...(creation.sessionId !== undefined ? { sessionId: creation.sessionId } : {}),
    ...(creation.sourceSessionId !== undefined
      ? { sourceSessionId: creation.sourceSessionId }
      : {}),
    ...(creation.recommendationId !== undefined
      ? { recommendationId: creation.recommendationId }
      : {}),
    ...(creation.sourceSummary !== undefined
      ? { sourceSummary: creation.sourceSummary }
      : {}),
    ...(creation.sourceTitle !== undefined ? { sourceTitle: creation.sourceTitle } : {}),
    ...(creation.sourceCapturedAt !== undefined
      ? { sourceCapturedAt: creation.sourceCapturedAt }
      : {}),
    ...(creation.workspaceDir !== undefined ? { workspaceDir: creation.workspaceDir } : {}),
    ...(creation.error !== undefined ? { error: creation.error } : {}),
  };
}

function refusal(result: Extract<MiniAppLaunchpadResponse, { readonly ok: false }>): never {
  throw Object.assign(new Error(`Mini App Launchpad refused: ${result.code}`), {
    code: result.code,
  });
}

function creationOf(result: MiniAppLaunchpadResponse): WebuiMiniAppCreation {
  if (!result.ok) refusal(result);
  if (!("creation" in result) || !result.creation)
    throw Object.assign(new Error("Mini App Launchpad returned no creation"), {
      code: "harness_error",
    });
  return toWebuiCreation(result.creation);
}

export function createMiniAppLaunchpadAdapter(
  host: WebuiRuntimeHostHandle,
): Pick<
  WebuiHarnessPort,
  | "listMiniAppLaunchpad"
  | "getMiniAppCreation"
  | "startMiniAppCreation"
  | "stopMiniAppCreation"
  | "removeMiniAppCreation"
> {
  const requireLaunchpad = () => {
    const cliService = requireCliService(host);
    // The five members are one cell: a host with only the list would answer
    // three operations with a TypeError instead of the capability refusal.
    if (
      typeof cliService.listMiniAppLaunchpad !== "function" ||
      typeof cliService.getMiniAppCreation !== "function" ||
      typeof cliService.startMiniAppCreation !== "function" ||
      typeof cliService.stopMiniAppCreation !== "function" ||
      typeof cliService.removeMiniAppCreation !== "function"
    )
      throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
    return cliService;
  };

  return {
    async listMiniAppLaunchpad() {
      const cliService = requireLaunchpad();
      const result = await cliService.listMiniAppLaunchpad!();
      if (!result.ok) refusal(result);
      if (!("state" in result))
        throw Object.assign(new Error("Mini App Launchpad returned a record instead of a list"), {
          code: "harness_error",
        });
      return toWebuiLaunchpadState(result);
    },

    async getMiniAppCreation(input: WebuiMiniAppCreationLookup) {
      return creationOf(await requireLaunchpad().getMiniAppCreation!(input));
    },

    async startMiniAppCreation(input) {
      return creationOf(await requireLaunchpad().startMiniAppCreation!(input));
    },

    async stopMiniAppCreation(creationId: string): Promise<WebuiMiniAppCreationMutation> {
      const result = await requireLaunchpad().stopMiniAppCreation!(creationId);
      if (!result.ok) refusal(result);
      return { success: true };
    },

    async removeMiniAppCreation(creationId: string): Promise<WebuiMiniAppCreationMutation> {
      const result = await requireLaunchpad().removeMiniAppCreation!(creationId);
      if (!result.ok) refusal(result);
      return { success: true };
    },
  };
}
