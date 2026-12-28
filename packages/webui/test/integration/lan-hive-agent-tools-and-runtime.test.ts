// Integration tests verifying:
// 1. [P0] lan-desktop's 6 GUI tools + desktop_list_devices are dynamically
//    registered in real Agent sessions ONLY when LAN Hive is enabled, and an
//    LLM can invoke them (including 423 sensitive redline interception pushing
//    into the Unified Approval Queue).
// 2. [P0] createWebuiLanHiveRuntime injects a real Runtime taskExecutor that
//    runs Think/Shell tasks through the target node's real cliService (both
//    locally and over encrypted two-node loopback RPC) instead of returning a
//    placeholder mock string.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type {
  LanDesktopNativeBackend,
  LanDesktopUiTreeRaw,
} from "../../src/runtime/lan-desktop/win32-bridge.js";
import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const MODEL_ID = "hive-stub-model";
const PROVIDER_NAME = "hive-stub";
const PROVIDER_ID = `custom_provider:${PROVIDER_NAME}`;

interface OpenAiToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

interface StubTurnPlan {
  readonly requests: {
    readonly url: string;
    readonly body: string;
    readonly tools: readonly string[];
    readonly messages: readonly Record<string, unknown>[];
  }[];
  nextReply: (req: {
    readonly tools: readonly string[];
    readonly messages: readonly Record<string, unknown>[];
    readonly rawBody: string;
  }) => { readonly content?: string; readonly toolCalls?: readonly OpenAiToolCall[] };
}

async function startStubModelServer(plan: StubTurnPlan): Promise<{
  readonly url: string;
  readonly close: () => Promise<void>;
}> {
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (chunk: Buffer) => {
      body += chunk.toString("utf8");
    });
    req.on("end", () => {
      if (
        (req.url ?? "").startsWith("/mavis/api/v1/content") ||
        (req.url ?? "").startsWith("/mavis/api/v2/content")
      ) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
        return;
      }
      const parsed = JSON.parse(body) as {
        readonly tools?: readonly { readonly function?: { readonly name?: string } }[];
        readonly messages?: readonly Record<string, unknown>[];
      };
      const toolNames = (parsed.tools ?? [])
        .map((t) => t.function?.name ?? "")
        .filter(Boolean);
      const messages = parsed.messages ?? [];
      plan.requests.push({
        url: req.url ?? "",
        body,
        tools: toolNames,
        messages,
      });

      const reply = plan.nextReply({
        tools: toolNames,
        messages,
        rawBody: body,
      });

      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-hive-stub",
          object: "chat.completion.chunk",
          created: 1,
          model: MODEL_ID,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;

      if (reply.toolCalls && reply.toolCalls.length > 0) {
        res.write(
          frame(
            {
              role: "assistant",
              tool_calls: reply.toolCalls.map((tc, index) => ({
                index,
                id: tc.id,
                type: "function",
                function: {
                  name: tc.name,
                  arguments: JSON.stringify(tc.arguments),
                },
              })),
            },
            null,
          ),
        );
        res.write(frame({}, "tool_calls"));
      } else {
        res.write(frame({ role: "assistant", content: reply.content ?? "ok" }, null));
        res.write(frame({}, "stop"));
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Stub model server failed to bind");
  }
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}

function createMockDesktopBackend(initialTree: LanDesktopUiTreeRaw) {
  let tree = initialTree;
  const typedTexts: string[] = [];
  const backend: LanDesktopNativeBackend = {
    supported: true,
    getScreenSize: async () => ({ width: 1000, height: 1000 }),
    getCursorPos: async () => ({ x: 50, y: 50 }),
    captureJpeg: async () => ({
      width: 1000,
      height: 1000,
      dataBase64: Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64"),
    }),
    sendPointer: async () => undefined,
    sendWheel: async () => undefined,
    sendKey: async () => undefined,
    typeTextViaClipboard: async (text) => {
      typedTexts.push(text);
    },
    getUiTree: async () => tree,
    dispose: async () => undefined,
  };
  return {
    backend,
    typedTexts,
    setTree: (next: LanDesktopUiTreeRaw) => {
      tree = next;
    },
  };
}

async function writeStubConfig(dataDir: string, modelUrl: string): Promise<void> {
  const reviewBaseUrl = modelUrl.replace(/\/v1$/u, "");
  await writeFile(
    join(dataDir, "config.yaml"),
    [
      `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
      "contentReview:",
      `  testBaseURL: ${reviewBaseUrl}`,
      "custom_provider:",
      `  ${PROVIDER_NAME}:`,
      "    name: HiveStub",
      "    api: openai-completions",
      "    options:",
      `      baseURL: ${modelUrl}`,
      "      apiKey: hive-stub-key",
      "    models:",
      `      ${MODEL_ID}:`,
      `        id: ${MODEL_ID}`,
      "        name: Hive Stub Model",
      "        tool_call: true",
      "        limit:",
      "          context: 100000",
      "          output: 4096",
      "        modalities:",
      "          input: [text, image]",
      "          output: [text]",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
}

const cleanups: (() => Promise<void>)[] = [];
const previousDataDir = process.env.MINIMAX_DATA_DIR;
const previousBuildEnv = process.env.MAVIS_BUILD_ENV;

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn().catch(() => undefined);
  }
  if (previousDataDir === undefined) delete process.env.MINIMAX_DATA_DIR;
  else process.env.MINIMAX_DATA_DIR = previousDataDir;
  if (previousBuildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = previousBuildEnv;
});

function readToolContent(msg: Record<string, unknown>): string {
  const c = msg.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    return c
      .map((part) =>
        part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
          ? (part as { text: string }).text
          : JSON.stringify(part),
      )
      .join("\n");
  }
  return "";
}

async function drainTurn(
  port: Awaited<ReturnType<typeof import("../../src/runtime/harness/adapter.js").createHarnessPortFromHost>>,
  sessionId: string,
  content: string,
): Promise<void> {
  const sent = await port.sendMessage({ id: sessionId, content });
  if (!sent.ok) throw new Error(`sendMessage rejected: ${sent.status} ${sent.body.message}`);
  for await (const _frame of sent.source) void _frame;
}

describe("LAN Hive Agent desktop tools and real Runtime taskExecutor", () => {
  it(
    "gates desktop_* tools behind LAN Hive switch, invokes them from real LLM turns, and intercepts sensitive redlines",
    async () => {
      const plan: StubTurnPlan = {
        requests: [],
        nextReply: ({ tools, messages }) => {
          if (tools.length === 0) {
            return { content: "title" };
          }
          let lastUserIdx = -1;
          for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i]?.role === "user") {
              lastUserIdx = i;
              break;
            }
          }
          const lastUser = lastUserIdx >= 0 ? messages[lastUserIdx] : undefined;
          const userText = lastUser ? readToolContent(lastUser) : "";
          const turnToolMsgs =
            lastUserIdx >= 0
              ? messages.slice(lastUserIdx + 1).filter((m) => m.role === "tool")
              : [];
          const lastToolMsg = turnToolMsgs[turnToolMsgs.length - 1];
          const toolText = lastToolMsg ? readToolContent(lastToolMsg) : "";

          if (userText.includes("DISABLED_CHECK")) {
            return { content: "no-desktop-tools" };
          }
          if (userText.includes("ENABLED_FLOW")) {
            if (turnToolMsgs.length === 0) {
              return {
                toolCalls: [{ id: "tc-list", name: "desktop_list_devices", arguments: {} }],
              };
            }
            if (turnToolMsgs.length === 1) {
              return {
                toolCalls: [{ id: "tc-shot", name: "desktop_screenshot", arguments: { quality: 60 } }],
              };
            }
            if (turnToolMsgs.length === 2) {
              return {
                toolCalls: [{ id: "tc-type", name: "desktop_type", arguments: { text: "LLM直接操控成功" } }],
              };
            }
            return { content: `enabled-done:${toolText}` };
          }
          if (userText.includes("REDLINE_FLOW")) {
            if (!lastToolMsg) {
              return {
                toolCalls: [{ id: "tc-pwd", name: "desktop_type", arguments: { text: "my-secret" } }],
              };
            }
            return { content: `redline-seen:${toolText}` };
          }
          return { content: "title" };
        },
      };

      const stub = await startStubModelServer(plan);
      cleanups.push(() => stub.close());

      process.env.MAVIS_BUILD_ENV = "test";
      const dataDir = await mkdtemp(join(tmpdir(), "webui-lan-tools-"));
      const workspaceDir = join(dataDir, "workspace");
      await mkdir(workspaceDir, { recursive: true });
      await writeStubConfig(dataDir, stub.url);
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();

      const mockDesktop = createMockDesktopBackend({
        windowTitle: "Plain Editor",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [],
      });

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const assembled = await createWebuiRuntimeHost({
        dataDir,
        appVersion: "lan-tools-integration",
        lanHive: {
          desktopBackend: mockDesktop.backend,
          mesh: {
            deviceName: "Agent-Local-PC",
            gatewayHost: "127.0.0.1",
            gatewayPort: 0,
            discoveryPort: 0,
            ignoreEnvFlag: true,
          },
        },
        mcodeTools: {
          prepare: async () => ({
            requested: false,
            ready: false,
            category: "disabled" as const,
            ensureCommandPath: () => undefined,
            dispose: async () => undefined,
          }),
        },
      });
      cleanups.push(async () => {
        await assembled.host.apiHost.close();
        await removeRealHostDataDir(dataDir);
      });

      const port = createHarnessPortFromHost(assembled.host);
      const created = await port.createSession({ name: "main", workspaceDir });
      const sessionId = created.session!.sessionId!;

      // 1. Disabled by default: zero desktop_* tools exposed to the model.
      await drainTurn(port, sessionId, "DISABLED_CHECK");
      const disabledReq = plan.requests.find((r) => r.body.includes("DISABLED_CHECK"));
      expect(disabledReq).toBeDefined();
      expect(disabledReq!.tools.filter((t) => t.startsWith("desktop_"))).toEqual([]);

      // 2. Enable LAN Hive dynamically -> all 7 desktop_* tools appear on next Turn.
      await port.lanMeshSetSettings!({ enabled: true });
      await drainTurn(port, sessionId, "ENABLED_FLOW");
      const enabledReq = plan.requests.find(
        (r) => r.body.includes("ENABLED_FLOW") && r.tools.includes("desktop_type"),
      );
      expect(enabledReq).toBeDefined();
      for (const expectedTool of [
        "desktop_list_devices",
        "desktop_screenshot",
        "desktop_ui_tree",
        "desktop_click",
        "desktop_mouse",
        "desktop_type",
        "desktop_hotkey",
      ]) {
        expect(enabledReq!.tools).toContain(expectedTool);
      }
      expect(mockDesktop.typedTexts).toContain("LLM直接操控成功");

      // Verify screenshot & device list tool results actually reached the model.
      const sawDeviceList = plan.requests.some((r) =>
        r.messages.some(
          (m) => m.role === "tool" && readToolContent(m).includes("Agent-Local-PC"),
        ),
      );
      expect(sawDeviceList).toBe(true);
      const sawScreenshot = plan.requests.some((r) =>
        r.messages.some(
          (m) => m.role === "tool" && readToolContent(m).includes('"hasImageData":true'),
        ),
      );
      expect(sawScreenshot).toBe(true);

      // 3. Password control redline intercepts desktop_type and pushes to Unified Approval Queue.
      mockDesktop.setTree({
        windowTitle: "Untitled Editor",
        screenWidth: 1000,
        screenHeight: 1000,
        controls: [
          {
            id: "pwd-1",
            name: "Password",
            controlType: "ControlType.Edit",
            isPassword: true,
            isEnabled: true,
            bounds: { x: 100, y: 100, width: 200, height: 40 },
            center: { x: 200, y: 120 },
          },
        ],
      });
      await drainTurn(port, sessionId, "REDLINE_FLOW");
      const sawRedline = plan.requests.some((r) =>
        r.messages.some(
          (m) =>
            m.role === "tool" &&
            readToolContent(m).includes("SENSITIVE_ACTION_INTERCEPTED"),
        ),
      );
      expect(sawRedline).toBe(true);
      const snap = await port.lanHiveGetSnapshot!();
      expect(snap.approvals.some((a) => a.kind === "gui_sensitive")).toBe(true);
      expect(mockDesktop.typedTexts).not.toContain("my-secret");
    },
    120_000,
  );

  it(
    "dispatches non-GUI Hive tasks to local and remote paired nodes' real Runtime cliService",
    async () => {
      const plan: StubTurnPlan = {
        requests: [],
        nextReply: ({ rawBody }) => {
          if (rawBody.includes("THINK_CACHE_QUESTION")) {
            return { content: "REAL_RUNTIME_REPLY: LRU+TTL 组合方案更稳妥" };
          }
          if (rawBody.includes("REMOTE_SHELL_PROBE")) {
            return { content: "REAL_REMOTE_RUNTIME_REPLY: Node-B 已通过真实 Runtime 执行" };
          }
          return { content: "title" };
        },
      };

      const stub = await startStubModelServer(plan);
      cleanups.push(() => stub.close());

      process.env.MAVIS_BUILD_ENV = "test";
      const dirA = await mkdtemp(join(tmpdir(), "webui-hive-rt-a-"));
      const dirB = await mkdtemp(join(tmpdir(), "webui-hive-rt-b-"));
      await mkdir(join(dirA, "workspace"), { recursive: true });
      await mkdir(join(dirB, "workspace"), { recursive: true });
      await writeStubConfig(dirA, stub.url);
      await writeStubConfig(dirB, stub.url);

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const noopMcodeTools = {
        prepare: async () => ({
          requested: false,
          ready: false,
          category: "disabled" as const,
          ensureCommandPath: () => undefined,
          dispose: async () => undefined,
        }),
      };

      process.env.MINIMAX_DATA_DIR = dirA;
      (await import("@mavis/config")).resetConfig();
      const hostA = await createWebuiRuntimeHost({
        dataDir: dirA,
        appVersion: "hive-rt-a",
        lanHive: {
          desktopBackend: createMockDesktopBackend({
            windowTitle: "NodeA",
            screenWidth: 1000,
            screenHeight: 1000,
            controls: [],
          }).backend,
          mesh: {
            deviceName: "Node-A",
            getAccountId: () => "acct-hive-rt",
            gatewayHost: "127.0.0.1",
            gatewayPort: 0,
            discoveryPort: 0,
            ignoreEnvFlag: true,
          },
        },
        mcodeTools: noopMcodeTools,
      });
      cleanups.push(async () => {
        await hostA.host.apiHost.close();
        await removeRealHostDataDir(dirA);
      });

      process.env.MINIMAX_DATA_DIR = dirB;
      (await import("@mavis/config")).resetConfig();
      const hostB = await createWebuiRuntimeHost({
        dataDir: dirB,
        appVersion: "hive-rt-b",
        lanHive: {
          desktopBackend: createMockDesktopBackend({
            windowTitle: "NodeB",
            screenWidth: 1000,
            screenHeight: 1000,
            controls: [],
          }).backend,
          mesh: {
            deviceName: "Node-B",
            getAccountId: () => "acct-hive-rt",
            gatewayHost: "127.0.0.1",
            gatewayPort: 0,
            discoveryPort: 0,
            ignoreEnvFlag: true,
          },
        },
        mcodeTools: noopMcodeTools,
      });
      cleanups.push(async () => {
        await hostB.host.apiHost.close();
        await removeRealHostDataDir(dirB);
      });

      const portA = createHarnessPortFromHost(hostA.host);
      const portB = createHarnessPortFromHost(hostB.host);
      await portA.lanMeshSetSettings!({ enabled: true });
      await portB.lanMeshSetSettings!({ enabled: true });

      const qrB = await portB.lanMeshGetPairingQr!();
      const pairRes = await portA.lanMeshRequestPair!({ qrPayload: qrB.payload });
      expect(pairRes.ok).toBe(true);

      const idA = hostA.host.lanHive!.mesh.getLocalIdentity().deviceId;
      const idB = hostB.host.lanHive!.mesh.getLocalIdentity().deviceId;

      const room = await portA.lanHiveCreateRoom!({
        name: "真实运行时双机蜂巢",
        mode: "split",
        deviceIds: [idA, idB],
        defaultPermission: "full-access",
      });
      await portA.lanHiveCreateTask!({
        roomId: room.roomId,
        title: "本机思考任务",
        prompt: "THINK_CACHE_QUESTION",
        assigneeDeviceId: idA,
        actionKind: "think",
      });
      await portA.lanHiveCreateTask!({
        roomId: room.roomId,
        title: "远端节点Shell任务",
        prompt: "REMOTE_SHELL_PROBE",
        assigneeDeviceId: idB,
        actionKind: "shell",
      });

      const after = await portA.lanHiveDispatchRoom!({ roomId: room.roomId });
      const localTask = after.tasks.find((t) => t.assigneeDeviceId === idA);
      const remoteTask = after.tasks.find((t) => t.assigneeDeviceId === idB);

      expect(localTask?.status).toBe("done");
      expect(localTask?.output).toBe("REAL_RUNTIME_REPLY: LRU+TTL 组合方案更稳妥");
      expect(localTask?.output).not.toContain("已完成：");

      expect(remoteTask?.status).toBe("done");
      expect(remoteTask?.output).toBe("REAL_REMOTE_RUNTIME_REPLY: Node-B 已通过真实 Runtime 执行");
      expect(remoteTask?.output).not.toContain("已完成：");
    },
    120_000,
  );
});
