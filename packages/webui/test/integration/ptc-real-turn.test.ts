/**
 * A real WebUI turn in PTC mode, through the production host and the real
 * tool-catalog assembly. The only fake is the external model service.
 *
 * The gate exists because `toolCallMode` reaching the Session is not the same
 * claim as the model actually being offered `run_code`: the catalog is built by
 * the turn assembly from the Session mode, and a regression there would leave
 * every unit test green while the product stayed native-looking.
 */
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { removeRealHostDataDir } from "./remove-real-host-data-dir.js";

const MODEL_ID = "stub-model";
const PROVIDER_NAME = "stub";
const PROVIDER_ID = `custom_provider:${PROVIDER_NAME}`;

interface Stub {
  readonly url: string;
  readonly bodies: string[];
  close(): Promise<void>;
}

async function startModelStub(): Promise<Stub> {
  const bodies: string[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    req.on("end", () => {
      if ((req.url ?? "").startsWith("/mavis/api/v1/content") || (req.url ?? "").startsWith("/mavis/api/v2/content")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"pass":true,"safe":true,"action":1,"errorCode":0}');
        return;
      }
      bodies.push(body);
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: "chatcmpl-stub",
          object: "chat.completion.chunk",
          created: 1,
          model: MODEL_ID,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;
      res.write(frame({ role: "assistant", content: "stub answer" }, null));
      res.write(frame({}, "stop"));
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("stub did not bind");
  return {
    url: `http://127.0.0.1:${address.port}/v1`,
    bodies,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

function toolNames(body: string): string[] {
  try {
    const parsed = JSON.parse(body) as { tools?: Array<{ function?: { name?: string } }> };
    return (parsed.tools ?? []).flatMap((tool) => (tool.function?.name ? [tool.function.name] : []));
  } catch {
    return [];
  }
}

const cleanup: Array<() => Promise<void> | void> = [];
const previous = {
  region: process.env.MAVIS_REGION,
  buildEnv: process.env.MAVIS_BUILD_ENV,
  dataDir: process.env.MINIMAX_DATA_DIR,
};
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  if (previous.region === undefined) delete process.env.MAVIS_REGION;
  else process.env.MAVIS_REGION = previous.region;
  if (previous.buildEnv === undefined) delete process.env.MAVIS_BUILD_ENV;
  else process.env.MAVIS_BUILD_ENV = previous.buildEnv;
  if (previous.dataDir === undefined) delete process.env.MINIMAX_DATA_DIR;
  else process.env.MINIMAX_DATA_DIR = previous.dataDir;
});

async function turnTools(ptc: boolean | undefined): Promise<{ readonly mode?: string; readonly tools: string[]; readonly sent: boolean }> {
  const stub = await startModelStub();
  cleanup.push(() => stub.close());
  process.env.MAVIS_REGION = "en";
  process.env.MAVIS_BUILD_ENV = "test";
  const dataDir = await mkdtemp(join(tmpdir(), "webui-ptc-turn-"));
  cleanup.push(() => removeRealHostDataDir(dataDir));
  const workspaceDir = join(dataDir, "workspace");
  const reviewBase = stub.url.replace(/\/v1$/u, "");
  await writeFile(
    join(dataDir, "config.yaml"),
    [
      `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
      "permissionMode: bypassPermissions",
      "contentReview:",
      `  testBaseURL: ${reviewBase}`,
      "skills:",
      "  external:",
      "    enabled: false",
      "beta:",
      "  mcodeTools: false",
      ...(ptc === undefined ? [] : ["  ptc: false"]),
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
  const assembled = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-real-turn" });
  cleanup.push(async () => {
    await assembled.host.apiHost.close().catch(() => undefined);
  });
  const port = createHarnessPortFromHost(assembled.host);
  const created = await port.createSession({ name: "main", workspaceDir });
  const sessionId = created.session?.sessionId as string;
  const session = await port.getSession({ id: sessionId });
  const sent = await port.sendMessage({ id: sessionId, content: "run a program" });
  if (sent.ok) for await (const _frame of sent.source) void _frame;
  const turnRequests = stub.bodies.filter((body) => !body.includes("submit_session_title"));
  return {
    ...(session.session?.toolCallMode ? { mode: session.session.toolCallMode } : {}),
    tools: turnRequests.flatMap((body) => toolNames(body)),
    sent: sent.ok,
  };
}

describe("a real PTC turn", () => {
  it("offers run_code to the model, and omits it when beta.ptc is false", async () => {
    const pct = await turnTools(undefined);
    expect(pct.sent).toBe(true);
    expect(pct.mode).toBe("ptc");
    expect([...new Set(pct.tools)]).toContain("run_code");

    const native = await turnTools(false);
    expect(native.sent).toBe(true);
    expect(native.mode).toBe("native");
    expect([...new Set(native.tools)]).not.toContain("run_code");
    expect([...new Set(native.tools)]).toContain("web_search");
  }, 240_000);
});
