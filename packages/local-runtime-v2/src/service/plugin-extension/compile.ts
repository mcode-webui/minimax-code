import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";

import { diagnostic } from "./extension-errors.js";
import { isExcludedImportPath } from "./extension-package.js";
import type { ExtensionDiagnostic } from "@mavis/shared/plugin-extension";

export const EXTENSION_SDK_SPECIFIERS = [
  "@minimax/mcode-plugin-extension",
  "@minimax/mcode-plugin-extension/ui",
  "@minimax/mcode-plugin-extension/jsx-runtime",
  "@minimax/mcode-plugin-extension/jsx-dev-runtime",
] as const;
export const EXTENSION_TESTING_SPECIFIER = "@minimax/mcode-plugin-extension/testing";

const SDK_SPECIFIERS = new Set<string>([
  ...EXTENSION_SDK_SPECIFIERS,
  EXTENSION_TESTING_SPECIFIER,
]);
const NESTED_RESOLVE = Symbol("extension-nested-resolve");
const OUTPUT_FILE = "extension.cjs";

const EXTENSION_BUILD_OPTIONS = Object.freeze({
  bundle: true,
  write: false,
  format: "cjs",
  platform: "neutral",
  target: "es2022",
  charset: "utf8",
  jsx: "automatic",
  jsxDev: false,
  jsxImportSource: EXTENSION_SDK_SPECIFIERS[0],
  tsconfigRaw: {
    compilerOptions: { jsx: "react-jsx", jsxImportSource: EXTENSION_SDK_SPECIFIERS[0] },
  },
  supported: { "dynamic-import": false },
  sourcemap: false,
  legalComments: "none",
  logLevel: "silent",
  metafile: true,
});

export type EsbuildModule = {
  readonly version?: string;
  transform?(code: string, options: Record<string, unknown>): Promise<{ readonly code: string }>;
  build(options: Record<string, unknown>): Promise<{
    readonly outputFiles?: readonly { readonly path: string; readonly text: string }[];
    readonly metafile?: { readonly inputs?: Record<string, unknown> };
  }>;
};

/**
 * esbuild is a development/build-time dependency of this checkout and a
 * declared dependency of this package. The specifier is computed so bundlers
 * for the CLI do not inline esbuild's platform loader into the CLI bundle.
 */
export async function loadEsbuild(): Promise<
  | { readonly ok: true; readonly esbuild: EsbuildModule }
  | { readonly ok: false; readonly detail: string }
> {
  const specifier = ["es", "build"].join("");
  try {
    const loaded = (await import(specifier)) as { build?: unknown; default?: unknown };
    const candidate = (loaded.build ? loaded : loaded.default) as EsbuildModule | undefined;
    if (!candidate || typeof candidate.build !== "function") {
      return { ok: false, detail: "the esbuild module does not expose build()" };
    }
    return { ok: true, esbuild: candidate };
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

export interface CompileResult {
  readonly ok: boolean;
  readonly code?: string;
  readonly inputs?: readonly string[];
  readonly diagnostics: readonly ExtensionDiagnostic[];
}

export async function compileExtensionModule(input: {
  readonly root: string;
  readonly entry: string;
}): Promise<CompileResult> {
  return await compile(input.root, input.entry, new Set());
}

export async function compileExtensionTest(input: {
  readonly root: string;
  readonly file: string;
}): Promise<CompileResult> {
  return await compile(input.root, input.file, new Set([EXTENSION_TESTING_SPECIFIER]));
}

async function compile(
  sourceRoot: string,
  entry: string,
  allowedExternal: ReadonlySet<string>,
): Promise<CompileResult> {
  const loaded = await loadEsbuild();
  if (!loaded.ok) {
    return {
      ok: false,
      diagnostics: [
        diagnostic("EXTENSION_COMPILE_FAILED", `esbuild is unavailable: ${loaded.detail}`),
      ],
    };
  }
  let root: string;
  try {
    root = await realpath(sourceRoot);
  } catch (error) {
    return {
      ok: false,
      diagnostics: [
        diagnostic(
          "PACKAGE_NOT_FOUND",
          error instanceof Error ? error.message : String(error),
        ),
      ],
    };
  }
  const importErrors = await scanPackageImports(
    root,
    entry,
    allowedExternal,
    loaded.esbuild,
  );
  if (importErrors.length > 0) {
    return { ok: false, diagnostics: importErrors };
  }
  try {
    const result = await loaded.esbuild.build({
      ...EXTENSION_BUILD_OPTIONS,
      absWorkingDir: root,
      entryPoints: [path.join(root, ...entry.split("/"))],
      outfile: path.join(root, OUTPUT_FILE),
      plugins: [importGuard(root, allowedExternal)],
    });
    const code = result.outputFiles?.find((file) => file.path.endsWith(OUTPUT_FILE))?.text;
    if (code === undefined) {
      return {
        ok: false,
        diagnostics: [
          diagnostic("EXTENSION_COMPILE_FAILED", "esbuild produced no output."),
        ],
      };
    }
    return {
      ok: true,
      code,
      inputs: Object.keys(result.metafile?.inputs ?? {}).sort(),
      diagnostics: [],
    };
  } catch (error) {
    return { ok: false, diagnostics: buildErrorDiagnostics(root, error) };
  }
}

function buildErrorDiagnostics(root: string, error: unknown): ExtensionDiagnostic[] {
  const record =
    typeof error === "object" && error !== null
      ? (error as { errors?: unknown; message?: unknown })
      : {};
  if (Array.isArray(record.errors) && record.errors.length > 0) {
    return record.errors.map((entry) => toDiagnostic(root, entry));
  }
  return [
    diagnostic(
      "EXTENSION_COMPILE_FAILED",
      `esbuild failed: ${error instanceof Error ? error.message : String(record.message ?? error)}`,
    ),
  ];
}

function toDiagnostic(root: string, entry: unknown): ExtensionDiagnostic {
  const message = (typeof entry === "object" && entry !== null ? entry : {}) as {
    text?: unknown;
    location?: { file?: unknown; line?: unknown; column?: unknown } | null;
    detail?: { code?: unknown } | null;
  };
  const code =
    message.detail && message.detail.code === "EXTENSION_IMPORT_FORBIDDEN"
      ? "EXTENSION_IMPORT_FORBIDDEN"
      : "EXTENSION_COMPILE_FAILED";
  const file = typeof message.location?.file === "string"
    ? toPackagePath(root, message.location.file)
    : undefined;
  const extra = {
    ...(file ? { file } : {}),
    ...(typeof message.location?.line === "number" ? { line: message.location.line } : {}),
    ...(typeof message.location?.column === "number"
      ? { column: message.location.column + 1 }
      : {}),
  };
  return diagnostic(code, typeof message.text === "string" ? message.text : "esbuild error", extra);
}

function toPackagePath(root: string, file: string): string {
  if (!path.isAbsolute(file)) return file.split(path.sep).join("/");
  const relative = path.relative(root, file);
  return relative.split(path.sep).join("/");
}

function importGuard(root: string, allowedExternal: ReadonlySet<string>) {
  return {
    name: "extension-import-guard",
    setup(build: any): void {
      build.onResolve({ filter: /.*/ }, async (args: any) => {
        if (args.pluginData === NESTED_RESOLVE || args.kind === "entry-point") {
          return undefined;
        }
        if (args.kind === "dynamic-import") {
          return forbidden(`${String(args.path)}: dynamic import() is not allowed in extensions`);
        }
        if (
          (EXTENSION_SDK_SPECIFIERS as readonly string[]).includes(args.path) &&
          !allowedExternal.has(args.path)
        ) {
          return { path: args.path, external: true };
        }
        if (allowedExternal.has(args.path)) {
          return { path: args.path, external: true };
        }
        if (typeof args.path === "string" && args.path.startsWith("@minimax/mcode-plugin-extension")) {
          return forbidden(`${args.path} is not an SDK specifier available to this entry`);
        }
        if (!isRelativeSpecifier(args.path)) {
          return forbidden(
            `${args.path} is not an SDK specifier or a package-relative path`,
          );
        }
        const target = path.resolve(args.resolveDir, args.path);
        const rejected = rejectPath(root, args.path, target);
        if (rejected) return forbidden(rejected);
        const resolved = await build.resolve(args.path, {
          kind: args.kind,
          importer: args.importer,
          resolveDir: args.resolveDir,
          pluginData: NESTED_RESOLVE,
        });
        if (resolved.errors.length > 0) return { errors: resolved.errors };
        if (resolved.external) return forbidden(`${args.path} is not a package file`);
        let real: string | undefined;
        try {
          real = await realpath(resolved.path);
        } catch {
          real = undefined;
        }
        if (real === undefined) return forbidden(`${args.path} is not a package file`);
        const checked = rejectPath(root, args.path, real);
        if (checked) return forbidden(checked);
        return { path: real };
      });
    },
  };
}

function isRelativeSpecifier(specifier: unknown): specifier is string {
  return (
    typeof specifier === "string" &&
    (specifier === "." ||
      specifier === ".." ||
      specifier.startsWith("./") ||
      specifier.startsWith("../"))
  );
}

function rejectPath(root: string, specifier: string, target: string): string | undefined {
  const relative = path.relative(root, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return `${specifier} resolves outside the package`;
  }
  const normalized = relative.split(path.sep).join("/");
  if (isExcludedImportPath(normalized)) {
    return `${specifier} is an excluded package path`;
  }
  return undefined;
}

function forbidden(text: string) {
  return { errors: [{ text, detail: { code: "EXTENSION_IMPORT_FORBIDDEN" } }] };
}

/**
 * Scans every reachable source file before esbuild so an unused or type-only
 * bare import (which esbuild may erase before resolving) is still refused.
 */
async function scanPackageImports(
  root: string,
  entry: string,
  allowedExternal: ReadonlySet<string>,
  esbuild: EsbuildModule,
): Promise<ExtensionDiagnostic[]> {
  let lexer: {
    initSync: () => void;
    parse: (source: string) => readonly [readonly { readonly n: string; readonly d: number; readonly s: number }[]];
  };
  try {
    lexer = (await import("es-module-lexer")) as unknown as typeof lexer;
    lexer.initSync();
  } catch {
    return [
      diagnostic(
        "EXTENSION_COMPILE_FAILED",
        "The package import scanner could not be loaded.",
      ),
    ];
  }
  const diagnostics: ExtensionDiagnostic[] = [];
  const visited = new Set<string>();
  const visit = async (absolute: string): Promise<void> => {
    if (visited.has(absolute)) return;
    visited.add(absolute);
    let source: string;
    try {
      source = await readFile(absolute, "utf8");
    } catch {
      return;
    }
    if (typeof esbuild.transform === "function") {
      try {
        const transformed = await esbuild.transform(source, {
          loader: esbuildLoader(absolute),
          format: "esm",
          jsx: "automatic",
          jsxImportSource: EXTENSION_SDK_SPECIFIERS[0],
          tsconfigRaw: {
            compilerOptions: {
              jsx: "react-jsx",
              jsxImportSource: EXTENSION_SDK_SPECIFIERS[0],
              verbatimModuleSyntax: true,
            },
          },
          sourcefile: absolute,
        });
        source = transformed.code;
      } catch {
        // The bundling pass reports syntax errors with locations.
        return;
      }
    }
    let imports;
    try {
      [imports] = lexer.parse(source);
    } catch (error) {
      diagnostics.push(
        diagnostic(
          "EXTENSION_COMPILE_FAILED",
          `${toPackagePath(root, absolute)}: ${error instanceof Error ? error.message : String(error)}`,
          { file: toPackagePath(root, absolute) },
        ),
      );
      return;
    }
    for (const entryImport of imports) {
      const location = offsetLocation(source, entryImport.s);
      const specifier = entryImport.n;
      if (!specifier) continue;
      if (entryImport.d >= 0) {
        diagnostics.push(
          diagnostic(
            "EXTENSION_IMPORT_FORBIDDEN",
            `${specifier}: dynamic import() is not allowed in extensions`,
            { file: toPackagePath(root, absolute), ...location },
          ),
        );
        continue;
      }
      const relative = isRelativeSpecifier(specifier);
      if (!relative) {
        const isSdk =
          (EXTENSION_SDK_SPECIFIERS as readonly string[]).includes(specifier) ||
          allowedExternal.has(specifier);
        if (!isSdk) {
          diagnostics.push(
            diagnostic(
              "EXTENSION_IMPORT_FORBIDDEN",
              `${specifier} is not an SDK specifier or a package-relative path`,
              { file: toPackagePath(root, absolute), ...location },
            ),
          );
        }
        continue;
      }
      const target = path.resolve(path.dirname(absolute), specifier);
      const rejected = rejectPath(root, specifier, target);
      if (rejected) {
        diagnostics.push(
          diagnostic("EXTENSION_IMPORT_FORBIDDEN", rejected, {
            file: toPackagePath(root, absolute),
            ...location,
          }),
        );
        continue;
      }
      const resolved = await resolveRelativeFile(target);
      if (resolved) {
        const real = await realpath(resolved).catch(() => undefined);
        if (real === undefined) continue;
        const checked = rejectPath(root, specifier, real);
        if (checked) {
          diagnostics.push(
            diagnostic("EXTENSION_IMPORT_FORBIDDEN", checked, {
              file: toPackagePath(root, absolute),
              ...location,
            }),
          );
          continue;
        }
        if (/\.(?:[cm]?[jt]sx?)$/u.test(real)) await visit(real);
      }
    }
  };
  await visit(path.join(root, ...entry.split("/")));
  return diagnostics;
}

function esbuildLoader(file: string): string {
  if (file.endsWith(".tsx")) return "tsx";
  if (file.endsWith(".jsx")) return "jsx";
  if (file.endsWith(".ts") || file.endsWith(".mts") || file.endsWith(".cts")) return "ts";
  return "js";
}

async function resolveRelativeFile(target: string): Promise<string | undefined> {
  const candidates = [
    target,
    `${target}.tsx`,
    `${target}.ts`,
    `${target}.jsx`,
    `${target}.js`,
    `${target}.mts`,
    `${target}.mjs`,
    `${target}.cts`,
    `${target}.cjs`,
    path.join(target, "index.tsx"),
    path.join(target, "index.ts"),
    path.join(target, "index.jsx"),
    path.join(target, "index.js"),
  ];
  for (const candidate of candidates) {
    const info = await stat(candidate).catch(() => undefined);
    if (info?.isFile()) return candidate;
  }
  return undefined;
}

function offsetLocation(source: string, offset: number): { line: number; column: number } {
  const slice = source.slice(0, Math.max(0, offset));
  const lines = slice.split("\n");
  return { line: lines.length, column: (lines[lines.length - 1]?.length ?? 0) + 1 };
}

export { SDK_SPECIFIERS };
