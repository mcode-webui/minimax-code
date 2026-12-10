/**
 * §4.2 item 3 across a real host restart: a Turn that compacts once persists
 * the hidden PTC reminder; a NEW host process (a second host instance over the
 * same data directory, so every state load comes from disk) must send the
 * reminder in its next request exactly once.
 *
 * The model service is a stub; everything else — session store, turn assembly,
 * canonical history, compaction hooks — is the production host.
 */
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { appendFile, mkdtemp, readdir, writeFile } from "node:fs/promises";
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

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
        ? [(part as { text: string }).text]
        : [],
    )
    .join("\n");
}

/** Every canonical history file the host wrote for this data directory. */
async function findHistoryFiles(dataDir: string): Promise<string[]> {
  const root = join(dataDir, "v2", "sessions");
  const files: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const next = join(directory, entry.name);
      if (entry.isDirectory()) await walk(next);
      else if (entry.isFile() && entry.name === "messages.jsonl") files.push(next);
    }
  };
  await walk(root);
  return files;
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

describe("PTC reminder across a host restart", () => {
  it(
    "sends the persisted reminder once in the next request after a new host starts",
    async () => {
      const stub = await startModelStub();
      cleanup.push(() => stub.close());
      process.env.MAVIS_REGION = "en";
      process.env.MAVIS_BUILD_ENV = "test";
      const dataDir = await mkdtemp(join(tmpdir(), "webui-ptc-restart-"));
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
          "          context: 4000",
          "          output: 1024",
          "        modalities:",
          "          input: [text]",
          "          output: [text]",
          "",
        ].join("\n"),
        { mode: 0o600 },
      );
      process.env.MINIMAX_DATA_DIR = dataDir;
      (await import("@mavis/config")).resetConfig();
      const configProbe = (await import("@mavis/config")).getConfig();
      console.log("DEBUG-CONFIG", JSON.stringify({ trigger: configProbe.contextManagement?.compactionTriggerAt, betaPtc: configProbe.beta?.ptc }));

      const { createWebuiRuntimeHost } = await import("../../src/runtime/assembly.js");
      const { createHarnessPortFromHost } = await import("../../src/runtime/harness/adapter.js");
      const first = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-restart-a" });
      cleanup.push(async () => {
        await first.host.apiHost.close().catch(() => undefined);
      });
      const firstPort = createHarnessPortFromHost(first.host);
      const created = await firstPort.createSession({ name: "main", workspaceDir });
      const sessionId = created.session?.sessionId as string;
      const firstSent = await firstPort.sendMessage({ id: sessionId, content: "warm the session" });
      if (firstSent.ok) for await (const _frame of firstSent.source) void _frame;
      await first.host.apiHost.close().catch(() => undefined);

      // The persisted marker is what a previous process's compaction leaves
      // behind; marker CREATION is covered by the harness compaction tests, this
      // case is the restart path: a new host must carry it into its next request.
      const markerText =
        "PTC is enabled for this session. These tools are only callable inside run_code.";
      const historyFiles = await findHistoryFiles(dataDir);
      expect(historyFiles).toHaveLength(1);
      const markerRecord = {
        message_id: "msg-ptc-reminder-seed",
        turn_id: "ptc-reminder-seed",
        message: {
          role: "custom",
          customType: "ptc_compaction_reminder",
          content: markerText,
          display: false,
          timestamp: Date.now(),
        },
      };
      await appendFile(historyFiles[0]!, `${JSON.stringify(markerRecord)}\n`);

      // Restart: a NEW host over the same data directory; every store is loaded
      // from disk, and the next request must carry the persisted reminder once.
      const bodiesBefore = stub.bodies.length;
      (await import("@mavis/config")).resetConfig();
      const second = await createWebuiRuntimeHost({ dataDir, appVersion: "ptc-restart-b" });
      cleanup.push(async () => {
        await second.host.apiHost.close().catch(() => undefined);
      });
      const secondPort = createHarnessPortFromHost(second.host);
      const again = await secondPort.sendMessage({ id: sessionId, content: "and again" });
      expect(again.ok).toBe(true);
      if (again.ok) for await (const _frame of again.source) void _frame;

      const secondTurnBodies = stub.bodies.slice(bodiesBefore).filter((body) => !body.includes("submit_session_title"));
      expect(secondTurnBodies.length).toBeGreaterThan(0);
      const occurrences = secondTurnBodies.reduce(
        (count, body) => count + body.split(markerText).length - 1,
        0,
      );
      expect(occurrences).toBe(1);
    },
    240_000,
  );
});
