// The Launchpad handlers: records, one detail read, and the three mutations.
//
// A host composed without a Launchpad answers `capability_unavailable` rather
// than an empty list, because "no records" is a fact about the account and
// "cannot answer" is a fact about the host. A runtime refusal reaches the port
// as an error carrying the runtime's own code, so the client can branch on it.
import { MINIAPP_CAPABILITY_ABSENT } from "../../../runtime/port.js";
import { WebuiCapabilityUnavailableError } from "../../../shared/envelope.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationLookup,
  WebuiMiniAppCreationMutation,
  WebuiMiniAppLaunchpadState,
} from "../../../shared/contracts/miniapp-launchpad.js";
import type { WebuiOperationPort } from "../bind-handlers.js";
import {
  getMiniAppCreationOperation,
  listMiniAppLaunchpadOperation,
  removeMiniAppCreationOperation,
  startMiniAppCreationOperation,
  stopMiniAppCreationOperation,
} from "../miniapp-launchpad.js";
import type {
  WebuiOperationHandler,
  WebuiOperationRegistryEntry,
} from "../operation-contract.js";

interface LaunchpadPort {
  list(): Promise<WebuiMiniAppLaunchpadState>;
  getMiniAppCreation(input: WebuiMiniAppCreationLookup): Promise<WebuiMiniAppCreation>;
  startMiniAppCreation(input: {
    readonly requestId: string;
    readonly requirements: string;
    readonly workspaceDir?: string;
    readonly sourceSessionId?: string;
    readonly sourceSummary?: string;
    readonly recommendationId?: string;
  }): Promise<WebuiMiniAppCreation>;
  stopMiniAppCreation(creationId: string): Promise<WebuiMiniAppCreationMutation>;
  removeMiniAppCreation(creationId: string): Promise<WebuiMiniAppCreationMutation>;
}

function requireLaunchpad(port: WebuiOperationPort): LaunchpadPort {
  const {
    listMiniAppLaunchpad,
    getMiniAppCreation,
    startMiniAppCreation,
    stopMiniAppCreation,
    removeMiniAppCreation,
  } = port;
  if (
    typeof listMiniAppLaunchpad !== "function" ||
    typeof getMiniAppCreation !== "function" ||
    typeof startMiniAppCreation !== "function" ||
    typeof stopMiniAppCreation !== "function" ||
    typeof removeMiniAppCreation !== "function"
  )
    throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
  return {
    list: () => listMiniAppLaunchpad.call(port),
    getMiniAppCreation: (input) => getMiniAppCreation.call(port, input),
    startMiniAppCreation: (input) => startMiniAppCreation.call(port, input),
    stopMiniAppCreation: (creationId) => stopMiniAppCreation.call(port, creationId),
    removeMiniAppCreation: (creationId) => removeMiniAppCreation.call(port, creationId),
  };
}

export function createMiniAppLaunchpadHandlerEntries(
  port: WebuiOperationPort,
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const listMiniAppLaunchpad: WebuiOperationHandler<
    undefined,
    WebuiMiniAppLaunchpadState
  > = async () => ({ body: await requireLaunchpad(port).list() });

  const getMiniAppCreation: WebuiOperationHandler<
    WebuiMiniAppCreationLookup,
    WebuiMiniAppCreation
  > = async (_context, body) => ({
    body: await requireLaunchpad(port).getMiniAppCreation(body),
  });

  const startMiniAppCreation: WebuiOperationHandler<
    {
      readonly requestId: string;
      readonly requirements: string;
      readonly workspaceDir?: string;
      readonly sourceSessionId?: string;
      readonly sourceSummary?: string;
      readonly recommendationId?: string;
    },
    WebuiMiniAppCreation
  > = async (_context, body) => ({
    body: await requireLaunchpad(port).startMiniAppCreation(body),
  });

  const stopMiniAppCreation: WebuiOperationHandler<
    { readonly creationId: string },
    WebuiMiniAppCreationMutation
  > = async (_context, body) => ({
    body: await requireLaunchpad(port).stopMiniAppCreation(body.creationId),
  });

  const removeMiniAppCreation: WebuiOperationHandler<
    { readonly creationId: string },
    WebuiMiniAppCreationMutation
  > = async (_context, body) => ({
    body: await requireLaunchpad(port).removeMiniAppCreation(body.creationId),
  });

  return new Map([
    [
      listMiniAppLaunchpadOperation.name,
      {
        operation: listMiniAppLaunchpadOperation,
        handle: listMiniAppLaunchpad as WebuiOperationHandler<unknown>,
      },
    ],
    [
      getMiniAppCreationOperation.name,
      {
        operation: getMiniAppCreationOperation,
        handle: getMiniAppCreation as WebuiOperationHandler<unknown>,
      },
    ],
    [
      startMiniAppCreationOperation.name,
      {
        operation: startMiniAppCreationOperation,
        handle: startMiniAppCreation as WebuiOperationHandler<unknown>,
      },
    ],
    [
      stopMiniAppCreationOperation.name,
      {
        operation: stopMiniAppCreationOperation,
        handle: stopMiniAppCreation as WebuiOperationHandler<unknown>,
      },
    ],
    [
      removeMiniAppCreationOperation.name,
      {
        operation: removeMiniAppCreationOperation,
        handle: removeMiniAppCreation as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
