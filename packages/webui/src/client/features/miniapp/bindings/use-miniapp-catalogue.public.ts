// File-handler matching for the workspace panel, published by the Mini App
// business. The workspace panel learns which installed Mini App declares a
// handler for a file extension, and asks the shell to route the open; the Mini
// App business keeps owning the catalogue, start and view.

import { useEffect, useMemo } from "react";

import { miniAppFileExtension, type MiniAppFileHandler } from "@mavis/shared/miniapp-surface";

import {
  useWebuiMiniAppWorkflows,
  useWebuiMiniAppWorkflowsState,
} from "./use-miniapp-workflows.js";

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
