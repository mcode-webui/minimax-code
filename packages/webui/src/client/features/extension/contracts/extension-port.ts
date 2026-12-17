import type {
  WebuiExtensionRequest,
  WebuiExtensionResponse,
} from "../../../../shared/contracts/extension.js";

/** Client transport for plugin extension band and side-panel view state. */
export interface ExtensionPort {
  extension?(request: WebuiExtensionRequest): Promise<WebuiExtensionResponse>;
}
