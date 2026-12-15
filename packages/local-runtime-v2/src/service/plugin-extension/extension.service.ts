import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  EXTENSION_BAND_ELEMENTS,
  EXTENSION_BAND_SITE,
  EXTENSION_PANE_ELEMENTS,
  EXTENSION_PANE_SITE,
  validateExtensionTree,
  type ExtensionDiagnostic,
  type ExtensionTree,
} from "@mavis/shared/plugin-extension";
import { EXTENSION_DEV_ROOT_SEGMENTS } from "@mavis/permission";

import { compileExtensionModule, compileExtensionTest } from "./compile.js";
import { diagnostic, ExtensionHostError } from "./extension-errors.js";
import {
  assertPluginId,
  assertSession,
  EXTENSION_TEST_FILE,
  validateExtensionPackage,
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

export interface ExtensionBandRowView {
  readonly pluginId: string;
  readonly title: string;
  readonly tree: ExtensionTree;
}

export interface ExtensionPaneView {
  readonly pluginId: string;
  readonly paneId: string;
  readonly title: string;
  readonly tree: ExtensionTree;
}

export interface ExtensionView {
  readonly band: { readonly rows: readonly ExtensionBandRowView[] } | null;
  readonly panes: readonly ExtensionPaneView[];
  readonly diagnostics: readonly ExtensionDiagnostic[];
}

export interface ExtensionUiRequest {
  readonly action: "read" | "press" | "closePane";
  readonly sessionId: string;
  readonly pluginId?: string;
  readonly handle?: number;
  readonly value?: string | boolean;
  readonly gesture?: "press" | "input" | "select" | "change";
  readonly paneId?: string;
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
}

export interface CreateExtensionServiceOptions {
  readonly dataDir: string;
  readonly timeouts?: ExtensionWorkerTimeouts;
}

interface HookDescriptor {
  readonly site: "above-prompt" | "pane";
  readonly id?: string;
  readonly label: string;
}

interface Activation {
  readonly pluginId: string;
  readonly title: string;
  readonly sourceDir: string;
  readonly digest: string;
  readonly entry: string;
  hooks: HookDescriptor[];
  readonly worker: ExtensionWorkerClient;
  readonly panes: Map<string, { readonly title: string }>;
  readonly diagnostics: ExtensionDiagnostic[];
  readonly console: Array<{ readonly at: number; readonly level: string; readonly text: string }>;
  broken?: ExtensionDiagnostic;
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
  private readonly timeouts: ResolvedTimeouts;
  private readonly sessions = new Map<string, Map<string, Activation>>();
  private readonly restored = new Set<string>();
  private readonly sessionDiagnostics = new Map<string, ExtensionDiagnostic[]>();

  constructor(private readonly options: CreateExtensionServiceOptions) {
    this.devRoot = path.join(options.dataDir, ...EXTENSION_DEV_ROOT_SEGMENTS);
    this.recordsRoot = path.join(options.dataDir, "plugin-extension-previews");
    this.timeouts = {
      loadMs: options.timeouts?.loadMs ?? 1_500,
      invokeMs: options.timeouts?.invokeMs ?? 1_500,
      testMs: options.timeouts?.testMs ?? 5_000,
      graceMs: options.timeouts?.graceMs ?? 700,
    };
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
      activation.worker.kill("Extension preview withdrawn.");
      session?.delete(request.pluginId);
      if (session?.size === 0) this.sessions.delete(sessionId);
      await this.saveRecord(sessionId);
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
    if (request.action === "read") {
      return await this.renderViews(request.sessionId);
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
    if (activation.panes.delete(request.paneId)) {
      await this.saveRecord(request.sessionId);
    }
    return await this.renderViews(request.sessionId);
  }

  /** Reloads previews whose source changed since activation (turn-end lifecycle hook). */
  async reloadSession(
    sessionId: string,
  ): Promise<readonly Record<string, unknown>[]> {
    assertSession(sessionId);
    await this.ensureRestored(sessionId);
    const results: Record<string, unknown>[] = [];
    const session = this.sessions.get(sessionId);
    if (!session) return results;
    for (const [pluginId, activation] of [...session.entries()]) {
      const validation = await this.validateSource(pluginId, activation.sourceDir);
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
      if (outcome.ok) {
        await this.saveRecord(sessionId);
        results.push({ status: "reloaded", pluginId });
      } else {
        activation.diagnostics.push(...outcome.errors);
        results.push({ status: "kept", pluginId, diagnostics: outcome.errors });
      }
    }
    return results;
  }

  /** Stops previews and removes their persisted records and dev directory. */
  async deleteSession(sessionId: string): Promise<void> {
    assertSession(sessionId);
    const session = this.sessions.get(sessionId);
    if (session) {
      for (const activation of session.values()) {
        activation.worker.kill("Session deleted.");
      }
      this.sessions.delete(sessionId);
    }
    this.restored.delete(sessionId);
    this.sessionDiagnostics.delete(sessionId);
    await rm(this.recordPath(sessionId), { force: true }).catch(() => undefined);
    await rm(this.sessionDir(sessionId), { recursive: true, force: true }).catch(
      () => undefined,
    );
  }

  dispose(): void {
    for (const session of this.sessions.values()) {
      for (const activation of session.values()) {
        activation.worker.kill("Extension service disposed.");
      }
    }
    this.sessions.clear();
    this.restored.clear();
    this.sessionDiagnostics.clear();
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
    options: { readonly panes?: ReadonlyMap<string, { readonly title: string }> },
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
    const worker = new ExtensionWorkerClient();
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
    if (previous) previous.worker.kill("Extension preview replaced.");
    const activation: Activation = {
      pluginId,
      title: validation.title,
      sourceDir: validation.root,
      digest: validation.digest,
      entry: validation.entry,
      hooks,
      worker,
      panes: new Map(options.panes ?? []),
      diagnostics: [],
      console: [],
    };
    this.appendLogs(activation, response.logs ?? []);
    const session = this.sessions.get(sessionId) ?? new Map<string, Activation>();
    session.set(pluginId, activation);
    this.sessions.set(sessionId, session);
    return { ok: true, title: validation.title, digest: validation.digest, hooks, warnings: validation.warnings };
  }

  private validateHooks(
    candidates: readonly { readonly site?: unknown; readonly id?: unknown; readonly label?: unknown }[],
  ): HookDescriptor[] | undefined {
    const hooks: HookDescriptor[] = [];
    const seen = new Set<string>();
    for (const candidate of candidates) {
      const site = candidate.site;
      if (site !== EXTENSION_BAND_SITE && site !== EXTENSION_PANE_SITE) return undefined;
      const id = candidate.id;
      if (id !== undefined && typeof id !== "string") return undefined;
      if (site === EXTENSION_BAND_SITE && id !== undefined) return undefined;
      const identity = `${site}:${id ?? ""}`;
      if (seen.has(identity)) return undefined;
      seen.add(identity);
      hooks.push({
        site,
        ...(id === undefined ? {} : { id }),
        label: typeof candidate.label === "string" ? candidate.label : site,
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
      return { band: null, panes: [], diagnostics: [...startDiagnostics] };
    }
    const rows: ExtensionBandRowView[] = [];
    const panes: ExtensionPaneView[] = [];
    for (const activation of session.values()) {
      if (activation.broken) continue;
      const bandHook = activation.hooks.find((hook) => hook.site === EXTENSION_BAND_SITE);
      const targets: Array<{ readonly site: "above-prompt" } | { readonly site: "pane"; readonly id: string }> = [];
      if (bandHook) targets.push({ site: EXTENSION_BAND_SITE });
      const paneEntries = [...activation.panes.entries()];
      for (const [paneId] of paneEntries) {
        const hook = activation.hooks.find(
          (entry) =>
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
              rows.push({ pluginId: activation.pluginId, title: activation.title, tree: validated.tree });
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
            entry.site === EXTENSION_PANE_SITE &&
            (entry.id === undefined || entry.id === paneId),
        );
        if (!hook) {
          panes.push({
            pluginId: activation.pluginId,
            paneId,
            title: pane.title,
            tree: { type: "Text", props: { tone: "muted" }, children: ["这个扩展还没有渲染该侧栏内容。"] },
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
    const diagnostics = [
      ...startDiagnostics,
      ...[...session.values()].flatMap((activation) => activation.diagnostics),
    ].slice(-100);
    return {
      band: rows.length > 0 ? { rows } : null,
      panes,
      diagnostics,
    };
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
    if (this.restored.has(sessionId)) return;
    this.restored.add(sessionId);
    let records: PreviewRecord[];
    try {
      const parsed = JSON.parse(await readFile(this.recordPath(sessionId), "utf8")) as unknown;
      records = Array.isArray(parsed) ? (parsed as PreviewRecord[]) : [];
    } catch {
      records = [];
    }
    for (const record of records) {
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
      if (!outcome.ok) {
        const list = this.sessionDiagnostics.get(sessionId) ?? [];
        list.push(...outcome.errors);
        this.sessionDiagnostics.set(sessionId, list.slice(-50));
      }
    }
  }

  private async saveRecord(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    const records: PreviewRecord[] = [];
    if (session) {
      for (const activation of session.values()) {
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
  readonly error?: { readonly message: string };
}

export function createExtensionService(options: CreateExtensionServiceOptions): ExtensionService {
  return new ExtensionService(options);
}
