import { describe, expect, it } from "vitest";

import {
  createRuntimeExtensionHandlers,
  projectExtensionSessionUsage,
  projectExtensionTurnSignals,
  type ExtensionRuntimeCliLike,
} from "./extension-runtime-bridge.js";

const cli: ExtensionRuntimeCliLike = {
  async getSession() {
    return {
      session: {
        createdAt: 1_700_000_000_000,
        model: { providerId: "p", modelId: "m", contextLimit: 1000 },
      },
    };
  },
  async getMessages() {
    return {
      messages: [
        {
          timestamp: 100,
          toolCalls: [
            {
              toolName: "mcp__notes__sync",
              toolCallId: "call-1",
              toolCallStatus: 1,
              toolCallArgs: '{"a":1}',
            },
          ],
        },
        {
          timestamp: 130,
          toolCalls: [
            {
              toolName: "mcp__notes__sync",
              toolCallId: "call-1",
              toolCallStatus: 2,
              toolCallResultData: '{"content":[{"type":"text","text":"ok"}]}',
            },
          ],
          usage: { totalTokens: 250, contextWindow: 1000 },
        },
      ],
    };
  },
};

describe("extension runtime bridge", () => {
  it("projects session usage and committed tool signals from message views", async () => {
    expect(
      projectExtensionSessionUsage(
        { createdAt: 10, model: { contextLimit: 1000 } },
        [
          {
            contextUsage: {
              contextWindowTokens: 1000,
              usedTokens: 250,
              components: [{ kind: "MESSAGES", tokens: 100 }, { kind: "TOOLS", tokens: 50 }],
            },
          },
        ],
      ),
    ).toEqual({
      startedAt: 10,
      context: {
        window: 1000,
        tokens: 250,
        percent: 25,
        breakdown: [
          { kind: "MESSAGES", tokens: 100 },
          { kind: "TOOLS", tokens: 50 },
        ],
      },
      rateLimits: [],
    });
    expect(projectExtensionSessionUsage({ createdAt: 5, model: { contextLimit: 800 } }, [])).toEqual({
      startedAt: 5,
      context: { window: 800 },
      rateLimits: [],
    });

    const signals = projectExtensionTurnSignals(
      { createdAt: 10, model: { contextLimit: 1000 } },
      [
        {
          timestamp: 100,
          toolCalls: [
            {
              toolName: "read",
              toolCallId: "c1",
              toolCallStatus: 1,
              toolCallArgs: '{"path":"a"}',
            },
          ],
        },
        {
          timestamp: 120,
          toolCalls: [
            {
              toolName: "read",
              toolCallId: "c1",
              toolCallStatus: 3,
              toolCallResultData: '{"error":"denied"}',
            },
          ],
        },
      ],
    );
    expect(signals.toolCalls).toEqual([
      {
        toolCallId: "c1",
        toolName: "read",
        status: "error",
        input: { path: "a" },
        output: { error: "denied" },
        startedAt: 100,
        durationMs: 20,
      },
    ]);
  });

  it("serves runtime-backed session/host calls and keeps unavailable composer answers explicit", async () => {
    const handlers = createRuntimeExtensionHandlers({
      cli: () => cli,
      authorizeMcpCall: async () => ({ decision: "allow" }),
      callMcp: async (input) => ({ content: [{ type: "text", text: `${input.server}:${input.tool}` }] }),
      resolveModel: async () => ({
        model: { id: "stub", name: "Stub", maxTokens: 256 },
        apiKey: "stub-key",
        streamFn: async () => ({
          result: async () => ({
            stopReason: "stop",
            content: [{ type: "text", text: "model answer" }],
            usage: { input: 3, output: 4 },
          }),
        }),
      }),
    });
    expect(await handlers.sessionUsage?.("session-1")).toMatchObject({
      startedAt: 1_700_000_000_000,
      context: { window: 1000, tokens: 250, percent: 25 },
      rateLimits: [],
    });
    expect(await handlers.turnSignals?.("session-1")).toMatchObject({
      usage: { context: { percent: 25 } },
      toolCalls: [
        expect.objectContaining({
          toolCallId: "call-1",
          toolName: "mcp__notes__sync",
          server: "notes",
          status: "ok",
        }),
      ],
    });
    expect(await handlers.mcpCall?.({
      sessionId: "session-1",
      pluginId: "sprint-board",
      server: "notes",
      tool: "sync",
      args: {},
    })).toEqual({ content: [{ type: "text", text: "notes:sync" }] });
    expect(await handlers.modelComplete?.({
      sessionId: "session-1",
      pluginId: "sprint-board",
      request: { model: "provider/stub", prompt: "hi" },
    })).toEqual({
      isAnswered: true,
      text: "model answer",
      usage: { inputTokens: 3, outputTokens: 4 },
    });
    await expect(
      handlers.modelComplete?.({
        sessionId: "session-1",
        pluginId: "sprint-board",
        request: { model: "missing-slash", prompt: "hi" },
      }),
    ).rejects.toMatchObject({ code: "ARGUMENT_INVALID" });
    expect(await handlers.promptFill?.({
      sessionId: "session-1",
      pluginId: "sprint-board",
      text: "draft",
      mode: "replace",
    })).toEqual({ written: false, reason: "no-composer" });
    expect(await handlers.promptSuggest?.({
      sessionId: "session-1",
      pluginId: "sprint-board",
      text: "draft",
    })).toEqual({ isShown: false, reason: "no-composer" });
    await expect(
      handlers.promptRead?.({ sessionId: "session-1", pluginId: "sprint-board" }),
    ).rejects.toMatchObject({ code: "PROMPT_READ_UNAVAILABLE" });
  });

  it("returns model-unavailable when resolution fails and passes MCP denials through authorize", async () => {
    const handlers = createRuntimeExtensionHandlers({
      cli: () => cli,
      authorizeMcpCall: async () => ({
        decision: "deny",
        code: "PERMISSION_DENIED",
        message: "denied by rule",
      }),
      resolveModel: async () => {
        throw new Error("no model");
      },
    });
    expect(await handlers.authorize?.({
      sessionId: "session-1",
      pluginId: "sprint-board",
      action: "mcp.call",
      tier: "preview",
      detail: { server: "notes", tool: "sync" },
    })).toEqual({
      decision: "deny",
      code: "PERMISSION_DENIED",
      message: "denied by rule",
    });
    expect(await handlers.modelComplete?.({
      sessionId: "session-1",
      pluginId: "sprint-board",
      request: { model: "provider/model", prompt: "hi" },
    })).toEqual({ isAnswered: false, reason: "model-unavailable" });
  });
});
