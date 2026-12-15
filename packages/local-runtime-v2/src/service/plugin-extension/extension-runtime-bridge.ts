import { composeStreamFn, withLLMRetry } from "@mavis/agent-core/pi-turn-runner";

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
  }) => Promise<Record<string, unknown>>;
  readonly resolveModel?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly provider: string;
    readonly modelId: string;
  }) => Promise<Record<string, unknown>>;
  readonly nowMs?: () => number;
}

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
      status: "running" | "ok" | "error";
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
      const status: "running" | "ok" | "error" =
        statusCode === 3
          ? "error"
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
      });
    },
    async modelComplete(input) {
      return await completeModel(deps, input);
    },
    async promptFill() {
      return { written: false, reason: "no-composer" };
    },
    async promptSuggest() {
      return { isShown: false, reason: "no-composer" };
    },
    async promptRead() {
      throw new ExtensionHostError(
        "PROMPT_READ_UNAVAILABLE",
        "No live composer is attached to this runtime host.",
      );
    },
  };
}

// Kept here so the public bridge surface can be typed without exposing the runtime message types.
export type { ExtensionRuntimeBridgeDeps as RuntimeExtensionBridgeDeps };
