import { composeStreamFn, withLLMRetry } from "@mavis/agent-core/pi-turn-runner";
import { RuntimeEventType, ToolCallStatus } from "@mavis/agent-core/protocol";
import { RespDataType } from "@mavis/agent-core/protocol/agent-message";

import type {
  ExtensionHostHandlers,
  ExtensionSessionUsage,
  ExtensionTurnSignals,
} from "./extension.service.js";
import { ExtensionHostError } from "./extension-errors.js";

interface SessionViewLike {
  readonly createdAt?: number;
  readonly model?: {
    readonly providerId?: string;
    readonly modelId?: string;
    readonly contextLimit?: number;
  };
  readonly agentName?: string;
}

interface MessageViewLike {
  readonly timestamp?: number;
  readonly role?: string;
  readonly turnId?: string;
  readonly contextUsage?: {
    readonly contextWindowTokens?: number;
    readonly usedTokens?: number;
    readonly components?: readonly { readonly kind?: string; readonly tokens?: number }[];
  };
  readonly usage?: {
    readonly totalTokens?: number;
    readonly contextWindow?: number;
    readonly total_tokens?: number;
    readonly context_window?: number;
  };
  readonly toolCalls?: readonly {
    readonly toolName: string;
    readonly toolCallId: string;
    readonly toolCallStatus?: number;
    readonly toolCallArgs?: string;
    readonly toolCallResultData?: string;
  }[];
}

export interface ExtensionRuntimeCliLike {
  getSession(
    request: { readonly id: string },
    context?: Record<string, never>,
  ): Promise<{ readonly session?: SessionViewLike }>;
  getMessages(
    request: { readonly id: string; readonly limit?: number },
    context?: Record<string, never>,
  ): Promise<{ readonly messages?: readonly MessageViewLike[] }>;
}

export interface ExtensionRuntimeBridgeDeps {
  readonly cli: () => ExtensionRuntimeCliLike | undefined;
  readonly authorizeMcpCall?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly tier: "preview" | "installed";
    readonly server: string;
    readonly tool: string;
    readonly signal?: AbortSignal;
  }) => Promise<
    | { readonly decision: "allow" }
    | { readonly decision: "deny"; readonly code?: string; readonly message?: string }
  >;
  readonly callMcp?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly server: string;
    readonly tool: string;
    readonly args: unknown;
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>>;
  readonly resolveModel?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly provider: string;
    readonly modelId: string;
  }) => Promise<Record<string, unknown>>;
  readonly nowMs?: () => number;
  /**
   * Composer query bridge to the mounted WebUI shell. The shell answers from
   * its live draft, dialog and turn state; a missing window/host answers an
   * explicit unavailability through the result shape.
   */
  readonly requestComposer?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly operation: "composer.fill" | "composer.suggest" | "composer.read";
    readonly target: Readonly<Record<string, unknown>>;
    readonly signal?: AbortSignal;
  }) => Promise<
    | { readonly ok: true; readonly data?: Readonly<Record<string, unknown>> }
    | { readonly ok: false; readonly code?: string; readonly message?: string }
  >;
  readonly agentList?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly tier: "preview" | "installed";
    readonly signal?: AbortSignal;
  }) => Promise<readonly Record<string, unknown>[]> | readonly Record<string, unknown>[];
  readonly agentSpawn?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly tier: "preview" | "installed";
    readonly activationId: number;
    readonly spec: Record<string, unknown>;
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
}

const FILL_REFUSALS = new Set(["draft", "modal"]);
const SUGGEST_REFUSALS = new Set([
  "draft-not-empty",
  "turn-running",
  "dismissed",
  "no-turn",
]);

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Reads the session context-window figure from committed message records. */
export function projectExtensionSessionUsage(
  session: SessionViewLike | undefined,
  messages: readonly MessageViewLike[],
): ExtensionSessionUsage {
  const startedAt = typeof session?.createdAt === "number" ? session.createdAt : 0;
  let window =
    session?.model?.contextLimit !== undefined ? session.model.contextLimit : undefined;
  let tokens: number | undefined;
  let breakdown: readonly { readonly kind: string; readonly tokens: number }[] | undefined;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    const contextUsage = message.contextUsage;
    if (contextUsage && typeof contextUsage === "object") {
      window =
        numberValue(contextUsage.contextWindowTokens) ?? window;
      tokens = numberValue(contextUsage.usedTokens);
      if (Array.isArray(contextUsage.components)) {
        const entries = contextUsage.components.flatMap((component) =>
          typeof component?.kind === "string" && typeof component.tokens === "number"
            ? [{ kind: component.kind, tokens: component.tokens }]
            : [],
        );
        if (entries.length > 0) breakdown = entries;
      }
      break;
    }
    const usage = message.usage;
    if (usage && typeof usage === "object") {
      window =
        numberValue(usage.contextWindow) ??
        numberValue(usage.context_window) ??
        window;
      tokens =
        numberValue(usage.totalTokens) ?? numberValue(usage.total_tokens);
      break;
    }
  }
  const context: Record<string, unknown> = {};
  if (window !== undefined) context.window = window;
  if (tokens !== undefined && tokens > 0) {
    context.tokens = tokens;
    if (window !== undefined && window > 0) {
      context.percent = Math.round((tokens / window) * 100);
    }
  }
  if (breakdown && breakdown.length > 0) context.breakdown = breakdown;
  return {
    startedAt,
    context,
    rateLimits: [],
  };
}

function parseJsonText(value: string | undefined): unknown {
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** True when a failed tool result says the permission gate refused it. */
function deniedResultData(value: string | undefined): boolean {
  const parsed = parseJsonText(value);
  if (typeof parsed === "string") return parsed.startsWith("Permission denied");
  if (!parsed || typeof parsed !== "object") return false;
  const record = parsed as Record<string, unknown>;
  const error = record.error;
  if (typeof error === "string") {
    return error.startsWith("Permission denied") || error === "PERMISSION_DENIED";
  }
  if (error && typeof error === "object") {
    const nested = error as { code?: unknown; message?: unknown };
    return (
      nested.code === "PERMISSION_DENIED" ||
      (typeof nested.message === "string" &&
        nested.message.startsWith("Permission denied"))
    );
  }
  const content = record.content;
  if (Array.isArray(content)) {
    const first = content[0];
    if (first && typeof first === "object") {
      const text = (first as { text?: unknown }).text;
      if (typeof text === "string" && text.startsWith("Permission denied")) return true;
    }
  }
  return false;
}

/** Projects committed tool calls of the newest messages into observe signals. */
export function projectExtensionTurnSignals(
  session: SessionViewLike | undefined,
  messages: readonly MessageViewLike[],
): ExtensionTurnSignals {
  const calls = new Map<
    string,
    {
      toolCallId: string;
      toolName: string;
      server?: string;
      status: "running" | "ok" | "error" | "denied";
      input?: unknown;
      output?: unknown;
      startedAt?: number;
      durationMs?: number;
    }
  >();
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) {
      if (!call || typeof call.toolCallId !== "string" || typeof call.toolName !== "string") {
        continue;
      }
      const server = call.toolName.startsWith("mcp__")
        ? call.toolName.split("__")[1]
        : undefined;
      const statusCode = call.toolCallStatus;
      const completed = statusCode === 2 || statusCode === 3;
      const existing = calls.get(call.toolCallId);
      const status: "running" | "ok" | "error" | "denied" =
        statusCode === 3
          ? deniedResultData(call.toolCallResultData)
            ? "denied"
            : "error"
          : completed
            ? "ok"
            : "running";
      const input = parseJsonText(call.toolCallArgs);
      const output = parseJsonText(call.toolCallResultData);
      calls.set(call.toolCallId, {
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        ...(server ? { server } : {}),
        status: status === "running" && existing?.status && existing.status !== "running"
          ? existing.status
          : status,
        ...(input === undefined ? (existing?.input === undefined ? {} : { input: existing.input }) : { input }),
        ...(output === undefined ? (existing?.output === undefined ? {} : { output: existing.output }) : { output }),
        startedAt: existing?.startedAt ?? message.timestamp ?? 0,
        ...(completed && existing?.startedAt !== undefined && message.timestamp !== undefined
          ? { durationMs: Math.max(0, message.timestamp - existing.startedAt) }
          : {}),
      });
    }
  }
  return {
    usage: projectExtensionSessionUsage(session, messages),
    toolCalls: [...calls.values()],
  };
}

async function completeModel(
  deps: ExtensionRuntimeBridgeDeps,
  input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly request: Record<string, unknown>;
  },
): Promise<Record<string, unknown>> {
  const nowMs = deps.nowMs ?? Date.now;
  const model = typeof input.request.model === "string" ? input.request.model.trim() : "";
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) {
    throw new ExtensionHostError("ARGUMENT_INVALID", "model.complete needs a provider/model model");
  }
  const provider = model.slice(0, slash);
  const modelId = model.slice(slash + 1);
  if (typeof input.request.prompt !== "string") {
    throw new ExtensionHostError("ARGUMENT_INVALID", "model.complete needs a prompt");
  }
  if (
    input.request.system !== undefined &&
    typeof input.request.system !== "string"
  ) {
    throw new ExtensionHostError("ARGUMENT_INVALID", "model.complete system must be a string");
  }
  const maxTokensRaw = input.request.maxTokens;
  if (
    maxTokensRaw !== undefined &&
    (typeof maxTokensRaw !== "number" ||
      !Number.isFinite(maxTokensRaw) ||
      maxTokensRaw <= 0)
  ) {
    throw new ExtensionHostError("ARGUMENT_INVALID", "model.complete maxTokens must be positive");
  }
  const timeoutMs = input.request.timeoutMs;
  if (
    timeoutMs !== undefined &&
    (typeof timeoutMs !== "number" ||
      !Number.isFinite(timeoutMs) ||
      timeoutMs <= 0 ||
      timeoutMs > 2_147_483_647)
  ) {
    throw new ExtensionHostError("ARGUMENT_INVALID", "model.complete timeoutMs is invalid");
  }
  if (!deps.resolveModel) {
    return { isAnswered: false, reason: "model-unavailable" };
  }
  let resolved: Record<string, unknown>;
  try {
    resolved = await deps.resolveModel({
      sessionId: input.sessionId,
      pluginId: input.pluginId,
      provider,
      modelId,
    });
  } catch {
    return { isAnswered: false, reason: "model-unavailable" };
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer =
    timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs as number);
  try {
    const baseStream = composeStreamFn(resolved as never);
    const stream = resolved.callLifecycle
      ? withLLMRetry(baseStream, {
          sessionId: input.sessionId,
          turnId: `ext:${input.pluginId}`,
          scope: "extension",
          lifecycle: resolved.callLifecycle,
          policy: { maxRetries: 0 },
        } as never)
      : baseStream;
    const response = await stream(
      resolved.model as never,
      {
        ...(typeof input.request.system === "string"
          ? { systemPrompt: input.request.system }
          : {}),
        messages: [
          {
            role: "user" as const,
            content: input.request.prompt as string,
            timestamp: nowMs(),
          },
        ],
      },
      {
        ...(typeof resolved.apiKey === "string" ? { apiKey: resolved.apiKey } : {}),
        ...(resolved.headers ? { headers: resolved.headers } : {}),
        maxTokens: Math.min(
          typeof maxTokensRaw === "number" ? maxTokensRaw : 1024,
          typeof (resolved.model as { maxTokens?: number })?.maxTokens === "number"
            ? (resolved.model as { maxTokens: number }).maxTokens
            : 64_000,
          64_000,
        ),
        ...(timeoutMs === undefined ? {} : { timeoutMs: timeoutMs as number }),
        signal: controller.signal,
      } as never,
    );
    const result = (await response.result()) as {
      readonly stopReason?: string;
      readonly content?: readonly { readonly type?: string; readonly text?: string }[];
      readonly usage?: { readonly input?: number; readonly output?: number };
    };
    if (controller.signal.aborted) {
      return { isAnswered: false, reason: timedOut ? "timeout" : "aborted" };
    }
    if (result.stopReason === "aborted") {
      return { isAnswered: false, reason: "aborted" };
    }
    if (result.stopReason === "error") {
      return { isAnswered: false, reason: "provider-error" };
    }
    const text = (result.content ?? [])
      .flatMap((part) => (part?.type === "text" && typeof part.text === "string" ? [part.text] : []))
      .join("")
      .trim();
    if (text === "") return { isAnswered: false, reason: "empty-reply" };
    return {
      isAnswered: true,
      text,
      ...(result.usage
        ? {
            usage: {
              ...(result.usage.input === undefined ? {} : { inputTokens: result.usage.input }),
              ...(result.usage.output === undefined ? {} : { outputTokens: result.usage.output }),
            },
          }
        : {}),
    };
  } catch {
    if (controller.signal.aborted) {
      return { isAnswered: false, reason: timedOut ? "timeout" : "aborted" };
    }
    return { isAnswered: false, reason: "provider-error" };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Builds the runtime-backed extension SDK handlers for one local runtime host. */
export function createRuntimeExtensionHandlers(
  deps: ExtensionRuntimeBridgeDeps,
): ExtensionHostHandlers {
  return {
    async sessionUsage(sessionId) {
      const cli = deps.cli();
      if (!cli) {
        throw new ExtensionHostError("ARGUMENT_INVALID", "Runtime session storage is unavailable.");
      }
      const [sessionResponse, messagesResponse] = await Promise.all([
        cli.getSession({ id: sessionId }, {}),
        cli.getMessages({ id: sessionId, limit: 80 }, {}),
      ]);
      return projectExtensionSessionUsage(
        sessionResponse.session,
        messagesResponse.messages ?? [],
      ) as unknown as Record<string, unknown>;
    },
    async turnSignals(sessionId) {
      const cli = deps.cli();
      if (!cli) return {};
      const [sessionResponse, messagesResponse] = await Promise.all([
        cli.getSession({ id: sessionId }, {}),
        cli.getMessages({ id: sessionId, limit: 80 }, {}),
      ]);
      return projectExtensionTurnSignals(
        sessionResponse.session,
        messagesResponse.messages ?? [],
      );
    },
    async authorize(input) {
      if (input.action !== "mcp.call") return { decision: "allow" };
      if (!deps.authorizeMcpCall) return { decision: "allow" };
      const server = typeof input.detail.server === "string" ? input.detail.server : "";
      const tool = typeof input.detail.tool === "string" ? input.detail.tool : "";
      return await deps.authorizeMcpCall({
        sessionId: input.sessionId,
        pluginId: input.pluginId,
        tier: input.tier,
        server,
        tool,
        ...(input.signal ? { signal: input.signal } : {}),
      });
    },
    async mcpCall(input) {
      if (!deps.callMcp) {
        throw new ExtensionHostError(
          "ARGUMENT_INVALID",
          "No MCP servers are bound to this extension activation.",
        );
      }
      return await deps.callMcp({
        sessionId: input.sessionId,
        pluginId: input.pluginId,
        server: input.server,
        tool: input.tool,
        args: input.args,
        ...(input.signal ? { signal: input.signal } : {}),
      });
    },
    async modelComplete(input) {
      return await completeModel(deps, input);
    },
    async promptFill(input) {
      if (!deps.requestComposer) return { written: false, reason: "no-composer" };
      const outcome = await deps.requestComposer({
        sessionId: input.sessionId,
        pluginId: input.pluginId,
        operation: "composer.fill",
        target: {
          pluginId: input.pluginId,
          text: input.text,
          mode: input.mode,
        },
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (!outcome.ok) return { written: false, reason: "no-composer" };
      if (outcome.data?.written === true) return { written: true };
      const reason =
        typeof outcome.data?.reason === "string" && FILL_REFUSALS.has(outcome.data.reason)
          ? outcome.data.reason
          : "no-composer";
      return { written: false, reason };
    },
    async promptSuggest(input) {
      if (!deps.requestComposer) return { isShown: false, reason: "no-composer" };
      const outcome = await deps.requestComposer({
        sessionId: input.sessionId,
        pluginId: input.pluginId,
        operation: "composer.suggest",
        target: { pluginId: input.pluginId, text: input.text },
        ...(input.signal ? { signal: input.signal } : {}),
      });
      if (!outcome.ok) return { isShown: false, reason: "no-composer" };
      if (outcome.data?.shown === true) return { isShown: true };
      const reason =
        typeof outcome.data?.reason === "string" &&
        SUGGEST_REFUSALS.has(outcome.data.reason)
          ? outcome.data.reason
          : "no-composer";
      return { isShown: false, reason };
    },
    async promptRead(input) {
      if (deps.requestComposer) {
        const outcome = await deps.requestComposer({
          sessionId: input.sessionId,
          pluginId: input.pluginId,
          operation: "composer.read",
          target: { pluginId: input.pluginId },
          ...(input.signal ? { signal: input.signal } : {}),
        });
        if (outcome.ok && typeof outcome.data?.draft === "string") {
          return { text: outcome.data.draft };
        }
      }
      throw new ExtensionHostError(
        "PROMPT_READ_UNAVAILABLE",
        "No live composer is attached to this runtime host.",
      );
    },
    async agentList(input) {
      if (!deps.agentList) return [];
      return await deps.agentList({
        sessionId: input.sessionId,
        pluginId: input.pluginId,
        tier: input.tier,
        ...(input.signal ? { signal: input.signal } : {}),
      });
    },
    async agentSpawn(input) {
      if (!deps.agentSpawn) {
        throw new ExtensionHostError(
          "AGENT_START_FAILED",
          "Spawning an extension agent is not available on this host.",
        );
      }
      return await deps.agentSpawn({
        sessionId: input.sessionId,
        pluginId: input.pluginId,
        tier: input.tier,
        activationId: input.activationId,
        spec: input.spec,
        ...(input.signal ? { signal: input.signal } : {}),
      });
    },
  };
}

/** Validates and normalizes `ctx.agent.spawn`'s spec, as Desktop's SDK does. */
export function parseExtensionAgentSpawnSpec(raw: unknown): {
  readonly prompt: string;
  readonly description: string;
  readonly agentType: string;
  readonly model?: string;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ExtensionHostError("ARGUMENT_INVALID", "ctx.agent.spawn takes a spec object");
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.prompt !== "string" || record.prompt.trim() === "") {
    throw new ExtensionHostError("ARGUMENT_INVALID", "prompt is required");
  }
  const prompt = record.prompt;
  const description =
    record.description === undefined
      ? Array.from(prompt.trim().split(/\s+/u).slice(0, 5).join(" "))
          .slice(0, 50)
          .join("")
          .trim()
      : typeof record.description === "string"
        ? record.description.replace(/\s+/gu, " ").trim()
        : "";
  if (description === "" || Array.from(description).length > 50) {
    throw new ExtensionHostError(
      "ARGUMENT_INVALID",
      "description must be 1-50 characters",
    );
  }
  const agentType =
    record.agentType === undefined
      ? "worker"
      : typeof record.agentType === "string" && record.agentType.trim() !== ""
        ? record.agentType
        : undefined;
  if (agentType === undefined) {
    throw new ExtensionHostError("ARGUMENT_INVALID", "agentType must be a non-empty string");
  }
  if (record.model !== undefined) {
    if (
      typeof record.model !== "string" ||
      !/^[^/\s]+\/\S/u.test(record.model)
    ) {
      throw new ExtensionHostError("ARGUMENT_INVALID", "model must be provider/model");
    }
  }
  return {
    prompt,
    description,
    agentType,
    ...(typeof record.model === "string" ? { model: record.model } : {}),
  };
}

export interface ExtensionToolEventSink {
  deliverToolCall(input: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly server?: string;
    readonly startedAt?: number;
    readonly input?: unknown;
  }): Promise<void>;
  deliverToolResult(input: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly server?: string;
    readonly status: "ok" | "error" | "denied";
    readonly durationMs?: number;
    readonly output?: unknown;
  }): Promise<void>;
}

/**
 * Projects live harness stream frames into `tool.call` / `tool.result`
 * observe events while the turn is still running. The committed-message
 * projection at turn settlement remains the idempotent fallback.
 */
export function createExtensionToolEventObserver(
  sink: ExtensionToolEventSink,
  options: { readonly nowMs?: () => number } = {},
): {
  observeRuntimeEvent(input: {
    readonly context: { readonly sessionId: string; readonly turnId: string };
    readonly event: unknown;
  }): Promise<void>;
} {
  const nowMs = options.nowMs ?? Date.now;
  const startedAt = new Map<string, number>();
  return {
    async observeRuntimeEvent(input) {
      const event = input.event as
        | { readonly type?: unknown; readonly payload?: Record<string, unknown> }
        | undefined;
      if (event?.type !== RuntimeEventType.STREAM_RESP) return;
      const raw = event.payload?.stream_resp;
      if (typeof raw !== "string" || !raw.includes('"tool_calls"')) return;
      let data: Record<string, unknown>;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
        data = parsed as Record<string, unknown>;
      } catch {
        return;
      }
      const message =
        data.type === RespDataType.AgentMessage
          ? (data.agent_message as Record<string, unknown> | undefined)
          : data.type === RespDataType.AgentMessageChunk
            ? (data.agent_message_chunk as Record<string, unknown> | undefined)
            : undefined;
      const calls = Array.isArray(message?.tool_calls)
        ? (message.tool_calls as readonly Record<string, unknown>[])
        : [];
      for (const call of calls) {
        const toolCallId = call.tool_call_id;
        const toolName = call.tool_name;
        if (typeof toolCallId !== "string" || typeof toolName !== "string") continue;
        const server = toolName.startsWith("mcp__")
          ? toolName.slice("mcp__".length).split("__")[0]
          : undefined;
        const key = `${input.context.sessionId}\0${input.context.turnId}\0${toolCallId}`;
        const statusCode = call.tool_call_status;
        if (statusCode === ToolCallStatus.Start) {
          if (!startedAt.has(key)) startedAt.set(key, nowMs());
          const inputValue =
            typeof call.tool_call_args === "string"
              ? parseJsonText(call.tool_call_args)
              : undefined;
          await sink.deliverToolCall({
            sessionId: input.context.sessionId,
            turnId: input.context.turnId,
            toolCallId,
            toolName,
            ...(server ? { server } : {}),
            startedAt: startedAt.get(key) ?? nowMs(),
            ...(inputValue === undefined ? {} : { input: inputValue }),
          });
          continue;
        }
        if (
          statusCode !== ToolCallStatus.Finished &&
          statusCode !== ToolCallStatus.Failed
        ) {
          continue;
        }
        const started = startedAt.get(key);
        startedAt.delete(key);
        const durationMs =
          typeof call.tool_call_duration_ms === "number" &&
          Number.isFinite(call.tool_call_duration_ms)
            ? Math.max(0, call.tool_call_duration_ms)
            : started === undefined
              ? 0
              : Math.max(0, nowMs() - started);
        const resultRaw =
          typeof call.tool_call_result_data === "string"
            ? call.tool_call_result_data
            : undefined;
        const status =
          statusCode === ToolCallStatus.Failed
            ? deniedResultData(resultRaw)
              ? "denied"
              : "error"
            : "ok";
        await sink.deliverToolResult({
          sessionId: input.context.sessionId,
          turnId: input.context.turnId,
          toolCallId,
          toolName,
          ...(server ? { server } : {}),
          status,
          durationMs,
          ...(resultRaw === undefined
            ? {}
            : { output: parseJsonText(resultRaw) }),
        });
      }
    },
  };
}

// Kept here so the public bridge surface can be typed without exposing the runtime message types.
export type { ExtensionRuntimeBridgeDeps as RuntimeExtensionBridgeDeps };
