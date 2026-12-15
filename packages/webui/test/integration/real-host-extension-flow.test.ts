// Isolated real-host flow: agent turn -> extension tool init/preview -> WebUI
// extension operation read/press -> rendered band. The model is a local stub
// server that scripts the two tool calls; no account, credential or network
// service outside the temporary data directory is involved.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const MODEL_ID = "stub-model";
const PROVIDER_NAME = "stub";
const PROVIDER_ID = `custom_provider:${PROVIDER_NAME}`;

function isContentReviewRequest(url: string | undefined): boolean {
  return (
    (url ?? "").startsWith("/mavis/api/v1/content") ||
    (url ?? "").startsWith("/mavis/api/v2/content")
  );
}

function modelRequest(body: string): {
  readonly turn: boolean;
  readonly toolMessages: number;
} {
  try {
    const parsed = JSON.parse(body) as {
      readonly tools?: readonly { readonly function?: { readonly name?: string } }[];
      readonly messages?: readonly { readonly role?: string; readonly content?: unknown }[];
    };
    const toolMessages = (parsed.messages ?? []).filter((message) => message.role === "tool").length;
    return {
      turn: (parsed.tools ?? []).some((tool) => tool.function?.name !== "submit_session_title"),
      toolMessages,
    };
  } catch {
    return { turn: false, toolMessages: 0 };
  }
}

interface Stub {
  readonly url: string;
  readonly requests: ReadonlyArray<{ readonly body: string; readonly toolMessages: number }>;
  close(): Promise<void>;
}

async function startStubServer(): Promise<Stub> {
  const requests: { body: string; toolMessages: number }[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      if (isContentReviewRequest(req.url)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
        return;
      }
      const request = modelRequest(body);
      let turnIndex = -1;
      if (request.turn) {
        turnIndex = requests.length;
        requests.push({ body, toolMessages: request.toolMessages });
      }
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
      });
      const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-stub",
          object: "chat.completion.chunk",
          created: 1,
          model: MODEL_ID,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;
      if (!request.turn) {
        res.write(frame({ role: "assistant", content: "Extension sprint board" }, null));
        res.write(frame({}, "stop"));
      } else if (turnIndex === 0) {
        res.write(
          frame(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call-tool-search",
                  type: "function",
                  function: {
                    name: "tool_search",
                    arguments: JSON.stringify({ query: "extension" }),
                  },
                },
              ],
            },
            "tool_calls",
          ),
        );
      } else if (turnIndex === 1) {
        res.write(
          frame(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call-extension-init",
                  type: "function",
                  function: {
                    name: "extension",
                    arguments: JSON.stringify({
                      action: "init",
                      pluginId: "sprint-board",
                      title: "Sprint Board",
                    }),
                  },
                },
              ],
            },
            "tool_calls",
          ),
        );
      } else if (turnIndex === 2) {
        res.write(
          frame(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call-extension-preview",
                  type: "function",
                  function: {
                    name: "extension",
                    arguments: JSON.stringify({
                      action: "preview",
                      pluginId: "sprint-board",
                    }),
                  },
                },
              ],
            },
            "tool_calls",
          ),
        );
      } else {
        res.write(frame({ role: "assistant", content: "The sprint board extension is previewing." }, null));
        res.write(frame({}, "stop"));
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("stub server did not bind a TCP port");
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}

interface Booted {
  close(): Promise<void>;
}

const booted: Booted[] = [];
const stubs: Stub[] = [];
const previousDataDir = process.env.MINIMAX_DATA_DIR;
const previousBuildEnv = process.env.MAVIS_BUILD_ENV;
const previousRegion = process.env.MAVIS_REGION;

afterEach(async () => {
  for (const entry of booted.splice(0)) await entry.close();
  for (const stub of stubs.splice(0)) await stub.close();
  if (previousDataDir === undefined) delete process.env.MINIMAX_DATA_DIR;
  else process.env.MINIMAX_DATA_DIR = previousDataDir;
  if (previousBuildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = previousBuildEnv;
  if (previousRegion === undefined) delete process.env.MAVIS_REGION;
  else process.env.MAVIS_REGION = previousRegion;
});

describe("the real WebUI host, extension flow", () => {
  it(
    "runs an agent turn that init+previews a TSX extension and renders/presses it through the extension operation",
    async () => {
      const stub = await startStubServer();
      stubs.push(stub);
      process.env.MAVIS_BUILD_ENV = "test";
      process.env.MAVIS_REGION = "cn";
      const reviewBaseUrl = stub.url.replace(/\/v1$/u, "");
      const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-extension-"));
      const workspaceDir = join(dataDir, "workspace");
      await mkdir(workspaceDir, { recursive: true });
      await writeFile(
        join(dataDir, "config.yaml"),
        [
          `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
          "permissionMode: bypassPermissions",
          "contentReview:",
          `  testBaseURL: ${reviewBaseUrl}`,
          "custom_provider:",
          `  ${PROVIDER_NAME}:`,
          "    name: Stub",
          "    api: openai-completions",
          "    options:",
          `      baseURL: ${stub.url}`,
          "      apiKey: stub-key",
          "    models:",
          `      ${MODEL_ID}:`,
          `        id: ${MODEL_ID}`,
          "        name: Stub Model",
          "        tool_call: true",
          "        limit:",
          "          context: 100000",
          "          output: 4096",
          "        modalities:",
          "          input: [text]",
          "          output: [text]",
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const { createOperationRegistry } = await import("../../src/server/operation/operations.js");

      const assembled = await createWebuiRuntimeHost({
        dataDir,
        appVersion: "real-host-extension-flow",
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
      booted.push({
        close: async () => {
          await assembled.host.apiHost.close().catch(() => undefined);
          await removeRealHostDataDir(dataDir);
        },
      });
      const port = createHarnessPortFromHost(assembled.host);
      const created = await port.createSession({ name: "main", workspaceDir });
      const sessionId = created.session?.sessionId;
      expect(typeof sessionId).toBe("string");
      const sent = await port.sendMessage({
        id: sessionId as string,
        content: "Create and preview a sprint board extension",
      });
      expect(sent.ok).toBe(true);
      if (sent.ok) for await (const _frame of sent.source) void _frame;

      expect(stub.requests.length).toBeGreaterThanOrEqual(4);
      const lastToolResult = stub.requests[stub.requests.length - 1]!.body;
      expect(lastToolResult).toContain("activated");

      const packageRoot = join(
        dataDir,
        "v2",
        "plugin-dev",
        "extensions",
        String(sessionId),
        "sprint-board",
      );
      await expect(stat(join(packageRoot, "hooks", "register.tsx"))).resolves.toBeTruthy();

      const registry = createOperationRegistry(assembled.harnessPort);
      const call = async (name: string, body: unknown): Promise<unknown> => {
        const entry = registry.get(name);
        if (!entry) throw new Error(`${name} was not registered`);
        return ((await entry.handle({ requestId: `${name}-1` }, body)) as { body?: unknown }).body;
      };
      const view = (await call("extension", { action: "read", sessionId })) as {
        readonly band?: {
          readonly rows: readonly {
            readonly pluginId: string;
            readonly tree: { readonly children?: readonly unknown[] };
          }[];
        } | null;
        readonly diagnostics: readonly unknown[];
      };
      expect(view.band?.rows).toHaveLength(1);
      expect(view.band?.rows[0]!.pluginId).toBe("sprint-board");
      const findButton = (
        node: unknown,
      ): { readonly props: { readonly label: string; readonly onPress: { readonly handle: number } } } | undefined => {
        if (typeof node !== "object" || node === null) return undefined;
        if (Array.isArray(node)) {
          for (const item of node) {
            const found = findButton(item);
            if (found) return found;
          }
          return undefined;
        }
        const record = node as { type?: unknown; props?: unknown; children?: unknown };
        if (record.type === "Button") return record as never;
        return findButton(record.children);
      };
      const button = findButton(view.band!.rows[0]!.tree);
      expect(button?.props.label).toBe("Count 0");
      const pressed = (await call("extension", {
        action: "press",
        sessionId,
        pluginId: "sprint-board",
        handle: button!.props.onPress.handle,
        gesture: "press",
      })) as typeof view;
      expect(findButton(pressed.band!.rows[0]!.tree)?.props.label).toBe("Count 1");

      // A source edit is reloaded at the end of the next real turn through the
      // runtime's terminal turn event, without calling `preview` again.
      const register = join(packageRoot, "hooks", "register.tsx");
      await writeFile(
        register,
        (await readFile(register, "utf8")).replace("Hello extension", "Reloaded extension"),
        "utf8",
      );
      const second = await port.sendMessage({
        id: sessionId as string,
        content: "Finish the turn so the extension reloads",
      });
      expect(second.ok).toBe(true);
      if (second.ok) for await (const _frame of second.source) void _frame;
      let reloaded: typeof view | undefined;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        reloaded = (await call("extension", { action: "read", sessionId })) as typeof view;
        if (JSON.stringify(reloaded).includes("Reloaded extension")) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(JSON.stringify(reloaded)).toContain("Reloaded extension");

      // Deleting the session reclaims the dev package directory and record.
      const removed = await port.deleteSession({ id: sessionId as string });
      expect(removed.success).toBe(true);
      await expect(stat(join(packageRoot, "hooks", "register.tsx"))).rejects.toThrow();
      const afterDelete = (await call("extension", { action: "read", sessionId })) as typeof view;
      expect(afterDelete.band ?? null).toBeNull();
    },
    120_000,
  );

  it(
    "asks the user before previewing an extension in default permission mode and activates after allowOnce",
    async () => {
      const stub = await startStubServer();
      stubs.push(stub);
      process.env.MAVIS_BUILD_ENV = "test";
      process.env.MAVIS_REGION = "cn";
      const reviewBaseUrl = stub.url.replace(/\/v1$/u, "");
      const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-extension-ask-"));
      const workspaceDir = join(dataDir, "workspace");
      await mkdir(workspaceDir, { recursive: true });
      await writeFile(
        join(dataDir, "config.yaml"),
        [
          `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
          "permissionMode: default",
          "contentReview:",
          `  testBaseURL: ${reviewBaseUrl}`,
          "custom_provider:",
          `  ${PROVIDER_NAME}:`,
          "    name: Stub",
          "    api: openai-completions",
          "    options:",
          `      baseURL: ${stub.url}`,
          "      apiKey: stub-key",
          "    models:",
          `      ${MODEL_ID}:`,
          `        id: ${MODEL_ID}`,
          "        name: Stub Model",
          "        tool_call: true",
          "        limit:",
          "          context: 100000",
          "          output: 4096",
          "        modalities:",
          "          input: [text]",
          "          output: [text]",
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const { createOperationRegistry } = await import("../../src/server/operation/operations.js");

      const assembled = await createWebuiRuntimeHost({
        dataDir,
        appVersion: "real-host-extension-ask",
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
      booted.push({
        close: async () => {
          await assembled.host.apiHost.close().catch(() => undefined);
          await removeRealHostDataDir(dataDir);
        },
      });
      const port = createHarnessPortFromHost(assembled.host);
      const created = await port.createSession({ name: "main", workspaceDir });
      const sessionId = created.session?.sessionId as string;
      expect(typeof sessionId).toBe("string");
      const sent = await port.sendMessage({
        id: sessionId,
        content: "Create and preview a sprint board extension",
      });
      expect(sent.ok).toBe(true);
      const asked: Array<{ readonly toolName: string; readonly toolInput?: string }> = [];
      const seen = new Set<string>();
      let finished = false;
      const poller = (async () => {
        while (!finished) {
          const pending = await port.listPendingPermissions().catch(() => ({ requests: [] }));
          for (const request of pending.requests) {
            if (seen.has(request.requestId)) continue;
            seen.add(request.requestId);
            asked.push({
              toolName: request.toolName,
              ...(request.toolInput === undefined ? {} : { toolInput: request.toolInput }),
            });
            await port
              .replyPermission({
                name: request.agentName,
                requestId: request.requestId,
                reply: "allowOnce",
              })
              .catch(() => undefined);
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      })();
      if (sent.ok) for await (const _frame of sent.source) void _frame;
      finished = true;
      await poller;

      expect(
        asked.some(
          (entry) =>
            entry.toolName === "extension" &&
            (entry.toolInput ?? "").includes("preview"),
        ),
      ).toBe(true);
      const registry = createOperationRegistry(assembled.harnessPort);
      const entry = registry.get("extension");
      expect(entry).toBeDefined();
      const view = ((await entry!.handle({ requestId: "extension-ask-1" }, {
        action: "read",
        sessionId,
      })) as { body?: { readonly band?: { readonly rows?: readonly unknown[] } | null } }).body;
      expect(view?.band?.rows?.length ?? 0).toBeGreaterThanOrEqual(1);
    },
    120_000,
  );

  it(
    "leaves the session without an extension when the preview permission is denied",
    async () => {
      const stub = await startStubServer();
      stubs.push(stub);
      process.env.MAVIS_BUILD_ENV = "test";
      process.env.MAVIS_REGION = "cn";
      const reviewBaseUrl = stub.url.replace(/\/v1$/u, "");
      const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-extension-deny-"));
      const workspaceDir = join(dataDir, "workspace");
      await mkdir(workspaceDir, { recursive: true });
      await writeFile(
        join(dataDir, "config.yaml"),
        [
          `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
          "permissionMode: default",
          "contentReview:",
          `  testBaseURL: ${reviewBaseUrl}`,
          "custom_provider:",
          `  ${PROVIDER_NAME}:`,
          "    name: Stub",
          "    api: openai-completions",
          "    options:",
          `      baseURL: ${stub.url}`,
          "      apiKey: stub-key",
          "    models:",
          `      ${MODEL_ID}:`,
          `        id: ${MODEL_ID}`,
          "        name: Stub Model",
          "        tool_call: true",
          "        limit:",
          "          context: 100000",
          "          output: 4096",
          "        modalities:",
          "          input: [text]",
          "          output: [text]",
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const { createOperationRegistry } = await import("../../src/server/operation/operations.js");

      const assembled = await createWebuiRuntimeHost({
        dataDir,
        appVersion: "real-host-extension-deny",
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
      booted.push({
        close: async () => {
          await assembled.host.apiHost.close().catch(() => undefined);
          await removeRealHostDataDir(dataDir);
        },
      });
      const port = createHarnessPortFromHost(assembled.host);
      const created = await port.createSession({ name: "main", workspaceDir });
      const sessionId = created.session?.sessionId as string;
      const sent = await port.sendMessage({
        id: sessionId,
        content: "Create and preview a sprint board extension",
      });
      expect(sent.ok).toBe(true);
      const asked: Array<{ readonly toolName: string; readonly toolInput?: string }> = [];
      const seen = new Set<string>();
      let finished = false;
      const poller = (async () => {
        while (!finished) {
          const pending = await port.listPendingPermissions().catch(() => ({ requests: [] }));
          for (const request of pending.requests) {
            if (seen.has(request.requestId)) continue;
            seen.add(request.requestId);
            asked.push({
              toolName: request.toolName,
              ...(request.toolInput === undefined ? {} : { toolInput: request.toolInput }),
            });
            await port
              .replyPermission({
                name: request.agentName,
                requestId: request.requestId,
                reply: "deny",
              })
              .catch(() => undefined);
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      })();
      if (sent.ok) for await (const _frame of sent.source) void _frame;
      finished = true;
      await poller;

      expect(
        asked.some(
          (entry) =>
            entry.toolName === "extension" &&
            (entry.toolInput ?? "").includes("preview"),
        ),
      ).toBe(true);
      const registry = createOperationRegistry(assembled.harnessPort);
      const entry = registry.get("extension");
      const view = ((await entry!.handle({ requestId: "extension-deny-1" }, {
        action: "read",
        sessionId,
      })) as { body?: { readonly band?: { readonly rows?: readonly unknown[] } | null } }).body;
      expect(view?.band?.rows?.length ?? 0).toBe(0);
    },
    120_000,
  );
});
