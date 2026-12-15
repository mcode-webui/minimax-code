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
  WebuiMiniAppCreationMaintenanceInput,
  WebuiMiniAppCreationLookup,
  WebuiMiniAppCreationMutation,
  WebuiMiniAppIdeasResult,
  WebuiMiniAppLaunchpadState,
  WebuiMiniAppSuggestionMutation,
  WebuiMiniAppSuggestionReviewRequest,
  WebuiMiniAppSuggestionReviewResult,
} from "../../../shared/contracts/miniapp-launchpad.js";
import type { WebuiOperationPort } from "../bind-handlers.js";
import {
  cancelMiniAppSuggestionOperation,
  dismissMiniAppSuggestionOperation,
  getMiniAppCreationOperation,
  listMiniAppLaunchpadOperation,
  maintainMiniAppCreationOperation,
  removeMiniAppCreationOperation,
  reviewMiniAppSuggestionOperation,
  startMiniAppCreationOperation,
  stopMiniAppCreationOperation,
  suggestMiniAppCreationIdeasOperation,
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
  suggestMiniAppCreationIdeas?(input: {
    readonly language: "zh" | "en";
  }): Promise<WebuiMiniAppIdeasResult>;
  maintainMiniAppCreation?(
    input: WebuiMiniAppCreationMaintenanceInput,
  ): Promise<WebuiMiniAppCreation>;
  reviewMiniAppSuggestion?(
    input: WebuiMiniAppSuggestionReviewRequest,
  ): Promise<WebuiMiniAppSuggestionReviewResult>;
  dismissMiniAppSuggestion?(
    requestId: string,
  ): Promise<WebuiMiniAppSuggestionMutation>;
  cancelMiniAppSuggestion?(
    requestId: string,
  ): Promise<WebuiMiniAppSuggestionMutation>;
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

function requireLaunchpadExtension<K extends keyof LaunchpadPort>(
  port: WebuiOperationPort,
  key: K,
): NonNullable<LaunchpadPort[K]> {
  requireLaunchpad(port);
  const method = (port as unknown as Record<string, unknown>)[key as string];
  if (typeof method !== "function")
    throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
  return method.bind(port) as NonNullable<LaunchpadPort[K]>;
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

  const suggestMiniAppCreationIdeas: WebuiOperationHandler<
    { readonly language: "zh" | "en" },
    WebuiMiniAppIdeasResult
  > = async (_context, body) => ({
    body: await requireLaunchpadExtension(port, "suggestMiniAppCreationIdeas")(body),
  });

  const maintainMiniAppCreation: WebuiOperationHandler<
    WebuiMiniAppCreationMaintenanceInput,
    WebuiMiniAppCreation
  > = async (_context, body) => ({
    body: await requireLaunchpadExtension(port, "maintainMiniAppCreation")(body),
  });

  const reviewMiniAppSuggestion: WebuiOperationHandler<
    WebuiMiniAppSuggestionReviewRequest,
    WebuiMiniAppSuggestionReviewResult
  > = async (_context, body) => ({
    body: await requireLaunchpadExtension(port, "reviewMiniAppSuggestion")(body),
  });

  const dismissMiniAppSuggestion: WebuiOperationHandler<
    { readonly requestId: string },
    WebuiMiniAppSuggestionMutation
  > = async (_context, body) => ({
    body: await requireLaunchpadExtension(port, "dismissMiniAppSuggestion")(body.requestId),
  });

  const cancelMiniAppSuggestion: WebuiOperationHandler<
    { readonly requestId: string },
    WebuiMiniAppSuggestionMutation
  > = async (_context, body) => ({
    body: await requireLaunchpadExtension(port, "cancelMiniAppSuggestion")(body.requestId),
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
    [
      suggestMiniAppCreationIdeasOperation.name,
      {
        operation: suggestMiniAppCreationIdeasOperation,
        handle: suggestMiniAppCreationIdeas as WebuiOperationHandler<unknown>,
      },
    ],
    [
      maintainMiniAppCreationOperation.name,
      {
        operation: maintainMiniAppCreationOperation,
        handle: maintainMiniAppCreation as WebuiOperationHandler<unknown>,
      },
    ],
    [
      reviewMiniAppSuggestionOperation.name,
      {
        operation: reviewMiniAppSuggestionOperation,
        handle: reviewMiniAppSuggestion as WebuiOperationHandler<unknown>,
      },
    ],
    [
      dismissMiniAppSuggestionOperation.name,
      {
        operation: dismissMiniAppSuggestionOperation,
        handle: dismissMiniAppSuggestion as WebuiOperationHandler<unknown>,
      },
    ],
    [
      cancelMiniAppSuggestionOperation.name,
      {
        operation: cancelMiniAppSuggestionOperation,
        handle: cancelMiniAppSuggestion as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
