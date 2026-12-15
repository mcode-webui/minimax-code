import path from 'node:path';

import {
  parsePluginHookDocuments,
  type PluginHookCommandHandler,
  type PluginHookSourceFormat,
} from '@mavis/plugin-hooks';

import { resolvePluginFile, type CanonicalPluginRoot } from '../filesystem.js';
import type { PluginReaderDiagnostic } from '../types.js';
import { projectPluginHookDiagnostics } from './diagnostics.js';
import { loadPluginHookDocuments } from './documents.js';

export async function readPluginHooks(
  root: CanonicalPluginRoot,
  input: {
    readonly pluginName: string;
    readonly declared: unknown;
    readonly sourceFormat: PluginHookSourceFormat;
    readonly defaultPath?: string;
    readonly manifestPath?: string;
  },
): Promise<{
  hooks: readonly PluginHookCommandHandler[];
  extensionModules: readonly string[];
  diagnostics: PluginReaderDiagnostic[];
}> {
  const documents = await loadPluginHookDocuments(root, input.declared, {
    ...(input.defaultPath ? { defaultPath: input.defaultPath } : {}),
    ...(input.manifestPath ? { manifestPath: input.manifestPath } : {}),
  });
  const parsed = parsePluginHookDocuments({
    pluginName: input.pluginName,
    pluginRoot: root.path,
    sourceFormat: input.sourceFormat,
    documents,
  });
  const diagnostics = [...projectPluginHookDiagnostics(parsed.diagnostics)];
  const extensionModules: string[] = [];
  for (const module of parsed.modules) {
    if (module.modulePath === undefined) continue;
    // `hooks.json#modules` is written relative to the hooks document itself.
    const relative = path.posix.normalize(
      path.posix.join(path.posix.dirname(module.sourcePath), module.modulePath),
    );
    if (relative === '..' || relative.startsWith('../') || relative.startsWith('/')) {
      diagnostics.push({
        code: 'HOOK_MODULES_INVALID',
        capability: 'EXTENSION',
        name: module.sourcePath,
        fix: 'Keep the extension module inside the package root.',
      });
      continue;
    }
    try {
      await resolvePluginFile(root, relative);
    } catch {
      diagnostics.push({
        code: 'HOOK_MODULES_INVALID',
        capability: 'EXTENSION',
        name: module.sourcePath,
        fix: `The extension module ${relative} does not exist or is not a package file.`,
      });
      continue;
    }
    if (!extensionModules.includes(relative)) extensionModules.push(relative);
  }
  return {
    hooks: parsed.handlers,
    extensionModules,
    diagnostics,
  };
}
