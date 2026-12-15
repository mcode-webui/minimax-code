import { WebuiCapabilityUnavailableError } from "../../shared/envelope.js";
import type { WebuiHarnessPort } from "../port.js";
import type { WebuiHostRequest } from "./host-contract.js";
import type { WebuiRuntimeHostHandle } from "./host-contract.js";
import { requireCliService } from "./requirements.js";
import type { CliService } from "@mavis/local-runtime-v2/cli-service";

type SpacePortMethods = Pick<
  WebuiHarnessPort,
  "space" | "spaceContent" | "uploadSpaceFile"
>;

type SpaceCliRequest = WebuiHostRequest<"space">;
type SpaceCliResponse = Awaited<ReturnType<CliService["space"]>>;

export function createSpaceAdapter(
  host: WebuiRuntimeHostHandle,
): SpacePortMethods {
  const call = async (
    request: SpaceCliRequest,
  ): Promise<SpaceCliResponse> => {
    const cliService = requireCliService(host);
    const space = cliService.space;
    if (typeof space !== "function") {
      throw new WebuiCapabilityUnavailableError(
        "runtime host does not expose Space",
      );
    }
    return await space.call(cliService, request);
  };

  return {
    async space(request) {
      const result = await call(request);
      if (result.action === "content") {
        throw new Error("Space content is served only by the HTTP content route");
      }
      return result;
    },
    async spaceContent(request) {
      const result = await call({
        action: "readContent",
        nodeId: request.nodeId,
      });
      if (result.action !== "content") {
        throw new Error("Space content read returned an unexpected action");
      }
      return {
        node: result.node,
        mimeType: result.mimeType,
        fileName: result.fileName,
        sizeBytes: result.sizeBytes,
        bytes: result.bytes,
      };
    },
    async uploadSpaceFile(request) {
      const result = await call({
        action: "uploadBytes",
        name: request.name,
        ...(request.parentPath === undefined
          ? {}
          : { parentPath: request.parentPath }),
        ...(request.parentId === undefined
          ? {}
          : { parentId: request.parentId }),
        ...(request.onConflict === undefined
          ? {}
          : { onConflict: request.onConflict }),
        ...(request.nodeId === undefined ? {} : { nodeId: request.nodeId }),
        ...(request.expectUpdatedAt === undefined
          ? {}
          : { expectUpdatedAt: request.expectUpdatedAt }),
        bytes: request.bytes,
      });
      if (result.action !== "upload") {
        throw new Error("Space upload returned an unexpected action");
      }
      return result;
    },
  };
}
