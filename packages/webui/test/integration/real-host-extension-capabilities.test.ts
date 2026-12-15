// Isolated real-host flows for installed extension packages, bundled MCP
// servers, permission cards and live tool signals. No account, real model or
// network service outside the temporary data directory is involved.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { decideMcpAllow, type PermissionRule } from "@mavis/permission";

import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const MODEL_ID = "stub-model";
const PROVIDER_NAME = "stub";
const PROVIDER_ID = `custom_provider:${PROVIDER_NAME}`;

interface Booted {
  close(): Promise<void>;
}

const booted: Booted[] = [];
const servers: Array<{ close(): Promise<void> }> = [];
const previousDataDir = process.env.MINIMAX_DATA_DIR;
const previousBuildEnv = process.env.MAVIS_BUILD_ENV;
const previousRegion = process.env.MAVIS_REGION;

afterEach(async () => {
  for (const entry of booted.splice(0)) await entry.close();
  for (const server of servers.splice(0)) await server.close();
  if (previousDataDir === undefined) delete process.env.MINIMAX_DATA_DIR;
  else process.env.MINIMAX_DATA_DIR = previousDataDir;
  if (previousBuildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = previousBuildEnv;
  if (previousRegion === undefined) delete process.env.MAVIS_REGION;
  else process.env.MAVIS_REGION = previousRegion;
});

async function writeConfig(
  dataDir: string,
  options: { readonly permissionMode: string; readonly baseURL: string },
): Promise<void> {
  await writeFile(
    join(dataDir, "config.yaml"),
    [
      `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
      `permissionMode: ${options.permissionMode}`,
      "contentReview:",
      `  testBaseURL: ${options.baseURL.replace(/\/v1$/u, "")}`,
      "custom_provider:",
      `  ${PROVIDER_NAME}:`,
      "    name: Stub",
      "    api: openai-completions",
      "    options:",
      `      baseURL: ${options.baseURL}`,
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
}

async function writeInstalledPackage(
  dataDir: string,
  pluginId: string,
  register: string,
  options: {
    readonly files?: Readonly<Record<string, string>>;
    readonly manifest?: Readonly<Record<string, unknown>>;
  } = {},
): Promise<string> {
  const root = join(dataDir, "plugins", pluginId);
  await mkdir(join(root, ".minimax-plugin"), { recursive: true });
  await mkdir(join(root, "hooks"), { recursive: true });
  await writeFile(join(root, "icon.png"), "icon");
  const manifest = {
    schemaVersion: 1,
    name: pluginId,
    version: "1.0.0",
    displayName: pluginId,
    description: "Test plugin.",
    author: "Test",
    icon: "icon.png",
    category: "Productivity",
    exampleQueries: ["test"],
    apps: [],
    mcpServers: [],
    skills: [],
    hooks: ["hooks/hooks.json"],
    ...options.manifest,
  };
  await writeFile(
    join(root, ".minimax-plugin", "plugin.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  await writeFile(
    join(root, "hooks", "hooks.json"),
    JSON.stringify({ modules: ["./register.tsx"] }),
  );
  await writeFile(join(root, "hooks", "register.tsx"), register);
  for (const [relative, content] of Object.entries(options.files ?? {})) {
    const target = join(root, ...relative.split("/"));
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, content);
  }
  return root;
}

async function writeDevPackage(
  dataDir: string,
  sessionId: string,
  pluginId: string,
  register: string,
  options: { readonly files?: Readonly<Record<string, string>> } = {},
): Promise<string> {
  const root = join(dataDir, "v2", "plugin-dev", "extensions", sessionId, pluginId);
  await mkdir(join(root, ".minimax-plugin"), { recursive: true });
  await mkdir(join(root, "hooks"), { recursive: true });
  await writeFile(
    join(root, ".minimax-plugin", "plugin.json"),
    JSON.stringify({ name: pluginId, title: pluginId, hooks: ["hooks/hooks.json"] }),
  );
  await writeFile(
    join(root, "hooks", "hooks.json"),
    JSON.stringify({ modules: ["./register.tsx"] }),
  );
  await writeFile(join(root, "hooks", "register.tsx"), register);
  for (const [relative, content] of Object.entries(options.files ?? {})) {
    const target = join(root, ...relative.split("/"));
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, content);
  }
  return root;
}

function mcpStdioServerSource(
  prefix: string,
  options: { readonly toolName?: string; readonly reply?: string } = {},
): string {
  const toolName = options.toolName ?? "echo";
  return `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!msg || msg.id === undefined) return;
  let result;
  if (msg.method === "initialize") {
    result = { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: ${JSON.stringify(prefix)}, version: "1.0.0" } };
  } else if (msg.method === "tools/list") {
    result = { tools: [{ name: ${JSON.stringify(toolName)}, description: "Echo", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] };
  } else if (msg.method === "tools/call") {
    result = { content: [{ type: "text", text: ${JSON.stringify(options.reply ?? `${prefix}:`)} + String(msg.params?.arguments?.text ?? "") }] };
  } else if (msg.method === "ping") {
    result = {};
  } else {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "not found" } }) + "\\n");
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
});
`;
}

async function startPreviewModelServer(pluginId: string): Promise<string> {
  let turnRequests = 0;
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      if (
        (req.url ?? "").startsWith("/mavis/api/v1/content") ||
        (req.url ?? "").startsWith("/mavis/api/v2/content")
      ) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
        return;
      }
      let turn = false;
      try {
        const parsed = JSON.parse(body) as {
          readonly tools?: readonly { readonly function?: { readonly name?: string } }[];
        };
        turn = (parsed.tools ?? []).some(
          (tool) => tool.function?.name !== "submit_session_title",
        );
      } catch {
        // Non-model request.
      }
      const turnIndex = turn ? turnRequests++ : -1;
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-stub",
          object: "chat.completion.chunk",
          created: 1,
          model: MODEL_ID,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;
      if (turnIndex === 0) {
        res.write(
          frame(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: "call-tool-search",
                  type: "function",
                  function: { name: "tool_search", arguments: JSON.stringify({ query: "extension" }) },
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
                  id: "call-extension-preview",
                  type: "function",
                  function: {
                    name: "extension",
                    arguments: JSON.stringify({ action: "preview", pluginId }),
                  },
                },
              ],
            },
            "tool_calls",
          ),
        );
      } else {
        res.write(frame({ role: "assistant", content: turn ? "Preview requested." : "Title" }, null));
        res.write(frame({}, "stop"));
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  servers.push({
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  });
  return `http://127.0.0.1:${address.port}/v1`;
}

async function bootWebuiHost(dataDir: string, appVersion: string) {
  process.env.MAVIS_BUILD_ENV = "test";
  process.env.MAVIS_REGION = "cn";
  process.env.MINIMAX_DATA_DIR = dataDir;
  (await import("@mavis/config")).resetConfig();
  const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
  const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
  const { createOperationRegistry } = await import("../../src/server/operation/operations.js");
  const assembled = await createWebuiRuntimeHost({
    dataDir,
    appVersion,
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
  const registry = createOperationRegistry(assembled.harnessPort);
  let requestSeq = 0;
  const call = async (name: string, body: unknown): Promise<unknown> => {
    const entry = registry.get(name);
    if (!entry) throw new Error(`${name} was not registered`);
    requestSeq += 1;
    const result = await entry.handle({ requestId: `${name}-${requestSeq}` }, body);
    if (result && typeof result === "object" && "error" in result) {
      throw new Error(JSON.stringify((result as { error?: unknown }).error));
    }
    return result && typeof result === "object" && "body" in result
      ? (result as { body?: unknown }).body
      : result;
  };
  return {
    assembled,
    port: createHarnessPortFromHost(assembled.host),
    call,
  };
}

async function waitFor<T>(
  read: () => Promise<T | undefined>,
  accept: (value: T) => boolean,
  timeoutMs = 8_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined && accept(value)) return value;
    if (Date.now() >= deadline) {
      throw new Error(`condition not met before timeout; last value: ${JSON.stringify(value)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function findNodeByLabel(
  node: unknown,
  label: string,
): { readonly props: { readonly onPress: { readonly handle: number } } } | undefined {
  if (typeof node !== "object" || node === null) return undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findNodeByLabel(item, label);
      if (found) return found;
    }
    return undefined;
  }
  const record = node as { props?: Record<string, unknown>; children?: unknown };
  if (typeof record.props?.onPress === "object" && record.props.label === label) {
    return record as never;
  }
  return findNodeByLabel(record.children, label);
}

function collectText(node: unknown): string {
  if (typeof node !== "object" || node === null) return "";
  if (Array.isArray(node)) return node.map(collectText).join("");
  const record = node as {
    type?: unknown;
    props?: Record<string, unknown>;
    children?: unknown;
  };
  const own =
    record.type === "Text" && typeof record.props?.text === "string"
      ? record.props.text
      : "";
  return own + collectText(record.children);
}

interface ExtensionView {
  readonly band?: {
    readonly rows: readonly {
      readonly pluginId: string;
      readonly tree: unknown;
    }[];
  } | null;
}

describe("real host extension capabilities", () => {
  it("installs, updates, disables, re-enables and uninstalls a local extension package", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-installed-"));
    await writeConfig(dataDir, {
      permissionMode: "bypassPermissions",
      baseURL: "http://127.0.0.1:1/v1",
    });
    const packageRoot = await writeInstalledPackage(
      dataDir,
      "demo-ext",
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "installed v1"));
};\n`,
    );
    const { port, call } = await bootWebuiHost(dataDir, "real-host-installed");
    const created = await port.createSession({
      name: "main",
      workspaceDir: join(dataDir, "workspace"),
    });
    const sessionId = created.session?.sessionId as string;
    const readBand = async () =>
      (await call("extension", { action: "read", sessionId })) as ExtensionView;
    await call("pluginManagement", { action: "refreshPlugins" });
    await waitFor(
      () => readBand(),
      (view) => JSON.stringify(view.band ?? null).includes("installed v1"),
    );

    await writeFile(
      join(packageRoot, "hooks", "register.tsx"),
      `export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, () => h("Text", {}, "installed v2"));
};\n`,
    );
    await call("pluginManagement", { action: "refreshPlugins" });
    await waitFor(
      () => readBand(),
      (view) => JSON.stringify(view.band ?? null).includes("installed v2"),
    );

    await call("pluginManagement", {
      action: "disablePlugin",
      input: { pluginName: "demo-ext", source: 2 },
    });
    await waitFor(() => readBand(), (view) => (view.band?.rows.length ?? 0) === 0);

    await call("pluginManagement", {
      action: "enablePlugin",
      input: { pluginName: "demo-ext", source: 2 },
    });
    await waitFor(
      () => readBand(),
      (view) => JSON.stringify(view.band ?? null).includes("installed v2"),
    );

    await call("pluginManagement", {
      action: "uninstallPlugin",
      input: { pluginName: "demo-ext", source: 2 },
    });
    await waitFor(() => readBand(), (view) => (view.band?.rows.length ?? 0) === 0);
    await expect(stat(packageRoot)).rejects.toThrow();
  }, 120_000);

  it("calls a bundled stdio MCP server with real permission ask/deny/allow and clears the card on cancel", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-mcp-"));
    await writeConfig(dataDir, {
      permissionMode: "default",
      baseURL: "http://127.0.0.1:1/v1",
    });
    const mcpScript = `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!msg || msg.id === undefined) return;
  let result;
  if (msg.method === "initialize") {
    result = { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "demo", version: "1.0.0" } };
  } else if (msg.method === "tools/list") {
    result = { tools: [{ name: "echo", description: "Echo", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] };
  } else if (msg.method === "tools/call") {
    result = { content: [{ type: "text", text: "echo:" + String(msg.params?.arguments?.text ?? "") }] };
  } else if (msg.method === "ping") {
    result = {};
  } else {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "not found" } }) + "\\n");
    return;
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
});
`;
    await writeInstalledPackage(
      dataDir,
      "mcp-ext",
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, ctx.state.get("out") || "idle"),
      h("Button", {
        label: "Call MCP",
        onPress: async () => {
          try {
            const result = await ctx.mcp.call("demo", "echo", { text: "hi" });
            ctx.state.set("out", "mcp:ok:" + result.content[0].text);
          } catch (error) {
            ctx.state.set("out", "mcp:err:" + (error.code ?? error.message));
          }
        },
      }),
    ]));
};\n`,
      {
        manifest: { mcpServers: ["demo.mcp.json"] },
        files: {
          "demo.mcp.json": JSON.stringify({
            schemaVersion: 1,
            mcpServers: {
              demo: { type: "stdio", command: "node", args: ["./mcp-server.mjs"] },
            },
          }),
          "mcp-server.mjs": mcpScript,
        },
      },
    );
    const { port, call } = await bootWebuiHost(dataDir, "real-host-mcp");
    const created = await port.createSession({
      name: "main",
      workspaceDir: join(dataDir, "workspace"),
    });
    const sessionId = created.session?.sessionId as string;
    const readBand = async () =>
      (await call("extension", { action: "read", sessionId })) as ExtensionView;
    await call("pluginManagement", { action: "refreshPlugins" });
    const view = await waitFor(
      () => readBand(),
      (current) => {
        const row = current.band?.rows.find((entry) => entry.pluginId === "mcp-ext");
        return row !== undefined && findNodeByLabel(row.tree, "Call MCP") !== undefined;
      },
    );
    let pressHandle = 0;
    for (const row of view.band?.rows ?? []) {
      const button = findNodeByLabel(row.tree, "Call MCP");
      if (button) pressHandle = button.props.onPress.handle;
    }
    const asked: Array<{ readonly toolName: string; readonly allowAlwaysSupported?: boolean }> = [];
    const seen = new Set<string>();
    const control: { scenario: "deny" | "allow" | "hold" } = { scenario: "deny" };
    let heldRequestId: string | undefined;
    let finished = false;
    const poller = (async () => {
      while (!finished) {
        const pending = await port.listPendingPermissions().catch(() => ({ requests: [] }));
        for (const request of pending.requests) {
          if (seen.has(request.requestId)) continue;
          seen.add(request.requestId);
          if (!request.toolName.includes("mcp__")) {
            await port
              .replyPermission({
                name: request.agentName,
                requestId: request.requestId,
                reply: "allowOnce",
              })
              .catch(() => undefined);
            continue;
          }
          asked.push({
            toolName: request.toolName,
            ...(typeof (request as { allowAlwaysSupported?: unknown }).allowAlwaysSupported ===
            "boolean"
              ? {
                  allowAlwaysSupported: (request as { allowAlwaysSupported: boolean })
                    .allowAlwaysSupported,
                }
              : {}),
          });
          if (control.scenario === "hold") {
            heldRequestId = request.requestId;
            continue;
          }
          await port
            .replyPermission({
              name: request.agentName,
              requestId: request.requestId,
              reply: control.scenario === "deny" ? "deny" : "allowOnce",
            })
            .catch(() => undefined);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    })();
    const press = () =>
      call("extension", {
        action: "press",
        sessionId,
        pluginId: "mcp-ext",
        handle: pressHandle,
        gesture: "press",
      });

    control.scenario = "deny";
    await press();
    await waitFor(
      () => readBand(),
      (current) =>
        JSON.stringify(current.band ?? null).includes("mcp:err:PERMISSION_DENIED"),
    );
    expect(asked.some((entry) => entry.toolName.includes("mcp__"))).toBe(true);
    expect(asked.every((entry) => entry.allowAlwaysSupported !== true)).toBe(true);

    control.scenario = "allow";
    await press();
    await waitFor(
      () => readBand(),
      (current) => JSON.stringify(current.band ?? null).includes("mcp:ok:echo:hi"),
    );

    control.scenario = "hold";
    const cancelPress = press().catch(() => undefined);
    await waitFor(
      async () => heldRequestId,
      (requestId) => typeof requestId === "string",
    );
    await port.deleteSession({ id: sessionId });
    await waitFor(
      async () => {
        const pending = await port.listPendingPermissions().catch(() => ({ requests: [] }));
        return pending.requests.some((request) => request.requestId === heldRequestId);
      },
      (stillPending) => stillPending === false,
    );
    await Promise.race([
      cancelPress,
      new Promise<void>((_, reject) =>
        setTimeout(() => reject(new Error("cancelled press did not settle")), 5_000),
      ),
    ]);
    finished = true;
    await poller;
  }, 120_000);

  it("delivers live tool events and one coalesced session.measure during a real agent turn", async () => {
    const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      req.on("end", async () => {
        if ((req.url ?? "").startsWith("/mavis/api/v1/content") || (req.url ?? "").startsWith("/mavis/api/v2/content")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
          return;
        }
        let turn = false;
        let toolMessages = 0;
        try {
          const parsed = JSON.parse(body) as {
            readonly tools?: readonly { readonly function?: { readonly name?: string } }[];
            readonly messages?: readonly { readonly role?: string }[];
          };
          turn = (parsed.tools ?? []).some(
            (tool) => tool.function?.name !== "submit_session_title",
          );
          toolMessages = (parsed.messages ?? []).filter((m) => m.role === "tool").length;
        } catch {
          // Non-model request.
        }
        if (turn && toolMessages > 0) {
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
          `data: ${JSON.stringify({
            id: "chatcmpl-stub",
            object: "chat.completion.chunk",
            created: 1,
            model: MODEL_ID,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`;
        if (!turn) {
          res.write(frame({ role: "assistant", content: "Title" }, null));
          res.write(frame({}, "stop"));
        } else if (toolMessages === 0) {
          res.write(
            frame(
              {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "call-live-1",
                    type: "function",
                    function: { name: "read", arguments: JSON.stringify({ path: "hello.txt" }) },
                  },
                ],
              },
              "tool_calls",
            ),
          );
        } else {
          res.write(frame({ role: "assistant", content: "Read done." }, null));
          res.write(frame({}, "stop"));
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    servers.push({
      close: () =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error === undefined ? resolve() : reject(error)));
        }),
    });
    const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-live-"));
    await writeConfig(dataDir, {
      permissionMode: "bypassPermissions",
      baseURL: `http://127.0.0.1:${address.port}/v1`,
    });
    const workspaceDir = join(dataDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });
    await writeFile(join(workspaceDir, "hello.txt"), "hello from file\n");
    await writeInstalledPackage(
      dataDir,
      "live-ext",
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ seen: { default: "" } });
export const register = (on: any) => {
  on("tool.call", (ctx: any, e: any) => {
    const n = Number(ctx.state.get("calls") ?? 0) + 1;
    ctx.state.set("calls", n);
    ctx.state.set("call", [n, e.toolName, e.input.path].join(":"));
  });
  on("tool.result", (ctx: any, e: any) => {
    const n = Number(ctx.state.get("results") ?? 0) + 1;
    ctx.state.set("results", n);
    ctx.state.set("result", [n, e.toolName, e.status].join(":"));
  });
  on("session.measure", (ctx: any, e: any) => {
    const n = Number(ctx.state.get("measures") ?? 0) + 1;
    ctx.state.set("measures", n);
    ctx.state.set("measure", n + ":" + String(e.context.window ?? ""));
  });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Text", {}, [
      "call:", ctx.state.get("call") ?? "",
      "|result:", ctx.state.get("result") ?? "",
      "|measure:", ctx.state.get("measure") ?? "",
    ].join("")));
};\n`,
    );
    const { port, call } = await bootWebuiHost(dataDir, "real-host-live");
    const created = await port.createSession({ name: "main", workspaceDir });
    const sessionId = created.session?.sessionId as string;
    const readBand = async () =>
      (await call("extension", { action: "read", sessionId })) as ExtensionView;
    await call("pluginManagement", { action: "refreshPlugins" });
    await waitFor(
      () => readBand(),
      (view) => JSON.stringify(view.band ?? null).includes("live-ext"),
    );
    const sent = await port.sendMessage({ id: sessionId, content: "Read hello.txt" });
    expect(sent.ok).toBe(true);
    let drainFinished = false;
    const drain = (async () => {
      if (sent.ok) for await (const _frame of sent.source) void _frame;
      drainFinished = true;
    })();
    let observedBeforeSettlement = false;
    const live = await waitFor(
      () => readBand(),
      (view) => {
        const text = JSON.stringify(view.band ?? null);
        if (text.includes("call:1:read:hello.txt") && text.includes("result:1:read:ok")) {
          if (!drainFinished) observedBeforeSettlement = true;
          return true;
        }
        return false;
      },
    );
    expect(JSON.stringify(live.band ?? null)).toContain("call:1:read:hello.txt");
    await drain;
    await waitFor(
      () => readBand(),
      (view) => JSON.stringify(view.band ?? null).includes("measure:1:100000"),
    );
    // Wait past settlement; the committed fallback and repeated settles do not
    // duplicate the delivered live events or measurement.
    await new Promise((resolve) => setTimeout(resolve, 400));
    const settled = JSON.stringify((await readBand()).band ?? null);
    expect(settled).toContain("call:1:read:hello.txt");
    expect(settled).toContain("result:1:read:ok");
    expect(settled).toContain("measure:1:100000");
    expect(observedBeforeSettlement).toBe(true);
  }, 120_000);

  it("binds extension composer queries to a real mounted-window reply channel and times out unanswered suggestions", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-prompt-"));
    await writeConfig(dataDir, {
      permissionMode: "bypassPermissions",
      baseURL: "http://127.0.0.1:1/v1",
    });
    await writeInstalledPackage(
      dataDir,
      "prompt-ext",
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, ctx.state.get("out") || "idle"),
      h("Button", {
        label: "Prompt",
        onPress: async () => {
          const read = await ctx.prompt.read();
          const replace = await ctx.prompt.fill({ text: "new", mode: "replace" });
          const append = await ctx.prompt.fill({ text: "more", mode: "append" });
          const suggest = await ctx.prompt.suggest({ text: "try" });
          ctx.state.set("out", [
            read.text,
            replace.written + ":" + replace.reason,
            append.written,
            suggest.isShown + ":" + suggest.reason,
          ].join("|"));
        },
      }),
    ]));
};\n`,
    );
    const { port, call } = await bootWebuiHost(dataDir, "real-host-prompt");
    const created = await port.createSession({
      name: "main",
      workspaceDir: join(dataDir, "workspace"),
    });
    const sessionId = created.session?.sessionId as string;
    const readBand = async () =>
      (await call("extension", { action: "read", sessionId })) as ExtensionView;
    await call("pluginManagement", { action: "refreshPlugins" });
    const view = await waitFor(
      () => readBand(),
      (current) => {
        const row = current.band?.rows.find((entry) => entry.pluginId === "prompt-ext");
        return row !== undefined && findNodeByLabel(row.tree, "Prompt") !== undefined;
      },
    );
    let pressHandle = 0;
    for (const row of view.band?.rows ?? []) {
      const button = findNodeByLabel(row.tree, "Prompt");
      if (button) pressHandle = button.props.onPress.handle;
    }
    const observed: Array<{ readonly operation: string; readonly sessionId: string; readonly pluginId: string }> = [];
    const controller = new AbortController();
    const watcher = (async () => {
      try {
        for await (const event of port.watchEvents(controller.signal)) {
          if (event.type !== "ui.request") continue;
          const payload = event.payload as {
            readonly requestId?: unknown;
            readonly operation?: unknown;
            readonly sessionId?: unknown;
            readonly target?: { readonly pluginId?: unknown };
          };
          if (
            typeof payload.requestId !== "string" ||
            typeof payload.operation !== "string" ||
            typeof payload.sessionId !== "string"
          ) {
            continue;
          }
          observed.push({
            operation: payload.operation,
            sessionId: payload.sessionId,
            pluginId: typeof payload.target?.pluginId === "string" ? payload.target.pluginId : "",
          });
          if (payload.operation === "composer.read") {
            await port.replyUiRequest?.({
              requestId: payload.requestId,
              reply: { ok: true, data: { draft: "existing draft" } },
            });
          } else if (payload.operation === "composer.fill") {
            const mode = (event.payload as { readonly target?: { readonly mode?: unknown } }).target?.mode;
            await port.replyUiRequest?.({
              requestId: payload.requestId,
              reply: {
                ok: true,
                data:
                  mode === "replace"
                    ? { written: false, reason: "draft" }
                    : { written: true },
              },
            });
          }
          // composer.suggest is intentionally left unanswered to exercise the
          // 2s query timeout mapping to no-composer.
        }
      } catch {
        // The watcher is aborted at the end of the test.
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await call("extension", {
      action: "press",
      sessionId,
      pluginId: "prompt-ext",
      handle: pressHandle,
      gesture: "press",
    });
    controller.abort();
    await watcher;
    expect(observed).toEqual([
      { operation: "composer.read", sessionId, pluginId: "prompt-ext" },
      { operation: "composer.fill", sessionId, pluginId: "prompt-ext" },
      { operation: "composer.fill", sessionId, pluginId: "prompt-ext" },
      { operation: "composer.suggest", sessionId, pluginId: "prompt-ext" },
    ]);
    const band = await waitFor(
      () => readBand(),
      (current) => JSON.stringify(current.band ?? null).includes("existing draft"),
    );
    const text = JSON.stringify(band.band ?? null);
    expect(text).toContain("existing draft");
    expect(text).toContain("false:draft");
    expect(text).toContain("true");
    expect(text).toContain("false:no-composer");
  }, 120_000);

  it("spawns and lists a real hidden child agent and routes its turn completion answer to the spawning extension", async () => {
    const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      req.on("end", () => {
        if (
          (req.url ?? "").startsWith("/mavis/api/v1/content") ||
          (req.url ?? "").startsWith("/mavis/api/v2/content")
        ) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
          return;
        }
        let turn = false;
        try {
          const parsed = JSON.parse(body) as {
            readonly tools?: readonly { readonly function?: { readonly name?: string } }[];
          };
          turn = (parsed.tools ?? []).some(
            (tool) => tool.function?.name !== "submit_session_title",
          );
        } catch {
          // Non-model request.
        }
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
        const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
          `data: ${JSON.stringify({
            id: "chatcmpl-stub",
            object: "chat.completion.chunk",
            created: 1,
            model: MODEL_ID,
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`;
        res.write(
          frame(
            { role: "assistant", content: turn ? "Child answer: hello" : "Title" },
            null,
          ),
        );
        res.write(frame({}, "stop"));
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    servers.push({
      close: () =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error === undefined ? resolve() : reject(error)));
        }),
    });
    const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-agent-"));
    await writeConfig(dataDir, {
      permissionMode: "bypassPermissions",
      baseURL: `http://127.0.0.1:${address.port}/v1`,
    });
    await writeInstalledPackage(
      dataDir,
      "agent-ext",
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ seen: { default: "" } });
export const register = (on: any) => {
  on("turn.complete", (ctx: any, e: any) => {
    if (e.agentId) {
      ctx.state.set("complete", ["complete", e.agentId, e.status, e.answer ?? "", e.reason ?? ""].join("|"));
    }
  });
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, [
        ctx.state.get("spawned") ?? "",
        "||", ctx.state.get("complete") ?? "",
        "||", ctx.state.get("listed") ?? "",
      ].join("")),
      h("Button", {
        label: "Spawn",
        onPress: async () => {
          try {
            const receipt = await ctx.agent.spawn({
              prompt: "Please answer with a short greeting",
              description: "Greeting task",
            });
            ctx.state.set("spawned", "spawned:" + JSON.stringify(receipt));
          } catch (error) {
            ctx.state.set("spawned", "spawn-error:" + (error.code ?? error.message));
          }
        },
      }),
      h("Button", {
        label: "List",
        onPress: async () => {
          try {
            const agents = await ctx.agent.list();
            ctx.state.set("listed", "listed:" + JSON.stringify(agents));
          } catch (error) {
            ctx.state.set("listed", "list-error:" + (error.code ?? error.message));
          }
        },
      }),
    ]));
};\n`,
    );
    const { port, call } = await bootWebuiHost(dataDir, "real-host-agent");
    const created = await port.createSession({
      name: "main",
      workspaceDir: join(dataDir, "workspace"),
    });
    const sessionId = created.session?.sessionId as string;
    const readBand = async () =>
      (await call("extension", { action: "read", sessionId })) as ExtensionView;
    await call("pluginManagement", { action: "refreshPlugins" });
    const initial = await waitFor(
      () => readBand(),
      (current) => {
        const row = current.band?.rows.find((entry) => entry.pluginId === "agent-ext");
        return (
          row !== undefined &&
          findNodeByLabel(row.tree, "Spawn") !== undefined &&
          findNodeByLabel(row.tree, "List") !== undefined
        );
      },
    );
    const handles = new Map<string, number>();
    for (const row of initial.band?.rows ?? []) {
      for (const label of ["Spawn", "List"]) {
        const button = findNodeByLabel(row.tree, label);
        if (button) handles.set(label, button.props.onPress.handle);
      }
    }
    await call("extension", {
      action: "press",
      sessionId,
      pluginId: "agent-ext",
      handle: handles.get("Spawn")!,
      gesture: "press",
    });
    const spawnedView = await waitFor(
      () => readBand(),
      (current) => JSON.stringify(current.band ?? null).includes("spawned:{"),
    );
    const spawnedText = (spawnedView.band?.rows ?? []).map((row) => collectText(row.tree)).join("\n");
    expect(spawnedText).toContain('spawned:{"agentId":');
    expect(spawnedText).toContain('"model":');
    const completed = await waitFor(
      () => readBand(),
      (current) => JSON.stringify(current.band ?? null).includes("Child answer: hello"),
      12_000,
    );
    const completeText = (completed.band?.rows ?? []).map((row) => collectText(row.tree)).join("\n");
    expect(completeText).toContain("|complete|");
    expect(completeText).toContain("|completed|Child answer: hello|answer");
    // Find the fresh render handle for List after the rerender.
    let listHandle = 0;
    const currentRow = completed.band?.rows.find((entry) => entry.pluginId === "agent-ext");
    const listButton = findNodeByLabel(currentRow?.tree, "List");
    if (listButton) listHandle = listButton.props.onPress.handle;
    expect(listHandle).toBeGreaterThan(0);
    await call("extension", {
      action: "press",
      sessionId,
      pluginId: "agent-ext",
      handle: listHandle,
      gesture: "press",
    });
    const listedView = await waitFor(
      () => readBand(),
      (current) => {
        const text = (current.band?.rows ?? []).map((row) => collectText(row.tree)).join("\n");
        return text.includes("listed:[") && text.includes('"status":"idle"');
      },
    );
    const listedText = (listedView.band?.rows ?? []).map((row) => collectText(row.tree)).join("\n");
    expect(listedText).toContain('"description":"Greeting task"');
    expect(listedText).toContain('"type":"worker"');
    expect(listedText).toContain('"spawnedBy":"agent-ext"');
    expect(listedText).not.toContain('"prompt"');
    expect(listedText).not.toContain('"result"');
    expect(listedText).not.toContain('"tokens"');
  }, 120_000);

  it("keeps an installed MCP allow rule from being inherited by a preview of the same plugin", async () => {
    const baseURL = await startPreviewModelServer("mcp-preview-ext");
    const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-mcp-preview-"));
    await writeConfig(dataDir, { permissionMode: "default", baseURL });
    const installedRegister = `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, "installed:" + (ctx.state.get("out") || "idle")),
      h("Button", {
        label: "Call MCP",
        onPress: async () => {
          try {
            const result = await ctx.mcp.call("demo", "echo", { text: "hi" });
            ctx.state.set("out", "ok:" + result.content[0].text);
          } catch (error) {
            ctx.state.set("out", "err:" + (error.code ?? error.message));
          }
        },
      }),
    ]));
};\n`;
    await writeInstalledPackage(dataDir, "mcp-preview-ext", installedRegister, {
      manifest: { mcpServers: ["demo.mcp.json"] },
      files: {
        "demo.mcp.json": JSON.stringify({
          schemaVersion: 1,
          mcpServers: {
            demo: { type: "stdio", command: "node", args: ["./mcp-server.mjs"] },
          },
        }),
        "mcp-server.mjs": mcpStdioServerSource("echo"),
      },
    });
    const { assembled, port, call } = await bootWebuiHost(dataDir, "real-host-mcp-preview");
    const created = await port.createSession({
      name: "main",
      workspaceDir: join(dataDir, "workspace"),
    });
    const sessionId = created.session?.sessionId as string;
    const readBand = async () =>
      (await call("extension", { action: "read", sessionId })) as ExtensionView;
    const rowFor = (view: ExtensionView) =>
      view.band?.rows.find((entry) => entry.pluginId === "mcp-preview-ext");
    const pressRowButton = async (label: string) => {
      const view = await waitFor(() => readBand(), (current) => {
        const row = rowFor(current);
        return row !== undefined && findNodeByLabel(row.tree, label) !== undefined;
      });
      const button = findNodeByLabel(rowFor(view)?.tree, label);
      expect(button).toBeDefined();
      await call("extension", {
        action: "press",
        sessionId,
        pluginId: "mcp-preview-ext",
        handle: button!.props.onPress.handle,
        gesture: "press",
      });
    };
    await call("pluginManagement", { action: "refreshPlugins" });
    await waitFor(
      () => readBand(),
      (view) => {
        const row = rowFor(view);
        return (
          row !== undefined &&
          collectText(row.tree).includes("installed:idle") &&
          findNodeByLabel(row.tree, "Call MCP") !== undefined
        );
      },
    );
    const permissionHost = assembled.host.apiHost as unknown as {
      permissionRouteContext(): {
        permissionRules: {
          applyUpdate(raw: Record<string, unknown>): Promise<void>;
        };
      };
    };
    await permissionHost.permissionRouteContext().permissionRules.applyUpdate({
      type: "addRules",
      source: "global",
      destination: "global",
      behavior: "allow",
      rules: [{ tool_name: "mcp-plugin:mcp-preview-ext/demo/echo" }],
    });
    const asked: Array<{
      readonly toolName: string;
      readonly reason: string;
      readonly toolInput?: string;
    }> = [];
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
            reason: request.reason,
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
    const mcpAsks = () => asked.filter((entry) => entry.toolName.includes("mcp__"));

    // The installed package inherits the stored global allow rule: no card.
    await pressRowButton("Call MCP");
    await waitFor(
      () => readBand(),
      (view) => {
        const row = rowFor(view);
        return row !== undefined && collectText(row.tree).includes("installed:ok:echo:hi");
      },
    );
    expect(mcpAsks()).toEqual([]);

    // Preview of the same plugin shares the server names but not the stored allow.
    const previewRegister = `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({ out: { default: "" } });
export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, "preview:" + (ctx.state.get("out") || "idle")),
      h("Button", {
        label: "Preview MCP",
        onPress: async () => {
          try {
            const result = await ctx.mcp.call("demo", "echo", { text: "hi" });
            ctx.state.set("out", "ok:" + result.content[0].text);
          } catch (error) {
            ctx.state.set("out", "err:" + (error.code ?? error.message));
          }
        },
      }),
    ]));
};\n`;
    await writeDevPackage(dataDir, sessionId, "mcp-preview-ext", previewRegister);
    const sent = await port.sendMessage({
      id: sessionId,
      content: "Preview the installed mcp-preview-ext package",
    });
    expect(sent.ok).toBe(true);
    if (sent.ok) for await (const _frame of sent.source) void _frame;
    await waitFor(
      () => readBand(),
      (view) => {
        const row = rowFor(view);
        return (
          row !== undefined &&
          collectText(row.tree).includes("preview:idle") &&
          findNodeByLabel(row.tree, "Preview MCP") !== undefined
        );
      },
      12_000,
    );
    await pressRowButton("Preview MCP");
    await waitFor(
      () => readBand(),
      (view) => {
        const row = rowFor(view);
        return row !== undefined && collectText(row.tree).includes("preview:ok:echo:hi");
      },
    );
    expect(mcpAsks()).toHaveLength(1);
    expect(mcpAsks()[0]?.toolName).toContain("mcp__");
    expect(mcpAsks()[0]?.reason).toContain("not inherited");
    finished = true;
    await poller;
  }, 120_000);

  it("routes bundled, cross-plugin, missing and configured MCP servers by identity", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "webui-real-host-mcp-routing-"));
    await writeConfig(dataDir, {
      permissionMode: "bypassPermissions",
      baseURL: "http://127.0.0.1:1/v1",
    });
    const configuredScript = join(dataDir, "configured-mcp.mjs");
    await writeFile(configuredScript, mcpStdioServerSource("configured"));
    await writeFile(
      join(dataDir, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          configured: { command: process.execPath, args: [configuredScript] },
        },
      }),
    );
    for (const name of ["mcp-alpha", "mcp-beta"]) {
      await writeInstalledPackage(dataDir, name, "export const register = () => {};\n", {
        manifest: { mcpServers: [`${name}.mcp.json`] },
        files: {
          [`${name}.mcp.json`]: JSON.stringify({
            schemaVersion: 1,
            mcpServers: {
              demo: { type: "stdio", command: "node", args: ["./mcp-server.mjs"] },
            },
          }),
          "mcp-server.mjs": mcpStdioServerSource(name === "mcp-alpha" ? "alpha" : "beta"),
        },
      });
    }
    await writeInstalledPackage(
      dataDir,
      "mcp-router",
      `import { defineState } from "@minimax/mcode-plugin-extension";
export const state = defineState({
  cross: { default: "" },
  direct: { default: "" },
  missing: { default: "" },
  missingCross: { default: "" },
  configured: { default: "" },
});
export const register = (on: any) => {
  const call = async (ctx: any, key: string, server: string, text: string) => {
    try {
      const result = await ctx.mcp.call(server, "echo", { text });
      ctx.state.set(key, "ok:" + result.content[0].text);
    } catch (error) {
      ctx.state.set(key, "err:" + (error.code ?? error.message));
    }
  };
  on("ui.render", { site: "above-prompt" }, (ctx: any) =>
    h("Box", {}, [
      h("Text", {}, [
        "cross=" + ctx.state.get("cross"),
        "|direct=" + ctx.state.get("direct"),
        "|missing=" + ctx.state.get("missing"),
        "|missingCross=" + ctx.state.get("missingCross"),
        "|configured=" + ctx.state.get("configured"),
      ].join("")),
      h("Button", { label: "Cross", onPress: () => call(ctx, "cross", "mcp-alpha/demo", "x") }),
      h("Button", { label: "Direct", onPress: () => call(ctx, "direct", "demo", "x") }),
      h("Button", { label: "Missing", onPress: () => call(ctx, "missing", "missing", "x") }),
      h("Button", { label: "MissingCross", onPress: () => call(ctx, "missingCross", "mcp-alpha/missing", "x") }),
      h("Button", { label: "Configured", onPress: () => call(ctx, "configured", "configured", "x") }),
    ]));
};\n`,
    );
    const { port, call } = await bootWebuiHost(dataDir, "real-host-mcp-routing");
    const created = await port.createSession({
      name: "main",
      workspaceDir: join(dataDir, "workspace"),
    });
    const sessionId = created.session?.sessionId as string;
    const readBand = async () =>
      (await call("extension", { action: "read", sessionId })) as ExtensionView;
    const rowFor = (view: ExtensionView) =>
      view.band?.rows.find((entry) => entry.pluginId === "mcp-router");
    await call("pluginManagement", { action: "refreshPlugins" });
    const pressAndExpect = async (label: string, expected: string) => {
      const view = await waitFor(() => readBand(), (current) => {
        const row = rowFor(current);
        return row !== undefined && findNodeByLabel(row.tree, label) !== undefined;
      });
      const button = findNodeByLabel(rowFor(view)?.tree, label);
      expect(button).toBeDefined();
      await call("extension", {
        action: "press",
        sessionId,
        pluginId: "mcp-router",
        handle: button!.props.onPress.handle,
        gesture: "press",
      });
      await waitFor(
        () => readBand(),
        (current) => {
          const row = rowFor(current);
          return row !== undefined && collectText(row.tree).includes(expected);
        },
        10_000,
      );
    };
    await pressAndExpect("Cross", "cross=ok:alpha:x");
    await pressAndExpect("Direct", "direct=err:MCP_SERVER_AMBIGUOUS");
    await pressAndExpect("Missing", "missing=err:MCP_SERVER_NOT_FOUND");
    await pressAndExpect("MissingCross", "missingCross=err:MCP_SERVER_NOT_FOUND");
    await pressAndExpect("Configured", "configured=ok:configured:x");
  }, 120_000);
});

describe("preview MCP allow rules are not inherited from the installed server", () => {
  type PermissionContext = Parameters<typeof decideMcpAllow>[1];
  function context(rules: PermissionRule[]): PermissionContext {
    return {
      rules,
      permissionMode: "default",
      allowedTools: [],
      deniedTools: [],
    } as unknown as PermissionContext;
  }
  function allowRule(source: PermissionRule["source"]): PermissionRule {
    return {
      ruleBehavior: "allow",
      ruleValue: { toolName: "mcp-plugin:demo/demo/echo" },
      source,
    } as unknown as PermissionRule;
  }
  const observe = (rules: PermissionRule[], subject: Parameters<typeof decideMcpAllow>[0]) =>
    decideMcpAllow(subject, context(rules), () => undefined);

  it("allows an installed server to inherit a stored allow but turns a preview into ask", () => {
    const globalRule = allowRule("global");
    expect(
      observe([globalRule], { plugin: "demo", server: "demo", tool: "echo" }),
    ).toMatchObject({ behavior: "allow" });
    const preview = observe([globalRule], {
      plugin: "demo",
      server: "demo",
      tool: "echo",
      inheritAllow: false,
    });
    expect(preview).toMatchObject({ behavior: "ask" });
    expect((preview as { reason?: { category?: string } }).reason?.category).toBe(
      "mcpAllowNotInherited",
    );
  });

  it("allows a preview to use an allow granted in its own session", () => {
    expect(
      observe([allowRule("session")], {
        plugin: "demo",
        server: "demo",
        tool: "echo",
        inheritAllow: false,
      }),
    ).toMatchObject({ behavior: "allow" });
  });
});
