/**
 * Shared harness for the OS-process restart acceptance of plan §4.2 item 3.
 *
 * Two SEPARATE test files (hence separate node processes) run over one data
 * directory: the first produces a real compaction through the production host,
 * the second is a fresh process that boots a new host and sends the next
 * request. Everything except the model endpoint is production.
 */
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const MODEL_ID = "stub-model";
export const PROVIDER_NAME = "stub";
export const PROVIDER_ID = `custom_provider:${PROVIDER_NAME}`;
export const SESSION_FILE = ".ptc-restart-session";

export interface ModelStub {
  readonly url: string;
  readonly bodies: string[];
  close(): Promise<void>;
}

export async function startModelStub(
  options: { readonly toolCall?: boolean } = {},
): Promise<ModelStub> {
  const bodies: string[] = [];
  const wantsProgram = options.toolCall !== false;
  let programCalls = 0;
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
      // The long Turn asks for one run_code call, so the next request is an
      // iteration: compaction there replaces the user reminder and the PTC
      // restorer persists its hidden marker. Everything stays local: the
      // program returns a constant.
      const asksForProgram =
        wantsProgram &&
        programCalls < 1 &&
        body.includes("run_code") &&
        !body.includes("submit_session_title");
      if (asksForProgram) {
        programCalls += 1;
        res.write(
          frame(
            {
              role: "assistant",
              tool_calls: [
                {
                  index: 0,
                  id: `call_ptc_probe_${programCalls}`,
                  type: "function",
                  function: {
                    name: "run_code",
                    arguments: JSON.stringify({
                      // Child output, not the program return, is what survives
                      // into history: many capped child results make the
                      // ITERATION footprint exceed the trigger even though the
                      // initial history is small.
                      // The arguments are part of canonical history: a large,
                      // valid program body grows the ITERATION footprint even
                      // though the program itself returns a constant. The
                      // stored-values description carries a unique token, so the
                      // persisted marker that later includes it is the ONLY
                      // source of that token in a model request.
                      code: '// ' + 'x'.repeat(300000) + '\nreturn 1;',
                      description: "compaction probe",
                    }),
                  },
                },
              ],
            },
            null,
          ),
        );
        res.write(frame({}, "tool_calls"));
      } else {
        res.write(frame({ role: "assistant", content: "stub answer" }, null));
        res.write(frame({}, "stop"));
      }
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

export function setRestartEnvironment(dataDir: string): void {
  process.env.MAVIS_REGION = "en";
  process.env.MAVIS_BUILD_ENV = "test";
  process.env.MINIMAX_DATA_DIR = dataDir;
}

/** Writes the isolated config for the current phase; each phase owns its stub. */
export async function writeRestartConfig(
  dataDir: string,
  stub: ModelStub,
  options: { readonly compactionTriggerAt?: number } = {},
): Promise<void> {
  await writeFile(
    join(dataDir, "config.yaml"),
    [
      `defaultModel: ${PROVIDER_ID}/${MODEL_ID}`,
      "permissionMode: bypassPermissions",
      "contentReview:",
      `  testBaseURL: ${stub.url.replace(/\/v1$/u, "")}`,
      "skills:",
      "  external:",
      "    enabled: false",
      // Phase 1 sets a small trigger so the real automatic compactor runs on
      // its long Turn. Phase 2 omits it (the built-in trigger is high enough for
      // its history) AND requests no program, so its Turn makes a single model
      // request: no iteration, hence no compaction in that process at all.
      ...(options.compactionTriggerAt === undefined
        ? []
        : ["contextManagement:", `  compactionTriggerAt: ${options.compactionTriggerAt}`]),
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
      "          context: 100000",
      "          output: 1024",
      "        modalities:",
      "          input: [text]",
      "          output: [text]",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
}

async function walkHistory(directory: string): Promise<string[]> {
  const files: string[] = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const next = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walkHistory(next)));
    else if (entry.isFile() && entry.name === "messages.jsonl") files.push(next);
  }
  return files;
}

/** The persisted hidden marker a real compaction leaves in canonical history. */
export async function findCompactionMarker(
  dataDir: string,
): Promise<{ readonly text: string; readonly file: string } | undefined> {
  for (const file of await walkHistory(join(dataDir, "v2", "sessions"))) {
    const content = await readFile(file, "utf8");
    for (const line of content.split("\n")) {
      if (!line.includes("ptc_compaction_reminder")) continue;
      try {
        const envelope = JSON.parse(line) as { message?: { content?: unknown } };
        const inner = envelope.message?.content;
        const text =
          typeof inner === "string"
            ? inner
            : Array.isArray(inner)
              ? inner.flatMap((part) =>
                  part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string"
                    ? [(part as { text: string }).text]
                    : [],
                ).join("\n")
              : "";
        if (text.trim()) return { text: text.trim(), file };
      } catch {
        // A partial line is not a marker.
      }
    }
  }
  return undefined;
}

export function restartDataDir(): string {
  const configured = process.env.PTC_OS_RESTART_DATA_DIR;
  return configured && configured.trim() ? configured.trim() : "";
}

/** How many hidden marker records canonical history holds. */
export async function countCompactionMarkers(dataDir: string): Promise<number> {
  let count = 0;
  for (const file of await walkHistory(join(dataDir, "v2", "sessions"))) {
    const content = await readFile(file, "utf8");
    count += content
      .split("\n")
      .filter((line) => line.includes("ptc_compaction_reminder") && line.includes("\"message\"")).length;
  }
  return count;
}
