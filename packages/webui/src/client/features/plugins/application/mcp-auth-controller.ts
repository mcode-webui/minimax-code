// The MCP authorization attempt, as one small state machine.
//
// The browser can complete a loopback authorization on its own, so the client's
// job is to: reserve the tab on the click, start the attempt, show the source
// confirmation when the server's trust requires one, then WATCH the runtime
// state until it settles. A pasted callback URL stays available for a remote
// WebUI where the runtime's loopback redirect cannot reach the person's browser.
//
// Framework-free so the transitions are testable without a DOM; the hook in
// `bindings/use-mcp-auth.ts` only swaps `useSyncExternalStore` in.

import type {
  CompleteMcpAuthResult,
  McpAuthStateView,
  McpAuthTarget,
  StartMcpAuthResult,
} from "@mavis/protocol/local";

import {
  describeMcpAuthError,
  isSafeMcpAuthorizationUrl,
} from "../projection/mcp-auth.js";
import { webuiMcpAuthTargetKey } from "./mcp-auth-attention.js";

export type WebuiMcpAuthFlowPhase = "idle" | "starting" | "confirming" | "waiting" | "failed";

export interface WebuiMcpAuthConfirmation {
  readonly sourceLabel: string;
  readonly serverOrigin: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly authorizationHost?: string;
}

export interface WebuiMcpAuthFlowState {
  readonly phase: WebuiMcpAuthFlowPhase;
  readonly target?: McpAuthTarget;
  readonly attemptId?: string;
  readonly authUrl?: string;
  readonly confirmation?: WebuiMcpAuthConfirmation;
  /** Localized text for the dialog; the raw code stays in `errorCode`. */
  readonly errorText?: string;
  readonly errorCode?: string;
  /** The browser refused a tab; the URL is offered for copying instead. */
  readonly popupBlocked: boolean;
}

export interface WebuiMcpAuthPort {
  listStates(input: {
    readonly sessionId?: string;
    readonly workspaceRoot?: string;
  }): Promise<{ readonly states: readonly McpAuthStateView[] }>;
  start(
    target: McpAuthTarget,
    options?: { readonly force?: boolean },
  ): Promise<StartMcpAuthResult>;
  complete(attemptId: string, callbackUrl: string): Promise<CompleteMcpAuthResult>;
  cancel(attemptId: string): Promise<unknown>;
}

export interface WebuiMcpAuthPopup {
  /** Reserve a tab during the click, before any await. */
  openBlank(): Window | null;
  navigate(window: Window | null, url: string): void;
  close(window: Window | null): void;
}

export interface WebuiMcpAuthControllerDeps {
  readonly port: WebuiMcpAuthPort;
  readonly onAuthorized?: (target: McpAuthTarget) => void;
  readonly popup?: WebuiMcpAuthPopup;
  readonly pollIntervalMs?: number;
}

export interface WebuiMcpAuthController {
  getSnapshot(): WebuiMcpAuthFlowState;
  subscribe(listener: () => void): () => void;
  /** Reserve the tab, then start the attempt. Safe to call from a click. */
  authorize(target: McpAuthTarget, sessionId?: string): void;
  /** Accept the source confirmation of a `requiresConfirmation` attempt. */
  confirm(): void;
  cancel(): Promise<void>;
  complete(callbackUrl: string): Promise<void>;
  /** Start a fresh attempt for the last target (a failed or expired one). */
  retry(): void;
  /** Poll once now; the waiting interval does the same on a timer. */
  pollNow(): Promise<void>;
  dispose(): void;
}

export const IDLE_MCP_AUTH_FLOW: WebuiMcpAuthFlowState = {
  phase: "idle",
  popupBlocked: false,
};

const DEFAULT_POLL_INTERVAL_MS = 1_500;

export function createWebuiMcpAuthController(
  deps: WebuiMcpAuthControllerDeps,
): WebuiMcpAuthController {
  const popup = deps.popup ?? ABSENT_POPUP;
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  let state: WebuiMcpAuthFlowState = IDLE_MCP_AUTH_FLOW;
  let sessionId: string | undefined;
  let reservedTab: Window | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  const listeners = new Set<() => void>();

  const set = (next: WebuiMcpAuthFlowState): void => {
    if (disposed || next === state) return;
    state = next;
    for (const listener of [...listeners]) listener();
  };

  const stopPolling = (): void => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };

  const closeTab = (): void => {
    if (reservedTab) popup.close(reservedTab);
    reservedTab = null;
  };

  const fail = (target: McpAuthTarget): void => {
    stopPolling();
    closeTab();
    set({ phase: "idle", popupBlocked: false });
    deps.onAuthorized?.(target);
  };

  const failWith = (
    target: McpAuthTarget | undefined,
    errorCode: string,
    attemptId?: string,
  ): void => {
    stopPolling();
    set({
      phase: "failed",
      ...(target ? { target } : {}),
      ...(attemptId ? { attemptId } : {}),
      errorCode,
      errorText: describeMcpAuthError(errorCode),
      popupBlocked: false,
    });
  };

  const startPolling = (): void => {
    stopPolling();
    timer = setInterval(() => {
      void poll();
    }, pollIntervalMs);
  };

  const settle = async (): Promise<void> => {
    const target = state.target;
    if (!target) return;
    let states: readonly McpAuthStateView[];
    try {
      states = (await deps.port.listStates(sessionId ? { sessionId } : {})).states;
    } catch {
      // A transient read failure keeps the wait going; the next tick retries.
      return;
    }
    const key = webuiMcpAuthTargetKey(target);
    const view = states.find((item) => webuiMcpAuthTargetKey(item.target) === key);
    if (!view) return;
    if (
      view.authState === "authorized" ||
      view.authState === "static" ||
      view.authState === "not_required"
    ) {
      fail(target);
      return;
    }
    if (view.authState === "failed") {
      failWith(target, view.lastAttemptErrorCode ?? view.reason ?? "MCP_OAUTH_FAILED", state.attemptId);
      return;
    }
    if (
      state.phase === "waiting" &&
      state.attemptId !== undefined &&
      view.attemptId !== undefined &&
      view.attemptId !== state.attemptId
    ) {
      failWith(target, "MCP_OAUTH_ATTEMPT_NOT_FOUND", state.attemptId);
    }
  };

  const poll = async (): Promise<void> => {
    if (disposed || state.phase !== "waiting") return;
    await settle();
  };

  const begin = (target: McpAuthTarget, force: boolean): void => {
    void (async () => {
      let result: StartMcpAuthResult;
      try {
        result = await deps.port.start(target, force ? { force: true } : undefined);
      } catch (error) {
        failWith(target, errorCodeOf(error));
        return;
      }
      if (result.status === "already_authorized") {
        fail(target);
        return;
      }
      if (result.status === "unsupported" || result.status === "failed") {
        failWith(target, result.errorCode);
        return;
      }
      if (!isSafeMcpAuthorizationUrl(result.authUrl)) {
        // A URL this client refuses to open must not leave the runtime waiting
        // on an attempt nobody can complete.
        await deps.port.cancel(result.attemptId).catch(() => undefined);
        failWith(target, "MCP_OAUTH_UNSAFE_URL", result.attemptId);
        return;
      }
      if (result.requiresConfirmation && result.confirmation) {
        closeTab();
        set({
          phase: "confirming",
          target,
          attemptId: result.attemptId,
          authUrl: result.authUrl,
          confirmation: result.confirmation,
          popupBlocked: false,
        });
        return;
      }
      openAuthorization(target, result.attemptId, result.authUrl);
    })();
  };

  const openAuthorization = (target: McpAuthTarget, attemptId: string, authUrl: string): void => {
    if (reservedTab) {
      popup.navigate(reservedTab, authUrl);
      set({ phase: "waiting", target, attemptId, authUrl, popupBlocked: false });
    } else {
      const tab = popup.openBlank();
      if (tab) {
        popup.navigate(tab, authUrl);
        set({ phase: "waiting", target, attemptId, authUrl, popupBlocked: false });
      } else {
        set({ phase: "waiting", target, attemptId, authUrl, popupBlocked: true });
      }
    }
    startPolling();
    void poll();
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    authorize: (target, targetSessionId) => {
      if (disposed) return;
      sessionId = targetSessionId;
      closeTab();
      stopPolling();
      // Only a trusted target can skip the confirmation, so only that path
      // reserves the tab during the click; a confirmation itself is a gesture.
      const trusted = target.kind === "user";
      reservedTab = trusted ? popup.openBlank() : null;
      set({ phase: "starting", target, popupBlocked: false });
      begin(target, false);
    },
    confirm: () => {
      if (state.phase !== "confirming" || !state.target || !state.attemptId || !state.authUrl) {
        return;
      }
      reservedTab = popup.openBlank();
      openAuthorization(state.target, state.attemptId, state.authUrl);
    },
    cancel: async () => {
      const attemptId = state.attemptId;
      stopPolling();
      closeTab();
      set(IDLE_MCP_AUTH_FLOW);
      if (attemptId) await deps.port.cancel(attemptId).catch(() => undefined);
    },
    complete: async (callbackUrl) => {
      const target = state.target;
      const attemptId = state.attemptId;
      if (!target || !attemptId) return;
      try {
        const result = await deps.port.complete(attemptId, callbackUrl.trim());
        if (result.errorCode) {
          set({
            ...state,
            errorCode: result.errorCode,
            errorText: describeMcpAuthError(result.errorCode),
          });
          // The paste may be stale while the loopback callback already landed;
          // one more authoritative read keeps the row and the dialog honest.
          await poll();
          return;
        }
        if (
          result.state.authState === "authorized" ||
          result.state.authState === "static" ||
          result.state.authState === "not_required"
        ) {
          fail(target);
          return;
        }
        await poll();
      } catch (error) {
        const code = errorCodeOf(error);
        set({ ...state, errorCode: code, errorText: describeMcpAuthError(code) });
        await poll();
      }
    },
    retry: () => {
      const target = state.target;
      if (!target) return;
      const targetSession = sessionId;
      closeTab();
      stopPolling();
      set({ phase: "starting", target, popupBlocked: false });
      reservedTab = target.kind === "user" ? popup.openBlank() : null;
      begin(target, true);
      sessionId = targetSession;
    },
    pollNow: poll,
    dispose: () => {
      disposed = true;
      stopPolling();
      closeTab();
      listeners.clear();
    },
  };
}


const ABSENT_POPUP: WebuiMcpAuthPopup = {
  // The application layer has no browser; the React binding supplies the real
  // adapter. A host that injects nothing simply offers the URL for copying.
  openBlank: () => null,
  navigate: () => undefined,
  close: () => undefined,
};

function errorCodeOf(error: unknown): string {
  if (error && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return "MCP_OAUTH_FAILED";
}
