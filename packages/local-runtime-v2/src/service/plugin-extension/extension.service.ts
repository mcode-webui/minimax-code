import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  EXTENSION_BAND_ELEMENTS,
  EXTENSION_BAND_LIST_SITE,
  EXTENSION_BAND_SITE,
  EXTENSION_COMMAND_ARGS_MAX,
  EXTENSION_COMMAND_ARGUMENT_HINT_MAX,
  EXTENSION_COMMAND_DESCRIPTION_MAX,
  EXTENSION_COMMAND_LIMIT_PER_SESSION,
  EXTENSION_COMMAND_NAME_PATTERN,
  EXTENSION_COMMAND_REGISTER_CALLS_PER_ACTIVATION,
  EXTENSION_COMMAND_TEXT_MAX,
  EXTENSION_OBSERVE_EVENT_TABLE,
  EXTENSION_PANE_ELEMENTS,
  EXTENSION_PANE_SITE,
  EXTENSION_RESERVED_COMMAND_NAMES,
  extensionCommandNameKey,
  validateExtensionTree,
  type ExtensionDiagnostic,
  type ExtensionTree,
} from "@mavis/shared/plugin-extension";
import { EXTENSION_DEV_ROOT_SEGMENTS } from "@mavis/permission";

import { compileExtensionModule, compileExtensionTest } from "./compile.js";
import { diagnostic, ExtensionHostError, warning } from "./extension-errors.js";
import {
  assertPluginId,
  assertSession,
  EXTENSION_TEST_FILE,
  validateExtensionPackage,
  type ExtensionDeclaredCall,
} from "./extension-package.js";
import { ExtensionWorkerClient, type WorkerResponse } from "./extension-worker-client.js";

export { ExtensionHostError } from "./extension-errors.js";

export const EXTENSION_ACTIONS = [
  "init",
  "preview",
  "inspect",
  "test",
  "withdraw",
] as const;

export type ExtensionAction = (typeof EXTENSION_ACTIONS)[number];

export interface ExtensionToolInput {
  readonly action: ExtensionAction;
  readonly pluginId: string;
  readonly title?: string;
  readonly sourcePath?: string;
}

export interface ExtensionCommandView {
  readonly pluginId: string;
  readonly name: string;
  readonly description: string;
  readonly argumentHint?: string;
}

export interface ExtensionBandRowView {
  readonly pluginId: string;
  readonly title: string;
  readonly tree: ExtensionTree;
  readonly renderSeq: number;
}

export interface ExtensionPaneView {
  readonly pluginId: string;
  readonly paneId: string;
  readonly title: string;
  readonly tree: ExtensionTree;
  readonly renderSeq: number;
}

export interface ExtensionView {
  readonly band: { readonly rows: readonly ExtensionBandRowView[] } | null;
  readonly panes: readonly ExtensionPaneView[];
  readonly commands: readonly ExtensionCommandView[];
  /** Present only on an `action: "command"` answer: the command hook's text. */
  readonly commandText?: string;
  readonly diagnostics: readonly ExtensionDiagnostic[];
}

export interface ExtensionUiRequest {
  readonly action: "read" | "press" | "closePane" | "command";
  readonly sessionId: string;
  readonly pluginId?: string;
  readonly handle?: number;
  readonly value?: string | boolean;
  readonly gesture?: "press" | "input" | "select" | "change";
  readonly paneId?: string;
  readonly renderSeq?: number;
  readonly name?: string;
  readonly args?: string;
}

export interface ExtensionSessionUsage {
  readonly startedAt: number;
  readonly context: Record<string, unknown>;
  readonly rateLimits: readonly unknown[];
}

export interface ExtensionToolSignal {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly server?: string;
  readonly status: "running" | "ok" | "error" | "denied";
  readonly input?: unknown;
  readonly output?: unknown;
  readonly startedAt?: number;
  readonly durationMs?: number;
}

export interface ExtensionTurnSignals {
  readonly usage?: ExtensionSessionUsage;
  readonly toolCalls?: readonly ExtensionToolSignal[];
}

/** Optional host capabilities the extension SDK exposes. Each handler is narrow and validated. */
export interface ExtensionHostHandlers {
  readonly sessionUsage?: (
    sessionId: string,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  readonly promptFill?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly text: string;
    readonly mode: "replace" | "append";
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  readonly promptSuggest?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly text: string;
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  readonly promptRead?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  readonly modelComplete?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly request: Record<string, unknown>;
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  readonly mcpCall?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly server: string;
    readonly tool: string;
    readonly args: unknown;
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  readonly agentList?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly tier: "preview" | "installed";
    readonly signal?: AbortSignal;
  }) => Promise<readonly Record<string, unknown>[]> | readonly Record<string, unknown>[];
  readonly agentSpawn?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly spec: Record<string, unknown>;
    readonly tier: "preview" | "installed";
    readonly activationId: number;
    readonly signal?: AbortSignal;
  }) => Promise<Record<string, unknown>> | Record<string, unknown>;
  /** Committed tools/usage of a session, read when a turn settles. */
  readonly turnSignals?: (
    sessionId: string,
  ) => Promise<ExtensionTurnSignals> | ExtensionTurnSignals;
  /** Permission decision for non-turn extension calls such as `mcp.call`. */
  readonly authorize?: (input: {
    readonly sessionId: string;
    readonly pluginId: string;
    readonly action: "mcp.call";
    readonly tier: "preview" | "installed";
    readonly detail: Readonly<Record<string, unknown>>;
    readonly signal?: AbortSignal;
  }) =>
    | Promise<
        | { readonly decision: "allow" }
        | { readonly decision: "deny"; readonly code?: string; readonly message?: string }
      >
    | { readonly decision: "allow" }
    | { readonly decision: "deny"; readonly code?: string; readonly message?: string };
}

export interface ExtensionInstalledPackage {
  readonly pluginId: string;
  readonly title?: string;
  readonly rootPath: string;
  readonly contentDigest?: string;
}

export interface ExtensionInstalledPackageSource {
  list():
    | readonly ExtensionInstalledPackage[]
    | Promise<readonly ExtensionInstalledPackage[]>;
  subscribe?(listener: () => void): () => void;
}

export interface ExtensionWorkerTimeouts {
  /** Synchronous/registration budget inside the worker (ms). */
  readonly loadMs?: number;
  /** Per-invocation budget inside the worker (ms). */
  readonly invokeMs?: number;
  /** Per-test-case budget for `extension test` (ms). */
  readonly testMs?: number;
  /** Extra time the supervisor waits before killing the worker (ms). */
  readonly graceMs?: number;
  /** Extra time a host-call message grants the active request (ms). */
  readonly hostCallExtensionMs?: number;
  /** Interval between deadline renewals while a host call waits (ms). */
  readonly hostCallRenewalMs?: number;
  /** Upper bound on one request's deadline from its start (ms). */
  readonly hostCallMaxWaitMs?: number;
}

export interface CreateExtensionServiceOptions {
  readonly dataDir: string;
  readonly timeouts?: ExtensionWorkerTimeouts;
  readonly handlers?: ExtensionHostHandlers;
  readonly onLifecycleError?: (error: unknown) => void;
  /**
   * Routes a terminal turn event to the session whose activations observe it
   * (a plugin-spawned child routes to its parent with `agentId`, and that
   * spawner plugin alone receives the child's `answer`/`reason`).
   */
  readonly resolveTurn?: (input: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly status: "completed" | "aborted" | "error";
  }) =>
    | Promise<
        | {
            readonly sessionId: string;
            readonly agentId?: string;
            readonly spawner?: {
              readonly pluginId: string;
              readonly fields: Readonly<Record<string, unknown>>;
            };
          }
        | undefined
      >
    | {
        readonly sessionId: string;
        readonly agentId?: string;
        readonly spawner?: {
          readonly pluginId: string;
          readonly fields: Readonly<Record<string, unknown>>;
        };
      }
    | undefined;
}

type HookDescriptor =
  | {
      readonly kind: "render";
      readonly site: "above-prompt" | "above-prompt-list" | "pane";
      readonly id?: string;
      readonly label: string;
    }
  | {
      readonly kind: "observe";
      readonly event: string;
      readonly matcher?: Readonly<Record<string, string>>;
      readonly label: string;
    };

interface Activation {
  readonly activationId: number;
  readonly tier: "preview" | "installed";
  readonly installedContentDigest?: string;
  readonly pluginId: string;
  readonly title: string;
  readonly sourceDir: string;
  readonly digest: string;
  readonly entry: string;
  readonly declaredCalls?: readonly ExtensionDeclaredCall[];
  hooks: HookDescriptor[];
  readonly worker: ExtensionWorkerClient;
  readonly panes: Map<string, { readonly title: string }>;
  readonly diagnostics: ExtensionDiagnostic[];
  readonly console: Array<{ readonly at: number; readonly level: string; readonly text: string }>;
  readonly commands: Map<string, ExtensionCommandView>;
  registerCalls: number;
  readonly store: Map<string, unknown>;
  readonly renderTargets: Map<string, { readonly seq: number; readonly signature: string }>;
  readonly handleSeqs: Map<number, number>;
  pendingStoreChanges: Array<{ readonly key: string; readonly value: unknown }>;
  broken?: ExtensionDiagnostic;
}

interface CommandRecord extends ExtensionCommandView {
  readonly activationId: number;
}

interface RuntimeLifecycleEvent {
  readonly type: string;
  readonly payload?: Readonly<Record<string, unknown>>;
}

interface PreviewRecord {
  readonly pluginId: string;
  readonly title: string;
  readonly sourceDir: string;
  readonly digest: string;
  readonly entry: string;
  readonly openPanes: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}

interface ResolvedTimeouts {
  readonly loadMs: number;
  readonly invokeMs: number;
  readonly testMs: number;
  readonly graceMs: number;
  readonly hostCallExtensionMs: number;
  readonly hostCallRenewalMs: number;
  readonly hostCallMaxWaitMs: number;
}

const SCAFFOLD_REGISTER = `import { defineState } from "@minimax/mcode-plugin-extension";
import { Box, Button, Tag, Text } from "@minimax/mcode-plugin-extension/ui";

export const state = defineState({ count: { default: 0 } });

export const register = (on: (event: string, matcher: Record<string, unknown>, hook: (ctx: any) => unknown) => void) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) => {
    const count = Number(ctx.state.get("count") ?? 0);
    return (
      <Box direction="row" gap="s" align="center">
        <Tag label="extension" tone="accent" />
        <Text size="s">Hello extension</Text>
        <Button
          label={"Count " + count}
          onPress={() => { ctx.state.set("count", count + 1); }}
        />
      </Box>
    );
  });
};
`;

const SCAFFOLD_TEST = `import { expect, find, mount, press, test } from "@minimax/mcode-plugin-extension/testing";

import { register } from "./register";

test("counts presses in the band", async () => {
  const site = await mount({ register, site: "above-prompt" });
  expect(find(site, { text: "Hello extension" })).toBeDefined();
  await press(site, { label: "Count 0" });
  expect(find(site, { label: "Count 1" })).toBeDefined();
});
`;

/** Minimal host/preview/renderer backend for WebUI plugin extensions. */
export class ExtensionService {
  private readonly devRoot: string;
  private readonly recordsRoot: string;
  private readonly storesRoot: string;
  private readonly timeouts: ResolvedTimeouts;
  private readonly sessions = new Map<string, Map<string, Activation>>();
  private readonly restored = new Set<string>();
  private readonly sessionDiagnostics = new Map<string, ExtensionDiagnostic[]>();
  private readonly commands = new Map<string, Map<string, CommandRecord>>();
  private readonly deletedSessions = new Set<string>();
  private readonly measureBaselines = new Map<
    string,
    { readonly signature: string; readonly context: Readonly<Record<string, unknown>> }
  >();
  private readonly measureSlots = new Map<string, { pending: boolean }>();
  private readonly observedToolSignals = new Map<string, Set<string>>();
  private readonly lifecycleQueues = new Map<string, Promise<unknown>>();
  private readonly installedSyncs = new Map<string, Promise<void>>();
  private readonly installedSyncDirty = new Set<string>();
  private readonly generations = new Map<string, number>();
  private readonly unsubscribers: Array<() => void> = [];
  private nextActivationId = 1;
  private nextRenderSeq = 1;
  private installedSource: ExtensionInstalledPackageSource | undefined;

  constructor(private readonly options: CreateExtensionServiceOptions) {
    this.devRoot = path.join(options.dataDir, ...EXTENSION_DEV_ROOT_SEGMENTS);
    this.recordsRoot = path.join(options.dataDir, "plugin-extension-previews");
    this.storesRoot = path.join(options.dataDir, "plugin-extension-stores");
    this.timeouts = {
      loadMs: options.timeouts?.loadMs ?? 1_500,
      invokeMs: options.timeouts?.invokeMs ?? 1_500,
      testMs: options.timeouts?.testMs ?? 5_000,
      graceMs: options.timeouts?.graceMs ?? 700,
      hostCallExtensionMs: options.timeouts?.hostCallExtensionMs ?? 30_000,
      hostCallRenewalMs: options.timeouts?.hostCallRenewalMs ?? 10_000,
      hostCallMaxWaitMs: options.timeouts?.hostCallMaxWaitMs ?? 90_000,
    };
  }

  private generation(sessionId: string): number {
    return this.generations.get(sessionId) ?? 0;
  }

  private bumpGeneration(sessionId: string): number {
    const next = this.generation(sessionId) + 1;
    this.generations.set(sessionId, next);
    return next;
  }

  private enqueueSession<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    const prior = this.lifecycleQueues.get(sessionId) ?? Promise.resolve();
    const run = prior.then(task, task);
    const tracked = run.then(
      () => undefined,
      () => undefined,
    );
    this.lifecycleQueues.set(sessionId, tracked);
    void tracked.finally(() => {
      if (this.lifecycleQueues.get(sessionId) === tracked) {
        this.lifecycleQueues.delete(sessionId);
      }
    });
    return run;
  }

  private sessionDir(sessionId: string): string {
    assertSession(sessionId);
    return path.join(this.devRoot, sessionId);
  }

  private devDirectory(sessionId: string, pluginId: string): string {
    assertPluginId(pluginId);
    return path.join(this.sessionDir(sessionId), pluginId);
  }

  private recordPath(sessionId: string): string {
    assertSession(sessionId);
    return path.join(this.recordsRoot, `${sessionId}.json`);
  }

  async init(
    sessionId: string,
    request: { readonly pluginId: string; readonly title?: string },
  ): Promise<Record<string, unknown>> {
    this.deletedSessions.delete(sessionId);
    const packagePath = this.devDirectory(sessionId, request.pluginId);
    const existed = await stat(packagePath).then((value) => value.isDirectory()).catch(() => false);
    if (!existed) {
      await mkdir(path.join(packagePath, ".minimax-plugin"), { recursive: true });
      await mkdir(path.join(packagePath, "hooks"), { recursive: true });
    }
    const title = request.title?.trim() || request.pluginId;
    const manifestPath = path.join(packagePath, ".minimax-plugin", "plugin.json");
    const hooksPath = path.join(packagePath, "hooks", "hooks.json");
    const registerPath = path.join(packagePath, "hooks", "register.tsx");
    const testPath = path.join(packagePath, "hooks", "register.test.tsx");
    const files: string[] = [];
    const writeIfMissing = async (file: string, content: string, relative: string): Promise<void> => {
      const present = await stat(file).then((value) => value.isFile()).catch(() => false);
      if (!present) await writeFile(file, content, "utf8");
      files.push(relative);
    };
    await writeIfMissing(
      manifestPath,
      `${JSON.stringify({ name: request.pluginId, title, hooks: ["hooks/hooks.json"] }, null, 2)}\n`,
      ".minimax-plugin/plugin.json",
    );
    await writeIfMissing(
      hooksPath,
      `${JSON.stringify({ modules: ["./register.tsx"] }, null, 2)}\n`,
      "hooks/hooks.json",
    );
    await writeIfMissing(registerPath, SCAFFOLD_REGISTER, "hooks/register.tsx");
    await writeIfMissing(testPath, SCAFFOLD_TEST, "hooks/register.test.tsx");
    return {
      pluginId: request.pluginId,
      packagePath,
      files,
    };
  }

  async preview(
    sessionId: string,
    request: { readonly pluginId: string; readonly sourcePath?: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    assertSession(sessionId);
    this.deletedSessions.delete(sessionId);
    const sourceDir = this.resolveSourceDir(sessionId, request.pluginId, request.sourcePath);
    const previous = this.activation(sessionId, request.pluginId);
    const outcome = await this.activate(sessionId, request.pluginId, sourceDir, {
      panes: previous?.panes,
    });
    if (!outcome.ok) {
      return {
        status: "invalid",
        pluginId: request.pluginId,
        errors: outcome.errors,
        warnings: outcome.warnings,
      };
    }
    const activation = this.activation(sessionId, request.pluginId);
    if (activation) await this.saveRecord(sessionId);
    await this.syncInstalled(sessionId);
    return {
      status: "activated",
      pluginId: request.pluginId,
      entries: outcome.hooks.map((hook) => hook.label),
      warnings: outcome.warnings,
    };
  }

  async inspect(
    sessionId: string,
    request: { readonly pluginId: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    assertSession(sessionId);
    await this.ensureRestored(sessionId);
    const packagePath = this.devDirectory(sessionId, request.pluginId);
    const hasPackage = await stat(packagePath)
      .then((value) => value.isDirectory())
      .catch(() => false);
    const active = this.activation(sessionId, request.pluginId);
    const sourceDirectory = active?.sourceDir ?? packagePath;
    const hasSource = active !== undefined
      ? await stat(sourceDirectory).then((value) => value.isDirectory()).catch(() => false)
      : hasPackage;
    const source = hasSource
      ? await this.validateSource(request.pluginId, sourceDirectory)
      : undefined;
    const sourceErrors = source && !source.ok ? source.errors : [];
    const sourceWarnings = source ? source.warnings : [];
    const sourceDigest = source?.digest;
    return {
      pluginId: request.pluginId,
      packagePath,
      ...(source
        ? {
            source: {
              digest: sourceDigest,
              entries: active?.hooks.map((hook) => hook.label) ?? [],
              diagnostics: sourceErrors,
              warnings: sourceWarnings,
            },
          }
        : {}),
      ...(active
        ? {
            preview: {
              artifactDigest: active.digest,
              stale: sourceDigest !== undefined && sourceDigest !== active.digest,
              entries: active.hooks.map((hook) => hook.label),
              bindings: [],
              openPanes: [...active.panes.keys()],
            },
          }
        : {}),
      runtime: {
        traces: [],
        sites: [],
        diagnostics: [
          ...(this.sessionDiagnostics.get(sessionId) ?? []),
          ...(active?.diagnostics ?? []),
        ].slice(-50),
        console: active?.console.slice(-50) ?? [],
        disabledHooks: [],
        disabled: active?.broken !== undefined,
        commands: this.commandList(sessionId),
        isolation: {
          kind: "subprocess-permission-model",
          detail:
            "separate Node process with --permission (no filesystem, child_process or worker_threads) and a vm context without code generation; not a complete security sandbox",
        },
      },
    };
  }

  async test(
    sessionId: string,
    request: { readonly pluginId: string; readonly sourcePath?: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    assertSession(sessionId);
    const sourceDir = this.resolveSourceDir(sessionId, request.pluginId, request.sourcePath);
    const validation = await this.validateSource(request.pluginId, sourceDir);
    if (!validation.ok || validation.code === undefined || validation.snapshot === undefined) {
      return {
        status: "invalid",
        errors: validation.errors,
        warnings: validation.warnings,
      };
    }
    const summary = await this.summarizeCompilable(
      request.pluginId,
      sourceDir,
      validation,
    );
    if (!summary.ok) {
      return {
        status: "invalid",
        errors: summary.errors,
        warnings: validation.warnings,
      };
    }
    const testFiles = validation.snapshot.files
      .map((file) => file.path)
      .filter((file) => EXTENSION_TEST_FILE.test(file))
      .sort();
    if (testFiles.length === 0) {
      return {
        status: "ran",
        report: { passed: 0, failed: 0, files: [], durationMs: 0 },
        warnings: validation.warnings,
      };
    }
    const started = Date.now();
    const files: Array<Record<string, unknown>> = [];
    let passed = 0;
    let failed = 0;
    for (const file of testFiles) {
      const compiled = await compileExtensionTest({ root: validation.root, file });
      if (!compiled.ok || compiled.code === undefined) {
        files.push({ file, diagnostics: compiled.diagnostics, tests: [] });
        failed += 1;
        continue;
      }
      const result = await this.runTestFile({
        pluginId: request.pluginId,
        sessionId,
        sourceDir: validation.root,
        digest: validation.digest,
        file,
        code: compiled.code,
      });
      passed += result.passed;
      failed += result.failed;
      files.push(result.file);
    }
    return {
      status: "ran",
      report: {
        passed,
        failed,
        files,
        durationMs: Date.now() - started,
      },
      warnings: validation.warnings,
    };
  }

  async withdraw(
    sessionId: string,
    request: { readonly pluginId: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    assertSession(sessionId);
    await this.ensureRestored(sessionId);
    const session = this.sessions.get(sessionId);
    const activation = session?.get(request.pluginId);
    if (activation) {
      if (activation.tier === "installed") {
        return {
          status: "refused",
          diagnostic: diagnostic(
            "EXTENSION_NOT_PREVIEW",
            `${request.pluginId} is installed; disable or uninstall it in plugin management instead of withdrawing a preview.`,
          ),
        };
      }
      this.retireActivation(sessionId, activation, "Extension preview withdrawn.");
      session?.delete(request.pluginId);
      if (session?.size === 0) this.sessions.delete(sessionId);
      await this.saveRecord(sessionId);
      await this.syncInstalled(sessionId);
      return { withdrawn: true };
    }
    await this.removeRecordEntry(sessionId, request.pluginId);
    return {
      status: "refused",
      diagnostic: diagnostic(
        "EXTENSION_PREVIEW_NOT_ACTIVE",
        `${request.pluginId} is not previewing in this session.`,
      ),
    };
  }

  async ui(request: ExtensionUiRequest): Promise<ExtensionView> {
    assertSession(request.sessionId);
    await this.ensureRestored(request.sessionId);
    await this.syncInstalled(request.sessionId);
    if (request.action === "read") {
      return await this.renderViews(request.sessionId);
    }
    if (request.action === "command") {
      const result = await this.runCommand(
        request.sessionId,
        request.name,
        request.args ?? "",
      );
      const view = await this.renderViews(request.sessionId);
      return {
        ...view,
        ...(result.text === undefined ? {} : { commandText: result.text }),
      };
    }
    const pluginId = request.pluginId;
    if (!pluginId) throw new ExtensionHostError("ARGUMENT_INVALID", "pluginId is required");
    assertPluginId(pluginId);
    const activation = this.activation(request.sessionId, pluginId);
    if (!activation) {
      throw new ExtensionHostError(
        "EXTENSION_PREVIEW_NOT_ACTIVE",
        `${pluginId} is not previewing in this session.`,
      );
    }
    if (activation.broken) {
      throw new ExtensionHostError(
        activation.broken.code,
        activation.broken.message,
      );
    }
    if (request.action === "press") {
      if (typeof request.handle !== "number") {
        throw new ExtensionHostError("ARGUMENT_INVALID", "handle is required");
      }
      if (request.renderSeq !== undefined) {
        const boundSeq = activation.handleSeqs.get(request.handle);
        if (boundSeq === undefined || boundSeq !== request.renderSeq) {
          throw new ExtensionHostError(
            "EXTENSION_HANDLE_UNKNOWN",
            "This extension drawing is stale; refresh the view and press again.",
          );
        }
      }
      const response = await this.invokeWorker(activation, {
        action: "press",
        handle: request.handle,
        ...(request.value === undefined ? {} : { value: request.value }),
        ...(request.gesture === undefined ? {} : { gesture: request.gesture }),
      });
      if (!response.ok) {
        const code = response.error?.code ?? "EXTENSION_RUNTIME_ERROR";
        const message = response.error?.message ?? "Extension handler failed.";
        if (code === "EXTENSION_TIMEOUT" || code === "EXTENSION_WORKER_CRASHED") {
          const failure = diagnostic(code, message);
          activation.broken = failure;
          activation.diagnostics.push(failure);
        } else {
          activation.diagnostics.push(
            diagnostic("EXTENSION_HANDLER_FAILED", message),
          );
        }
        throw new ExtensionHostError(
          code === "EXTENSION_TIMEOUT" || code === "EXTENSION_WORKER_CRASHED"
            ? code
            : "EXTENSION_HANDLER_FAILED",
          message,
        );
      }
      const value = (response.value ?? {}) as {
        effects?: ExtensionEffect[];
        logs?: LogEntry[];
      };
      this.appendLogs(activation, value.logs ?? []);
      if (this.applyEffects(activation, value.effects ?? [])) {
        await this.saveRecord(request.sessionId);
      }
      return await this.renderViews(request.sessionId);
    }
    if (!request.paneId) throw new ExtensionHostError("ARGUMENT_INVALID", "paneId is required");
    const closedId = request.paneId;
    if (activation.panes.delete(request.paneId)) {
      await this.saveRecord(request.sessionId);
    }
    await this.dispatchObserve(activation, "ui.close", {
      sessionId: request.sessionId,
      id: closedId,
    }).catch(() => undefined);
    return await this.renderViews(request.sessionId);
  }

  /** Runs a registered plugin `/` command and returns its first text answer. */
  async runCommand(
    sessionId: string,
    name: string | undefined,
    args: string,
  ): Promise<{ readonly text?: string }> {
    assertSession(sessionId);
    if (typeof name !== "string" || name.trim() === "") {
      throw new ExtensionHostError("ARGUMENT_INVALID", "command name is required");
    }
    if (args.length > EXTENSION_COMMAND_ARGS_MAX) {
      throw new ExtensionHostError(
        "COMMAND_ARGS_TOO_LONG",
        `/${name} takes at most ${EXTENSION_COMMAND_ARGS_MAX} characters of arguments`,
      );
    }
    await this.ensureRestored(sessionId);
    await this.syncInstalled(sessionId);
    const record = this.commands
      .get(sessionId)
      ?.get(extensionCommandNameKey(name));
    if (!record) {
      throw new ExtensionHostError(
        "COMMAND_UNKNOWN",
        `no plugin registered /${name} in this session`,
      );
    }
    const activation = this.activation(sessionId, record.pluginId);
    if (!activation || activation.activationId !== record.activationId) {
      throw new ExtensionHostError(
        "COMMAND_RETIRED",
        `/${record.name} is no longer registered`,
      );
    }
    if (activation.broken) {
      throw new ExtensionHostError(activation.broken.code, activation.broken.message);
    }
    const hooks = activation.hooks.filter(
      (hook) =>
        hook.kind === "observe" &&
        hook.event === "command.run" &&
        hook.matcher?.command !== undefined &&
        extensionCommandNameKey(hook.matcher.command) === extensionCommandNameKey(record.name),
    );
    if (hooks.length === 0) {
      const diagnosticEntry = diagnostic(
        "COMMAND_UNHANDLED",
        `${record.pluginId} registered /${record.name} but no command.run hook answered it`,
      );
      activation.diagnostics.push(diagnosticEntry);
      throw new ExtensionHostError("COMMAND_UNHANDLED", `/${record.name} was not answered`);
    }
    const response = await this.invokeWorker(activation, {
      action: "observe",
      event: "command.run",
      payload: {
        sessionId,
        command: record.name,
        args: args.trim(),
      },
    });
    if (!response.ok) {
      const code = response.error?.code ?? "COMMAND_FAILED";
      const message = response.error?.message ?? "Command hook failed.";
      activation.diagnostics.push(
        diagnostic(
          code === "EXTENSION_TIMEOUT" ? "COMMAND_TIMEOUT" : "COMMAND_FAILED",
          message,
        ),
      );
      throw new ExtensionHostError(
        code === "EXTENSION_TIMEOUT" ? "COMMAND_TIMEOUT" : "COMMAND_FAILED",
        message,
      );
    }
    const value = (response.value ?? {}) as {
      readonly results?: readonly unknown[];
      readonly failures?: readonly { readonly code?: string; readonly message?: string }[];
      readonly effects?: readonly ExtensionEffect[];
      readonly logs?: readonly LogEntry[];
    };
    this.appendLogs(activation, value.logs ?? []);
    if (this.applyEffects(activation, value.effects ?? [])) {
      await this.saveRecord(sessionId);
    }
    const failure = value.failures?.[0];
    if (failure) {
      const code = failure.code === "EXTENSION_TIMEOUT" ? "COMMAND_TIMEOUT" : "COMMAND_FAILED";
      activation.diagnostics.push(
        diagnostic(code, failure.message ?? "Command hook failed."),
      );
      throw new ExtensionHostError(code, failure.message ?? "Command hook failed.");
    }
    const first = value.results?.[0];
    if (
      first &&
      typeof first === "object" &&
      typeof (first as { readonly text?: unknown }).text === "string"
    ) {
      return {
        text: (first as { readonly text: string }).text.slice(
          0,
          EXTENSION_COMMAND_TEXT_MAX,
        ),
      };
    }
    return {};
  }

  /** Reloads previews whose source changed since activation (turn-end lifecycle hook). */
  async reloadSession(
    sessionId: string,
  ): Promise<readonly Record<string, unknown>[]> {
    assertSession(sessionId);
    return await this.enqueueSession(sessionId, async () => {
      const generation = this.generation(sessionId);
      return await this.reloadSessionNow(sessionId, generation);
    });
  }

  private async reloadSessionNow(
    sessionId: string,
    generation: number,
  ): Promise<readonly Record<string, unknown>[]> {
    if (this.generation(sessionId) !== generation) return [];
    await this.ensureRestored(sessionId);
    if (this.generation(sessionId) !== generation) return [];
    const results: Record<string, unknown>[] = [];
    const session = this.sessions.get(sessionId);
    if (!session) return results;
    for (const [pluginId, activation] of [...session.entries()]) {
      if (activation.tier !== "preview") continue;
      if (this.generation(sessionId) !== generation) return results;
      const validation = await this.validateSource(pluginId, activation.sourceDir);
      if (this.generation(sessionId) !== generation) return results;
      if (!validation.ok) {
        const outcome = {
          status: "kept",
          pluginId,
          diagnostics: validation.errors,
        };
        activation.diagnostics.push(...validation.errors);
        results.push(outcome);
        continue;
      }
      if (validation.digest === activation.digest) continue;
      const outcome = await this.activate(sessionId, pluginId, activation.sourceDir, {
        panes: activation.panes,
      });
      if (this.generation(sessionId) !== generation) {
        const replaced = this.sessions.get(sessionId)?.get(pluginId);
        if (replaced) {
          replaced.worker.kill("Session changed during reload.");
          this.sessions.get(sessionId)?.delete(pluginId);
        }
        return results;
      }
      if (outcome.ok) {
        await this.saveRecord(sessionId);
        results.push({ status: "reloaded", pluginId });
      } else {
        activation.diagnostics.push(...outcome.errors);
        results.push({ status: "kept", pluginId, diagnostics: outcome.errors });
      }
    }
    if (this.generation(sessionId) === generation) {
      await this.syncInstalled(sessionId);
    }
    return results;
  }

  /** Stops previews and removes their persisted records and dev directory. */
  async deleteSession(sessionId: string): Promise<void> {
    assertSession(sessionId);
    this.bumpGeneration(sessionId);
    await this.enqueueSession(sessionId, () => this.deleteSessionNow(sessionId));
  }

  private async deleteSessionNow(sessionId: string): Promise<void> {
    this.deletedSessions.add(sessionId);
    const session = this.sessions.get(sessionId);
    if (session) {
      for (const activation of session.values()) {
        this.retireActivation(sessionId, activation, "Session deleted.");
      }
      this.sessions.delete(sessionId);
    }
    this.commands.delete(sessionId);
    this.measureBaselines.delete(sessionId);
    this.measureSlots.delete(sessionId);
    this.observedToolSignals.delete(sessionId);
    this.restored.delete(sessionId);
    this.sessionDiagnostics.delete(sessionId);
    await rm(this.recordPath(sessionId), { force: true }).catch(() => undefined);
    await rm(this.sessionDir(sessionId), { recursive: true, force: true }).catch(
      () => undefined,
    );
    await rm(path.join(this.storesRoot, sessionId), {
      recursive: true,
      force: true,
    }).catch(() => undefined);
  }

  /**
   * Follows runtime global events without blocking the event producer. A
   * session deletion reclaims previews, dev directories, store overlays and
   * commands; a terminal turn event dispatches `turn.complete` and reloads
   * changed sources; a turn start dispatches `turn.start`.
   */
  observeRuntimeEvents(
    subscribe: (listener: (event: unknown) => void) => () => void,
  ): () => void {
    const unsubscribe = subscribe((raw) => {
      void this.handleRuntimeEvent(raw as RuntimeLifecycleEvent).catch((error) => {
        try {
          this.options.onLifecycleError?.(error);
        } catch {
          // A lifecycle observer must never break the runtime event bus.
        }
      });
    });
    const once = (): void => {
      const index = this.unsubscribers.indexOf(once);
      if (index !== -1) this.unsubscribers.splice(index, 1);
      try {
        unsubscribe();
      } catch {
        // Already detached.
      }
    };
    this.unsubscribers.push(once);
    return once;
  }

  /**
   * Follows the plugin system's installed extension packages. Every session
   * runs installed packages; a session preview of the same plugin overrides
   * the installed version until withdrawn.
   */
  observeInstalledPackages(source: ExtensionInstalledPackageSource): () => void {
    this.installedSource = source;
    let disposed = false;
    const reconcile = async (): Promise<void> => {
      for (const sessionId of [...this.sessions.keys()]) {
        if (disposed) return;
        await this.enqueueSession(sessionId, () => this.syncInstalled(sessionId)).catch(
          (error) => {
            try {
              this.options.onLifecycleError?.(error);
            } catch {
              // Ignore observer failures.
            }
          },
        );
      }
    };
    const unsubscribe = source.subscribe?.(() => {
      if (!disposed) void reconcile();
    });
    const once = (): void => {
      disposed = true;
      if (this.installedSource === source) this.installedSource = undefined;
      const index = this.unsubscribers.indexOf(once);
      if (index !== -1) this.unsubscribers.splice(index, 1);
      try {
        unsubscribe?.();
      } catch {
        // Already detached.
      }
    };
    this.unsubscribers.push(once);
    return once;
  }

  private syncInstalled(sessionId: string): Promise<void> {
    const running = this.installedSyncs.get(sessionId);
    if (running) {
      this.installedSyncDirty.add(sessionId);
      return running;
    }
    const promise = (async () => {
      do {
        this.installedSyncDirty.delete(sessionId);
        await this.syncInstalledOnce(sessionId);
      } while (
        this.installedSyncDirty.has(sessionId) &&
        !this.deletedSessions.has(sessionId)
      );
    })().finally(() => {
      if (this.installedSyncs.get(sessionId) === promise) {
        this.installedSyncs.delete(sessionId);
      }
      if (this.installedSyncDirty.has(sessionId) && !this.deletedSessions.has(sessionId)) {
        void this.syncInstalled(sessionId);
      }
    });
    this.installedSyncs.set(sessionId, promise);
    return promise;
  }

  private async syncInstalledOnce(sessionId: string): Promise<void> {
    const source = this.installedSource;
    if (!source) return;
    if (this.deletedSessions.has(sessionId)) return;
    const generation = this.generation(sessionId);
    let listed: readonly ExtensionInstalledPackage[];
    try {
      listed = await source.list();
    } catch {
      return;
    }
    if (this.generation(sessionId) !== generation) return;
    const desired = new Map<string, ExtensionInstalledPackage>();
    for (const entry of listed) {
      if (!entry || typeof entry.pluginId !== "string" || typeof entry.rootPath !== "string") {
        continue;
      }
      try {
        assertPluginId(entry.pluginId);
      } catch {
        continue;
      }
      if (!path.isAbsolute(entry.rootPath)) continue;
      if (!desired.has(entry.pluginId)) desired.set(entry.pluginId, entry);
    }
    const existing = this.sessions.get(sessionId) ?? new Map<string, Activation>();
    let changed = false;
    for (const [pluginId, activation] of [...existing.entries()]) {
      if (activation.tier !== "installed") continue;
      const wanted = desired.get(pluginId);
      const sameDigest =
        wanted !== undefined &&
        wanted.contentDigest === activation.installedContentDigest;
      if (wanted && sameDigest) continue;
      this.retireActivation(sessionId, activation, "Installed extension changed.");
      existing.delete(pluginId);
      changed = true;
    }
    if (existing.size === 0 && this.sessions.has(sessionId)) {
      this.sessions.delete(sessionId);
    }
    for (const [pluginId, wanted] of desired) {
      if (this.deletedSessions.has(sessionId)) return;
      if (this.generation(sessionId) !== generation) return;
      if (existing.has(pluginId)) continue;
      const outcome = await this.activate(sessionId, pluginId, wanted.rootPath, {
        panes: new Map(),
        tier: "installed",
        ...(wanted.contentDigest === undefined
          ? {}
          : { installedContentDigest: wanted.contentDigest }),
      });
      if (!outcome.ok) {
        const list = this.sessionDiagnostics.get(sessionId) ?? [];
        list.push(...outcome.errors);
        this.sessionDiagnostics.set(sessionId, list.slice(-50));
      } else {
        changed = true;
      }
    }
    void changed;
  }

  /** Processes one runtime global event; exposed for focused tests. */
  async handleRuntimeEvent(event: RuntimeLifecycleEvent): Promise<void> {
    if (!event || typeof event.type !== "string") return;
    const payload = event.payload ?? {};
    const sessionId =
      typeof payload.sessionId === "string" ? payload.sessionId : undefined;
    if (!sessionId) return;
    if (event.type === "session.deleted") {
      await this.deleteSession(sessionId);
      return;
    }
    if (event.type === "session.finish" || event.type === "session.error" || event.type === "session.abort") {
      const status =
        event.type === "session.finish"
          ? "completed"
          : event.type === "session.abort"
            ? "aborted"
            : "error";
      const turnId = typeof payload.turnId === "string" ? payload.turnId : "";
      let route:
        | {
            readonly sessionId: string;
            readonly agentId?: string;
            readonly spawner?: {
              readonly pluginId: string;
              readonly fields: Readonly<Record<string, unknown>>;
            };
          }
        | undefined;
      try {
        route = await this.options.resolveTurn?.({ sessionId, turnId, status });
      } catch {
        route = undefined;
      }
      const targetSessionId = route?.sessionId ?? sessionId;
      await this.enqueueSession(targetSessionId, async () => {
        const generation = this.generation(targetSessionId);
        await this.ensureRestored(targetSessionId);
        await this.syncInstalled(targetSessionId);
        if (this.generation(targetSessionId) !== generation) return;
        const session = this.sessions.get(targetSessionId);
        if (!session) return;
        const observePayload = {
          sessionId: targetSessionId,
          turnId,
          status,
          durationMs: 0,
          ...(route?.agentId ? { agentId: route.agentId } : {}),
        };
        for (const activation of [...session.values()]) {
          const activationPayload =
            route?.spawner && activation.pluginId === route.spawner.pluginId
              ? { ...observePayload, ...route.spawner.fields }
              : observePayload;
          await this.dispatchObserve(
            activation,
            "turn.complete",
            activationPayload,
          ).catch(() => undefined);
        }
        // A spawned child's completion informs its spawner; only the main
        // Agent turn measures the session and reloads previews.
        if (route?.agentId) return;
        await this.deliverTurnSignals(targetSessionId, session, turnId).catch(
          () => undefined,
        );
        await this.measureSession(targetSessionId).catch(() => undefined);
        await this.reloadSessionNow(targetSessionId, generation);
      });
      return;
    }
    if (event.type === "session.start") {
      const turnId = typeof payload.turnId === "string" ? payload.turnId : undefined;
      if (!turnId) return;
      await this.enqueueSession(sessionId, async () => {
        const generation = this.generation(sessionId);
        await this.ensureRestored(sessionId);
        await this.syncInstalled(sessionId);
        if (this.generation(sessionId) !== generation) return;
        const session = this.sessions.get(sessionId);
        if (!session) return;
        const observePayload = {
          sessionId,
          turnId,
          startedAt: Date.now(),
        };
        for (const activation of [...session.values()]) {
          await this.dispatchObserve(activation, "turn.start", observePayload).catch(
            () => undefined,
          );
        }
      });
    }
  }

  private listenersFor(sessionId: string, event: string): readonly Activation[] {
    const session = this.sessions.get(sessionId);
    if (!session) return [];
    return [...session.values()].filter(
      (activation) =>
        !activation.broken &&
        activation.hooks.some(
          (hook) => hook.kind === "observe" && hook.event === event,
        ),
    );
  }

  /** Live `tool.call` delivered while the turn is still running. */
  public async deliverToolCall(input: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly server?: string;
    readonly startedAt?: number;
    readonly input?: unknown;
  }): Promise<void> {
    const session = this.sessions.get(input.sessionId);
    if (!session) return;
    const delivered =
      this.observedToolSignals.get(input.sessionId) ?? new Set<string>();
    this.observedToolSignals.set(input.sessionId, delivered);
    const callKey = `${input.toolCallId}:call`;
    if (delivered.has(callKey)) return;
    delivered.add(callKey);
    const payload = {
      sessionId: input.sessionId,
      turnId: input.turnId,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      ...(input.server === undefined ? {} : { server: input.server }),
      startedAt: input.startedAt ?? Date.now(),
      ...(input.input === undefined ? {} : { input: input.input }),
    };
    for (const activation of [...session.values()]) {
      await this.dispatchObserve(activation, "tool.call", payload).catch(
        () => undefined,
      );
    }
  }

  /** Live `tool.result` delivered when the tool settles. */
  public async deliverToolResult(input: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly toolCallId: string;
    readonly toolName: string;
    readonly server?: string;
    readonly status: "ok" | "error" | "denied";
    readonly durationMs?: number;
    readonly output?: unknown;
  }): Promise<void> {
    const session = this.sessions.get(input.sessionId);
    if (!session) return;
    const delivered =
      this.observedToolSignals.get(input.sessionId) ?? new Set<string>();
    this.observedToolSignals.set(input.sessionId, delivered);
    const resultKey = `${input.toolCallId}:result:${input.status}`;
    if (delivered.has(resultKey)) return;
    delivered.add(resultKey);
    const payload = {
      sessionId: input.sessionId,
      turnId: input.turnId,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      ...(input.server === undefined ? {} : { server: input.server }),
      status: input.status,
      durationMs: input.durationMs ?? 0,
      ...(input.output === undefined ? {} : { output: input.output }),
    };
    for (const activation of [...session.values()]) {
      await this.dispatchObserve(activation, "tool.result", payload).catch(
        () => undefined,
      );
    }
  }

  /**
   * Reports the main session's context measurement after a turn. Calls that
   * arrive while a measurement is running are coalesced into one more read.
   */
  public async measureSession(sessionId: string): Promise<void> {
    if (this.listenersFor(sessionId, "session.measure").length === 0) return;
    const existing = this.measureSlots.get(sessionId);
    if (existing) {
      existing.pending = true;
      return;
    }
    const slot = { pending: false };
    this.measureSlots.set(sessionId, slot);
    try {
      do {
        slot.pending = false;
        await this.measureOnce(sessionId, slot);
      } while (
        slot.pending &&
        this.measureSlots.get(sessionId) === slot &&
        !this.deletedSessions.has(sessionId)
      );
    } finally {
      if (this.measureSlots.get(sessionId) === slot) {
        this.measureSlots.delete(sessionId);
      }
    }
  }

  private async measureOnce(
    sessionId: string,
    slot: { pending: boolean },
  ): Promise<void> {
    try {
      const listeners = this.listenersFor(sessionId, "session.measure");
      if (listeners.length === 0) return;
      const signature = listeners
        .map((activation) => `${activation.pluginId}:${activation.activationId}`)
        .join(",");
      let context: Readonly<Record<string, unknown>> | undefined;
      const usageHandler = this.options.handlers?.sessionUsage;
      if (usageHandler) {
        const usage = await usageHandler(sessionId);
        if (
          usage &&
          typeof usage === "object" &&
          usage.context &&
          typeof usage.context === "object" &&
          !Array.isArray(usage.context)
        ) {
          context = usage.context as Readonly<Record<string, unknown>>;
        }
      }
      if (!context) {
        const signals = await this.options.handlers?.turnSignals?.(sessionId);
        context = signals?.usage?.context;
      }
      if (!context) return;
      if (this.measureSlots.get(sessionId) !== slot) return;
      const baseline = this.measureBaselines.get(sessionId);
      const previous =
        baseline?.signature === signature ? baseline.context : undefined;
      if (previous && !measurementChanged(previous, context)) return;
      this.measureBaselines.set(sessionId, { signature, context });
      const payload = {
        sessionId,
        context,
        rateLimits: [],
        changed: ["context"],
      };
      for (const activation of listeners) {
        await this.dispatchObserve(activation, "session.measure", payload).catch(
          () => undefined,
        );
      }
    } catch (error) {
      try {
        this.options.onLifecycleError?.(error);
      } catch {
        // Measurement failure must not break the lifecycle queue.
      }
    }
  }

  /**
   * Projects committed tool calls of a settled turn into `tool.call` /
   * `tool.result` observe hooks. This is the idempotent fallback for calls the
   * live stream did not deliver; a delivered live event's key suppresses the
   * duplicate.
   */
  private async deliverTurnSignals(
    sessionId: string,
    session: Map<string, Activation>,
    turnId: string,
  ): Promise<void> {
    const handler = this.options.handlers?.turnSignals;
    if (!handler) return;
    const signals = await handler(sessionId);
    if (!signals) return;
    for (const call of signals.toolCalls ?? []) {
      if (!call || typeof call.toolCallId !== "string" || typeof call.toolName !== "string") {
        continue;
      }
      await this.deliverToolCall({
        sessionId,
        turnId,
        toolCallId: call.toolCallId,
        toolName: call.toolName,
        ...(call.server === undefined ? {} : { server: call.server }),
        startedAt: call.startedAt ?? 0,
        ...(call.input === undefined ? {} : { input: call.input }),
      });
      if (call.status !== "running") {
        await this.deliverToolResult({
          sessionId,
          turnId,
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          ...(call.server === undefined ? {} : { server: call.server }),
          status: call.status,
          durationMs: call.durationMs ?? 0,
          ...(call.output === undefined ? {} : { output: call.output }),
        });
      }
    }
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribers.splice(0)) {
      try {
        unsubscribe();
      } catch {
        // Ignore already-detached subscriptions.
      }
    }
    for (const sessionId of this.sessions.keys()) this.bumpGeneration(sessionId);
    for (const session of this.sessions.values()) {
      for (const activation of session.values()) {
        activation.worker.kill("Extension service disposed.");
      }
    }
    this.sessions.clear();
    this.restored.clear();
    this.sessionDiagnostics.clear();
    this.commands.clear();
    this.deletedSessions.clear();
    this.lifecycleQueues.clear();
    this.installedSyncs.clear();
    this.installedSyncDirty.clear();
  }

  private activation(sessionId: string, pluginId: string): Activation | undefined {
    return this.sessions.get(sessionId)?.get(pluginId);
  }

  private resolveSourceDir(
    sessionId: string,
    pluginId: string,
    sourcePath: string | undefined,
  ): string {
    if (sourcePath === undefined) return this.devDirectory(sessionId, pluginId);
    if (!path.isAbsolute(sourcePath)) {
      throw new ExtensionHostError(
        "SOURCE_PATH_INVALID",
        "sourcePath must be an absolute package directory",
      );
    }
    return path.resolve(sourcePath);
  }

  private async validateSource(
    pluginId: string,
    sourceDir: string,
  ): Promise<
    | {
        readonly ok: true;
        readonly title: string;
        readonly digest: string;
        readonly root: string;
        readonly entry: string;
        readonly snapshot: NonNullable<
          Awaited<ReturnType<typeof validateExtensionPackage>>["snapshot"]
        >;
        readonly errors: readonly ExtensionDiagnostic[];
        readonly warnings: readonly ExtensionDiagnostic[];
        readonly code?: string;
        readonly declaredCalls?: readonly ExtensionDeclaredCall[];
      }
    | {
        readonly ok: false;
        readonly title: string;
        readonly digest: string;
        readonly root: string;
        readonly entry: string;
        readonly snapshot?: NonNullable<
          Awaited<ReturnType<typeof validateExtensionPackage>>["snapshot"]
        >;
        readonly errors: readonly ExtensionDiagnostic[];
        readonly warnings: readonly ExtensionDiagnostic[];
        readonly code?: string;
        readonly declaredCalls?: readonly ExtensionDeclaredCall[];
      }
  > {
    const validation = await validateExtensionPackage(pluginId, sourceDir);
    if (!validation.ok) {
      return {
        ok: false,
        title: validation.title,
        digest: validation.digest,
        root: validation.root,
        entry: validation.entry,
        errors: validation.errors,
        warnings: validation.warnings,
      };
    }
    const compiled = await compileExtensionModule({
      root: validation.root,
      entry: validation.entry,
    });
    if (!compiled.ok || compiled.code === undefined) {
      return {
        ok: false,
        title: validation.title,
        digest: validation.digest,
        root: validation.root,
        entry: validation.entry,
        snapshot: validation.snapshot,
        errors: [...validation.errors, ...compiled.diagnostics],
        warnings: validation.warnings,
        code: compiled.code,
      };
    }
    return {
      ok: true,
      title: validation.title,
      digest: validation.digest,
      root: validation.root,
      entry: validation.entry,
      snapshot: validation.snapshot!,
      errors: [],
      warnings: validation.warnings,
      code: compiled.code,
      ...(validation.declaredCalls
        ? { declaredCalls: validation.declaredCalls }
        : {}),
    };
  }

  private async summarizeCompilable(
    pluginId: string,
    sourceDir: string,
    validation: {
      readonly ok: boolean;
      readonly digest: string;
      readonly root: string;
      readonly entry: string;
      readonly errors: readonly ExtensionDiagnostic[];
      readonly warnings: readonly ExtensionDiagnostic[];
    },
  ): Promise<{
    readonly ok: boolean;
    readonly errors: readonly ExtensionDiagnostic[];
  }> {
    if (!validation.ok) return { ok: false, errors: validation.errors };
    const compiled = await compileExtensionModule({
      root: validation.root,
      entry: validation.entry,
    });
    if (!compiled.ok) return { ok: false, errors: compiled.diagnostics };
    return { ok: true, errors: [] };
  }

  private async activate(
    sessionId: string,
    pluginId: string,
    sourceDir: string,
    options: {
      readonly panes?: ReadonlyMap<string, { readonly title: string }>;
      readonly tier?: "preview" | "installed";
      readonly installedContentDigest?: string;
    },
  ): Promise<
    | {
        readonly ok: true;
        readonly title: string;
        readonly digest: string;
        readonly hooks: readonly HookDescriptor[];
        readonly warnings: readonly ExtensionDiagnostic[];
      }
    | {
        readonly ok: false;
        readonly errors: readonly ExtensionDiagnostic[];
        readonly warnings: readonly ExtensionDiagnostic[];
      }
  > {
    const validation = await this.validateSource(pluginId, sourceDir);
    if (!validation.ok || validation.code === undefined) {
      return { ok: false, errors: validation.errors, warnings: validation.warnings };
    }
    let activationRef: Activation | undefined;
    const worker = new ExtensionWorkerClient(
      (method, args, signal) =>
        this.handleWorkerCall(activationRef, sessionId, pluginId, method, args, signal),
      {
        hostCallExtensionMs: this.timeouts.hostCallExtensionMs,
        hostCallRenewalMs: this.timeouts.hostCallRenewalMs,
        hostCallMaxWaitMs: this.timeouts.hostCallMaxWaitMs,
      },
    );
    const response = await worker.send(
      "load",
      {
        mode: "module",
        pluginId,
        sessionId,
        sourceDir: validation.root,
        code: validation.code,
        digest: validation.digest,
        loadTimeoutMs: this.timeouts.loadMs,
      },
      this.timeouts.loadMs + this.timeouts.graceMs,
    );
    if (!response.ok) {
      worker.kill("Extension load failed.");
      const error = response.error ?? {
        code: "EXTENSION_REGISTER_FAILED",
        message: "Extension failed to load.",
      };
      return {
        ok: false,
        errors: [diagnostic(error.code, error.message)],
        warnings: validation.warnings,
      };
    }
    const hooks = this.validateHooks(response.hooks ?? []);
    if (hooks === undefined) {
      worker.kill("Extension hooks were invalid.");
      return {
        ok: false,
        errors: [
          diagnostic(
            "EXTENSION_REGISTER_SHAPE_INVALID",
            "The extension registered an invalid hook list.",
          ),
        ],
        warnings: validation.warnings,
      };
    }
    const previous = this.activation(sessionId, pluginId);
    if (previous) {
      this.retireActivation(
        sessionId,
        previous,
        previous.tier === "installed"
          ? "Installed extension replaced."
          : "Extension preview replaced.",
      );
    }
    const stored = await this.readStore(sessionId, pluginId);
    const activation: Activation = {
      activationId: this.nextActivationId++,
      tier: options.tier ?? "preview",
      ...(options.installedContentDigest === undefined
        ? {}
        : { installedContentDigest: options.installedContentDigest }),
      pluginId,
      title: validation.title,
      sourceDir: validation.root,
      digest: validation.digest,
      entry: validation.entry,
      ...(validation.declaredCalls
        ? { declaredCalls: validation.declaredCalls }
        : {}),
      hooks,
      worker,
      panes: new Map(options.panes ?? []),
      diagnostics: [],
      console: [],
      commands: new Map(),
      registerCalls: 0,
      store: new Map(Object.entries(stored)),
      renderTargets: new Map(),
      handleSeqs: new Map(),
      pendingStoreChanges: [],
    };
    activationRef = activation;
    this.appendLogs(activation, response.logs ?? []);
    const session = this.sessions.get(sessionId) ?? new Map<string, Activation>();
    session.set(pluginId, activation);
    this.sessions.set(sessionId, session);
    this.restored.add(sessionId);
    await this.dispatchObserve(activation, "session.start", {
      cwd: validation.root,
    }).catch((error) => {
      activation.diagnostics.push(
        diagnostic(
          "EXTENSION_OBSERVE_FAILED",
          error instanceof Error ? error.message : String(error),
        ),
      );
    });
    return { ok: true, title: validation.title, digest: validation.digest, hooks, warnings: validation.warnings };
  }

  private validateHooks(
    candidates: readonly {
      readonly kind?: unknown;
      readonly site?: unknown;
      readonly id?: unknown;
      readonly event?: unknown;
      readonly matcher?: unknown;
      readonly label?: unknown;
    }[],
  ): HookDescriptor[] | undefined {
    const hooks: HookDescriptor[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const kind = candidate.kind ?? "render";
      if (kind === "render") {
        const site = candidate.site;
        if (
          site !== EXTENSION_BAND_SITE &&
          site !== EXTENSION_BAND_LIST_SITE &&
          site !== EXTENSION_PANE_SITE
        ) {
          return undefined;
        }
        const id = candidate.id;
        if (id !== undefined && typeof id !== "string") return undefined;
        if (site !== EXTENSION_PANE_SITE && id !== undefined) return undefined;
        const identity = `render:${site}:${id ?? ""}`;
        if (seen.has(identity)) return undefined;
        seen.add(identity);
        hooks.push({
          kind: "render",
          site,
          ...(id === undefined ? {} : { id }),
          label: typeof candidate.label === "string" ? candidate.label : site,
        });
        continue;
      }
      if (kind !== "observe") return undefined;
      const event = candidate.event;
      if (typeof event !== "string") return undefined;
      const spec = EXTENSION_OBSERVE_EVENT_TABLE.find((entry) => entry.event === event);
      if (!spec) return undefined;
      const matcher: Record<string, string> = {};
      if (candidate.matcher !== undefined) {
        if (
          typeof candidate.matcher !== "object" ||
          candidate.matcher === null ||
          Array.isArray(candidate.matcher)
        ) {
          return undefined;
        }
        for (const [key, value] of Object.entries(
          candidate.matcher as Record<string, unknown>,
        )) {
          if (!(spec.matcherFields as readonly string[]).includes(key)) return undefined;
          if (typeof value !== "string") return undefined;
          matcher[key] = value;
        }
      }
      if (event === "command.run") {
        if (
          typeof matcher.command !== "string" ||
          !EXTENSION_COMMAND_NAME_PATTERN.test(matcher.command)
        ) {
          return undefined;
        }
      }
      hooks.push({
        kind: "observe",
        event,
        ...(Object.keys(matcher).length > 0 ? { matcher } : {}),
        label:
          typeof candidate.label === "string"
            ? candidate.label
            : event + (matcher.command ? `:${matcher.command}` : ""),
      });
    }
    return hooks;
  }

  private async invokeWorker(
    activation: Activation,
    request: Record<string, unknown>,
  ): Promise<WorkerResponse> {
    if (!activation.worker.alive) {
      return {
        ok: false,
        error: {
          code: "EXTENSION_WORKER_CRASHED",
          message: "The extension worker is no longer running.",
        },
      };
    }
    const response = await activation.worker.send(
      "invoke",
      {
        request: {
          ...request,
          syncTimeoutMs: this.timeouts.invokeMs,
          asyncTimeoutMs: this.timeouts.invokeMs,
        },
      },
      this.timeouts.invokeMs * 2 + this.timeouts.graceMs,
    );
    if (
      response.ok &&
      request.action !== "store-change" &&
      activation.pendingStoreChanges.length > 0 &&
      activation.worker.alive
    ) {
      const changes = activation.pendingStoreChanges.splice(0);
      for (const change of changes) {
        const notified = await activation.worker.send(
          "invoke",
          {
            request: {
              action: "store-change",
              change,
              syncTimeoutMs: this.timeouts.invokeMs,
              asyncTimeoutMs: this.timeouts.invokeMs,
            },
          },
          this.timeouts.invokeMs * 2 + this.timeouts.graceMs,
        );
        if (notified.ok) {
          const value = (notified.value ?? {}) as {
            readonly logs?: readonly LogEntry[];
            readonly effects?: readonly ExtensionEffect[];
          };
          this.appendLogs(activation, value.logs ?? []);
          this.applyEffects(activation, value.effects ?? []);
        }
      }
    }
    return response;
  }

  private applyEffects(activation: Activation, effects: readonly ExtensionEffect[]): boolean {
    let changed = false;
    for (const effect of effects) {
      switch (effect.type) {
        case "ui.open":
          if (typeof effect.id === "string" && effect.id.trim()) {
            activation.panes.set(effect.id, {
              title:
                typeof effect.title === "string" && effect.title.trim()
                  ? effect.title
                : effect.id,
            });
            changed = true;
          }
          break;
        case "ui.close":
          if (typeof effect.id === "string" && activation.panes.delete(effect.id)) {
            changed = true;
          }
          break;
        case "ui.toast":
          activation.console.push({
            at: Date.now(),
            level: "toast",
            text: String(effect.text ?? "").slice(0, 2_000),
          });
          break;
        case "ui.invalidate":
          break;
      }
    }
    if (activation.console.length > 100) {
      activation.console.splice(0, activation.console.length - 100);
    }
    return changed;
  }

  private retireActivation(
    sessionId: string,
    activation: Activation,
    reason: string,
  ): void {
    activation.worker.kill(reason);
    const commands = this.commands.get(sessionId);
    if (commands) {
      for (const [key, record] of commands) {
        if (record.activationId === activation.activationId) {
          commands.delete(key);
        }
      }
      if (commands.size === 0) this.commands.delete(sessionId);
    }
  }

  private commandList(sessionId: string): readonly ExtensionCommandView[] {
    return [...(this.commands.get(sessionId)?.values() ?? [])].map(
      ({ activationId: _activationId, ...view }) => view,
    );
  }

  private async dispatchObserve(
    activation: Activation,
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    if (activation.broken) return;
    const hooks = activation.hooks.filter(
      (hook) => hook.kind === "observe" && hook.event === event,
    );
    if (hooks.length === 0) {
      if (event === "ui.close") return;
      if (event === "session.start" || event === "turn.start" || event === "turn.complete") {
        // No observer registered; still a valid lifecycle pass.
      }
      return;
    }
    if (!activation.worker.alive) {
      activation.broken = diagnostic(
        "EXTENSION_WORKER_CRASHED",
        "The extension worker is no longer running.",
      );
      return;
    }
    const response = await this.invokeWorker(activation, {
      action: "observe",
      event,
      payload,
    });
    if (!response.ok) {
      const code = response.error?.code ?? "EXTENSION_OBSERVE_FAILED";
      const failure = diagnostic(
        code === "EXTENSION_TIMEOUT" ? "EXTENSION_TIMEOUT" : "EXTENSION_OBSERVE_FAILED",
        response.error?.message ?? `Extension ${event} hook failed.`,
      );
      activation.diagnostics.push(failure);
      if (code === "EXTENSION_TIMEOUT" || code === "EXTENSION_WORKER_CRASHED") {
        activation.broken = failure;
        activation.worker.kill("Extension observe hook failed.");
      }
      return;
    }
    const value = (response.value ?? {}) as {
      readonly failures?: readonly { readonly code?: string; readonly message?: string }[];
      readonly effects?: readonly ExtensionEffect[];
      readonly logs?: readonly LogEntry[];
    };
    this.appendLogs(activation, value.logs ?? []);
    this.applyEffects(activation, value.effects ?? []);
    for (const failure of value.failures ?? []) {
      activation.diagnostics.push(
        diagnostic(
          failure.code === "EXTENSION_TIMEOUT" ? "EXTENSION_TIMEOUT" : "EXTENSION_OBSERVE_FAILED",
          failure.message ?? `Extension ${event} hook failed.`,
        ),
      );
    }
  }

  private storePath(sessionId: string, pluginId: string): string {
    assertSession(sessionId);
    assertPluginId(pluginId);
    return path.join(this.storesRoot, sessionId, `${pluginId}.json`);
  }

  private async readStore(
    sessionId: string,
    pluginId: string,
  ): Promise<Record<string, unknown>> {
    try {
      const parsed = JSON.parse(
        await readFile(this.storePath(sessionId, pluginId), "utf8"),
      ) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // No store yet.
    }
    return {};
  }

  private async writeStore(
    sessionId: string,
    pluginId: string,
    activation: Activation,
  ): Promise<void> {
    const file = this.storePath(sessionId, pluginId);
    await mkdir(path.dirname(file), { recursive: true });
    const data: Record<string, unknown> = {};
    for (const [key, value] of activation.store) data[key] = value;
    await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }

  private async handleWorkerCall(
    activation: Activation | undefined,
    sessionId: string,
    pluginId: string,
    method: string,
    rawArgs: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const current = activation ? this.activation(sessionId, pluginId) : undefined;
    if (!activation || !current || current.activationId !== activation.activationId) {
      throw new ExtensionHostError("ACTIVATION_RETIRED", "The extension activation is no longer active.");
    }
    const input =
      rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)
        : {};
    if (
      activation.declaredCalls &&
      !hostCallDeclared(activation.declaredCalls, method, input, pluginId)
    ) {
      throw new ExtensionHostError(
        "CALL_NOT_DECLARED",
        `Host call ${method} is not declared in this package's calls list.`,
      );
    }
    switch (method) {
      case "command.register": {
        if (typeof input.name !== "string" || !EXTENSION_COMMAND_NAME_PATTERN.test(input.name)) {
          throw new ExtensionHostError(
            "EXTENSION_COMMAND_NAME_INVALID",
            `command name must match ${EXTENSION_COMMAND_NAME_PATTERN.source}`,
          );
        }
        if (
          typeof input.description !== "string" ||
          input.description.length < 1 ||
          input.description.length > EXTENSION_COMMAND_DESCRIPTION_MAX
        ) {
          throw new ExtensionHostError(
            "ARGUMENT_INVALID",
            `command.register description must be 1-${EXTENSION_COMMAND_DESCRIPTION_MAX} characters`,
          );
        }
        if (
          input.argumentHint !== undefined &&
          (typeof input.argumentHint !== "string" ||
            input.argumentHint.length < 1 ||
            input.argumentHint.length > EXTENSION_COMMAND_ARGUMENT_HINT_MAX)
        ) {
          throw new ExtensionHostError(
            "ARGUMENT_INVALID",
            `command.register argumentHint must be 1-${EXTENSION_COMMAND_ARGUMENT_HINT_MAX} characters`,
          );
        }
        const name = input.name;
        const description = input.description;
        const argumentHint =
          typeof input.argumentHint === "string" ? input.argumentHint : undefined;
        const key = extensionCommandNameKey(name);
        if (EXTENSION_RESERVED_COMMAND_NAMES.has(key)) {
          throw new ExtensionHostError(
            "EXTENSION_COMMAND_NAME_INVALID",
            `command name "${name}" is reserved`,
          );
        }
        const commands = this.commands.get(sessionId) ?? new Map<string, CommandRecord>();
        const held = commands.get(key);
        if (held) {
          if (
            held.activationId === activation.activationId &&
            held.name === name &&
            held.description === description &&
            held.argumentHint === argumentHint
          ) {
            return { command: name };
          }
          throw new ExtensionHostError(
            "COMMAND_NAME_TAKEN",
            `command name "${name}" is already taken`,
          );
        }
        if (commands.size >= EXTENSION_COMMAND_LIMIT_PER_SESSION) {
          throw new ExtensionHostError(
            "COMMAND_LIMIT_REACHED",
            `the session already holds ${EXTENSION_COMMAND_LIMIT_PER_SESSION} plugin commands`,
          );
        }
        if (activation.registerCalls >= EXTENSION_COMMAND_REGISTER_CALLS_PER_ACTIVATION) {
          throw new ExtensionHostError(
            "COMMAND_LIMIT_REACHED",
            `at most ${EXTENSION_COMMAND_REGISTER_CALLS_PER_ACTIVATION} command.register calls per activation`,
          );
        }
        activation.registerCalls += 1;
        const record: CommandRecord = {
          activationId: activation.activationId,
          pluginId,
          name,
          description,
          ...(argumentHint === undefined ? {} : { argumentHint }),
        };
        commands.set(key, record);
        this.commands.set(sessionId, commands);
        activation.commands.set(key, record);
        return { command: name };
      }
      case "command.list":
        return this.commandList(sessionId);
      case "store.get": {
        if (typeof input.key !== "string") {
          throw new ExtensionHostError("ARGUMENT_INVALID", "store.get needs a string key");
        }
        return activation.store.get(input.key);
      }
      case "store.set": {
        if (typeof input.key !== "string") {
          throw new ExtensionHostError("ARGUMENT_INVALID", "store.set needs a string key");
        }
        if (input.key.length > 256) {
          throw new ExtensionHostError("ARGUMENT_INVALID", "store key is too long");
        }
        const value = input.value === undefined ? null : input.value;
        let serialized: string;
        try {
          serialized = JSON.stringify(value);
        } catch {
          throw new ExtensionHostError("ARGUMENT_INVALID", "store value must be JSON data");
        }
        if (serialized.length > 64 * 1024) {
          throw new ExtensionHostError("ARGUMENT_INVALID", "store value is too large");
        }
        activation.store.set(input.key, JSON.parse(serialized));
        activation.pendingStoreChanges.push({
          key: input.key,
          value: JSON.parse(serialized),
        });
        await this.writeStore(sessionId, pluginId, activation);
        return null;
      }
      case "store.delete": {
        if (typeof input.key !== "string") {
          throw new ExtensionHostError("ARGUMENT_INVALID", "store.delete needs a string key");
        }
        if (activation.store.delete(input.key)) {
          activation.pendingStoreChanges.push({ key: input.key, value: undefined });
          await this.writeStore(sessionId, pluginId, activation);
        }
        return null;
      }
      case "store.keys":
        return [...activation.store.keys()];
      case "session.usage": {
        const handler = this.options.handlers?.sessionUsage;
        if (!handler) {
          throw new ExtensionHostError(
            "ARGUMENT_INVALID",
            "session.usage is not available on this host.",
          );
        }
        return await handler(sessionId);
      }
      case "prompt.fill": {
        if (
          typeof input.text !== "string" ||
          input.text.length > 100_000 ||
          (input.mode !== undefined &&
            input.mode !== "replace" &&
            input.mode !== "append")
        ) {
          throw new ExtensionHostError(
            "ARGUMENT_INVALID",
            "prompt.fill takes { text, mode?: 'replace' | 'append' }",
          );
        }
        const text = input.text;
        const mode = input.mode === "append" ? "append" : "replace";
        const handler = this.options.handlers?.promptFill;
        if (!handler) return { written: false, reason: "no-composer" };
        return await handler({
          sessionId,
          pluginId,
          text,
          mode,
          ...(signal ? { signal } : {}),
        });
      }
      case "prompt.suggest": {
        if (
          typeof input.text !== "string" ||
          input.text.trim() === "" ||
          input.text.length > 120 ||
          /[\r\n]/u.test(input.text)
        ) {
          throw new ExtensionHostError(
            "ARGUMENT_INVALID",
            "prompt.suggest takes { text }: non-blank, one line, at most 120 characters",
          );
        }
        const text = input.text;
        const handler = this.options.handlers?.promptSuggest;
        if (!handler) return { isShown: false, reason: "no-composer" };
        return await handler({
          sessionId,
          pluginId,
          text,
          ...(signal ? { signal } : {}),
        });
      }
      case "prompt.read": {
        const handler = this.options.handlers?.promptRead;
        if (!handler) {
          throw new ExtensionHostError(
            "PROMPT_READ_UNAVAILABLE",
            "prompt.read is not available without a live composer.",
          );
        }
        return await handler({
          sessionId,
          pluginId,
          ...(signal ? { signal } : {}),
        });
      }
      case "model.complete": {
        if (typeof input.model !== "string" || input.model.trim() === "") {
          throw new ExtensionHostError("ARGUMENT_INVALID", "model.complete needs a model");
        }
        if (typeof input.prompt !== "string") {
          throw new ExtensionHostError("ARGUMENT_INVALID", "model.complete needs a prompt");
        }
        const handler = this.options.handlers?.modelComplete;
        if (!handler) return { isAnswered: false, reason: "model-unavailable" };
        return await handler({
          sessionId,
          pluginId,
          request: input,
          ...(signal ? { signal } : {}),
        });
      }
      case "mcp.call": {
        if (typeof input.server !== "string" || typeof input.tool !== "string") {
          throw new ExtensionHostError("ARGUMENT_INVALID", "mcp.call needs a server and a tool");
        }
        const authorize = this.options.handlers?.authorize;
        if (authorize) {
          const outcome = await authorize({
            sessionId,
            pluginId,
            action: "mcp.call",
            tier: activation.tier,
            detail: {
              server: input.server,
              tool: input.tool,
              args: input.args,
            },
            ...(signal ? { signal } : {}),
          });
          if (outcome.decision === "deny") {
            throw new ExtensionHostError(
              outcome.code ?? "PERMISSION_DENIED",
              outcome.message ?? "The extension MCP call was denied.",
            );
          }
        }
        const handler = this.options.handlers?.mcpCall;
        if (!handler) {
          throw new ExtensionHostError(
            "ARGUMENT_INVALID",
            "No MCP servers are bound to this extension activation.",
          );
        }
        return await handler({
          sessionId,
          pluginId,
          server: input.server,
          tool: input.tool,
          args: input.args,
          ...(signal ? { signal } : {}),
        });
      }
      case "agent.list": {
        const handler = this.options.handlers?.agentList;
        if (!handler) return [];
        return await handler({
          sessionId,
          pluginId,
          tier: activation.tier,
          ...(signal ? { signal } : {}),
        });
      }
      case "agent.spawn": {
        if (typeof input.prompt !== "string" || input.prompt.trim() === "") {
          throw new ExtensionHostError("ARGUMENT_INVALID", "agent.spawn needs a prompt");
        }
        const handler = this.options.handlers?.agentSpawn;
        if (!handler) {
          throw new ExtensionHostError(
            "AGENT_START_FAILED",
            "Spawning an extension agent is not available on this host.",
          );
        }
        return await handler({
          sessionId,
          pluginId,
          spec: input,
          tier: activation.tier,
          activationId: activation.activationId,
          ...(signal ? { signal } : {}),
        });
      }
      default:
        throw new ExtensionHostError(
          "EXTENSION_EVENT_UNSUPPORTED",
          `Unsupported extension host call: ${method}`,
        );
    }
  }

  private appendLogs(
    activation: Activation,
    logs: readonly LogEntry[],
  ): void {
    for (const entry of logs) {
      if (entry.level === "log" || entry.level === "info" || entry.level === "debug") {
        activation.console.push({ at: Date.now(), level: "console", text: entry.text });
      } else {
        activation.console.push({ at: Date.now(), level: entry.level, text: entry.text });
      }
    }
    if (activation.console.length > 100) {
      activation.console.splice(0, activation.console.length - 100);
    }
  }

  private async renderViews(sessionId: string): Promise<ExtensionView> {
    const session = this.sessions.get(sessionId);
    const startDiagnostics = this.sessionDiagnostics.get(sessionId) ?? [];
    if (!session) {
      return {
        band: null,
        panes: [],
        commands: this.commandList(sessionId),
        diagnostics: [...startDiagnostics],
      };
    }
    for (const activation of session.values()) activation.handleSeqs.clear();
    let rows: ExtensionBandRowView[] = [];
    const panes: ExtensionPaneView[] = [];
    for (const activation of session.values()) {
      if (activation.broken) continue;
      const bandHook = activation.hooks.find(
        (hook) => hook.kind === "render" && hook.site === EXTENSION_BAND_SITE,
      );
      const targets: Array<{ readonly site: "above-prompt" } | { readonly site: "pane"; readonly id: string }> = [];
      if (bandHook) targets.push({ site: EXTENSION_BAND_SITE });
      const paneEntries = [...activation.panes.entries()];
      for (const [paneId] of paneEntries) {
        const hook = activation.hooks.find(
          (entry) =>
            entry.kind === "render" &&
            entry.site === EXTENSION_PANE_SITE &&
            (entry.id === undefined || entry.id === paneId),
        );
        if (hook) targets.push({ site: EXTENSION_PANE_SITE, id: paneId });
      }
      let results: RenderTargetResult[] = [];
      if (targets.length > 0) {
        const response = await this.invokeWorker(activation, {
          action: "render-batch",
          targets,
        });
        if (!response.ok) {
          const code = response.error?.code ?? "EXTENSION_RUNTIME_ERROR";
          const failure = diagnostic(
            code === "EXTENSION_TIMEOUT"
              ? "EXTENSION_TIMEOUT"
              : "EXTENSION_RENDER_FAILED",
            response.error?.message ?? "Extension render failed.",
          );
          activation.diagnostics.push(failure);
          if (code === "EXTENSION_TIMEOUT" || code === "EXTENSION_WORKER_CRASHED") {
            activation.broken = failure;
            activation.worker.kill("Extension render failed.");
          }
          continue;
        }
        const value = (response.value ?? {}) as {
          results?: RenderTargetResult[];
          effects?: ExtensionEffect[];
          logs?: LogEntry[];
        };
        results = value.results ?? [];
        const effectsChanged = this.applyEffects(activation, value.effects ?? []);
        this.appendLogs(activation, value.logs ?? []);
        if (effectsChanged) await this.saveRecord(sessionId);
      }
      let resultIndex = 0;
      if (bandHook) {
        const result = results[resultIndex];
        resultIndex += 1;
        if (result && result.matched !== false) {
          if (result.error) {
            activation.diagnostics.push(
              diagnostic("EXTENSION_RENDER_FAILED", result.error.message),
            );
          } else if (result.tree !== null && result.tree !== undefined) {
            const validated = validateExtensionTree(result.tree, {
              elements: EXTENSION_BAND_ELEMENTS,
            });
            if (validated.ok) {
              const renderSeq = this.assignRenderSeq(
                activation,
                "band",
                validated.tree,
              );
              rows.push({
                pluginId: activation.pluginId,
                title: activation.title,
                tree: validated.tree,
                renderSeq,
              });
            } else {
              activation.diagnostics.push(
                diagnostic(
                  "EXTENSION_TREE_INVALID",
                  `${validated.path.join(".")}: ${validated.message}`,
                ),
              );
            }
          }
        }
      }
      for (const [paneId, pane] of paneEntries) {
        const hook = activation.hooks.find(
          (entry) =>
            entry.kind === "render" &&
            entry.site === EXTENSION_PANE_SITE &&
            (entry.id === undefined || entry.id === paneId),
        );
        if (!hook) {
          const fallbackTree: ExtensionTree = {
            type: "Text",
            props: { tone: "muted" },
            children: ["这个扩展还没有渲染该侧栏内容。"],
          };
          panes.push({
            pluginId: activation.pluginId,
            paneId,
            title: pane.title,
            tree: fallbackTree,
            renderSeq: this.assignRenderSeq(
              activation,
              `pane:${paneId}`,
              fallbackTree,
            ),
          });
          continue;
        }
        const result = results[resultIndex];
        resultIndex += 1;
        if (!result || result.matched === false) continue;
        if (result.error) {
          activation.diagnostics.push(
            diagnostic("EXTENSION_RENDER_FAILED", result.error.message),
          );
          continue;
        }
        if (result.tree === null || result.tree === undefined) continue;
        const validated = validateExtensionTree(result.tree, {
          elements: EXTENSION_PANE_ELEMENTS,
        });
        if (validated.ok) {
          panes.push({
            pluginId: activation.pluginId,
            paneId,
            title: pane.title,
            tree: validated.tree,
            renderSeq: this.assignRenderSeq(
              activation,
              `pane:${paneId}`,
              validated.tree,
            ),
          });
        } else {
          activation.diagnostics.push(
            diagnostic(
              "EXTENSION_TREE_INVALID",
              `${validated.path.join(".")}: ${validated.message}`,
            ),
          );
        }
      }
    }
    rows = await this.applyBandListLayers(sessionId, session, rows);
    const diagnostics = [
      ...startDiagnostics,
      ...[...session.values()].flatMap((activation) => activation.diagnostics),
    ].slice(-100);
    for (const row of rows) {
      const activation = session.get(row.pluginId);
      if (activation) this.collectHandleSeqs(activation, row.tree, row.renderSeq);
    }
    for (const pane of panes) {
      const activation = session.get(pane.pluginId);
      if (activation) this.collectHandleSeqs(activation, pane.tree, pane.renderSeq);
    }
    return {
      band: rows.length > 0 ? { rows } : null,
      panes,
      commands: this.commandList(sessionId),
      diagnostics,
    };
  }

  private assignRenderSeq(
    activation: Activation,
    key: string,
    tree: ExtensionTree,
  ): number {
    const signature = JSON.stringify(tree);
    const prior = activation.renderTargets.get(key);
    if (prior && prior.signature === signature) return prior.seq;
    const seq = this.nextRenderSeq++;
    activation.renderTargets.set(key, { seq, signature });
    return seq;
  }

  private collectHandleSeqs(
    activation: Activation,
    tree: ExtensionTree,
    seq: number,
  ): void {
    const visit = (node: ExtensionTree): void => {
      if (typeof node === "string") return;
      for (const value of Object.values(node.props ?? {})) {
        if (
          value &&
          typeof value === "object" &&
          !Array.isArray(value) &&
          typeof (value as { plugin?: unknown }).plugin === "string" &&
          typeof (value as { handle?: unknown }).handle === "number"
        ) {
          activation.handleSeqs.set(
            (value as { handle: number }).handle,
            seq,
          );
        }
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  }

  private async applyBandListLayers(
    sessionId: string,
    session: Map<string, Activation>,
    initialRows: readonly ExtensionBandRowView[],
  ): Promise<ExtensionBandRowView[]> {
    let rows: ExtensionBandRowView[] = [...initialRows];
    for (const activation of session.values()) {
      if (activation.broken) continue;
      const hook = activation.hooks.find(
        (entry) =>
          entry.kind === "render" && entry.site === EXTENSION_BAND_LIST_SITE,
      );
      if (!hook) continue;
      const response = await this.invokeWorker(activation, {
        action: "render-batch",
        targets: [
          {
            site: EXTENSION_BAND_LIST_SITE,
            rows: rows.map((row) => ({ plugin: row.pluginId, tree: row.tree })),
          },
        ],
      });
      if (!response.ok) {
        const code = response.error?.code ?? "EXTENSION_RUNTIME_ERROR";
        const failure = diagnostic(
          code === "EXTENSION_TIMEOUT"
            ? "EXTENSION_TIMEOUT"
            : "EXTENSION_RENDER_FAILED",
          response.error?.message ?? "Extension band list layer failed.",
        );
        activation.diagnostics.push(failure);
        if (code === "EXTENSION_TIMEOUT" || code === "EXTENSION_WORKER_CRASHED") {
          activation.broken = failure;
          activation.worker.kill("Extension band list layer failed.");
        }
        continue;
      }
      const value = (response.value ?? {}) as {
        results?: RenderTargetResult[];
        effects?: ExtensionEffect[];
        logs?: LogEntry[];
      };
      this.appendLogs(activation, value.logs ?? []);
      if (this.applyEffects(activation, value.effects ?? [])) {
        await this.saveRecord(sessionId);
      }
      const result = value.results?.[0];
      if (!result || result.matched === false) continue;
      if (result.error) {
        activation.diagnostics.push(
          diagnostic("EXTENSION_RENDER_FAILED", result.error.message),
        );
        continue;
      }
      if (result.shadowed === true) {
        activation.diagnostics.push(
          warning(
            "EXTENSION_SHADOWING",
            "An above-prompt-list layer returned without calling next(e), hiding the rows below it.",
          ),
        );
      }
      if (Array.isArray(result.rows)) {
        const nextRows: ExtensionBandRowView[] = [];
        let invalid: string | undefined;
        for (const candidate of result.rows) {
          if (
            !candidate ||
            typeof candidate !== "object" ||
            typeof (candidate as { plugin?: unknown }).plugin !== "string" ||
            !(candidate as { plugin: string }).plugin.trim()
          ) {
            invalid = "above-prompt-list row must have a plugin id";
            break;
          }
          const pluginId = (candidate as { plugin: string }).plugin;
          const validated = validateExtensionTree(
            (candidate as { tree?: unknown }).tree,
            { elements: EXTENSION_BAND_ELEMENTS },
          );
          if (!validated.ok) {
            invalid = `${validated.path.join(".")}: ${validated.message}`;
            break;
          }
          const signature = JSON.stringify(validated.tree);
          const prior = rows.find(
            (row) => row.pluginId === pluginId && JSON.stringify(row.tree) === signature,
          );
          const owner = session.get(pluginId);
          const renderSeq =
            prior?.renderSeq ??
            (owner
              ? this.assignRenderSeq(owner, "band", validated.tree)
              : this.assignRenderSeq(activation, "band-list", validated.tree));
          nextRows.push({
            pluginId,
            title:
              prior?.title ??
              owner?.title ??
              pluginId,
            tree: validated.tree,
            renderSeq,
          });
        }
        if (invalid) {
          activation.diagnostics.push(
            diagnostic("EXTENSION_ROWS_INVALID", invalid),
          );
          continue;
        }
        rows = nextRows;
      } else if (result.tree !== null && result.tree !== undefined) {
        const validated = validateExtensionTree(result.tree, {
          elements: EXTENSION_BAND_ELEMENTS,
        });
        if (!validated.ok) {
          activation.diagnostics.push(
            diagnostic(
              "EXTENSION_TREE_INVALID",
              `${validated.path.join(".")}: ${validated.message}`,
            ),
          );
          continue;
        }
        const renderSeq = this.assignRenderSeq(
          activation,
          "band-list",
          validated.tree,
        );
        rows = [
          {
            pluginId: activation.pluginId,
            title: activation.title,
            tree: validated.tree,
            renderSeq,
          },
        ];
      }
    }
    return rows;
  }

  private async runTestFile(input: {
    readonly pluginId: string;
    readonly sessionId: string;
    readonly sourceDir: string;
    readonly digest: string;
    readonly file: string;
    readonly code: string;
  }): Promise<{ readonly passed: number; readonly failed: number; readonly file: Record<string, unknown> }> {
    const tests: Array<Record<string, unknown>> = [];
    let passed = 0;
    let failed = 0;
    let worker: ExtensionWorkerClient | undefined;
    const loadWorker = async (): Promise<{ ok: true; names: string[] } | { ok: false; diagnostic: ExtensionDiagnostic }> => {
      const client = new ExtensionWorkerClient();
      const load = await client.send(
        "load",
        {
          mode: "test",
          pluginId: input.pluginId,
          sessionId: input.sessionId,
          sourceDir: input.sourceDir,
          code: input.code,
          digest: input.digest,
          loadTimeoutMs: this.timeouts.loadMs,
        },
        this.timeouts.loadMs + this.timeouts.graceMs,
      );
      if (!load.ok) {
        client.kill("Test load failed.");
        const error = load.error ?? { code: "EXTENSION_REGISTER_FAILED", message: "Test module failed to load." };
        return { ok: false, diagnostic: diagnostic(error.code, error.message) };
      }
      const listed = await client.send(
        "invoke",
        { request: { action: "test-list", syncTimeoutMs: this.timeouts.invokeMs, asyncTimeoutMs: this.timeouts.invokeMs } },
        this.timeouts.invokeMs + this.timeouts.graceMs,
      );
      if (!listed.ok) {
        client.kill("Test list failed.");
        const error = listed.error ?? { code: "EXTENSION_RUNTIME_ERROR", message: "Could not list tests." };
        return { ok: false, diagnostic: diagnostic(error.code, error.message) };
      }
      const value = (listed.value ?? {}) as { names?: unknown };
      const list = Array.isArray(value.names) ? value.names.filter((name): name is string => typeof name === "string") : [];
      worker = client;
      return { ok: true, names: list };
    };
    const initial = await loadWorker();
    if (!initial.ok) {
      return {
        passed: 0,
        failed: 1,
        file: { file: input.file, diagnostics: [initial.diagnostic], tests: [] },
      };
    }
    const testNames = initial.names;
    for (let index = 0; index < testNames.length; index += 1) {
      if (!worker) {
        const reloaded = await loadWorker();
        if (!reloaded.ok) {
          for (let rest = index; rest < testNames.length; rest += 1) {
            tests.push({
              name: testNames[rest],
              status: "failed",
              durationMs: 0,
              error: reloaded.diagnostic.message,
            });
            failed += 1;
          }
          break;
        }
      }
      const currentWorker = worker!;
      const response = await currentWorker.send(
        "invoke",
        {
          request: {
            action: "test-run",
            index,
            syncTimeoutMs: this.timeouts.testMs,
            asyncTimeoutMs: this.timeouts.testMs,
          },
        },
        this.timeouts.testMs + this.timeouts.graceMs,
      );
      const name = testNames[index] ?? `test ${index + 1}`;
      if (!response.ok) {
        const error = response.error ?? { code: "EXTENSION_RUNTIME_ERROR", message: "Test failed." };
        tests.push({
          name,
          status: "failed",
          durationMs: 0,
          error: error.code === "EXTENSION_TIMEOUT"
            ? `Test "${name}" timed out after ${this.timeouts.testMs} ms.`
            : error.message,
        });
        failed += 1;
        currentWorker.kill("Test run failed.");
        worker = undefined;
        continue;
      }
      const value = (response.value ?? {}) as {
        status?: unknown;
        durationMs?: unknown;
        error?: { message?: unknown; code?: unknown };
      };
      if (value.status === "passed") {
        tests.push({
          name,
          status: "passed",
          durationMs: typeof value.durationMs === "number" ? value.durationMs : 0,
        });
        passed += 1;
      } else {
        const message =
          typeof value.error?.message === "string"
            ? value.error.message
            : "Test failed.";
        tests.push({
          name,
          status: "failed",
          durationMs: typeof value.durationMs === "number" ? value.durationMs : 0,
          error: message,
        });
        failed += 1;
      }
    }
    worker?.kill("Test file finished.");
    return { passed, failed, file: { file: input.file, tests } };
  }

  private async ensureRestored(sessionId: string): Promise<void> {
    if (this.deletedSessions.has(sessionId)) return;
    if (this.restored.has(sessionId)) return;
    const generation = this.generation(sessionId);
    this.restored.add(sessionId);
    let records: PreviewRecord[];
    try {
      const parsed = JSON.parse(await readFile(this.recordPath(sessionId), "utf8")) as unknown;
      records = Array.isArray(parsed) ? (parsed as PreviewRecord[]) : [];
    } catch {
      records = [];
    }
    for (const record of records) {
      if (this.generation(sessionId) !== generation) return;
      if (
        !record ||
        typeof record.pluginId !== "string" ||
        typeof record.sourceDir !== "string" ||
        typeof record.digest !== "string"
      ) {
        continue;
      }
      try {
        assertPluginId(record.pluginId);
      } catch {
        continue;
      }
      const panes = new Map<string, { readonly title: string }>();
      for (const pane of record.openPanes ?? []) {
        if (pane && typeof pane.id === "string") {
          panes.set(pane.id, {
            title: typeof pane.title === "string" ? pane.title : pane.id,
          });
        }
      }
      const outcome = await this.activate(sessionId, record.pluginId, record.sourceDir, { panes });
      if (this.generation(sessionId) !== generation) {
        const restored = this.activation(sessionId, record.pluginId);
        if (restored) {
          this.retireActivation(sessionId, restored, "Session changed during restore.");
          this.sessions.get(sessionId)?.delete(record.pluginId);
        }
        return;
      }
      if (!outcome.ok) {
        const list = this.sessionDiagnostics.get(sessionId) ?? [];
        list.push(...outcome.errors);
        this.sessionDiagnostics.set(sessionId, list.slice(-50));
      }
    }
    if (this.generation(sessionId) === generation) {
      await this.syncInstalled(sessionId);
    }
  }

  private async saveRecord(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    const records: PreviewRecord[] = [];
    if (session) {
      for (const activation of session.values()) {
        if (activation.tier !== "preview") continue;
        records.push({
          pluginId: activation.pluginId,
          title: activation.title,
          sourceDir: activation.sourceDir,
          digest: activation.digest,
          entry: activation.entry,
          openPanes: [...activation.panes.entries()].map(([id, pane]) => ({
            id,
            title: pane.title,
          })),
        });
      }
    }
    await mkdir(this.recordsRoot, { recursive: true });
    if (records.length === 0) {
      await rm(this.recordPath(sessionId), { force: true }).catch(() => undefined);
      return;
    }
    await writeFile(
      this.recordPath(sessionId),
      `${JSON.stringify(records, null, 2)}\n`,
      "utf8",
    );
  }

  private async removeRecordEntry(sessionId: string, pluginId: string): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.recordPath(sessionId), "utf8")) as unknown;
      if (!Array.isArray(parsed)) return;
      const remaining = (parsed as PreviewRecord[]).filter(
        (record) => record.pluginId !== pluginId,
      );
      if (remaining.length === parsed.length) return;
      if (remaining.length === 0) {
        await rm(this.recordPath(sessionId), { force: true });
      } else {
        await writeFile(
          this.recordPath(sessionId),
          `${JSON.stringify(remaining, null, 2)}\n`,
          "utf8",
        );
      }
    } catch {
      // No record to remove.
    }
  }
}

interface ExtensionEffect {
  readonly type?: unknown;
  readonly id?: unknown;
  readonly title?: unknown;
  readonly text?: unknown;
}

interface LogEntry {
  readonly level: string;
  readonly text: string;
}

interface RenderTargetResult {
  readonly matched?: boolean;
  readonly tree?: unknown;
  readonly rows?: readonly unknown[];
  readonly passedNext?: boolean;
  readonly shadowed?: boolean;
  readonly error?: { readonly message: string };
}

export function createExtensionService(options: CreateExtensionServiceOptions): ExtensionService {
  return new ExtensionService(options);
}

function measurementChanged(
  previous: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>>,
): boolean {
  return (["window", "tokens", "percent"] as const).some(
    (key) => !Object.is(previous[key], current[key]),
  );
}

function hostCallDeclared(
  declared: readonly ExtensionDeclaredCall[],
  qualified: string,
  input: Readonly<Record<string, unknown>>,
  pluginId: string,
): boolean {
  const dot = qualified.indexOf(".");
  if (dot <= 0) return false;
  const domain = qualified.slice(0, dot);
  const method = qualified.slice(dot + 1);
  const server = typeof input.server === "string" ? input.server : undefined;
  const tool = typeof input.tool === "string" ? input.tool : undefined;
  return declared.some((call) => {
    if (call.domain !== domain || call.method !== method) return false;
    if (call.server !== undefined) {
      if (server === undefined) return false;
      const matchesServer =
        server === call.server ||
        server === `${pluginId}/${call.server}` ||
        server.endsWith(`/${call.server}`);
      if (!matchesServer) return false;
    }
    if (call.tool !== undefined && tool !== call.tool) return false;
    return true;
  });
}
