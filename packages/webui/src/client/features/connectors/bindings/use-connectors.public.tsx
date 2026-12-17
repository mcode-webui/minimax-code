// The Connector business's published binding: the provider the shell mounts,
// the snapshot hook, and the narrow owner commands the plugin business uses.
//
// Full detail reads, writes and poll controls live in the private binding next
// to this file; the plugin business only loads app states and starts a connect.

import type { ReactNode } from "react";

import type {
  WebuiConnectorWorkflows,
  WebuiConnectorWorkflowsState,
} from "../application/connector-workflows.js";
import {
  WebuiConnectorWorkflowsProvider as WebuiConnectorWorkflowsProviderInternal,
  useWebuiConnectorWorkflows as useWebuiConnectorWorkflowsInternal,
  useWebuiConnectorWorkflowsState as useWebuiConnectorWorkflowsStateInternal,
} from "./use-connectors.js";

/** The Connector owner commands the plugin business consumes. */
export type WebuiPluginConnectorWorkflows = Pick<
  WebuiConnectorWorkflows,
  "loadApps" | "beginConnect"
>;

export function WebuiConnectorWorkflowsProvider({
  workflows,
  children,
}: {
  readonly workflows: WebuiConnectorWorkflows;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <WebuiConnectorWorkflowsProviderInternal workflows={workflows}>
      {children}
    </WebuiConnectorWorkflowsProviderInternal>
  );
}

export function useWebuiConnectorWorkflows(): WebuiPluginConnectorWorkflows | undefined {
  return useWebuiConnectorWorkflowsInternal();
}

export function useWebuiConnectorWorkflowsState(): WebuiConnectorWorkflowsState {
  return useWebuiConnectorWorkflowsStateInternal();
}
