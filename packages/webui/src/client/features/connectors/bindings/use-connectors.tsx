// The Connector business's binding: one provider, two hooks.
//
// The owner is built once by the composition root and provided here, so the
// page submits reads and renders the snapshot rather than constructing a second
// owner. With no provider mounted (SSR, a unit test on the view alone) the hooks
// read the initial snapshot and the page renders "no Connector capability",
// which is the same thing a host without the operation shows.

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";

import {
  initialWebuiConnectorWorkflowsState,
  type WebuiConnectorWorkflows,
  type WebuiConnectorWorkflowsState,
} from "../application/connector-workflows.js";

const WebuiConnectorWorkflowsContext = createContext<WebuiConnectorWorkflows | undefined>(
  undefined,
);

export function WebuiConnectorWorkflowsProvider({
  workflows,
  children,
}: {
  readonly workflows: WebuiConnectorWorkflows;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <WebuiConnectorWorkflowsContext.Provider value={workflows}>
      {children}
    </WebuiConnectorWorkflowsContext.Provider>
  );
}

export function useWebuiConnectorWorkflows(): WebuiConnectorWorkflows | undefined {
  return useContext(WebuiConnectorWorkflowsContext);
}

const noopSubscribe = (): (() => void) => () => undefined;
const initialSnapshot = (): WebuiConnectorWorkflowsState => initialWebuiConnectorWorkflowsState;

export function useWebuiConnectorWorkflowsState(): WebuiConnectorWorkflowsState {
  const workflows = useContext(WebuiConnectorWorkflowsContext);
  return useSyncExternalStore(
    workflows ? workflows.subscribe : noopSubscribe,
    workflows ? workflows.getSnapshot : initialSnapshot,
    workflows ? workflows.getSnapshot : initialSnapshot,
  );
}
