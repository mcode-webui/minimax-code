import { describe, expect, it, vi } from "vitest";

import type {
  CompleteMcpAuthResult,
  McpAuthStateView,
  McpAuthTarget,
  StartMcpAuthResult,
} from "@mavis/protocol/local";
import {
  createWebuiMcpAuthController,
  type WebuiMcpAuthPopup,
  type WebuiMcpAuthPort,
} from "../../src/client/features/plugins/application/mcp-auth-controller.js";

const flush = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

function fakePopup(available = true) {
  const windows = [{ closed: false } as { closed: boolean }];
  const navigated: string[] = [];
  const opened: unknown[] = [];
  const popup: WebuiMcpAuthPopup = {
    openBlank: () => {
      if (!available) return null;
      const window = { closed: false } as unknown as Window;
      opened.push(window);
      return window;
    },
    navigate: (window, url) => {
      navigated.push(url);
      expect(window).not.toBeNull();
    },
    close: (window) => {
      if (window) (window as unknown as { closed: boolean }).closed = true;
    },
  };
  return { popup, windows, navigated, opened };
}

function port(overrides: Partial<WebuiMcpAuthPort> = {}): WebuiMcpAuthPort {
  return {
    listStates: async () => ({ states: [] }),
    start: async () => ({
      status: "pending",
      attemptId: "a1",
      authUrl: "https://auth.example.com/authorize?x=1",
      requiresConfirmation: false,
    }),
    complete: async () => ({
      state: { target: { kind: "user", serverName: "remote" }, authState: "authorized" },
    }),
    cancel: async () => true,
    ...overrides,
  };
}

function authorized(serverName = "remote"): McpAuthStateView {
  return { target: { kind: "user", serverName }, authState: "authorized" };
}

describe("MCP authorization controller", () => {
  it("reserves the tab on the click and waits for the loopback callback", async () => {
    vi.useFakeTimers();
    try {
      const { popup, navigated, opened } = fakePopup();
      const onAuthorized = vi.fn();
      let settled = false;
      const listStates = vi.fn(async () => ({
        states: settled ? [authorized()] : [],
      }));
      const controller = createWebuiMcpAuthController({
        port: port({ listStates }),
        popup,
        onAuthorized,
      });

      controller.authorize({ kind: "user", serverName: "remote" }, "s1");
      expect(opened).toHaveLength(1);
      await flush();

      expect(controller.getSnapshot().phase).toBe("waiting");
      expect(navigated).toEqual(["https://auth.example.com/authorize?x=1"]);

      settled = true;
      await vi.advanceTimersByTimeAsync(1_500);
      expect(onAuthorized).toHaveBeenCalledWith({ kind: "user", serverName: "remote" });
      expect(controller.getSnapshot().phase).toBe("idle");
      expect((opened[0] as unknown as { closed: boolean }).closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks for the source confirmation before opening a confirm-trust target", async () => {
    vi.useFakeTimers();
    try {
      const { popup, navigated, opened } = fakePopup();
      const start = async (): Promise<StartMcpAuthResult> => ({
        status: "pending",
        attemptId: "a2",
        authUrl: "https://auth.example.com/project",
        requiresConfirmation: true,
        confirmation: {
          sourceLabel: ".mcp.json",
          serverOrigin: "https://mcp.example.com",
          issuer: "https://auth.example.com",
          clientId: "client",
        },
      });
      const controller = createWebuiMcpAuthController({
        port: port({ start }),
        popup,
      });
      const target: McpAuthTarget = {
        kind: "project",
        serverName: "db",
        sessionId: "s1",
        workspaceRoot: "/workspace",
      };

      controller.authorize(target, "s1");
      await flush();

      expect(controller.getSnapshot().phase).toBe("confirming");
      expect(opened).toHaveLength(0);
      expect(navigated).toEqual([]);

      controller.confirm();
      expect(opened).toHaveLength(1);
      expect(controller.getSnapshot().phase).toBe("waiting");
      expect(navigated).toEqual(["https://auth.example.com/project"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels the runtime attempt when the authorization URL is unsafe", async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(async () => true);
      const { popup } = fakePopup();
      const controller = createWebuiMcpAuthController({
        port: port({
          start: async () => ({
            status: "pending",
            attemptId: "a3",
            authUrl: "http://evil.example.com/authorize",
            requiresConfirmation: false,
          }),
          cancel,
        }),
        popup,
      });

      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();

      expect(cancel).toHaveBeenCalledWith("a3");
      expect(controller.getSnapshot()).toMatchObject({
        phase: "failed",
        errorCode: "MCP_OAUTH_UNSAFE_URL",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the waiting state usable when the browser blocks the tab", async () => {
    vi.useFakeTimers();
    try {
      const { popup } = fakePopup(false);
      const controller = createWebuiMcpAuthController({ port: port(), popup });

      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();

      expect(controller.getSnapshot()).toMatchObject({
        phase: "waiting",
        popupBlocked: true,
      });
      await controller.cancel();
      expect(controller.getSnapshot().phase).toBe("idle");
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers retry after a failed state and completes the pasted callback", async () => {
    vi.useFakeTimers();
    try {
      const { popup } = fakePopup();
      const complete = vi.fn(async (): Promise<CompleteMcpAuthResult> => ({
        state: { target: { kind: "user", serverName: "remote" }, authState: "authorized" },
      }));
      let retried = false;
      const listStates = vi.fn(async () => ({
        states: [
          retried
            ? {
                target: { kind: "user", serverName: "remote" },
                authState: "needs_auth",
              }
            : {
                target: { kind: "user", serverName: "remote" },
                authState: "failed",
                lastAttemptErrorCode: "MCP_OAUTH_ACCESS_DENIED",
              },
        ] as McpAuthStateView[],
      }));
      const controller = createWebuiMcpAuthController({
        port: port({ complete, listStates }),
        popup,
      });

      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();
      await vi.advanceTimersByTimeAsync(1_500);

      expect(controller.getSnapshot()).toMatchObject({
        phase: "failed",
        errorCode: "MCP_OAUTH_ACCESS_DENIED",
      });

      retried = true;
      controller.retry();
      await flush();
      expect(controller.getSnapshot().phase).toBe("waiting");

      await controller.complete("http://127.0.0.1:8765/callback?code=x");
      expect(complete).toHaveBeenCalledWith(
        "a1",
        "http://127.0.0.1:8765/callback?code=x",
      );
      expect(controller.getSnapshot().phase).toBe("idle");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the dialog on a failed paste with the mapped error", async () => {
    vi.useFakeTimers();
    try {
      const { popup } = fakePopup();
      const controller = createWebuiMcpAuthController({
        port: port({
          complete: async (): Promise<CompleteMcpAuthResult> => ({
            state: { target: { kind: "user", serverName: "remote" }, authState: "needs_auth" },
            errorCode: "MCP_OAUTH_ATTEMPT_NOT_FOUND",
          }),
        }),
        popup,
      });
      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();

      await controller.complete("http://127.0.0.1:8765/callback?code=old");

      expect(controller.getSnapshot()).toMatchObject({
        phase: "waiting",
        errorCode: "MCP_OAUTH_ATTEMPT_NOT_FOUND",
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("MCP authorization contract edges", () => {
  it("asks for a project target's workspace when polling, so it can settle", async () => {
    vi.useFakeTimers();
    try {
      const { popup } = fakePopup();
      const inputs: unknown[] = [];
      let settled = false;
      const listStates = vi.fn(async (input: unknown) => {
        inputs.push(input);
        return {
          states: settled
            ? [
                {
                  target: {
                    kind: "project",
                    serverName: "db",
                    sessionId: "s1",
                    workspaceRoot: "/workspace",
                  },
                  authState: "authorized",
                } as McpAuthStateView,
              ]
            : [],
        };
      });
      const onAuthorized = vi.fn();
      const controller = createWebuiMcpAuthController({
        port: port({
          listStates,
          start: async () => ({
            status: "pending",
            attemptId: "p1",
            authUrl: "https://auth.example.com/project",
            requiresConfirmation: true,
            confirmation: {
              sourceLabel: ".mcp.json",
              serverOrigin: "https://mcp.example.com",
              issuer: "https://auth.example.com",
              clientId: "client",
            },
          }),
        }),
        popup,
        onAuthorized,
      });

      controller.authorize(
        {
          kind: "project",
          serverName: "db",
          sessionId: "s1",
          workspaceRoot: "/workspace",
        },
        "s1",
      );
      await flush();
      controller.confirm();
      settled = true;
      await vi.advanceTimersByTimeAsync(1_500);

      expect(inputs).toContainEqual({ sessionId: "s1", workspaceRoot: "/workspace" });
      expect(onAuthorized).toHaveBeenCalledWith({
        kind: "project",
        serverName: "db",
        sessionId: "s1",
        workspaceRoot: "/workspace",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels an attempt that says it needs confirmation but gives no source details", async () => {
    vi.useFakeTimers();
    try {
      const { popup } = fakePopup();
      const cancel = vi.fn(async () => true);
      const controller = createWebuiMcpAuthController({
        port: port({
          start: async () => ({
            status: "pending",
            attemptId: "a9",
            authUrl: "https://auth.example.com/unknown",
            requiresConfirmation: true,
          }),
          cancel,
        }),
        popup,
      });

      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();

      expect(cancel).toHaveBeenCalledWith("a9");
      expect(controller.getSnapshot()).toMatchObject({
        phase: "failed",
        errorCode: "MCP_OAUTH_CONFIRMATION_MISSING",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("expires a wait that outlives the runtime attempt window", async () => {
    vi.useFakeTimers();
    try {
      const { popup } = fakePopup();
      let nowMs = 1_000;
      const controller = createWebuiMcpAuthController({
        port: port(),
        popup,
        now: () => nowMs,
      });
      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();
      expect(controller.getSnapshot().phase).toBe("waiting");

      nowMs += 10 * 60_000 + 1;
      await vi.advanceTimersByTimeAsync(1_500);

      expect(controller.getSnapshot()).toMatchObject({
        phase: "failed",
        errorCode: "MCP_OAUTH_ATTEMPT_EXPIRED",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops an in-flight attempt when the person cancels", async () => {
    vi.useFakeTimers();
    try {
      const { popup, opened, navigated } = fakePopup();
      let resolveStart: (value: StartMcpAuthResult) => void = () => undefined;
      const cancel = vi.fn(async () => true);
      const controller = createWebuiMcpAuthController({
        port: port({
          start: () =>
            new Promise((resolve) => {
              resolveStart = resolve;
            }),
          cancel,
        }),
        popup,
      });

      controller.authorize({ kind: "user", serverName: "remote" });
      await controller.cancel();
      resolveStart({
        status: "pending",
        attemptId: "late",
        authUrl: "https://auth.example.com/late",
        requiresConfirmation: false,
      });
      await flush();

      expect(controller.getSnapshot().phase).toBe("idle");
      expect(navigated).toEqual([]);
      expect(cancel).toHaveBeenCalledWith("late");
      expect(opened.every((tab) => (tab as unknown as { closed: boolean }).closed)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes the reserved tab when a start fails", async () => {
    vi.useFakeTimers();
    try {
      const { popup, opened } = fakePopup();
      const controller = createWebuiMcpAuthController({
        port: port({
          start: async () => {
            throw new Error("unreachable");
          },
        }),
        popup,
      });

      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();

      expect(controller.getSnapshot().phase).toBe("failed");
      expect((opened[0] as unknown as { closed: boolean }).closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("MCP authorization lifecycle edges", () => {
  it("gives up after repeated reads without the attempt", async () => {
    vi.useFakeTimers();
    try {
      const { popup } = fakePopup();
      const controller = createWebuiMcpAuthController({
        port: port({ listStates: async () => ({ states: [] }) }),
        popup,
      });
      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();
      expect(controller.getSnapshot().phase).toBe("waiting");

      await vi.advanceTimersByTimeAsync(1_500 * 4);

      expect(controller.getSnapshot()).toMatchObject({
        phase: "failed",
        errorCode: "MCP_OAUTH_ATTEMPT_NOT_FOUND",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a running attempt alone when only the surface unmounts", async () => {
    vi.useFakeTimers();
    try {
      const { popup, opened } = fakePopup();
      const cancel = vi.fn(async () => true);
      const controller = createWebuiMcpAuthController({
        port: port({ cancel }),
        popup,
      });
      controller.authorize({ kind: "user", serverName: "remote" });
      await flush();

      controller.dispose();
      await vi.advanceTimersByTimeAsync(3_000);

      expect(cancel).not.toHaveBeenCalled();
      expect((opened[0] as unknown as { closed: boolean }).closed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
