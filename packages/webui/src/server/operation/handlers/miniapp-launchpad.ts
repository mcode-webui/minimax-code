// The Launchpad handler: one read over the runtime's creation records.
//
// A host composed without a Launchpad answers `capability_unavailable` rather
// than an empty list, because "no records" is a fact about the account and
// "cannot answer" is a fact about the host.
import { MINIAPP_CAPABILITY_ABSENT } from "../../../runtime/port.js";
import { WebuiCapabilityUnavailableError } from "../../../shared/envelope.js";
import type { WebuiMiniAppLaunchpadState } from "../../../shared/contracts/miniapp-launchpad.js";
import type { WebuiOperationPort } from "../bind-handlers.js";
import { listMiniAppLaunchpadOperation } from "../miniapp-launchpad.js";
import type {
  WebuiOperationHandler,
  WebuiOperationRegistryEntry,
} from "../operation-contract.js";

export function createMiniAppLaunchpadHandlerEntries(
  port: WebuiOperationPort,
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const listMiniAppLaunchpad: WebuiOperationHandler<undefined, WebuiMiniAppLaunchpadState> =
    async () => {
      const list = port.listMiniAppLaunchpad;
      if (typeof list !== "function")
        throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
      return { body: await list.call(port) };
    };

  return new Map([
    [
      listMiniAppLaunchpadOperation.name,
      {
        operation: listMiniAppLaunchpadOperation,
        handle: listMiniAppLaunchpad as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
