// The session-scoped attention list for MCP authorization.
//
// The runtime already publishes the two facts a client needs: `mcp.auth_required`
// when a tool/turn hits a server that needs authorization, and `mcp.auth_updated`
// when the state changes (authorized, failed, reauthorizing). The Desktop renders
// that as a session banner; this owner is the WebUI equivalent's state — one list
// keyed by the exact Plugin/server identity, not a second reading of MCP state.
//
// It is framework-free so the event route can drive it before any surface mounts.

import type { McpAuthStateView, McpAuthTarget } from "@mavis/protocol/local";

import type { WebuiRuntimeEvent } from "../../../../shared/contracts/stream.js";

export type WebuiMcpAuthNoticeState = "needs_auth" | "needs_reauth" | "failed";

export interface WebuiMcpAuthNotice {
  readonly target: McpAuthTarget;
  readonly state: WebuiMcpAuthNoticeState;
  readonly reason?: string;
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly atMs: number;
}

export interface WebuiMcpAuthAttention {
  getSnapshot(): readonly WebuiMcpAuthNotice[];
  subscribe(listener: () => void): () => void;
  /** Route one process event; other event types are ignored. */
  applyEvent(event: WebuiRuntimeEvent): void;
  /** Replace the authoritative states of one scope (the listStates answer). */
  applyStates(states: readonly McpAuthStateView[], sessionId?: string): void;
  forget(target: McpAuthTarget): void;
  clearSession(sessionId: string): void;
  dispose(): void;
}

/**
 * Exact identity key: every field that distinguishes one authorization target
 * from another. Two servers whose names differ only in case are two servers.
 */
export function webuiMcpAuthTargetKey(target: McpAuthTarget): string {
  switch (target.kind) {
    case "user":
      return JSON.stringify(["user", target.serverName]);
    case "project":
      return JSON.stringify([
        "project",
        target.serverName,
        target.sessionId,
        target.workspaceRoot,
      ]);
    case "plugin":
      return JSON.stringify([
        "plugin",
        target.serverName,
        target.pluginName,
        target.pluginMarketplace,
        target.pluginSource,
      ]);
  }
}

export function createWebuiMcpAuthAttention(): WebuiMcpAuthAttention {
  let notices: readonly WebuiMcpAuthNotice[] = [];
  let disposed = false;
  /** Targets the person hid; an authoritative re-read must not revive them. */
  const dismissed = new Set<string>();
  const listeners = new Set<() => void>();

  const publish = (next: readonly WebuiMcpAuthNotice[]): void => {
    if (disposed) return;
    const before = notices;
    notices = next;
    if (sameNotices(before, next)) return;
    for (const listener of [...listeners]) listener();
  };

  const upsert = (notice: WebuiMcpAuthNotice): void => {
    const key = webuiMcpAuthTargetKey(notice.target);
    publish([...notices.filter((item) => webuiMcpAuthTargetKey(item.target) !== key), notice]);
  };

  const remove = (target: McpAuthTarget): void => {
    const key = webuiMcpAuthTargetKey(target);
    publish(notices.filter((item) => webuiMcpAuthTargetKey(item.target) !== key));
  };

  const dismiss = (target: McpAuthTarget): void => {
    dismissed.add(webuiMcpAuthTargetKey(target));
    remove(target);
  };

  return {
    getSnapshot: () => notices,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    applyEvent: (event) => {
      if (event.type === "mcp.auth_required") {
        const target = readTarget(event.payload.target);
        if (!target) return;
        // A fresh requirement is a new fact, not a re-read of the hidden one.
        dismissed.delete(webuiMcpAuthTargetKey(target));
        upsert({
          target,
          state: event.payload.reason === "reauth_required" ? "needs_reauth" : "needs_auth",
          ...(typeof event.payload.reason === "string" ? { reason: event.payload.reason } : {}),
          ...(typeof event.payload.sessionId === "string"
            ? { sessionId: event.payload.sessionId }
            : {}),
          ...(typeof event.payload.turnId === "string" ? { turnId: event.payload.turnId } : {}),
          atMs: event.timestamp,
        });
        return;
      }
      if (event.type === "mcp.auth_updated") {
        const target = readTarget(event.payload.target);
        if (!target) return;
        const authState = event.payload.authState;
        if (
          authState === "authorized" ||
          authState === "not_required" ||
          authState === "static"
        ) {
          dismissed.delete(webuiMcpAuthTargetKey(target));
          remove(target);
          return;
        }
        if (authState === "needs_auth" || authState === "needs_reauth") {
          if (dismissed.has(webuiMcpAuthTargetKey(target))) return;
          upsert({
            target,
            state: authState,
            ...(typeof event.payload.reason === "string" ? { reason: event.payload.reason } : {}),
            ...scopeOf(target),
            atMs: event.timestamp,
          });
          return;
        }
        if (authState === "failed") {
          if (dismissed.has(webuiMcpAuthTargetKey(target))) return;
          upsert({
            target,
            state: "failed",
            ...(typeof event.payload.reason === "string" ? { reason: event.payload.reason } : {}),
            ...(typeof event.payload.errorCode === "string"
              ? { reason: event.payload.errorCode }
              : {}),
            ...scopeOf(target),
            atMs: event.timestamp,
          });
        }
      }
    },
    applyStates: (states, sessionId) => {
      const scoped = sessionId;
      const byKey = new Map<string, WebuiMcpAuthNotice>();
      for (const notice of notices) {
        // The states just read are authoritative for this scope: its previous
        // notices are replaced below, other scopes and global ones stay.
        if (scoped !== undefined && notice.sessionId === scoped) continue;
        byKey.set(webuiMcpAuthTargetKey(notice.target), notice);
      }
      for (const view of states) {
        const key = webuiMcpAuthTargetKey(view.target);
        if (!isAttentionState(view.authState)) {
          dismissed.delete(key);
          byKey.delete(key);
          continue;
        }
        if (dismissed.has(key)) continue;
        byKey.set(key, {
          target: view.target,
          state: view.authState,
          ...(view.reason ? { reason: view.reason } : {}),
          ...(view.lastAttemptErrorCode ? { reason: view.lastAttemptErrorCode } : {}),
          ...(scoped ? { sessionId: scoped } : {}),
          atMs: Date.now(),
        });
      }
      publish([...byKey.values()]);
    },
    forget: dismiss,
    clearSession: (sessionId) => {
      publish(notices.filter((notice) => notice.sessionId !== sessionId));
    },
    dispose: () => {
      disposed = true;
      listeners.clear();
      notices = [];
      dismissed.clear();
    },
  };
}

/** A project target names its session; user and plugin notices stay global. */
function scopeOf(target: McpAuthTarget): { readonly sessionId?: string } {
  return target.kind === "project" ? { sessionId: target.sessionId } : {};
}

function isAttentionState(state: McpAuthStateView["authState"]): state is WebuiMcpAuthNoticeState {
  return state === "needs_auth" || state === "needs_reauth" || state === "failed";
}

function readTarget(value: unknown): McpAuthTarget | undefined {
  if (!value || typeof value !== "object") return undefined;
  const target = value as Record<string, unknown>;
  if (target.kind === "user" && typeof target.serverName === "string") {
    return { kind: "user", serverName: target.serverName };
  }
  if (
    target.kind === "project" &&
    typeof target.serverName === "string" &&
    typeof target.sessionId === "string" &&
    typeof target.workspaceRoot === "string"
  ) {
    return {
      kind: "project",
      serverName: target.serverName,
      sessionId: target.sessionId,
      workspaceRoot: target.workspaceRoot,
    };
  }
  if (
    target.kind === "plugin" &&
    typeof target.serverName === "string" &&
    typeof target.pluginName === "string" &&
    typeof target.pluginMarketplace === "string" &&
    typeof target.pluginSource === "string"
  ) {
    return {
      kind: "plugin",
      serverName: target.serverName,
      pluginName: target.pluginName,
      pluginMarketplace: target.pluginMarketplace,
      pluginSource: target.pluginSource,
    };
  }
  return undefined;
}

function sameNotices(left: readonly WebuiMcpAuthNotice[], right: readonly WebuiMcpAuthNotice[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((item, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      webuiMcpAuthTargetKey(item.target) === webuiMcpAuthTargetKey(other.target) &&
      item.state === other.state &&
      item.sessionId === other.sessionId
    );
  });
}
