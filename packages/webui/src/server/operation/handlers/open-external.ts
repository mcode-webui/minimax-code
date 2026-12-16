// Dedicated handler: hand one workspace file to the OS default application.
//
// The operation is server-local (like `browseWorkspaceDirs`): it validates the
// path against the workspace root, asks the OS opener or reports the browser
// fallback, and records every attempt through the audit sink. It does not go
// through the harness port because neither the runtime host nor a second
// client surface is involved.
import type { WebuiOperationPort } from "../bind-handlers.js";
import { openExternalOperation } from "../workspace.js";
import { openWorkspaceFileExternally } from "../../file-open.js";
import type { OpenExternalAuditSink } from "../../file-open.js";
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

export interface OpenExternalHandlerOptions {
  readonly audit?: OpenExternalAuditSink;
  readonly opener?: (target: string) => Promise<void>;
  readonly canOpenExternally?: () => boolean;
  readonly platform?: NodeJS.Platform;
}

export function createOpenExternalHandlerEntries(
  port: WebuiOperationPort,
  options: OpenExternalHandlerOptions = {},
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  const openExternal: DedicatedHandler<typeof openExternalOperation> = async (
    _context,
    body,
  ) => {
    let workspaceDir = "";
    try {
      workspaceDir = (await port.getSession({ id: body.sessionId })).session?.workspaceDir ?? "";
    } catch {
      // An unknown session is never authority to open a caller-selected path.
    }
    return { body: await openWorkspaceFileExternally({
      workspaceDir,
      path: body.path,
      ...(options.audit ? { audit: options.audit } : {}),
      ...(options.opener ? { opener: options.opener } : {}),
      ...(options.canOpenExternally
        ? { canOpenExternally: options.canOpenExternally }
        : {}),
      ...(options.platform ? { platform: options.platform } : {}),
    }) };
  };
  return new Map([
    [
      openExternalOperation.name,
      {
        operation: openExternalOperation,
        handle: openExternal as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
