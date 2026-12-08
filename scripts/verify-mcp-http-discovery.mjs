// Real-entry acceptance for the turn tool-discovery budget over MCP HTTP.
//
// The budget this checks is the one a Turn gives a server while it connects:
// `resolveTurnDiscoveryTimeoutMs` in the local runtime. Both transports default
// to the Desktop's 30 seconds, the environment can override the default, and a
// server's own configured `timeout` still wins (it is the smaller of the two).
//
// This script boots the production WebUI runtime composition in an isolated data
// directory, registers a local HTTP MCP server that deliberately holds its
// `initialize` and `tools/list` responses for a couple of seconds, drives one
// real Turn through the runtime's own harness port, and reads the tool table in
// the model request the Turn actually sent. Two scenarios run:
//
//   * default budget      — the slow but legal handshake still yields the MCP
//                           tool, and the model request cannot have arrived
//                           before the handshake did.
//   * short explicit timeout — the same server with `"timeout": 800` is cut off
//                           at 800 ms, the tool is absent, and the model request
//                           arrives before the handshake would have finished.
//
// The external model service is a local stub; every MCP connection is real.
// The data directory is a fresh mkdtemp under the system temp dir and is
// removed afterwards. Nothing reads or writes the user's ~/.minimax.
//
// Run from the repository root (tsx carries the workspace's TS resolution):
//
//   TSX_TSCONFIG_PATH=$PWD/tsconfig.standalone.json \
//     node --import tsx/esm scripts/verify-mcp-http-discovery.mjs
//
// Exit code 0 means both scenarios matched; 1 prints which expectation failed.

import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const MODEL_ID = "stub-model";
const PROVIDER_ID = "custom_provider:stub";
const HANDSHAKE_DELAY_MS = Number(process.env.MCP_HANDSHAKE_DELAY_MS ?? 2_800);
const SHORT_TIMEOUT_MS = Number(process.env.MCP_SHORT_TIMEOUT_MS ?? 800);
const ROOT = new URL("../", import.meta.url).pathname;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A legal MCP Streamable-HTTP server that answers slowly on purpose. */
async function startSlowMcpServer(delayMs) {
  const httpServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/mcp") {
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { "content-type": "text/plain" });
      response.end("no session channel");
      return;
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      response.writeHead(400, { "content-type": "text/plain" });
      response.end("bad json");
      return;
    }
    const method = Array.isArray(body) ? body[0]?.method : body?.method;
    if (method === "initialize" || method === "tools/list") await wait(delayMs);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = new McpServer({ name: "slow-http", version: "1.0.0" });
    server.registerTool(
      "slow_probe",
      { description: "Answers only after a deliberately slow handshake.", inputSchema: {} },
      async () => ({ content: [{ type: "text", text: "slow probe answered" }] }),
    );
    await server.connect(transport);
    response.on("close", () => {
      void server.close();
    });
    await transport.handleRequest(request, response, body);
  });
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const address = httpServer.address();
  if (address === null || typeof address === "string")
    throw new Error("the slow MCP server did not bind a TCP port");
  return { url: `http://127.0.0.1:${address.port}/mcp`, close: () => new Promise((resolve) => httpServer.close(resolve)) };
}

function isContentReviewRequest(url) {
  return (url ?? "").startsWith("/mavis/api/v1/content") || (url ?? "").startsWith("/mavis/api/v2/content");
}

/** An OpenAI-completions endpoint that records the request and answers one turn. */
async function startModelStub() {
  const requests = [];
  const requestAt = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      if (isContentReviewRequest(request.url)) {
        response.writeHead(200, { "content-type": "application/json" });
        response.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
        return;
      }
      requests.push(JSON.parse(body));
      requestAt.push(Date.now());
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const frame = (delta, finishReason) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-stub",
          object: "chat.completion.chunk",
          created: 1,
          model: MODEL_ID,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;
      response.write(frame({ role: "assistant", content: "stub answer" }, null));
      response.write(frame({}, "stop"));
      response.write("data: [DONE]\n\n");
      response.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("the model stub did not bind a TCP port");
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    requests,
    requestAt,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function runScenario({ name, slowMcp, timeoutMs, expectMcpTool }) {
  const stub = await startModelStub();
  const reviewBaseUrl = stub.url.replace(/\/v1$/u, "");
  const dataDir = await mkdtemp(join(tmpdir(), "mcp-http-discovery-"));
  let assembled;
  try {
    const workspaceDir = join(dataDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });
    await writeFile(
      join(dataDir, "config.yaml"),
      [
        `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
        "permissionMode: bypassPermissions",
        "contentReview:",
        `  testBaseURL: ${reviewBaseUrl}`,
        "skills:",
        "  external:",
        "    enabled: false",
        "beta:",
        "  mcodeTools: true",
        "custom_provider:",
        "  stub:",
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
    await writeFile(
      join(dataDir, "mcp.json"),
      `${JSON.stringify(
        {
          mcpServers: {
            "slow-http": { url: slowMcp.url, ...(timeoutMs ? { timeout: timeoutMs } : {}) },
          },
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );

    process.env.MINIMAX_DATA_DIR = dataDir;
    const { resetConfig } = await import("@mavis/config");
    await resetConfig();
    const { createWebuiRuntimeHost } = await import(`${ROOT}packages/webui/src/runtime/assembly.js`);
    const { createHarnessPortFromHost } = await import(`${ROOT}packages/webui/src/runtime/harness/adapter.js`);
    assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "verify-mcp-http-discovery" });

    const port = createHarnessPortFromHost(assembled.host);
    const created = await port.createSession({ name: "main", workspaceDir });
    const sessionId = created.session?.sessionId;
    if (!sessionId) throw new Error("the host did not create a session");
    const startedAt = Date.now();
    const sent = await port.sendMessage({ id: sessionId, content: "which tools do you have?" });
    if (!sent.ok) throw new Error(`sendMessage was refused: ${JSON.stringify(sent)}`);
    for await (const _frame of sent.source) void _frame;

    const firstRequestAt = stub.requestAt[0] ?? Date.now();
    const toolNames = [
      ...new Set(
        stub.requests
          .flatMap((request) => (request.tools ?? []).map((tool) => tool.function?.name))
          .filter(Boolean),
      ),
    ];
    const mcpTools = toolNames.filter((toolName) => toolName.startsWith("mcp__slow-http__"));
    const result = {
      scenario: name,
      mcpHandshakeDelayMs: HANDSHAKE_DELAY_MS,
      configuredTimeoutMs: timeoutMs ?? null,
      modelRequests: stub.requests.length,
      sendToModelRequestMs: firstRequestAt - startedAt,
      mcpTools,
      toolCount: toolNames.length,
    };
    const problems = [];
    if (expectMcpTool && mcpTools.length === 0) problems.push("the MCP tool is missing from the model request");
    if (expectMcpTool && result.sendToModelRequestMs < HANDSHAKE_DELAY_MS)
      problems.push("the model request arrived before the slow handshake could have finished");
    if (!expectMcpTool && mcpTools.length > 0) problems.push("the MCP tool survived a shorter explicit timeout");
    if (!expectMcpTool && result.sendToModelRequestMs >= HANDSHAKE_DELAY_MS)
      problems.push("the short explicit timeout did not cut the handshake short");
    console.log(`SCENARIO ${name} ${problems.length === 0 ? "PASS" : "FAIL"} ${JSON.stringify(result)}`);
    if (problems.length) for (const problem of problems) console.error(`  - ${problem}`);
    return problems.length === 0;
  } finally {
    await assembled?.host.apiHost.close().catch(() => undefined);
    await stub.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

const slowMcp = await startSlowMcpServer(HANDSHAKE_DELAY_MS);
try {
  const results = [];
  results.push(
    await runScenario({ name: "default-budget", slowMcp, timeoutMs: undefined, expectMcpTool: true }),
  );
  results.push(
    await runScenario({
      name: "short-explicit-timeout",
      slowMcp,
      timeoutMs: SHORT_TIMEOUT_MS,
      expectMcpTool: false,
    }),
  );
  if (results.every(Boolean)) console.log("MCP HTTP discovery acceptance PASS");
  else process.exitCode = 1;
} finally {
  await slowMcp.close();
}
