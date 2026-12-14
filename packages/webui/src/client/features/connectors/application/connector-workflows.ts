// The Connector business's owner.
//
// It owns three reads and nothing else: the connected-application list, one
// provider's detail, and that provider's status/tools. Each read carries its own
// generation, so a superseded answer (a second search, a detail for a provider
// whose dialog was closed) is dropped instead of overwriting the current view.
//
// There is deliberately no mutation here. Starting or ending a connection needs
// the OAuth completion surface and origin the cloud accepts, and a credential
// submission is a write; both are a later lane, and this owner must not pretend
// the page can already do them.
//
// Framework-free: no React, no DOM, so it is unit-tested against a scripted port.

import { webuiPluginFailureTextFrom } from "../../../projection/common/plugin-failure-text.js";
import type {
  ConnectorAppRow,
  ConnectorPort,
  ConnectorReadState,
  ConnectorToolRow,
} from "../contracts/connector-port.js";
import {
  projectConnectorAppDetail,
  projectConnectorAppList,
  projectConnectorStatus,
  projectConnectorTools,
  readConnectorStatus,
  type ConnectorStatusView,
} from "../projection/connector-view.js";

export interface WebuiConnectorListing {
  readonly state: ConnectorReadState;
  readonly apps: readonly ConnectorAppRow[];
  readonly keyword: string;
  readonly error?: string;
}

export interface WebuiConnectorDetail {
  readonly provider: string;
  readonly state: ConnectorReadState;
  readonly app?: ConnectorAppRow;
  readonly tools: readonly ConnectorToolRow[];
  /**
   * The tool read's own state.
   *
   * Kept apart from `tools` on purpose: a failed tool read must not look like
   * an application that exposes no tools, so the page tells "读取失败" with a
   * retry instead of claiming a definite empty result.
   */
  readonly toolsState: ConnectorReadState;
  readonly toolsError?: string;
  /** The status read, when it answered; absent means "not read yet". */
  readonly status?: ConnectorStatusView;
  readonly error?: string;
}

export interface WebuiConnectorWorkflowsState {
  readonly listing: WebuiConnectorListing;
  readonly detail?: WebuiConnectorDetail;
}

export interface WebuiConnectorWorkflows {
  getSnapshot(): WebuiConnectorWorkflowsState;
  subscribe(listener: () => void): () => void;
  /** False when this host has no Connector client at all. */
  readonly canRead: boolean;
  loadApps(input?: { readonly keyword?: string }): Promise<void>;
  openDetail(provider: string): Promise<void>;
  closeDetail(): void;
}

export const initialWebuiConnectorWorkflowsState: WebuiConnectorWorkflowsState = {
  listing: { state: "idle", apps: [], keyword: "" },
};

export function createWebuiConnectorWorkflows(deps: {
  readonly port: ConnectorPort;
}): WebuiConnectorWorkflows {
  const listeners = new Set<() => void>();
  let state: WebuiConnectorWorkflowsState = initialWebuiConnectorWorkflowsState;
  // One counter per read. A later request bumps its counter before awaiting, and
  // an answer whose counter is no longer current is dropped.
  let listingGeneration = 0;
  let detailGeneration = 0;

  const set = (next: WebuiConnectorWorkflowsState): void => {
    state = next;
    for (const listener of listeners) listener();
  };
  const call = (request: Parameters<NonNullable<ConnectorPort["connectorApps"]>>[0]) => {
    const capability = deps.port.connectorApps;
    if (!capability) return Promise.reject(new Error("Connector applications are not available in this runtime."));
    return capability(request);
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    canRead: deps.port.connectorApps !== undefined,

    async loadApps(input = {}) {
      const keyword = input.keyword?.trim() ?? "";
      const generation = ++listingGeneration;
      if (!deps.port.connectorApps) {
        set({ ...state, listing: { state: "unavailable", apps: [], keyword } });
        return;
      }
      set({ ...state, listing: { state: "loading", apps: [], keyword } });
      try {
        const answer = await call({
          action: "listConnected",
          ...(keyword ? { input: { keyword } } : {}),
        });
        if (generation !== listingGeneration) return;
        set({ ...state, listing: { state: "ready", apps: projectConnectorAppList(answer), keyword } });
      } catch (reason) {
        if (generation !== listingGeneration) return;
        set({
          ...state,
          listing: {
            state: "error",
            apps: [],
            keyword,
            error: webuiPluginFailureTextFrom(reason),
          },
        });
      }
    },

    /**
     * Open one provider's detail.
     *
     * Detail, status and tools are separate cloud reads (Desktop calls all
     * three), so they are read together but land independently: a failed tool
     * read does not erase the detail, and a failed status read leaves the row's
     * status as 未知 instead of blocking the dialog.
     */
    async openDetail(provider) {
      const generation = ++detailGeneration;
      if (!deps.port.connectorApps) {
        set({
          ...state,
          detail: { provider, state: "unavailable", tools: [], toolsState: "unavailable" },
        });
        return;
      }
      set({ ...state, detail: { provider, state: "loading", tools: [], toolsState: "loading" } });
      const appPromise = call({ action: "getDetail", input: { provider } }).then(
        (answer) => ({ ok: true as const, value: projectConnectorAppDetail(answer) }),
        (reason: unknown) => ({ ok: false as const, reason }),
      );
      const statusPromise = call({ action: "getStatus", input: { provider } }).then(
        (answer) => ({ ok: true as const, value: projectConnectorStatus(answer).status }),
        (reason: unknown) => ({ ok: false as const, reason }),
      );
      const toolsPromise = call({ action: "listTools", input: { provider } }).then(
        (answer) => ({ ok: true as const, value: projectConnectorTools(answer) }),
        (reason: unknown) => ({ ok: false as const, reason }),
      );
      // Detail lands first so the dialog can render before a slow tool read
      // finishes; status and tools then patch the same detail when they settle.
      const app = await appPromise;
      if (generation !== detailGeneration) return;
      const patch = (
        fields: Partial<Pick<WebuiConnectorDetail, "status" | "tools" | "toolsState" | "toolsError">>,
      ): void => {
        if (generation !== detailGeneration) return;
        const current = state.detail;
        if (!current || current.provider !== provider) return;
        const next: WebuiConnectorDetail = { ...current, ...fields };
        if (next.toolsState === "ready") delete (next as { toolsError?: string }).toolsError;
        set({ ...state, detail: next });
      };
      if (!app.ok) {
        set({
          ...state,
          detail: {
            provider,
            state: "error",
            tools: [],
            toolsState: "loading",
            error: webuiPluginFailureTextFrom(app.reason),
          },
        });
      } else {
        set({
          ...state,
          detail: {
            provider,
            state: "ready",
            ...(app.value ? { app: app.value } : {}),
            tools: [],
            toolsState: "loading",
          },
        });
      }
      const [status, tools] = await Promise.all([statusPromise, toolsPromise]);
      if (generation !== detailGeneration) return;
      patch({ status: readConnectorStatus(status.ok ? status.value : undefined) });
      if (tools.ok) {
        patch({ tools: tools.value, toolsState: "ready" });
      } else {
        patch({
          tools: [],
          toolsState: "error",
          toolsError: webuiPluginFailureTextFrom(tools.reason),
        });
      }
    },

    closeDetail() {
      // Bump the generation so an in-flight detail answer cannot reopen the
      // dialog after the person closed it.
      detailGeneration += 1;
      if (state.detail === undefined) return;
      const next: WebuiConnectorWorkflowsState = { ...state };
      delete (next as { detail?: WebuiConnectorDetail }).detail;
      set(next);
    },
  };
}
