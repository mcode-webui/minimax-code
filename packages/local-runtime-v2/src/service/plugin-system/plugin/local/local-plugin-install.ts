import type { PluginId } from '@mavis/shared';

import { PluginSystemError } from '../../errors.js';
import { PluginPackageContractError } from '../package/package-contract.js';
import { readLinkedPluginPackage } from '../package/package-readers.js';
import { PluginReaderError } from '../package/reader-errors.js';
import type { ReadPluginPackage } from '../package/types.js';

/**
 * Local installation prerequisites shared by the lifecycle:
 *
 *  - a package needs at least one capability this host can load before it is
 *    accepted or linked;
 *  - a linked folder must be readable as a Plugin, in place, without copying.
 */
export function hasInstallableLocalCapability(plugin: ReadPluginPackage): boolean {
  return (
    plugin.apps.length > 0 ||
    plugin.skills.length > 0 ||
    plugin.mcpServers.length > 0 ||
    (plugin.hooks?.length ?? 0) > 0 ||
    (plugin.extensionModules?.length ?? 0) > 0 ||
    (plugin.agents?.length ?? 0) > 0 ||
    Boolean(plugin.miniapp)
  );
}

export function assertInstallableLocalPackage(plugin: ReadPluginPackage): void {
  if (!hasInstallableLocalCapability(plugin)) {
    throw new PluginSystemError(
      'PLUGIN_NO_SUPPORTED_CAPABILITY',
      'Plugin contains no valid App, Skill, MCP, Hook, Agent, or Mini App capability',
    );
  }
}

export async function assertLinkableLocalPackage(
  rootPath: string,
  dataDir: string,
  manifest?: Record<string, unknown>,
): Promise<void> {
  let linked;
  try {
    linked = await readLinkedPluginPackage(rootPath, {
      dataDir,
      ...(manifest ? { declaredManifest: manifest } : {}),
    });
  } catch (error) {
    throw normalizeLocalPluginInstallError(error);
  }
  assertInstallableLocalPackage(linked.plugin);
}

export function normalizeLocalPluginInstallError(error: unknown): unknown {
  if (error instanceof PluginSystemError) return error;
  if (error instanceof PluginReaderError || error instanceof PluginPackageContractError) {
    return new PluginSystemError(error.code, error.message);
  }
  return error;
}
