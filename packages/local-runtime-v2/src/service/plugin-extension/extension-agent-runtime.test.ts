import { describe, expect, it } from "vitest";

import {
  createExtensionAgentRuntime,
  EXTENSION_AGENT_PURPOSE_PREFIX,
  type ExtensionAgentRuntimeDeps,
  type ExtensionAgentSessionRecord,
} from "./extension-agent-runtime.js";

function session(
  sessionId: string,
  overrides: Partial<ExtensionAgentSessionRecord> = {},
): ExtensionAgentSessionRecord {
  return {
    sessionId,
    agentName: "worker",
    workspaceDir: "/workspace",
    title: "Task",
    status: "idle",
    createdAtMs: 1,
    updatedAtMs: 1,
    ...overrides,
  };
}

function runtimeFor(options: {
  readonly sessions: readonly ExtensionAgentSessionRecord[];
  readonly activeTurns?: readonly string[];
  readonly pendingSessions?: readonly string[];
  readonly resolveAgentName?: (requested: string) => Promise<string>;
  readonly maxConcurrent?: number;
  readonly createSession?: ExtensionAgentRuntimeDeps["cli"]["createSession"];
  readonly sendMessage?: ExtensionAgentRuntimeDeps["cli"]["sendMessage"];
  readonly getMessages?: ExtensionAgentRuntimeDeps["cli"]["getMessages"];
  readonly answerWaitMs?: number;
}) {
  const byId = new Map(options.sessions.map((entry) => [entry.sessionId, entry]));
  const children = new Map<string, ExtensionAgentSessionRecord[]>();
  for (const entry of options.sessions) {
    if (!entry.parentSessionId) continue;
    const list = children.get(entry.parentSessionId) ?? [];
    list.push(entry);
    children.set(entry.parentSessionId, list);
  }
  const created: Record<string, unknown>[] = [];
  const sent: Record<string, unknown>[] = [];
  const runtime = createExtensionAgentRuntime({
    sessions: {
      get: async (id) => byId.get(id),
      listChildren: async (parentId) => children.get(parentId) ?? [],
    },
    cli: {
      createSession:
        options.createSession ??
        (async (request) => {
          created.push(request);
          return { sessionId: "child-new" };
        }),
      sendMessage:
        options.sendMessage ??
        (async (request) => {
          sent.push(request);
          return {
            ok: true as const,
            source: (async function* () {
              yield { type: "noop" };
            })(),
          };
        }),
      listPendingPermissions: async () => ({
        requests: (options.pendingSessions ?? []).map((sessionId) => ({ sessionId })),
      }),
      getActiveTurn: (sessionId) =>
        (options.activeTurns ?? []).includes(sessionId) ? { turnId: "turn" } : undefined,
      getMessages:
        options.getMessages ??
        (async () => ({ messages: [{ role: "assistant", msgContent: "final answer" }] })),
      ...(options.createSession ? {} : {}),
    },
    resolveAgentName:
      options.resolveAgentName ??
      (async (requested) => {
        if (requested === "worker" || requested === "explore") return requested;
        throw new Error("unknown");
      }),
    getMaxConcurrentPerSession: () => options.maxConcurrent ?? 3,
    answerWaitMs: options.answerWaitMs ?? 0,
  });
  return { runtime, created, sent };
}

describe("extension agent runtime", () => {
  it("lists descendants with Desktop statuses and without prompts, results, models or tokens", async () => {
    const { runtime } = runtimeFor({
      sessions: [
        session("parent"),
        session("c1", {
          parentSessionId: "parent",
          purpose: `${EXTENSION_AGENT_PURPOSE_PREFIX}alpha`,
          status: "started",
          title: "First",
        }),
        session("c2", {
          parentSessionId: "parent",
          purpose: `${EXTENSION_AGENT_PURPOSE_PREFIX}alpha`,
          status: "error",
        }),
        session("c3", {
          parentSessionId: "parent",
          purpose: `${EXTENSION_AGENT_PURPOSE_PREFIX}beta`,
          status: "aborted",
        }),
        session("c4", { parentSessionId: "parent", status: "idle" }),
        session("c5", { parentSessionId: "parent", status: "started" }),
        session("c6", {
          parentSessionId: "c1",
          purpose: `${EXTENSION_AGENT_PURPOSE_PREFIX}alpha`,
          status: "idle",
          title: "Nested",
        }),
      ],
      pendingSessions: ["c4"],
    });
    const list = await runtime.list({ sessionId: "parent", pluginId: "alpha" });
    expect(list).toEqual([
      { id: "c1", description: "First", type: "worker", status: "running", spawnedBy: "alpha" },
      {
        id: "c2",
        description: "Task",
        type: "worker",
        status: "failed",
        spawnedBy: "alpha",
      },
      { id: "c3", description: "Task", type: "worker", status: "killed", spawnedBy: "beta" },
      { id: "c4", description: "Task", type: "worker", status: "waiting" },
      { id: "c5", description: "Task", type: "worker", status: "running" },
      {
        id: "c6",
        description: "Nested",
        type: "worker",
        status: "idle",
        parentId: "c1",
        spawnedBy: "alpha",
      },
    ]);
    for (const entry of list) {
      expect(Object.keys(entry).sort()).not.toContain("prompt");
      expect(Object.keys(entry).sort()).not.toContain("result");
      expect(Object.keys(entry).sort()).not.toContain("model");
      expect(Object.keys(entry).sort()).not.toContain("tokens");
    }
  });

  it("spawns a hidden child with the parsed agent, optional model and prompt, scrubbing failures", async () => {
    const { runtime, created, sent } = runtimeFor({
      sessions: [
        session("parent", {
          workspaceDir: "/workspace/root",
          effectiveModel: "prov/parent-model",
          runLocation: { mode: "current" },
          appMode: "default",
        }),
      ],
    });
    expect(
      await runtime.spawn({
        sessionId: "parent",
        pluginId: "alpha",
        activationId: 1,
        spec: {
          prompt: "secret prompt should not leak",
          description: "Greeting task",
          agentType: "explore",
          model: "provider/model-x",
        },
      }),
    ).toEqual({
      agentId: "child-new",
      model: "provider/model-x",
    });
    expect(created[0]).toMatchObject({
      name: "explore",
      workspaceDir: "/workspace/root",
      parentSessionId: "parent",
      title: "Greeting task",
      visibility: "hidden",
      purpose: "plugin-extension:alpha",
      sessionKind: 2,
      runLocation: { mode: "current" },
      appMode: "default",
      model: { providerId: "provider", modelId: "model-x" },
    });
    expect(sent[0]).toMatchObject({
      id: "child-new",
      content: "secret prompt should not leak",
      clientIntent: "extension-spawn",
    });

    const failingCreate = runtimeFor({
      sessions: [session("parent")],
      createSession: async (request) => {
        throw new Error(`boom: ${String(request.title)}`);
      },
    });
    await expect(
      failingCreate.runtime.spawn({
        sessionId: "parent",
        pluginId: "alpha",
        activationId: 2,
        spec: {
          prompt: "secret prompt should not leak",
          description: "secret prompt should not leak",
        },
      }),
    ).rejects.toMatchObject({
      code: "AGENT_START_FAILED",
      message: expect.stringContaining("<prompt>"),
    });

    const failingSend = runtimeFor({
      sessions: [session("parent")],
      sendMessage: async () => ({
        ok: false as const,
        body: { message: "rejected secret prompt should not leak" },
      }),
    });
    await expect(
      failingSend.runtime.spawn({
        sessionId: "parent",
        pluginId: "alpha",
        activationId: 3,
        spec: { prompt: "secret prompt should not leak" },
      }),
    ).rejects.toMatchObject({
      code: "AGENT_START_FAILED",
      message: expect.not.stringContaining("secret prompt should not leak"),
    });
  });

  it("enforces concurrency, unknown agents and cancellation before spawning", async () => {
    const { runtime } = runtimeFor({
      sessions: [
        session("parent"),
        session("existing", {
          parentSessionId: "parent",
          purpose: "plugin-extension:alpha",
          status: "started",
        }),
      ],
      maxConcurrent: 1,
    });
    await expect(
      runtime.spawn({
        sessionId: "parent",
        pluginId: "alpha",
        activationId: 1,
        spec: { prompt: "work" },
      }),
    ).rejects.toMatchObject({ code: "AGENT_CONCURRENCY_LIMIT" });
    const otherPlugin = await runtime.spawn({
      sessionId: "parent",
      pluginId: "beta",
      activationId: 2,
      spec: { prompt: "work" },
      signal: new AbortController().signal,
    });
    expect(otherPlugin.agentId).toBe("child-new");
    const controller = new AbortController();
    controller.abort();
    await expect(
      runtime.spawn({
        sessionId: "parent",
        pluginId: "beta",
        activationId: 3,
        spec: { prompt: "work" },
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    const unknown = runtimeFor({ sessions: [session("parent")] });
    await expect(
      unknown.runtime.spawn({
        sessionId: "parent",
        pluginId: "alpha",
        activationId: 1,
        spec: { prompt: "work", agentType: "missing-agent" },
      }),
    ).rejects.toMatchObject({ code: "AGENT_UNKNOWN_TYPE" });
  });

  it("routes a spawned child's completion to the root session and truncates oversized answers", async () => {
    const oversized = "a".repeat(40_000);
    const { runtime } = runtimeFor({
      sessions: [
        session("root"),
        session("child", {
          parentSessionId: "root",
          purpose: "plugin-extension:alpha",
        }),
        session("ordinary", { parentSessionId: "root" }),
      ],
      getMessages: async ({ id }) => ({
        messages:
          id === "child"
            ? [
                { role: "user", msgContent: "prompt" },
                { role: "assistant", msgContent: oversized },
              ]
            : [],
      }),
    });
    const routed = await runtime.resolveTurn({
      sessionId: "child",
      turnId: "turn-1",
      status: "completed",
    });
    expect(routed?.sessionId).toBe("root");
    expect(routed?.agentId).toBe("child");
    const fields = routed?.spawner?.fields as {
      readonly answer?: string;
      readonly answerTruncated?: boolean;
      readonly reason?: string;
    };
    expect(routed?.spawner?.pluginId).toBe("alpha");
    expect(fields.reason).toBe("answer");
    expect(fields.answerTruncated).toBe(true);
    expect(fields.answer).toHaveLength(32 * 1024);

    expect(
      await runtime.resolveTurn({
        sessionId: "ordinary",
        turnId: "turn-2",
        status: "error",
      }),
    ).toEqual({ sessionId: "root", agentId: "ordinary" });
    expect(
      await runtime.resolveTurn({
        sessionId: "root",
        turnId: "turn-3",
        status: "completed",
      }),
    ).toBeUndefined();
  });

  it("reports the error reason when an aborted or errored child has no answer", async () => {
    const { runtime } = runtimeFor({
      sessions: [
        session("root"),
        session("child", {
          parentSessionId: "root",
          purpose: "plugin-extension:alpha",
        }),
      ],
      getMessages: async () => ({ messages: [] }),
    });
    expect(
      await runtime.resolveTurn({
        sessionId: "child",
        turnId: "turn-1",
        status: "error",
      }),
    ).toEqual({
      sessionId: "root",
      agentId: "child",
      spawner: { pluginId: "alpha", fields: { reason: "error" } },
    });
  });
});
