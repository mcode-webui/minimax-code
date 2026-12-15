import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

import { extensionWorkerSource } from "./extension-worker.js";

export interface WorkerResponse {
  readonly ok: boolean;
  readonly hooks?: readonly {
    readonly kind?: string;
    readonly site?: string;
    readonly id?: string;
    readonly event?: string;
    readonly matcher?: Readonly<Record<string, unknown>>;
    readonly label: string;
  }[];
  readonly logs?: readonly { readonly level: string; readonly text: string }[];
  readonly value?: unknown;
  readonly error?: { readonly code: string; readonly message: string };
}

/** Host-side implementation of one `ctx.*` call made by extension code. */
export type ExtensionHostCallHandler = (
  method: string,
  args: unknown,
  signal?: AbortSignal,
) => Promise<unknown> | unknown;

export interface ExtensionWorkerClientOptions {
  /** Extra time a host-call message grants the active request (ms). */
  readonly hostCallExtensionMs?: number;
  /** Interval between renewals while a host call is still waiting (ms). */
  readonly hostCallRenewalMs?: number;
  /** Upper bound on one request's deadline from its start (ms). */
  readonly hostCallMaxWaitMs?: number;
}

interface PendingRequest {
  readonly resolve: (response: WorkerResponse) => void;
  timer: NodeJS.Timeout;
  readonly timeoutMs: number;
  readonly startedAt: number;
  deadlineAt: number;
}

const WORKER_ARGS = ["--permission", "--max-old-space-size=128", "-e"];
const MAX_STDOUT_LINE = 2 * 1024 * 1024;

/**
 * Supervises one extension worker process.
 *
 * Every request is serialized, each with its own deadline. The process is
 * spawned with the Node permission model enabled and a minimal environment:
 * no filesystem access, no child processes, no worker threads, no inherited
 * credentials from the host environment. A timeout or crash retires the
 * worker; the caller decides whether the activation survives.
 */
export class ExtensionWorkerClient {
  private child: ChildProcessWithoutNullStreams | undefined;
  private buffer = "";
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private readonly hostCalls = new Map<number, AbortController>();
  private chain: Promise<void> = Promise.resolve();
  private dead = false;
  private deadReason = "Worker is not running.";

  constructor(
    private readonly hostCall?: ExtensionHostCallHandler,
    private readonly options: ExtensionWorkerClientOptions = {},
  ) {
    this.spawn();
  }

  private spawn(): void {
    try {
      this.child = spawn(process.execPath, [...WORKER_ARGS, extensionWorkerSource()], {
        stdio: ["pipe", "pipe", "pipe"],
        env: {},
        windowsHide: true,
      }) as ChildProcessWithoutNullStreams;
    } catch (error) {
      this.dead = true;
      this.deadReason =
        error instanceof Error ? error.message : "Could not spawn extension worker.";
      return;
    }
    this.child.on("error", (error) => {
      this.retire(
        `Extension worker failed to start: ${error.message}`,
        "EXTENSION_WORKER_CRASHED",
      );
    });
    this.child.on("exit", (code, signal) => {
      this.retire(
        `Extension worker exited (${code === null ? `signal ${signal}` : `code ${code}`}).`,
        "EXTENSION_WORKER_CRASHED",
      );
    });
    this.child.stderr.on("data", () => {
      // Draining stderr keeps the pipe from filling; worker diagnostics are not
      // shown to the extension or to another user's UI.
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      for (;;) {
        const newline = this.buffer.indexOf("\n");
        if (newline < 0) break;
        const line = this.buffer.slice(0, newline);
        this.buffer = this.buffer.slice(newline + 1);
        if (line.length === 0 || line.length > MAX_STDOUT_LINE) continue;
        let message: {
          id?: unknown;
          ok?: unknown;
          error?: unknown;
          hooks?: unknown;
          logs?: unknown;
          value?: unknown;
          op?: unknown;
          callId?: unknown;
          method?: unknown;
          args?: unknown;
        };
        try {
          message = JSON.parse(line) as typeof message;
        } catch {
          continue;
        }
        if (message.op === "host-call") {
          this.extendPendingForHostCall();
          this.handleHostCall(message).catch(() => undefined);
          continue;
        }
        if (typeof message.id !== "number") continue;
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        pending.resolve(normalizeResponse(message));
      }
    });
  }

  private async handleHostCall(message: {
    readonly callId?: unknown;
    readonly method?: unknown;
    readonly args?: unknown;
  }): Promise<void> {
    if (typeof message.callId !== "number") return;
    const reply = (payload: Record<string, unknown>): void => {
      try {
        this.child?.stdin.write(
          `${JSON.stringify({ op: "host-reply", callId: message.callId, ...payload })}\n`,
        );
      } catch {
        // The worker is gone; its pending request resolves through retire().
      }
    };
    if (typeof message.method !== "string" || !this.hostCall) {
      reply({
        ok: false,
        error: {
          code: "ARGUMENT_INVALID",
          message: `Extension host call is not available: ${String(message.method)}`,
        },
      });
      return;
    }
    const callId = message.callId;
    const controller = new AbortController();
    this.hostCalls.set(callId, controller);
    const renewal = setInterval(
      () => this.extendPendingForHostCall(),
      this.options.hostCallRenewalMs ?? 10_000,
    );
    renewal.unref?.();
    try {
      const value = await this.hostCall(
        message.method,
        message.args,
        controller.signal,
      );
      if (!controller.signal.aborted) {
        reply({ ok: true, value: value === undefined ? null : value });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const record =
        typeof error === "object" && error !== null
          ? (error as { code?: unknown; message?: unknown })
          : undefined;
      reply({
        ok: false,
        error: {
          code:
            typeof record?.code === "string"
              ? record.code
              : "EXTENSION_RUNTIME_ERROR",
          message:
            typeof record?.message === "string"
              ? record.message.slice(0, 2_000)
              : String(error).slice(0, 2_000),
        },
      });
    } finally {
      clearInterval(renewal);
      if (this.hostCalls.get(callId) === controller) {
        this.hostCalls.delete(callId);
      }
    }
  }

  /**
   * A host call may wait on a user decision (an extension MCP permission
   * card). It extends the current request deadline by at most 30 s per host
   * call and never past 90 s from the request start, so a worker that keeps
   * calling the host cannot hold the supervisor forever.
   */
  private extendPendingForHostCall(): void {
    if (this.pending.size === 0) return;
    const now = Date.now();
    const extensionMs = this.options.hostCallExtensionMs ?? 30_000;
    const maxWaitMs = this.options.hostCallMaxWaitMs ?? 90_000;
    for (const [id, pending] of this.pending) {
      const nextDeadline = Math.min(pending.startedAt + maxWaitMs, now + extensionMs);
      if (nextDeadline <= pending.deadlineAt) continue;
      clearTimeout(pending.timer);
      pending.deadlineAt = nextDeadline;
      this.armTimeout(id, pending, nextDeadline - now);
    }
  }

  private armTimeout(id: number, pending: PendingRequest, delayMs: number): void {
    pending.timer = setTimeout(() => {
      this.pending.delete(id);
      this.retire(
        `Extension code did not answer within ${pending.timeoutMs} ms.`,
        "EXTENSION_TIMEOUT",
      );
      pending.resolve({
        ok: false,
        error: {
          code: "EXTENSION_TIMEOUT",
          message: `Extension code did not answer within ${pending.timeoutMs} ms.`,
        },
      });
    }, delayMs);
  }

  private retire(reason: string, code: string): void {
    if (this.dead && this.pending.size === 0) return;
    this.dead = true;
    this.deadReason = reason;
    for (const controller of this.hostCalls.values()) {
      controller.abort(reason);
    }
    this.hostCalls.clear();
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve({
        ok: false,
        error: { code, message: reason },
      });
      this.pending.delete(id);
    }
    const child = this.child;
    this.child = undefined;
    if (child && !child.killed) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    }
  }

  get alive(): boolean {
    return !this.dead && this.child !== undefined;
  }

  kill(reason = "Extension worker stopped."): void {
    this.retire(reason, "EXTENSION_WORKER_STOPPED");
  }

  /** Sends one request. The returned promise resolves with the worker response. */
  send(
    op: "load" | "invoke",
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<WorkerResponse> {
    const job = async (): Promise<WorkerResponse> => {
      if (this.dead || !this.child) {
        return {
          ok: false,
          error: { code: "EXTENSION_WORKER_CRASHED", message: this.deadReason },
        };
      }
      const id = this.nextId;
      this.nextId += 1;
      const response = await new Promise<WorkerResponse>((resolve) => {
        const startedAt = Date.now();
        const pending: PendingRequest = {
          resolve,
          timer: setTimeout(() => undefined, 0),
          timeoutMs,
          startedAt,
          deadlineAt: startedAt + timeoutMs,
        };
        clearTimeout(pending.timer);
        this.pending.set(id, pending);
        this.armTimeout(id, pending, timeoutMs);
        try {
          this.child?.stdin.write(`${JSON.stringify({ id, op, ...payload })}\n`);
        } catch {
          this.pending.delete(id);
          clearTimeout(pending.timer);
          resolve({
            ok: false,
            error: { code: "EXTENSION_WORKER_CRASHED", message: "Could not write to extension worker." },
          });
        }
      });
      return response;
    };
    const result = this.chain.then(job, job);
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

function normalizeResponse(message: Record<string, unknown>): WorkerResponse {
  const error = message.error;
  if (message.ok !== true) {
    const parsedError =
      typeof error === "object" && error !== null
        ? (error as { code?: unknown; message?: unknown })
        : undefined;
    return {
      ok: false,
      error: {
        code:
          typeof parsedError?.code === "string"
            ? parsedError.code
            : "EXTENSION_RUNTIME_ERROR",
        message:
          typeof parsedError?.message === "string"
            ? parsedError.message
            : "Extension worker returned an error.",
      },
    };
  }
  return {
    ok: true,
    ...(Array.isArray(message.hooks)
      ? { hooks: message.hooks as WorkerResponse["hooks"] }
      : {}),
    ...(Array.isArray(message.logs)
      ? { logs: message.logs as WorkerResponse["logs"] }
      : {}),
    ...(message.value !== undefined ? { value: message.value } : {}),
  };
}
