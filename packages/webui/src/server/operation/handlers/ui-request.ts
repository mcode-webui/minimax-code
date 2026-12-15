// Dedicated handler: the browser's reply to one runtime `ui.request` event.
//
// The pending-request broker belongs to the WebUI runtime host, not to any
// CliService capability, so the port exposes one narrow `replyUiRequest` member
// for this handler to call. A host assembled without a broker answers `unknown`
// instead of pretending the request was settled.
import type { WebuiOperationPort } from "../bind-handlers.js";
import { replyUiRequestOperation } from "../ui-request.js";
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

export function createUiRequestHandlerEntries(
  port: WebuiOperationPort,
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const replyUiRequest: DedicatedHandler<typeof replyUiRequestOperation> = async (
    _context,
    body,
  ) => {
    if (!port.replyUiRequest) {
      return { body: { accepted: false, reason: "unknown" as const } };
    }
    return { body: await port.replyUiRequest(body) };
  };
  return new Map([
    [
      replyUiRequestOperation.name,
      {
        operation: replyUiRequestOperation,
        handle: replyUiRequest as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
