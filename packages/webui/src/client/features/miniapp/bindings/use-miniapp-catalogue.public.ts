// The Mini App catalogue, published for the surfaces that host the apps area.
//
// The plugin catalogue's apps area is the Mini App business's page, and the
// catalogue mounts it — but two facts about that page are the Mini App
// business's and not the catalogue's: how many rows the listing holds, and the
// ask to read it again. The catalogue shows the count in its own header and
// owns its own refresh button, so it needs both. Reaching into the Mini App
// business's private binding for them would make the catalogue a second holder
// of that business's state, which is what the publication marker exists to
// prevent: the owner publishes the surface, and a peer consumes it.
//
// Narrow on purpose. The catalogue gets a count and a refresh, not the owner.
// The owner also opens, stops, uninstalls and presents Mini Apps, and none of
// that is the catalogue's to drive; publishing the whole handle would make
// every one of those reachable from a peer surface — legal by shape, wrong by
// authority.

import { useCallback, useEffect, useMemo } from "react";

import { miniAppFileExtension, type MiniAppFileHandler } from "@mavis/shared/miniapp-surface";

import {
  useWebuiMiniAppWorkflows,
  useWebuiMiniAppWorkflowsState,
} from "./use-miniapp-workflows.js";

/** What a peer surface may know about the Mini App catalogue. */
export interface WebuiMiniAppCatalogueSummary {
  /** How many Mini Apps the listing currently holds. */
  readonly rowCount: number;
  /** Ask the Mini App business to read the catalogue again. */
  readonly refresh: () => Promise<void>;
}

/**
 * The catalogue's count and refresh, for a surface that hosts the apps area.
 *
 * The count is read from the owner's own snapshot, so it is the same number the
 * list renders: a surface cannot show a count its rows disagree with.
 */
export function useWebuiMiniAppCatalogueSummary(): WebuiMiniAppCatalogueSummary {
  const workflows = useWebuiMiniAppWorkflows();
  const state = useWebuiMiniAppWorkflowsState();
  const refresh = useCallback(async (): Promise<void> => {
    await workflows?.loadListing();
  }, [workflows]);
  return { rowCount: state.listing.rows.length, refresh };
}

/** One installed Mini App whose declared `fileHandlers` accepts a file extension. */
export interface WebuiMiniAppFileHandlerMatch {
  readonly pluginId: string;
  readonly name: string;
  readonly handler: MiniAppFileHandler;
}

/**
 * The file handlers that accept `filePath`, for a workspace file preview.
 *
 * Small on purpose: the workspace panel learns which Mini App declares a handler
 * for this file and asks the shell to route it; the Mini App business keeps
 * owning the catalogue, start and view.
 */
export function useWebuiMiniAppFileHandlers(filePath: string | undefined): {
  readonly matches: readonly WebuiMiniAppFileHandlerMatch[];
  readonly loading: boolean;
} {
  const workflows = useWebuiMiniAppWorkflows();
  const state = useWebuiMiniAppWorkflowsState();
  useEffect(() => {
    if (!filePath) return undefined;
    return workflows?.acquireListing("catalogue");
  }, [filePath, workflows]);
  const extension = filePath ? miniAppFileExtension(filePath) : null;
  const matches = useMemo<readonly WebuiMiniAppFileHandlerMatch[]>(() => {
    if (!extension) return [];
    return state.listing.rows
      .filter((row) => row.enabled && row.fileHandlers?.length)
      .flatMap((row) =>
        (row.fileHandlers ?? [])
          .filter((handler) => handler.extensions.includes(extension))
          .map((handler) => ({ pluginId: row.pluginId, name: row.name, handler })),
      );
  }, [extension, state.listing.rows]);
  return { matches, loading: state.listing.loading };
}
