// The Mini App permission switches, published for the surfaces that show them.
//
// A plugin's detail carries the package's Mini App identity, and the review asked
// for the section the reference detail shows there: the Host's permission switches
// for that Mini App. The switches are the Mini App business's — it owns the list,
// the values and the write — so the plugin catalogue cannot read them out of the
// owner's private binding without becoming a second holder of that state, which is
// what the publication marker exists to prevent.
//
// Narrow on purpose. A peer gets exactly the two calls a permission switch makes:
// read one package's declared permissions, and store one switch. It does not get
// start, stop, open, uninstall or attach — none of that is a plugin detail's
// business, and publishing the whole owner would make every one of them reachable
// from a peer surface: legal by shape, wrong by authority.

import { useWebuiMiniAppWorkflows } from "./use-miniapp-workflows.js";
import type { WebuiMiniAppWorkflows } from "../application/miniapp-workflows.js";

/** The two permission commands, and nothing else the owner can do. */
export type WebuiMiniAppPermissionCommands = Pick<
  WebuiMiniAppWorkflows,
  "loadPermissions" | "setPermission"
>;

export function useWebuiMiniAppPermissionCommands(): WebuiMiniAppPermissionCommands | undefined {
  const workflows = useWebuiMiniAppWorkflows();
  if (!workflows) return undefined;
  return { loadPermissions: workflows.loadPermissions, setPermission: workflows.setPermission };
}
