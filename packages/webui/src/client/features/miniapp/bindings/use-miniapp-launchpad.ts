// The Launchpad binding: one hook over the Mini App port slice.
//
// Components receive plain commands, not the capability port: the port is the
// binding layer's to call, and a component that held it could call any member of
// the slice. A host without the Launchpad answers `undefined`, which the
// section renders as nothing.
import { useMemo } from "react";

import { useWebuiPortSlice } from "../../../bindings/port-slices-context.js";
import type {
  WebuiMiniAppCreation,
  WebuiMiniAppCreationMutation,
  WebuiMiniAppLaunchpadState,
} from "../../../../shared/contracts/miniapp-launchpad.js";

export interface WebuiMiniAppLaunchpadCommands {
  readonly list: () => Promise<WebuiMiniAppLaunchpadState>;
  readonly create: (input: {
    readonly requestId: string;
    readonly requirements: string;
  }) => Promise<WebuiMiniAppCreation>;
  readonly stop: (creationId: string) => Promise<WebuiMiniAppCreationMutation>;
  readonly remove: (creationId: string) => Promise<WebuiMiniAppCreationMutation>;
}

export function useWebuiMiniAppLaunchpad(): WebuiMiniAppLaunchpadCommands | undefined {
  const port = useWebuiPortSlice("miniapp");
  return useMemo(() => {
    if (!port) return undefined;
    const { listMiniAppLaunchpad, startMiniAppCreation, stopMiniAppCreation, removeMiniAppCreation } =
      port;
    if (
      typeof listMiniAppLaunchpad !== "function" ||
      typeof startMiniAppCreation !== "function" ||
      typeof stopMiniAppCreation !== "function" ||
      typeof removeMiniAppCreation !== "function"
    )
      return undefined;
    return {
      list: () => listMiniAppLaunchpad.call(port),
      create: (input) => startMiniAppCreation.call(port, input),
      stop: (creationId) => stopMiniAppCreation.call(port, { creationId }),
      remove: (creationId) => removeMiniAppCreation.call(port, { creationId }),
    };
  }, [port]);
}
