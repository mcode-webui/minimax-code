import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDiskLogTransport } from "../packages/shared/src/logging/disk-transport.js";
import { createStructuredLogger, wrapTraceContextLogger } from "../packages/shared/src/logging/structured-logger.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function scratch() {
  const directory = await mkdtemp(path.join(tmpdir(), "structured-logger-"));
  directories.push(directory);
  return directory;
}

describe("structured logger dependency compatibility", () => {
  it.each([
    ["POSIX", "/repo/node_modules/pino/lib/proto.js", "/repo/test/caller.ts", "/repo/node_modules/@vitest/runner/src/run.ts"],
    ["Windows", String.raw`D:\repo\node_modules\pino\lib\proto.js`, String.raw`D:\repo\test\caller.ts`, String.raw`D:\repo\node_modules\@vitest\runner\src\run.ts`],
    ["file URL", "file:///repo/node_modules/pino/lib/proto.js", "file:///repo/test/caller.ts", "file:///repo/node_modules/@vitest/runner/src/run.ts"],
  ])("identifies the caller beyond dependency frames in %s stacks", async (_platform, pinoPath, callerPath, runnerPath) => {
    let terminal = "";
    const destination = new Writable({
      write(chunk, _encoding, callback) { terminal += chunk.toString(); callback(); },
    });
    const logger = createStructuredLogger({ destination, colorize: false, level: "info" });
    const prepareStackTrace = Error.prepareStackTrace;
    try {
      Error.prepareStackTrace = () => [
        "Error",
        `    at Pino.write (${pinoPath}:230:35)`,
        `    at caller (${callerPath}:42:10)`,
        `    at runner (${runnerPath}:51:10)`,
        "    at node:internal/process/task_queues:105:5",
      ].join("\n");
      logger.info("Synthetic caller");
    } finally {
      Error.prepareStackTrace = prepareStackTrace;
    }
    await vi.waitFor(() => expect(terminal).toContain("[caller.ts:42] Synthetic caller"));
    expect(terminal).not.toContain("[proto.js:");
    expect(terminal).not.toContain("[run.ts:");
  });

  it.each([false, true])("preserves Chinese, source, trace and error fields with colorize=%s", async (colorize) => {
    const directory = await scratch();
    const errors: unknown[] = [];
    const disk = createDiskLogTransport({ dir: directory, onError: (error) => errors.push(error) });
    let terminal = "";
    const destination = new Writable({
      write(chunk, _encoding, callback) { terminal += chunk.toString(); callback(); },
    });
    const logger = wrapTraceContextLogger(createStructuredLogger({ destination, disk, colorize, level: "info" }));
    try {
      logger.info({ ctx: { traceId: "trace-测试" }, count: 2 }, "中文日志");
      logger.error({ ctx: { traceId: "trace-error" }, err: new Error("Synthetic failure") }, "中文错误");
      await vi.waitFor(() => expect(terminal).toContain("Synthetic failure"));
      await disk.flush();
      const persisted = await readFile(disk.getCurrentFilePath()!, "utf8");
      for (const text of ["中文日志", "中文错误", "[trace-测试]", "[trace-error]", '"count":2', "Synthetic failure"]) {
        expect(terminal).toContain(text);
        expect(persisted).toContain(text);
      }
      expect(terminal).toMatch(/\[structured-logger\.test\.ts:\d+\]/u);
      expect(persisted).toMatch(/\[structured-logger\.test\.ts:\d+\]/u);
      expect(terminal.includes("\u001b[")).toBe(colorize);
      expect(persisted).not.toContain("\u001b[");
      expect(errors).toEqual([]);
    } finally {
      await disk.close();
    }
  });

  it("preserves the final stdout and disk lines during graceful process exit", async () => {
    const directory = await scratch();
    const loggerUrl = new URL("../packages/shared/src/logging/structured-logger.ts", import.meta.url).href;
    const diskUrl = new URL("../packages/shared/src/logging/disk-transport.ts", import.meta.url).href;
    const program = `
      import { createStructuredLogger } from ${JSON.stringify(loggerUrl)};
      import { createDiskLogTransport } from ${JSON.stringify(diskUrl)};
      const disk = createDiskLogTransport({ dir: process.argv[1] });
      const logger = createStructuredLogger({ disk, colorize: false, level: 'info' });
      for (let index = 0; index < 32; index++) logger.info({ traceId: 'exit-' + index }, '退出日志-' + index);
      await new Promise((resolve, reject) => logger.flush((error) => error ? reject(error) : resolve()));
      await disk.close();
      console.log('disk-file:' + disk.getCurrentFilePath());
    `;
    const { stdout, stderr } = await promisify(execFile)(process.execPath,
      ["--import", "tsx", "--input-type=module", "-e", program, directory],
      { timeout: 10_000, encoding: "utf8" },
    );
    expect(stderr).not.toContain("Error");
    const filename = stdout.match(/^disk-file:(.+)$/m)?.[1];
    expect(filename).toBeTruthy();
    const persisted = await readFile(filename!, "utf8");
    for (let index = 0; index < 32; index++) {
      for (const output of [stdout, persisted]) {
        expect(output).toContain(`[exit-${index}] 退出日志-${index}`);
      }
    }
  });
});
