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

import { requestHostNotificationPermissionFromGesture } from "../../../platform/browser-notifications.js";
import { useWebuiMiniAppWorkflows, useWebuiMiniAppWorkflowsState } from "./use-miniapp-workflows.js";
import type {
  WebuiMiniAppPermissionSlice,
  WebuiMiniAppWorkflows,
} from "../application/miniapp-workflows.js";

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

/**
 * Ask the browser for the Host origin's notification permission while the
 * switch click is still a user gesture.
 *
 * Delivery still waits on the runtime switch; a browser that refuses the
 * prompt leaves the host permission unchanged and the broker reports denial.
 */
export function requestWebuiMiniAppNotificationPermission(
  permission: string,
  enabled: boolean,
): void {
  if (permission === "device:notifications" && enabled)
    requestHostNotificationPermissionFromGesture();
}

/** One package's declared permissions, in the state its switches render. */
export type WebuiMiniAppPermissionView = Pick<
  WebuiMiniAppPermissionSlice,
  "items" | "loading" | "error" | "saving"
>;

/**
 * Read one package's permission rows.
 *
 * `loadPermissions` answers `void` because the rows land in this business's state;
 * a peer that only had the command would show "no declared permissions" for a
 * package that declares several, which is what happened before this selector.
 * Reading the state is the other half of the same contract, and it is what makes
 * loading, a failed read and a genuinely empty list three different renderings.
 */
export function useWebuiMiniAppPermissionSlice(
  pluginId: string | undefined,
): WebuiMiniAppPermissionView | undefined {
  const state = useWebuiMiniAppWorkflowsState();
  if (!pluginId) return undefined;
  const slice = state.permissions[pluginId];
  return slice
    ? { items: slice.items, loading: slice.loading, ...(slice.error ? { error: slice.error } : {}), ...(slice.saving ? { saving: slice.saving } : {}) }
    : undefined;
}
