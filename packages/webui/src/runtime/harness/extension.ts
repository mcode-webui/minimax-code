import { WebuiCapabilityUnavailableError } from "../../shared/envelope.js";
import type { WebuiHarnessPort } from "../port.js";
import type { WebuiHostRequest, WebuiRuntimeHostHandle } from "./host-contract.js";
import { requireCliService } from "./requirements.js";
import type { CliService } from "@mavis/local-runtime-v2/cli-service";

type ExtensionPortMethods = Pick<WebuiHarnessPort, "extension">;

export function createExtensionAdapter(host: WebuiRuntimeHostHandle): ExtensionPortMethods {
  return {
    async extension(request) {
      const cliService = requireCliService(host);
      const method = cliService.extension;
      if (typeof method !== "function") {
        throw new WebuiCapabilityUnavailableError("runtime host does not expose plugin extensions");
      }
      const result = await method.call(
        cliService,
        request as WebuiHostRequest<"extension">,
      );
      return result;
    },
  };
}
