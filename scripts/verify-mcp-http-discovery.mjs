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
// One loopback HTTP server carries the model stub, the content-review verdicts
// and the slow MCP endpoint, so the process has exactly one allowed origin. The
// script then loads the repository's own network deny (`test/network-deny.mjs`)
// with that origin allowlisted: every other connect or fetch is refused locally
// and appended to an audit file, which is asserted empty at the end. The build
// environment is pinned to test/cn so the runtime's content-review gateway uses
// the loopback stub (`contentReview.testBaseURL`) instead of a cloud endpoint.
// The data directory is a fresh mkdtemp under the system temp dir and is
// removed afterwards. Nothing reads or writes the user's ~/.minimax.
//
// Run from the repository root (tsx carries the workspace's TS resolution):
//
//   TSX_TSCONFIG_PATH=$PWD/tsconfig.standalone.json \
//     node --import tsx/esm scripts/verify-mcp-http-discovery.mjs
//
// Exit code 0 means both scenarios matched; 1 prints which expectation failed.

import { spawnSync } from "node:child_process";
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

const isContentReviewRequest = (url) =>
  url.startsWith("/mavis/api/v1/content") || url.startsWith("/mavis/api/v2/content");

/**
 * One loopback origin for everything this acceptance needs: the slow MCP
 * endpoint, the OpenAI-completions model stub and the content-review verdicts.
 * A single origin is what the repository's network deny can allowlist, so the
 * process cannot reach anything else.
 */
async function startCombinedServer({ handshakeDelayMs }) {
  const modelRequests = [];
  const modelRequestAt = [];
  const httpServer = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname.startsWith("/v1") && request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += chunk;
      modelRequests.push(JSON.parse(body));
      modelRequestAt.push(Date.now());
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
      return;
    }
    if (request.method === "POST" && isContentReviewRequest(url.pathname)) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
      return;
    }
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
    if (method === "initialize" || method === "tools/list") await wait(handshakeDelayMs);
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
    throw new Error("the acceptance server did not bind a TCP port");
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    origin,
    mcpUrl: `${origin}/mcp`,
    modelUrl: `${origin}/v1`,
    modelRequests,
    modelRequestAt,
    close: () => new Promise((resolve) => httpServer.close(resolve)),
  };
}

async function runScenario({ name, server, timeoutMs, expectMcpTool }) {
  const requestStart = server.modelRequests.length;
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
        `  testBaseURL: ${server.origin}`,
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
        `      baseURL: ${server.modelUrl}`,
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
            "slow-http": { url: server.mcpUrl, ...(timeoutMs ? { timeout: timeoutMs } : {}) },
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

    const firstRequestAt = server.modelRequestAt[requestStart] ?? Date.now();
    const scenarioRequests = server.modelRequests.slice(requestStart);
    const toolNames = [
      ...new Set(
        scenarioRequests
          .flatMap((request) => (request.tools ?? []).map((tool) => tool.function?.name))
          .filter(Boolean),
      ),
    ];
    const mcpTools = toolNames.filter((toolName) => toolName.startsWith("mcp__slow-http__"));
    const result = {
      scenario: name,
      mcpHandshakeDelayMs: HANDSHAKE_DELAY_MS,
      configuredTimeoutMs: timeoutMs ?? null,
      modelRequests: scenarioRequests.length,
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
    await rm(dataDir, { recursive: true, force: true });
  }
}

// Pin the runtime scope before anything imports the runtime: in a test build
// the content-review gateway uses `contentReview.testBaseURL` (our loopback
// stub); cn keeps the rest of the runtime's defaults.
process.env.MAVIS_BUILD_ENV = "test";
process.env.MAVIS_REGION = "cn";
// Background network checks (the models.dev catalog refresh at startup) are the
// repository's documented offline opt-out; the network deny below is the hard
// guarantee if anything else still tries.
process.env.MCODE_OFFLINE = "1";

const server = await startCombinedServer({ handshakeDelayMs: HANDSHAKE_DELAY_MS });
const auditDir = await mkdtemp(join(tmpdir(), "mcp-http-discovery-audit-"));
const auditPath = join(auditDir, "network.log");
process.env.MCODE_TEST_ALLOWED_ORIGIN = server.origin;
process.env.MCODE_TEST_NETWORK_AUDIT = auditPath;
// The repository's own network deny: every connect or fetch outside the one
// allowed loopback origin is refused locally and recorded in the audit file.
await import("../test/network-deny.mjs");

let failed = false;
try {
  for (const scenario of [
    { name: "default-budget", timeoutMs: undefined, expectMcpTool: true },
    { name: "short-explicit-timeout", timeoutMs: SHORT_TIMEOUT_MS, expectMcpTool: false },
  ]) {
    const passed = await runScenario({ server, ...scenario });
    failed = failed || !passed;
  }
  const { readFileSync } = await import("node:fs");
  let attempts = "";
  try {
    attempts = readFileSync(auditPath, "utf8").trim();
  } catch {
    attempts = "";
  }
  if (attempts) {
    failed = true;
    console.error(`NETWORK DENY FAIL: ${attempts.split("\n").length} attempt(s) outside ${server.origin}`);
    console.error(attempts);
  } else {
    console.log(`NETWORK DENY PASS: no connect or fetch outside ${server.origin}`);
  }
  // Negative control: with the same deny loaded, a child that reaches for a
  // real external URL must be refused and recorded. Without this, an empty
  // acceptance audit would also pass when the deny never installed.
  const controlAudit = join(auditDir, "network-control.log");
  const control = spawnSync(
    process.execPath,
    [
      "-e",
      'try {' +
        ' fetch("https://agent.minimax.cn/mavis/api/v1/content", { method: "POST" })' +
        '.then(() => console.log("reached"), (error) => console.log("blocked:" + error.message));' +
        ' } catch (error) { console.log("blocked:" + error.message); }',
    ],
    {
      env: {
        ...process.env,
        NODE_OPTIONS: `--import=${new URL("../test/network-deny.mjs", import.meta.url).href}`,
        MCODE_TEST_ALLOWED_ORIGIN: server.origin,
        MCODE_TEST_NETWORK_AUDIT: controlAudit,
      },
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  const controlBlocked =
    /blocked:/u.test(control.stdout ?? "") ||
    // The deny throws inside fetch itself; an uncaught throw with a recorded
    // attempt is the same refusal.
    ((control.status ?? 0) !== 0 && (control.stderr ?? "").includes("Unexpected network access"));
  const controlRecorded = (() => {
    try {
      return readFileSync(controlAudit, "utf8").trim().length > 0;
    } catch {
      return false;
    }
  })();
  if (controlBlocked && controlRecorded) {
    console.log("NETWORK DENY CONTROL PASS: an external fetch was refused and recorded");
  } else {
    failed = true;
    console.error(
      `NETWORK DENY CONTROL FAIL: blocked=${controlBlocked} recorded=${controlRecorded} ` +
        `stdout=${JSON.stringify(control.stdout)} stderr=${JSON.stringify(control.stderr)}`,
    );
  }
} finally {
  await server.close();
  await rm(auditDir, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
else console.log("MCP HTTP discovery acceptance PASS");
