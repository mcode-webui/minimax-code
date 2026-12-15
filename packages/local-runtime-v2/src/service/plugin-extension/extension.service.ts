import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

import {
  EXTENSION_BAND_ELEMENTS,
  EXTENSION_BAND_SITE,
  EXTENSION_PANE_ELEMENTS,
  EXTENSION_PANE_SITE,
  EXTENSION_RENDER_EVENT,
  validateExtensionTree,
  type ExtensionDiagnostic,
  type ExtensionTree,
} from "@mavis/shared/plugin-extension";

const PLUGIN_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;
const SESSION_SEGMENT = /^[A-Za-z0-9._-]+$/u;
const MODULE_SUFFIX = /\.(?:js|mjs|cjs|jsx|ts|mts|cts|tsx)$/u;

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

export class ExtensionHostError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ExtensionHostError";
    this.code = code;
  }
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
  readonly paneId?: string;
}

interface Hook {
  readonly site: "above-prompt" | "pane";
  readonly id?: string;
  readonly run: (ctx: unknown, event: unknown) => unknown;
  readonly label: string;
}

interface Activation {
  readonly pluginId: string;
  readonly title: string;
  readonly sourceDir: string;
  readonly digest: string;
  readonly hooks: readonly Hook[];
  readonly state: Map<string, unknown>;
  readonly panes: Map<string, { readonly title: string }>;
  readonly handles: Map<number, () => unknown>;
  nextHandle: number;
  readonly diagnostics: ExtensionDiagnostic[];
  readonly console: Array<{ readonly level: string; readonly text: string }>;
}

interface PackageValidation {
  readonly ok: boolean;
  readonly title: string;
  readonly digest: string;
  readonly hooks: readonly Hook[];
  readonly errors: readonly ExtensionDiagnostic[];
  readonly warnings: readonly ExtensionDiagnostic[];
}

const SCAFFOLD_REGISTER = `type On = (event: string, matcher: Record<string, unknown>, hook: (ctx: any, event: any) => unknown) => void;
type Register = (on: On) => void;
export const register: Register = (on) => {
  on("ui.render", { site: "above-prompt" }, (ctx) => {
    const count = Number(ctx.state.get("count") ?? 0);
    return h("Box", { direction: "row", gap: "s", align: "center" }, [
      h("Tag", { label: "extension", tone: "accent" }),
      h("Text", { size: "s" }, "Hello extension"),
      h("Button", {
        label: "Count " + count,
        onPress: () => { ctx.state.set("count", count + 1); },
      }),
    ]);
  });
};
`;

function diagnostic(
  code: string,
  message: string,
  extra: Partial<ExtensionDiagnostic> = {},
): ExtensionDiagnostic {
  return { level: "error", code, message, fix: "Read the extension-creator skill and update the package.", ...extra };
}

function warning(code: string, message: string, extra: Partial<ExtensionDiagnostic> = {}): ExtensionDiagnostic {
  return { level: "warning", code, message, fix: "Review the extension package.", ...extra };
}

function assertPluginId(pluginId: string): void {
  if (!PLUGIN_ID.test(pluginId)) {
    throw new ExtensionHostError("SOURCE_PATH_INVALID", "pluginId must be a plugin name like sprint-board");
  }
}

function assertSession(sessionId: string): void {
  if (!sessionId || !SESSION_SEGMENT.test(sessionId) || sessionId === "." || sessionId === "..") {
    throw new ExtensionHostError("SOURCE_PATH_INVALID", "session id must be a plain conversation id");
  }
}

function errorDiagnostics(error: unknown): ExtensionDiagnostic[] {
  if (error instanceof ExtensionHostError) {
    return [diagnostic(error.code, error.message)];
  }
  return [diagnostic("EXTENSION_REGISTER_FAILED", error instanceof Error ? error.message : String(error))];
}

function hookLabel(hook: Hook): string {
  return hook.site === "pane" ? `${hook.site}${hook.id ? `:${hook.id}` : ""}` : hook.site;
}

export interface CreateExtensionServiceOptions {
  readonly dataDir: string;
}

/** Minimal host/preview/renderer backend for WebUI plugin extensions. */
export class ExtensionService {
  private readonly devRoot: string;
  private readonly sessions = new Map<string, Map<string, Activation>>();

  constructor(private readonly options: CreateExtensionServiceOptions) {
    this.devRoot = path.join(options.dataDir, "plugin-extension-dev");
  }

  private sessionDir(sessionId: string): string {
    assertSession(sessionId);
    return path.join(this.devRoot, sessionId);
  }

  private devDirectory(sessionId: string, pluginId: string): string {
    assertPluginId(pluginId);
    return path.join(this.sessionDir(sessionId), pluginId);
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
    const writeIfMissing = async (file: string, content: string): Promise<void> => {
      const present = await stat(file).then((value) => value.isFile()).catch(() => false);
      if (!present) await writeFile(file, content, "utf8");
    };
    await writeIfMissing(
      manifestPath,
      `${JSON.stringify({ name: request.pluginId, title, hooks: ["hooks/hooks.json"] }, null, 2)}\n`,
    );
    await writeIfMissing(
      hooksPath,
      `${JSON.stringify({ modules: ["./register.tsx"] }, null, 2)}\n`,
    );
    await writeIfMissing(registerPath, SCAFFOLD_REGISTER);
    return {
      pluginId: request.pluginId,
      packagePath,
      files: [
        ".minimax-plugin/plugin.json",
        "hooks/hooks.json",
        "hooks/register.tsx",
      ],
    };
  }

  async preview(
    sessionId: string,
    request: { readonly pluginId: string; readonly sourcePath?: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    assertSession(sessionId);
    const sourceDir = request.sourcePath
      ? path.resolve(request.sourcePath)
      : this.devDirectory(sessionId, request.pluginId);
    if (request.sourcePath && !path.isAbsolute(request.sourcePath)) {
      throw new ExtensionHostError("SOURCE_PATH_INVALID", "sourcePath must be an absolute package directory");
    }
    const validation = await this.validatePackage(request.pluginId, sourceDir);
    if (!validation.ok) {
      return {
        status: "invalid",
        pluginId: request.pluginId,
        errors: validation.errors,
        warnings: validation.warnings,
      };
    }
    const activation: Activation = {
      pluginId: request.pluginId,
      title: validation.title,
      sourceDir,
      digest: validation.digest,
      hooks: validation.hooks,
      state: new Map(),
      panes: new Map(),
      handles: new Map(),
      nextHandle: 1,
      diagnostics: [],
      console: [],
    };
    const session = this.sessions.get(sessionId) ?? new Map<string, Activation>();
    session.set(request.pluginId, activation);
    this.sessions.set(sessionId, session);
    return {
      status: "activated",
      pluginId: request.pluginId,
      entries: validation.hooks.map(hookLabel),
      warnings: validation.warnings,
    };
  }

  async inspect(
    sessionId: string,
    request: { readonly pluginId: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    const packagePath = this.devDirectory(sessionId, request.pluginId);
    const source = await stat(packagePath).then((value) => value.isDirectory()).catch(() => false)
      ? await this.validatePackage(request.pluginId, packagePath)
      : undefined;
    const active = this.activation(sessionId, request.pluginId);
    return {
      pluginId: request.pluginId,
      packagePath,
      ...(source
        ? {
            source: {
              digest: source.digest,
              entries: source.hooks.map(hookLabel),
              diagnostics: source.errors,
              warnings: source.warnings,
            },
          }
        : {}),
      ...(active
        ? {
            preview: {
              artifactDigest: active.digest,
              stale: source !== undefined && source.digest !== active.digest,
              entries: active.hooks.map(hookLabel),
              bindings: [],
              openPanes: [...active.panes.keys()],
            },
          }
        : {}),
      runtime: {
        traces: [],
        sites: [],
        diagnostics: active?.diagnostics.slice(-50) ?? [],
        console: active?.console.slice(-50) ?? [],
        disabledHooks: [],
        disabled: false,
        isolation: { kind: "vm-context", detail: "node:vm" },
      },
    };
  }

  async test(
    sessionId: string,
    request: { readonly pluginId: string; readonly sourcePath?: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    const sourceDir = request.sourcePath
      ? path.resolve(request.sourcePath)
      : this.devDirectory(sessionId, request.pluginId);
    const validation = await this.validatePackage(request.pluginId, sourceDir);
    if (!validation.ok) {
      return { status: "invalid", errors: validation.errors, warnings: validation.warnings };
    }
    return {
      status: "invalid",
      errors: [
        diagnostic(
          "EXTENSION_TEST_UNSUPPORTED",
          "The minimal WebUI extension host validates packages but cannot run hooks/*.test.tsx yet.",
        ),
      ],
      warnings: validation.warnings,
    };
  }

  async withdraw(
    sessionId: string,
    request: { readonly pluginId: string },
  ): Promise<Record<string, unknown>> {
    assertPluginId(request.pluginId);
    const session = this.sessions.get(sessionId);
    if (session?.delete(request.pluginId)) {
      if (session.size === 0) this.sessions.delete(sessionId);
      return { withdrawn: true };
    }
    return {
      status: "refused",
      diagnostic: diagnostic("EXTENSION_PREVIEW_NOT_ACTIVE", `${request.pluginId} is not previewing in this session.`),
    };
  }

  async ui(request: ExtensionUiRequest): Promise<ExtensionView> {
    assertSession(request.sessionId);
    if (request.action === "read") {
      return await this.renderViews(request.sessionId);
    }
    const pluginId = request.pluginId;
    if (!pluginId) throw new ExtensionHostError("ARGUMENT_INVALID", "pluginId is required");
    const activation = this.activation(request.sessionId, pluginId);
    if (!activation) {
      throw new ExtensionHostError("EXTENSION_PREVIEW_NOT_ACTIVE", `${pluginId} is not previewing in this session.`);
    }
    if (request.action === "press") {
      if (typeof request.handle !== "number") {
        throw new ExtensionHostError("ARGUMENT_INVALID", "handle is required");
      }
      const callback = activation.handles.get(request.handle);
      if (!callback) {
        throw new ExtensionHostError("EXTENSION_HANDLE_UNKNOWN", "The extension action is no longer available.");
      }
      try {
        await Promise.resolve(callback());
      } catch (error) {
        activation.diagnostics.push(
          ...errorDiagnostics(error).map((entry) => ({ ...entry, code: "EXTENSION_HANDLER_FAILED" })),
        );
        throw new ExtensionHostError(
          "EXTENSION_HANDLER_FAILED",
          error instanceof Error ? error.message : String(error),
        );
      }
      return await this.renderViews(request.sessionId);
    }
    if (!request.paneId) throw new ExtensionHostError("ARGUMENT_INVALID", "paneId is required");
    activation.panes.delete(request.paneId);
    return await this.renderViews(request.sessionId);
  }

  private activation(sessionId: string, pluginId: string): Activation | undefined {
    return this.sessions.get(sessionId)?.get(pluginId);
  }

  private async validatePackage(pluginId: string, sourceDir: string): Promise<PackageValidation> {
    const errors: ExtensionDiagnostic[] = [];
    const warnings: ExtensionDiagnostic[] = [];
    const fail = (): PackageValidation => ({
      ok: false,
      title: pluginId,
      digest: "",
      hooks: [],
      errors,
      warnings,
    });
    if (!(await stat(sourceDir).then((value) => value.isDirectory()).catch(() => false))) {
      errors.push(diagnostic("PACKAGE_NOT_FOUND", `${sourceDir} does not exist; run init first.`, {
        file: ".minimax-plugin/plugin.json",
      }));
      return fail();
    }
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(
        await readFile(path.join(sourceDir, ".minimax-plugin", "plugin.json"), "utf8"),
      ) as Record<string, unknown>;
    } catch {
      errors.push(diagnostic("EXTENSION_PACKAGE_INVALID", "Missing or unreadable .minimax-plugin/plugin.json.", {
        file: ".minimax-plugin/plugin.json",
      }));
      return fail();
    }
    if (manifest.name !== pluginId) {
      errors.push(diagnostic("EXTENSION_NAME_MISMATCH", `plugin.json name must be ${pluginId}.`, {
        file: ".minimax-plugin/plugin.json",
      }));
      return fail();
    }
    const title = typeof manifest.title === "string" && manifest.title.trim() ? manifest.title.trim() : pluginId;
    let modules: unknown;
    try {
      const hooks = JSON.parse(
        await readFile(path.join(sourceDir, "hooks", "hooks.json"), "utf8"),
      ) as { modules?: unknown };
      modules = hooks.modules;
    } catch {
      errors.push(diagnostic("HOOK_MODULES_INVALID", "Missing or unreadable hooks/hooks.json.", {
        file: "hooks/hooks.json",
      }));
      return fail();
    }
    if (
      !Array.isArray(modules) ||
      modules.length !== 1 ||
      typeof modules[0] !== "string" ||
      !MODULE_SUFFIX.test(modules[0]) ||
      modules[0].startsWith("/") ||
      modules[0].includes("..")
    ) {
      errors.push(diagnostic("HOOK_MODULES_INVALID", "hooks.json modules must list one relative module path.", {
        file: "hooks/hooks.json",
      }));
      return fail();
    }
    const moduleRelative = modules[0] as string;
    const modulePath = path.resolve(sourceDir, "hooks", moduleRelative);
    const hooksRoot = path.resolve(sourceDir, "hooks") + path.sep;
    if (!modulePath.startsWith(hooksRoot)) {
      errors.push(diagnostic("HOOK_MODULES_INVALID", "The hook module must stay under hooks/.", {
        file: "hooks/hooks.json",
      }));
      return fail();
    }
    let source: string;
    try {
      source = await readFile(modulePath, "utf8");
    } catch {
      errors.push(diagnostic("HOOK_MODULES_INVALID", `${moduleRelative} does not exist.`, {
        file: `hooks/${moduleRelative}`,
      }));
      return fail();
    }
    const digest = createHash("sha256")
      .update(JSON.stringify(manifest))
      .update(source)
      .digest("hex");
    let register: unknown;
    try {
      register = await this.loadRegister(pluginId, moduleRelative, source, (entry) => {
        if (typeof entry === "object" && entry !== null && (entry as { level?: unknown }).level === "warning") {
          warnings.push(entry as ExtensionDiagnostic);
        } else {
          errors.push(entry as ExtensionDiagnostic);
        }
      });
    } catch (error) {
      errors.push(...errorDiagnostics(error));
      return fail();
    }
    if (typeof register !== "function") {
      errors.push(diagnostic("EXTENSION_REGISTER_SHAPE_INVALID", "register.tsx must export a register(on) function.", {
        file: `hooks/${moduleRelative}`,
      }));
      return fail();
    }
    const hooks: Hook[] = [];
    try {
      (register as (on: (event: string, matcher: Record<string, unknown>, hook: unknown) => void) => void)(
        (event, matcher, hook) => {
          if (event !== EXTENSION_RENDER_EVENT) {
            throw new ExtensionHostError("EXTENSION_EVENT_UNSUPPORTED", `Unsupported extension event: ${event}`);
          }
          if (typeof hook !== "function") {
            throw new ExtensionHostError("EXTENSION_CALL_SHAPE_INVALID", "ui.render hook must be a function.");
          }
          if (typeof matcher !== "object" || matcher === null) {
            throw new ExtensionHostError("EXTENSION_MATCHER_INVALID", "ui.render matcher must be an object.");
          }
          const site = (matcher as { site?: unknown }).site;
          if (site !== EXTENSION_BAND_SITE && site !== EXTENSION_PANE_SITE) {
            throw new ExtensionHostError("EXTENSION_MATCHER_INVALID", `Unsupported ui.render site: ${String(site)}`);
          }
          const id = (matcher as { id?: unknown }).id;
          if (site === EXTENSION_PANE_SITE && id !== undefined && typeof id !== "string") {
            throw new ExtensionHostError("EXTENSION_MATCHER_INVALID", "pane id must be a string.");
          }
          if (hooks.some((existing) => existing.site === site && existing.id === id)) {
            throw new ExtensionHostError("EXTENSION_DUPLICATE_ENTRY", `Only one ui.render hook may target ${site}.`);
          }
          const paneId = typeof id === "string" ? id : undefined;
          hooks.push({
            site: site as "above-prompt" | "pane",
            ...(paneId === undefined ? {} : { id: paneId }),
            run: hook as (ctx: unknown, event: unknown) => unknown,
            label: site === "pane" ? `${site}${paneId ? `:${paneId}` : ""}` : site,
          });
        },
      );
    } catch (error) {
      errors.push(...errorDiagnostics(error));
      return fail();
    }
    return { ok: errors.length === 0, title, digest, hooks, errors, warnings };
  }

  private async loadRegister(
    pluginId: string,
    moduleRelative: string,
    source: string,
    report: (entry: ExtensionDiagnostic) => void,
  ): Promise<unknown> {
    const moduleApi = (await import("node:module")) as unknown as {
      stripTypeScriptTypes?: (code: string) => string;
    };
    if (typeof moduleApi.stripTypeScriptTypes !== "function") {
      throw new ExtensionHostError(
        "EXTENSION_COMPILE_FAILED",
        "This Node runtime has no built-in TypeScript stripping.",
      );
    }
    let stripped: string;
    try {
      stripped = moduleApi.stripTypeScriptTypes(source);
    } catch (error) {
      throw new ExtensionHostError(
        "EXTENSION_COMPILE_FAILED",
        error instanceof Error ? error.message : String(error),
      );
    }
    let transformed = stripped
      .replace(/^\s*export\s+const\s+register\b/mu, "const register")
      .replace(/^\s*export\s+function\s+register\b/mu, "function register");
    if (/^\s*(?:import|export)\b/mu.test(transformed)) {
      throw new ExtensionHostError(
        "EXTENSION_IMPORT_FORBIDDEN",
        "The minimal host supports one hooks/register.tsx with export const register, without imports.",
      );
    }
    transformed += "\n;__extension_register = typeof register === 'undefined' ? undefined : register;\n";
    const sandbox: Record<string, unknown> = {
      __extension_register: undefined,
      h: (type: unknown, props?: unknown, children?: unknown) => ({
        type,
        ...(props && typeof props === "object" ? { props } : {}),
        ...(children === undefined
          ? {}
          : { children: Array.isArray(children) ? children : [children] }),
      }),
      console: {
        log: (...args: unknown[]) => {
          const text = args.map((value) => typeof value === "string" ? value : JSON.stringify(value)).join(" ");
          report(warning("console.log", text));
        },
        warn: (...args: unknown[]) => {
          const text = args.map((value) => typeof value === "string" ? value : JSON.stringify(value)).join(" ");
          report(warning("console.warn", text));
        },
        error: (...args: unknown[]) => {
          const text = args.map((value) => typeof value === "string" ? value : JSON.stringify(value)).join(" ");
          report(warning("console.error", text));
        },
      },
    };
    const context = vm.createContext(sandbox);
    try {
      const script = new vm.Script(transformed, {
        filename: `${pluginId}/hooks/${moduleRelative}`,
      });
      script.runInContext(context, { timeout: 1_000 });
    } catch (error) {
      throw new ExtensionHostError(
        "EXTENSION_REGISTER_FAILED",
        error instanceof Error ? error.message : String(error),
      );
    }
    return sandbox.__extension_register;
  }

  private ctxFor(activation: Activation, sessionId: string) {
    const cb = (value: unknown): void => {
      activation.handles.set(activation.nextHandle, () => value);
      activation.nextHandle += 1;
    };
    return {
      state: {
        get: (key: string) => activation.state.get(key),
        set: (key: string, value: unknown) => {
          activation.state.set(key, value);
        },
      },
      session: { id: sessionId },
      config: { pluginId: activation.pluginId },
      ui: {
        open: async (options: { readonly id?: unknown; readonly title?: unknown }) => {
          if (typeof options?.id !== "string" || !options.id.trim()) {
            throw new ExtensionHostError("ARGUMENT_INVALID", "ui.open needs a pane id");
          }
          activation.panes.set(options.id, {
            title: typeof options.title === "string" && options.title.trim() ? options.title : options.id,
          });
        },
        close: (paneId: string) => {
          activation.panes.delete(paneId);
        },
        invalidate: () => {
          cb(undefined);
        },
        toast: (text: unknown) => {
          activation.console.push({ level: "toast", text: String(text ?? "") });
        },
      },
    };
  }

  private convertTree(
    value: unknown,
    activation: Activation,
    seen = { nodes: 0 },
  ): unknown {
    if (typeof value === "string") return value;
    if (Array.isArray(value)) {
      return value.map((child) => this.convertTree(child, activation, seen));
    }
    if (typeof value !== "object" || value === null) return value;
    seen.nodes += 1;
    if (seen.nodes > 2_000) return null;
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(record)) {
      if (key === "props" && typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
        const props: Record<string, unknown> = {};
        for (const [propKey, propValue] of Object.entries(entry as Record<string, unknown>)) {
          if (
            typeof propValue === "function" &&
            ["onPress", "onInput", "onSubmit", "onSelect", "onChange"].includes(propKey)
          ) {
            const handle = activation.nextHandle;
            activation.nextHandle += 1;
            activation.handles.set(handle, propValue as () => unknown);
            props[propKey] = { plugin: activation.pluginId, handle };
          } else if (Array.isArray(propValue)) {
            props[propKey] = propValue.map((item) =>
              typeof item === "object" && item !== null ? { ...(item as object) } : item,
            );
          } else {
            props[propKey] = propValue;
          }
        }
        out.props = props;
      } else if (key === "children" && Array.isArray(entry)) {
        out.children = entry.map((child) => this.convertTree(child, activation, seen));
      } else {
        out[key] = entry;
      }
    }
    return out;
  }

  private async renderHook(
    activation: Activation,
    sessionId: string,
    hook: Hook,
    elements: readonly string[],
  ): Promise<ExtensionTree | null> {
    try {
      const ctx = this.ctxFor(activation, sessionId);
      const tree = await Promise.resolve(
        hook.run(ctx, { session: { id: sessionId }, cwd: activation.sourceDir }),
      );
      if (tree === undefined || tree === null) return null;
      const converted = this.convertTree(tree, activation);
      const validation = validateExtensionTree(converted, {
        elements: elements as never,
      });
      if (!validation.ok) {
        activation.diagnostics.push(
          diagnostic("EXTENSION_TREE_INVALID", `${validation.path.join(".")}: ${validation.message}`),
        );
        return null;
      }
      return validation.tree;
    } catch (error) {
      activation.diagnostics.push(
        diagnostic(
          "EXTENSION_RENDER_FAILED",
          error instanceof Error ? error.message : String(error),
        ),
      );
      return null;
    }
  }

  private async renderViews(sessionId: string): Promise<ExtensionView> {
    const session = this.sessions.get(sessionId);
    if (!session) return { band: null, panes: [], diagnostics: [] };
    const rows: ExtensionBandRowView[] = [];
    const panes: ExtensionPaneView[] = [];
    for (const activation of session.values()) {
      const bandHook = activation.hooks.find((hook) => hook.site === "above-prompt");
      if (bandHook) {
        const tree = await this.renderHook(activation, sessionId, bandHook, EXTENSION_BAND_ELEMENTS);
        if (tree !== null) {
          rows.push({ pluginId: activation.pluginId, title: activation.title, tree });
        }
      }
      for (const [paneId, pane] of activation.panes) {
        const hook = activation.hooks.find(
          (entry) =>
            entry.site === "pane" &&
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
        const tree = await this.renderHook(activation, sessionId, hook, EXTENSION_PANE_ELEMENTS);
        if (tree !== null) {
          panes.push({
            pluginId: activation.pluginId,
            paneId,
            title: pane.title,
            tree,
          });
        }
      }
    }
    const diagnostics = [...session.values()].flatMap((activation) => activation.diagnostics);
    return {
      band: rows.length > 0 ? { rows } : null,
      panes,
      diagnostics,
    };
  }
}

export function createExtensionService(options: CreateExtensionServiceOptions): ExtensionService {
  return new ExtensionService(options);
}
