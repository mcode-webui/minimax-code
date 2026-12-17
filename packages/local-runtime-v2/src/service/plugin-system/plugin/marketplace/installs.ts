// Install records for marketplace entries.
//
// A record ties an installed PluginId to the content digest and version it was
// installed from. That is what lets the manager say "an update is available"
// without guessing, and what keeps an automatic update from overwriting a
// package the person edited after installing it.

import path from 'node:path';

import { pluginIdKey, type PluginId } from '@mavis/shared';

import { readJsonFile, writeJsonFile } from './registry.js';
import type { InstalledMarketplacePlugin } from './marketplace-service.js';

export interface MarketplaceInstallRecord {
  readonly id: PluginId;
  readonly rootPath: string;
  readonly installedDigest: string;
  readonly version?: string;
  readonly remoteHead?: string;
}

export class InstallRecords {
  private readonly file: string;

  constructor(stateDir: string) {
    this.file = path.join(stateDir, 'installs.json');
  }

  /** Records of the given installed Plugins, by `pluginIdKey`. */
  async read(
    installed: readonly InstalledMarketplacePlugin[],
  ): Promise<Map<string, MarketplaceInstallRecord>> {
    const live = new Map(installed.map((plugin) => [pluginIdKey(plugin.id), plugin]));
    const document = await readJsonFile(this.file);
    const items =
      isRecord(document) && Array.isArray(document.installs) ? document.installs : [];
    const records = new Map<string, MarketplaceInstallRecord>();
    for (const item of items) {
      const record = parseRecord(item);
      const key = record ? pluginIdKey(record.id) : '';
      const plugin = live.get(key);
      if (record && plugin && samePath(plugin.rootPath, record.rootPath)) {
        records.set(key, record);
      }
    }
    return records;
  }

  /** Stores `record`, dropping records of Plugins that are no longer installed. */
  async put(
    record: MarketplaceInstallRecord,
    installed: readonly InstalledMarketplacePlugin[],
  ): Promise<void> {
    const records = await this.read(installed);
    records.set(pluginIdKey(record.id), record);
    await this.write([...records.values()]);
  }

  private async write(records: readonly MarketplaceInstallRecord[]): Promise<void> {
    await writeJsonFile(this.file, { version: 1, installs: [...records] });
  }
}

function parseRecord(value: unknown): MarketplaceInstallRecord | undefined {
  if (!isRecord(value) || !isRecord(value.id)) return undefined;
  const { name, marketplace } = value.id;
  if (typeof name !== 'string' || typeof marketplace !== 'string') return undefined;
  if (typeof value.rootPath !== 'string' || typeof value.installedDigest !== 'string') {
    return undefined;
  }
  return {
    id: { name, marketplace },
    rootPath: value.rootPath,
    installedDigest: value.installedDigest,
    ...(typeof value.version === 'string' ? { version: value.version } : {}),
    ...(typeof value.remoteHead === 'string' ? { remoteHead: value.remoteHead } : {}),
  };
}

function samePath(left: string, right: string): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
