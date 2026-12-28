// Dedicated stream handler for `lanDesktop.watchFrames`.
// Unary desktop operations are statically bound in `bind-handlers.ts`.

import { WebuiCapabilityUnavailableError } from "../../../shared/envelope.js";
import type { WebuiOperationPort } from "../bind-handlers.js";
import { lanDesktopWatchFramesOperation } from "../lan-desktop.js";
import type {
  WebuiOperationHandler,
  WebuiOperationRegistryEntry,
  WebuiOperationValidation,
} from "../operation-contract.js";

type BodyOf<Descriptor> = Descriptor extends {
  readonly validate: (body: unknown) => WebuiOperationValidation<infer Body>;
}
  ? Body
  : never;

type DedicatedHandler<Descriptor> = WebuiOperationHandler<
  BodyOf<Descriptor>,
  unknown
>;

export function createLanDesktopHandlerEntries(
  port: WebuiOperationPort,
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const watchFrames: DedicatedHandler<typeof lanDesktopWatchFramesOperation> = async (
    context,
    body,
  ) => {
    if (typeof port.lanDesktopWatchFrames !== "function") {
      throw new WebuiCapabilityUnavailableError(
        "runtime host does not expose LAN desktop frame streaming",
      );
    }
    return {
      stream: await port.lanDesktopWatchFrames(
        body,
        context.signal ?? new AbortController().signal,
      ),
    };
  };

  return new Map([
    [
      lanDesktopWatchFramesOperation.name,
      {
        operation: lanDesktopWatchFramesOperation,
        handle: watchFrames as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
