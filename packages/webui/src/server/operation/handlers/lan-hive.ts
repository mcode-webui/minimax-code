// Dedicated stream handler for `lanHive.watchState`.
// Unary Hive operations are statically bound in `bind-handlers.ts`.

import { WebuiCapabilityUnavailableError } from "../../../shared/envelope.js";
import type { WebuiOperationPort } from "../bind-handlers.js";
import { lanHiveWatchStateOperation } from "../lan-hive.js";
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

export function createLanHiveHandlerEntries(
  port: WebuiOperationPort,
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const watchState: DedicatedHandler<typeof lanHiveWatchStateOperation> = async (
    context,
    _body,
  ) => {
    if (typeof port.lanHiveWatchState !== "function") {
      throw new WebuiCapabilityUnavailableError(
        "runtime host does not expose Agent Hive state streaming",
      );
    }
    return {
      stream: await port.lanHiveWatchState(
        context.signal ?? new AbortController().signal,
      ),
    };
  };

  return new Map([
    [
      lanHiveWatchStateOperation.name,
      {
        operation: lanHiveWatchStateOperation,
        handle: watchState as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
