import { describe, expect, it } from "vitest";
import { RuntimeEventType } from "@mavis/agent-core/protocol";

import {
  createExtensionToolEventObserver,
  createRuntimeExtensionHandlers,
  parseExtensionAgentSpawnSpec,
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

  it("maps live composer query outcomes and passes the invocation abort signal", async () => {
    const calls: Record<string, unknown>[] = [];
    const controller = new AbortController();
    const handlers = createRuntimeExtensionHandlers({
      cli: () => cli,
      requestComposer: async (input) => {
        calls.push(input);
        if (input.operation === "composer.fill") {
          return input.target.mode === "append"
            ? { ok: true, data: { written: false, reason: "modal" } }
            : { ok: true, data: { written: true } };
        }
        if (input.operation === "composer.suggest") {
          return { ok: true, data: { shown: false, reason: "draft-not-empty" } };
        }
        return { ok: true, data: { draft: "current draft" } };
      },
    });
    expect(
      await handlers.promptFill?.({
        sessionId: "session-1",
        pluginId: "sprint-board",
        text: "hello",
        mode: "replace",
        signal: controller.signal,
      }),
    ).toEqual({ written: true });
    expect(
      await handlers.promptFill?.({
        sessionId: "session-1",
        pluginId: "sprint-board",
        text: "more",
        mode: "append",
      }),
    ).toEqual({ written: false, reason: "modal" });
    expect(
      await handlers.promptSuggest?.({
        sessionId: "session-1",
        pluginId: "sprint-board",
        text: "suggestion",
      }),
    ).toEqual({ isShown: false, reason: "draft-not-empty" });
    expect(
      await handlers.promptRead?.({
        sessionId: "session-1",
        pluginId: "sprint-board",
      }),
    ).toEqual({ text: "current draft" });
    expect(calls[0]).toMatchObject({
      operation: "composer.fill",
      sessionId: "session-1",
      pluginId: "sprint-board",
      target: { pluginId: "sprint-board", text: "hello", mode: "replace" },
    });
    expect(calls[0]?.signal).toBe(controller.signal);
  });

  it("delivers live tool calls and results with input, output, duration and denial", async () => {
    const started: Record<string, unknown>[] = [];
    const results: Record<string, unknown>[] = [];
    let now = 1_000;
    const observer = createExtensionToolEventObserver(
      {
        async deliverToolCall(input) {
          started.push(input as unknown as Record<string, unknown>);
        },
        async deliverToolResult(input) {
          results.push(input as unknown as Record<string, unknown>);
        },
      },
      { nowMs: () => now },
    );
    const frame = (toolCalls: Record<string, unknown>[]) => ({
      context: { sessionId: "session-1", turnId: "turn-1" },
      event: {
        type: RuntimeEventType.STREAM_RESP,
        payload: {
          stream_resp: JSON.stringify({
            type: 6,
            agent_message_chunk: { tool_calls: toolCalls },
          }),
        },
      },
    });
    await observer.observeRuntimeEvent(
      frame([
        {
          tool_name: "mcp__notes__sync",
          tool_call_id: "call-1",
          tool_call_status: 1,
          tool_call_args: '{"path":"a"}',
        },
      ]) as never,
    );
    now = 1_040;
    await observer.observeRuntimeEvent(
      frame([
        {
          tool_name: "mcp__notes__sync",
          tool_call_id: "call-1",
          tool_call_status: 2,
          tool_call_result_data: '{"content":[{"type":"text","text":"ok"}]}',
        },
      ]) as never,
    );
    now = 1_100;
    await observer.observeRuntimeEvent(
      frame([
        {
          tool_name: "bash",
          tool_call_id: "call-2",
          tool_call_status: 3,
          tool_call_result_data: '{"error":"Permission denied: blocked"}',
        },
      ]) as never,
    );
    expect(started[0]).toMatchObject({
      sessionId: "session-1",
      turnId: "turn-1",
      toolCallId: "call-1",
      toolName: "mcp__notes__sync",
      server: "notes",
      startedAt: 1_000,
      input: { path: "a" },
    });
    expect(results[0]).toMatchObject({
      toolCallId: "call-1",
      status: "ok",
      durationMs: 40,
      output: { content: [{ type: "text", text: "ok" }] },
    });
    expect(results[1]).toMatchObject({
      toolCallId: "call-2",
      status: "denied",
    });
  });

  it("validates agent spawn specs and exposes explicit empty/failed agent hosts", async () => {
    expect(parseExtensionAgentSpawnSpec({ prompt: "do the work well now please" })).toEqual({
      prompt: "do the work well now please",
      description: "do the work well now",
      agentType: "worker",
    });
    expect(() => parseExtensionAgentSpawnSpec({ prompt: "" })).toThrow();
    expect(() => parseExtensionAgentSpawnSpec({ prompt: "x", model: "missing" })).toThrow();
    const handlers = createRuntimeExtensionHandlers({ cli: () => cli });
    expect(
      await handlers.agentList?.({
        sessionId: "session-1",
        pluginId: "sprint-board",
        tier: "preview",
      }),
    ).toEqual([]);
    await expect(
      handlers.agentSpawn?.({
        sessionId: "session-1",
        pluginId: "sprint-board",
        tier: "preview",
        activationId: 1,
        spec: { prompt: "x" },
      }),
    ).rejects.toMatchObject({ code: "AGENT_START_FAILED" });
  });
});
