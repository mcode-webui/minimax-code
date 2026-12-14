import { describe, expect, it } from "vitest";

import type { WebuiRuntimeEvent } from "../../src/shared/contracts/stream.js";
import {
  createWebuiMcpAuthAttention,
  webuiMcpAuthTargetKey,
} from "../../src/client/features/plugins/application/mcp-auth-attention.js";

function event(
  type: string,
  payload: Record<string, unknown>,
): WebuiRuntimeEvent {
  return { type, payload, timestamp: 1_000, source: "local-runtime" };
}

describe("MCP authorization attention", () => {
  it("turns auth_required into one session-scoped notice", () => {
    const attention = createWebuiMcpAuthAttention();
    attention.applyEvent(
      event("mcp.auth_required", {
        target: { kind: "user", serverName: "remote" },
        reason: "auth_required",
        sessionId: "s1",
      }),
    );
    attention.applyEvent(
      event("mcp.auth_required", {
        target: { kind: "user", serverName: "remote" },
        reason: "auth_required",
        sessionId: "s1",
      }),
    );

    expect(attention.getSnapshot()).toHaveLength(1);
    expect(attention.getSnapshot()[0]).toMatchObject({
      state: "needs_auth",
      sessionId: "s1",
    });
  });

  it("removes the notice when the state becomes authorized", () => {
    const attention = createWebuiMcpAuthAttention();
    const target = { kind: "project", serverName: "db", sessionId: "s1", workspaceRoot: "/w" };
    attention.applyEvent(event("mcp.auth_required", { target, reason: "auth_required" }));
    attention.applyEvent(
      event("mcp.auth_updated", { target, authState: "authorized" }),
    );

    expect(attention.getSnapshot()).toEqual([]);
  });

  it("keeps a failed authorization as a retryable notice", () => {
    const attention = createWebuiMcpAuthAttention();
    const target = {
      kind: "plugin",
      serverName: "search",
      pluginName: "team-tools",
      pluginMarketplace: "team-market",
      pluginSource: "LOCAL",
    };
    attention.applyEvent(
      event("mcp.auth_updated", {
        target,
        authState: "failed",
        errorCode: "MCP_OAUTH_ACCESS_DENIED",
      }),
    );

    expect(attention.getSnapshot()[0]).toMatchObject({
      state: "failed",
      reason: "MCP_OAUTH_ACCESS_DENIED",
    });
  });

  it("keeps a project update scoped to the session the target names", () => {
    const attention = createWebuiMcpAuthAttention();
    attention.applyEvent(
      event("mcp.auth_updated", {
        target: {
          kind: "project",
          serverName: "db",
          sessionId: "s1",
          workspaceRoot: "/workspace",
        },
        authState: "needs_reauth",
        reason: "reauth_required",
      }),
    );

    expect(attention.getSnapshot()[0]).toMatchObject({
      state: "needs_reauth",
      sessionId: "s1",
    });
  });

  it("keeps a dismissed notice hidden across authoritative re-reads", () => {
    const attention = createWebuiMcpAuthAttention();
    const target = { kind: "user", serverName: "remote" } as const;
    attention.applyEvent(
      event("mcp.auth_required", { target, reason: "auth_required" }),
    );
    attention.forget(target);
    expect(attention.getSnapshot()).toEqual([]);

    attention.applyStates(
      [{ target, authState: "needs_auth", reason: "auth_required" }],
      undefined,
    );
    expect(attention.getSnapshot()).toEqual([]);

    // A genuinely new requirement is a new fact and is shown again.
    attention.applyEvent(
      event("mcp.auth_required", { target, reason: "reauth_required", sessionId: "s2" }),
    );
    expect(attention.getSnapshot()).toHaveLength(1);
  });

  it("keys targets exactly: case is part of the identity", () => {
    const attention = createWebuiMcpAuthAttention();
    attention.applyEvent(
      event("mcp.auth_required", {
        target: { kind: "user", serverName: "Remote" },
        reason: "auth_required",
      }),
    );
    attention.applyEvent(
      event("mcp.auth_required", {
        target: { kind: "user", serverName: "remote" },
        reason: "auth_required",
      }),
    );

    expect(attention.getSnapshot()).toHaveLength(2);
    expect(webuiMcpAuthTargetKey({ kind: "user", serverName: "Remote" })).not.toBe(
      webuiMcpAuthTargetKey({ kind: "user", serverName: "remote" }),
    );
  });

  it("replaces the authoritative scope without duplicating an event notice", () => {
    const attention = createWebuiMcpAuthAttention();
    attention.applyEvent(
      event("mcp.auth_required", {
        target: { kind: "user", serverName: "remote" },
        reason: "auth_required",
      }),
    );
    attention.applyStates(
      [
        {
          target: { kind: "user", serverName: "remote" },
          authState: "needs_auth",
          reason: "auth_required",
        },
      ],
      "s1",
    );

    expect(attention.getSnapshot()).toHaveLength(1);
    expect(attention.getSnapshot()[0]?.sessionId).toBe("s1");
  });

  it("drops the scope when the authoritative states no longer need attention", () => {
    const attention = createWebuiMcpAuthAttention();
    attention.applyStates(
      [{ target: { kind: "user", serverName: "remote" }, authState: "needs_auth" }],
      "s1",
    );
    expect(attention.getSnapshot()).toHaveLength(1);

    attention.applyStates(
      [{ target: { kind: "user", serverName: "remote" }, authState: "authorized" }],
      "s1",
    );
    expect(attention.getSnapshot()).toEqual([]);
  });
});
