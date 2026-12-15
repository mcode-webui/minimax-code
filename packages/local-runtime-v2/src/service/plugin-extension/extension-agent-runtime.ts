import { parseExtensionAgentSpawnSpec } from "./extension-runtime-bridge.js";
import { ExtensionHostError } from "./extension-errors.js";

export const EXTENSION_AGENT_PURPOSE_PREFIX = "plugin-extension:";
const MAX_LISTED_AGENTS = 200;
const DEFAULT_ANSWER_WAIT_MS = 10_000;
const ANSWER_POLL_MS = 50;
const TURN_COMPLETE_ANSWER_MAX_BYTES = 32 * 1024;

export interface ExtensionAgentSessionRecord {
  readonly sessionId: string;
  readonly agentName: string;
  readonly workspaceDir: string;
  readonly title?: string | null;
  readonly parentSessionId?: string | null;
  readonly purpose?: string;
  readonly status: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly archived?: boolean;
  readonly effectiveModel?: string | null;
  readonly runLocation?: unknown;
  readonly appMode?: string;
  readonly isDefaultWorkspace?: boolean;
}

export interface ExtensionAgentMessageView {
  readonly role?: string;
  readonly msgType?: number;
  readonly msgContent?: string;
  readonly finishReason?: string;
}

export interface ExtensionAgentRuntimeDeps {
  readonly sessions: {
    get(sessionId: string): Promise<ExtensionAgentSessionRecord | undefined>;
    listChildren(parentSessionId: string): Promise<ExtensionAgentSessionRecord[]>;
  };
  readonly cli: {
    createSession(request: Record<string, unknown>): Promise<{
      readonly sessionId?: string;
      readonly agentName?: string;
      readonly session?: { readonly sessionId?: string };
    }>;
    sendMessage(request: {
      readonly id: string;
      readonly content: string;
      readonly clientIntent?: string;
    }): Promise<
      | { readonly ok: true; readonly source: AsyncIterable<unknown> | Iterable<unknown> }
      | {
          readonly ok: false;
          readonly body?: { readonly key?: string; readonly message?: string };
        }
    >;
    listPendingPermissions?(): Promise<{
      readonly requests: readonly { readonly sessionId: string }[];
    }>;
    getActiveTurn?(sessionId: string): Promise<unknown> | unknown;
    getMessages(request: {
      readonly id: string;
      readonly limit?: number;
    }): Promise<{ readonly messages?: readonly ExtensionAgentMessageView[] }>;
  };
  readonly resolveAgentName: (requested: string) => Promise<string>;
  readonly getMaxConcurrentPerSession: () => number;
  readonly nowMs?: () => number;
  readonly answerWaitMs?: number;
  readonly pollMs?: number;
}

export interface ExtensionAgentRuntime {
  list(input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<readonly Record<string, unknown>[]>;
  spawn(input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly activationId: number;
    readonly spec: Record<string, unknown>;
    readonly signal?: AbortSignal;
  }): Promise<Record<string, unknown>>;
  resolveTurn(input: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly status: "completed" | "aborted" | "error";
  }): Promise<
    | {
        readonly sessionId: string;
        readonly agentId?: string;
        readonly spawner?: {
          readonly pluginId: string;
          readonly fields: Readonly<Record<string, unknown>>;
        };
      }
    | undefined
  >;
}

export function createExtensionAgentRuntime(
  deps: ExtensionAgentRuntimeDeps,
): ExtensionAgentRuntime {
  const nowMs = deps.nowMs ?? Date.now;
  const answerWaitMs = deps.answerWaitMs ?? DEFAULT_ANSWER_WAIT_MS;
  const pollMs = deps.pollMs ?? ANSWER_POLL_MS;
  const queues = new Map<string, Promise<unknown>>();
  const spawned = new Map<
    string,
    { readonly parentSessionId: string; readonly pluginId: string }
  >();

  const serialize = <T>(
    key: string,
    task: () => Promise<T>,
  ): Promise<T> => {
    const prior = queues.get(key) ?? Promise.resolve();
    const run = prior.then(task, task);
    const tracked = run.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, tracked);
    void tracked.finally(() => {
      if (queues.get(key) === tracked) queues.delete(key);
    });
    return run;
  };

  const listDescendants = async (
    rootSessionId: string,
  ): Promise<
    Array<{
      readonly child: ExtensionAgentSessionRecord;
      readonly parentId: string;
    }>
  > => {
    const result: Array<{
      readonly child: ExtensionAgentSessionRecord;
      readonly parentId: string;
    }> = [];
    const seen = new Set<string>([rootSessionId]);
    let level = [rootSessionId];
    while (level.length > 0 && result.length < MAX_LISTED_AGENTS) {
      const next: string[] = [];
      for (const parentId of level) {
        if (result.length >= MAX_LISTED_AGENTS) break;
        const children = await deps.sessions.listChildren(parentId).catch(() => []);
        for (const child of children) {
          if (seen.has(child.sessionId)) continue;
          seen.add(child.sessionId);
          result.push({ child, parentId });
          next.push(child.sessionId);
          if (result.length >= MAX_LISTED_AGENTS) break;
        }
      }
      level = next;
    }
    return result;
  };

  const activeCount = async (
    sessionId: string,
    pluginId: string,
  ): Promise<number> => {
    const descendants = await listDescendants(sessionId);
    let active = 0;
    for (const { child } of descendants) {
      const origin = purposePluginId(child.purpose);
      if (origin !== pluginId) continue;
      if (child.status === "started") {
        active += 1;
        continue;
      }
      const turn = await Promise.resolve(
        deps.cli.getActiveTurn?.(child.sessionId),
      ).catch(() => undefined);
      if (turn) active += 1;
    }
    return active;
  };

  return {
    async list(input) {
      const descendants = await listDescendants(input.sessionId);
      const pending = await deps.cli
        .listPendingPermissions?.()
        .catch(() => ({ requests: [] }));
      const pendingSessions = new Set(
        (pending?.requests ?? []).map((request) => request.sessionId),
      );
      const out: Record<string, unknown>[] = [];
      for (const { child, parentId } of descendants) {
        const activeTurn = await Promise.resolve(
          deps.cli.getActiveTurn?.(child.sessionId),
        ).catch(() => undefined);
        const waiting = pendingSessions.has(child.sessionId);
        const status =
          child.status === "error"
            ? "failed"
            : child.status === "aborted" || child.status === "interrupted"
              ? "killed"
              : waiting
                ? "waiting"
                : child.status === "started" || activeTurn
                  ? "running"
                  : "idle";
        const spawnedBy =
          purposePluginId(child.purpose) ?? spawned.get(child.sessionId)?.pluginId;
        out.push({
          id: child.sessionId,
          description: child.title ?? "",
          type: child.agentName,
          status,
          ...(parentId === input.sessionId ? {} : { parentId }),
          ...(spawnedBy ? { spawnedBy } : {}),
        });
      }
      return out;
    },

    async spawn(input) {
      const parsed = parseExtensionAgentSpawnSpec(input.spec);
      if (input.signal?.aborted) {
        throw new ExtensionHostError("CANCELLED", "the invocation ended before the spawn");
      }
      const key = JSON.stringify([input.sessionId, input.pluginId]);
      return await serialize(key, async () => {
        if (input.signal?.aborted) {
          throw new ExtensionHostError("CANCELLED", "the invocation ended before the spawn");
        }
        const parent = await deps.sessions.get(input.sessionId);
        if (!parent) {
          throw new ExtensionHostError(
            "AGENT_START_FAILED",
            `Session ${input.sessionId} is not available`,
          );
        }
        const limit = deps.getMaxConcurrentPerSession();
        const active = await activeCount(input.sessionId, input.pluginId);
        if (active >= limit) {
          throw new ExtensionHostError(
            "AGENT_CONCURRENCY_LIMIT",
            `${active} running, limit ${limit}`,
          );
        }
        let resolvedAgentName: string;
        try {
          resolvedAgentName = await deps.resolveAgentName(parsed.agentType);
        } catch {
          throw new ExtensionHostError(
            "AGENT_UNKNOWN_TYPE",
            `Unknown agent: ${parsed.agentType}`,
          );
        }
        const model = parseModelSelection(parsed.model);
        const purpose = `${EXTENSION_AGENT_PURPOSE_PREFIX}${input.pluginId}`;
        let created: Awaited<ReturnType<ExtensionAgentRuntimeDeps["cli"]["createSession"]>>;
        try {
          created = await deps.cli.createSession({
            name: resolvedAgentName,
            workspaceDir: parent.workspaceDir,
            parentSessionId: input.sessionId,
            title: parsed.description,
            visibility: "hidden",
            purpose,
            sessionKind: 2,
            ...(parent.runLocation === undefined
              ? {}
              : { runLocation: parent.runLocation }),
            ...(parent.appMode === undefined ? {} : { appMode: parent.appMode }),
            ...(parent.isDefaultWorkspace === undefined
              ? {}
              : { isDefaultWorkspace: parent.isDefaultWorkspace }),
            ...(model ? { model } : {}),
          });
        } catch (error) {
          throw new ExtensionHostError(
            "AGENT_START_FAILED",
            scrubPrompt(
              error instanceof Error ? error.message : String(error),
              parsed.prompt,
            ),
          );
        }
        const childSessionId =
          created.sessionId ?? created.session?.sessionId ?? undefined;
        if (!childSessionId) {
          throw new ExtensionHostError(
            "AGENT_START_FAILED",
            "the runtime did not create a child session",
          );
        }
        spawned.set(childSessionId, {
          parentSessionId: input.sessionId,
          pluginId: input.pluginId,
        });
        let sent: Awaited<ReturnType<ExtensionAgentRuntimeDeps["cli"]["sendMessage"]>>;
        try {
          sent = await deps.cli.sendMessage({
            id: childSessionId,
            content: parsed.prompt,
            clientIntent: "extension-spawn",
          });
        } catch (error) {
          throw new ExtensionHostError(
            "AGENT_START_FAILED",
            scrubPrompt(
              error instanceof Error ? error.message : String(error),
              parsed.prompt,
            ),
          );
        }
        if (!sent.ok) {
          throw new ExtensionHostError(
            "AGENT_START_FAILED",
            scrubPrompt(
              sent.body?.message ?? sent.body?.key ?? "the task runner did not start the sub-agent",
              parsed.prompt,
            ),
          );
        }
        // The child owns its stream: the spawn receipt returns once the turn
        // was admitted, without waiting for the child to finish.
        void (async () => {
          try {
            for await (const _frame of sent.source) void _frame;
          } catch {
            // The child's own turn terminal event carries its outcome.
          }
        })();
        const child = await deps.sessions.get(childSessionId).catch(() => undefined);
        const receiptModel =
          parsed.model ?? child?.effectiveModel ?? parent.effectiveModel ?? "";
        return { agentId: childSessionId, model: receiptModel };
      });
    },

    async resolveTurn(input) {
      const session = await deps.sessions.get(input.sessionId).catch(() => undefined);
      if (!session?.parentSessionId) return undefined;
      let root = session;
      const seen = new Set<string>([session.sessionId]);
      for (let depth = 0; depth < 8; depth += 1) {
        const parentId = root.parentSessionId;
        if (!parentId || seen.has(parentId)) break;
        const parent = await deps.sessions.get(parentId).catch(() => undefined);
        if (!parent) break;
        seen.add(parentId);
        root = parent;
      }
      const originPlugin =
        purposePluginId(session.purpose) ?? spawned.get(session.sessionId)?.pluginId;
      if (!originPlugin) {
        return { sessionId: root.sessionId, agentId: session.sessionId };
      }
      const fields: Record<string, unknown> = {
        reason:
          input.status === "completed"
            ? "answer"
            : input.status === "aborted"
              ? "aborted"
              : "error",
      };
      const answer = await waitForAnswer(
        deps.cli,
        session.sessionId,
        nowMs() + answerWaitMs,
        pollMs,
      );
      if (answer !== undefined) {
        const truncated = truncateAnswer(answer);
        fields.answer = truncated.text;
        if (truncated.truncated) fields.answerTruncated = true;
      }
      return {
        sessionId: root.sessionId,
        agentId: session.sessionId,
        spawner: { pluginId: originPlugin, fields },
      };
    },
  };
}

function purposePluginId(purpose: string | undefined): string | undefined {
  if (!purpose?.startsWith(EXTENSION_AGENT_PURPOSE_PREFIX)) return undefined;
  const pluginId = purpose.slice(EXTENSION_AGENT_PURPOSE_PREFIX.length);
  return pluginId || undefined;
}

function parseModelSelection(
  model: string | undefined,
): { readonly providerId: string; readonly modelId: string } | undefined {
  if (!model) return undefined;
  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) return undefined;
  return {
    providerId: model.slice(0, slash),
    modelId: model.slice(slash + 1),
  };
}

function scrubPrompt(message: string, prompt: string): string {
  return prompt ? message.split(prompt).join("<prompt>") : message;
}

function truncateAnswer(text: string): { readonly text: string; readonly truncated: boolean } {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= TURN_COMPLETE_ANSWER_MAX_BYTES) {
    return { text, truncated: false };
  }
  let end = TURN_COMPLETE_ANSWER_MAX_BYTES;
  while (end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
  return { text: bytes.subarray(0, end).toString("utf8"), truncated: true };
}

async function waitForAnswer(
  cli: ExtensionAgentRuntimeDeps["cli"],
  sessionId: string,
  deadlineMs: number,
  pollMs: number,
): Promise<string | undefined> {
  for (;;) {
    const answer = await readFinalAnswer(cli, sessionId).catch(() => undefined);
    if (answer !== undefined) return answer;
    if (Date.now() >= deadlineMs) return undefined;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

async function readFinalAnswer(
  cli: ExtensionAgentRuntimeDeps["cli"],
  sessionId: string,
): Promise<string | undefined> {
  const page = await cli.getMessages({ id: sessionId, limit: 80 });
  const messages = page.messages ?? [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    if (message.role === "user") continue;
    if (typeof message.msgContent === "string" && message.msgContent.trim() !== "") {
      return message.msgContent;
    }
  }
  return undefined;
}
