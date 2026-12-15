// React bindings for the MCP authorization flow and its session attention list.

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import type {
  CompleteMcpAuthResult,
  ListMcpAuthStatesResult,
  McpAuthStateView,
  McpAuthTarget,
  StartMcpAuthResult,
} from "@mavis/protocol/local";
import {
  IDLE_MCP_AUTH_FLOW,
  createWebuiMcpAuthController,
  type WebuiMcpAuthController,
  type WebuiMcpAuthFlowState,
  type WebuiMcpAuthPopup,
} from "../application/mcp-auth-controller.js";
import type { WebuiMcpAuthNotice } from "../application/mcp-auth-attention.js";
import { useWebuiApplicationOptional } from "../../../bindings/application-context.js";
import { useWebuiPluginWorkflows } from "../../../bindings/use-query-state.js";

const noopSubscribe = (): (() => void) => () => undefined;
const idleSnapshot = (): WebuiMcpAuthFlowState => IDLE_MCP_AUTH_FLOW;

export interface WebuiMcpAuthControllerBinding {
  readonly controller: WebuiMcpAuthController | undefined;
  readonly state: WebuiMcpAuthFlowState;
}

export function useWebuiMcpAuthController(options: {
  readonly onAuthorized?: (target: McpAuthTarget) => void;
} = {}): WebuiMcpAuthControllerBinding {
  const workflows = useWebuiPluginWorkflows();
  const authorizedRef = useRef(options.onAuthorized);
  authorizedRef.current = options.onAuthorized;

  const controller = useMemo(() => {
    if (!workflows) return undefined;
    return createWebuiMcpAuthController({
      port: {
        listStates: async (input) =>
          (await workflows.listMcpAuthStates(input)) as ListMcpAuthStatesResult,
        start: async (target, startOptions) =>
          (await workflows.startMcpAuth({
            target,
            ...(startOptions?.force ? { force: true } : {}),
          })) as StartMcpAuthResult,
        complete: async (attemptId, callbackUrl) =>
          (await workflows.completeMcpAuth({ attemptId, callbackUrl })) as CompleteMcpAuthResult,
        cancel: (attemptId) => workflows.cancelMcpAuth({ attemptId }),
      },
      onAuthorized: (target) => authorizedRef.current?.(target),
      popup: browserPopup(),
    });
  }, [workflows]);

  useEffect(() => () => controller?.dispose(), [controller]);

  const state = useSyncExternalStore(
    controller?.subscribe ?? noopSubscribe,
    controller?.getSnapshot ?? idleSnapshot,
    controller?.getSnapshot ?? idleSnapshot,
  );
  return { controller, state };
}

export interface WebuiMcpAuthAttentionBinding {
  readonly notices: readonly WebuiMcpAuthNotice[];
  readonly applyStates: (states: readonly McpAuthStateView[], sessionId?: string) => void;
  readonly forget: (target: McpAuthTarget) => void;
}

const emptyNotices: readonly WebuiMcpAuthNotice[] = [];
const emptySnapshot = (): readonly WebuiMcpAuthNotice[] => emptyNotices;

export function useWebuiMcpAuthAttention(): WebuiMcpAuthAttentionBinding {
  const application = useWebuiApplicationOptional();
  const attention = application?.mcpAuthAttention;
  const notices = useSyncExternalStore(
    attention?.subscribe ?? noopSubscribe,
    attention?.getSnapshot ?? emptySnapshot,
    attention?.getSnapshot ?? emptySnapshot,
  );
  return {
    notices,
    applyStates: (states, sessionId) => attention?.applyStates(states, sessionId),
    forget: (target) => attention?.forget(target),
  };
}

/** The next authorization action a notice row offers. */
export function webuiMcpAuthNoticeLabel(notice: WebuiMcpAuthNotice): string {
  if (notice.state === "needs_reauth") return "需要重新授权";
  if (notice.state === "failed") return "授权失败";
  return "需要授权";
}

export function webuiMcpAuthNoticeServer(notice: WebuiMcpAuthNotice): string {
  const { target } = notice;
  return target.kind === "plugin"
    ? `${target.pluginName} · ${target.serverName}`
    : target.serverName;
}


/** The tab the person's click reserved; the application layer never touches `window`. */
function browserPopup(): WebuiMcpAuthPopup {
  return {
    openBlank: () => {
      if (typeof window === "undefined") return null;
      const tab = window.open("about:blank", "_blank");
      if (tab) {
        try {
          tab.opener = null;
        } catch {
          // The reference is only used to navigate and close this attempt.
        }
      }
      return tab;
    },
    navigate: (window, url) => {
      if (!window) return;
      window.location.replace(url);
    },
    close: (window) => {
      window?.close();
    },
  };
}
