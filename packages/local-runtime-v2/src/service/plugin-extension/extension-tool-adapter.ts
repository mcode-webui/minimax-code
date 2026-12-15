import type { LocalExtensionToolAdapter } from "@mavis/agent-tools/desktop";

import { ExtensionHostError } from "./extension.service.js";
import type { ExtensionService } from "./extension.service.js";

/** Connects the agent-facing `extension` tool to the runtime extension host. */
export function createExtensionToolAdapter(
  service: ExtensionService,
): LocalExtensionToolAdapter {
  return {
    async run(input, target, signal) {
      if (signal?.aborted) {
        throw new ExtensionHostError("CANCELLED", "The extension action was cancelled.");
      }
      const sessionId = target.sessionId;
      if (!sessionId) {
        throw new ExtensionHostError("INVALID_ARGUMENTS", "A conversation is required.");
      }
      switch (input.action) {
        case "init":
          return await service.init(sessionId, {
            pluginId: input.pluginId,
            ...(input.title === undefined ? {} : { title: input.title }),
          });
        case "preview":
          return await service.preview(sessionId, {
            pluginId: input.pluginId,
            ...(input.sourcePath === undefined ? {} : { sourcePath: input.sourcePath }),
          });
        case "inspect":
          return await service.inspect(sessionId, { pluginId: input.pluginId });
        case "test":
          return await service.test(sessionId, {
            pluginId: input.pluginId,
            ...(input.sourcePath === undefined ? {} : { sourcePath: input.sourcePath }),
          });
        case "withdraw":
          return await service.withdraw(sessionId, { pluginId: input.pluginId });
      }
    },
  };
}
