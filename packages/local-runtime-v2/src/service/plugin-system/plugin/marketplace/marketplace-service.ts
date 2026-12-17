import { pluginIdKey, samePluginId, type PluginId } from '@mavis/shared';

import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { PluginSystemError } from '../../errors.js';
import { settleInBackground } from '../../plugin-system-helpers.js';
import { AutoUpdater } from './auto-updater.js';
import { readCatalog } from './catalog.js';
import { readImportedPluginPackage } from '../package/package-readers.js';
import type { ReadPluginPackage } from '../package/types.js';
import type {
  MarketplaceCatalog,
  MarketplaceEntryPage,
  MarketplaceEntryView,
  MarketplaceInstallResult,
  MarketplaceInstalledState,
  MarketplaceView,
  StoredMarketplace,
} from './contracts.js';
import { findCatalogEntry } from './catalog.js';
import { pluginMatchesKeyword } from './keyword-match.js';
import { checkout as checkoutGit } from '../source/git-checkout.js';
import { InstallRecords } from './installs.js';
import type { CatalogEntry, CatalogEntrySourceGit } from './contracts.js';
import {
  errorCodeOf,
  MarketplaceErrorCode,
  marketplaceError,
  normalizeMarketplaceError,
} from './errors.js';
import {
  MarketplaceRegistry,
  resolveMarketplaceSource,
  type MarketplaceAddInput,
} from './registry.js';

/** The installed Plugins the marketplace state reads, without owning their storage. */
export interface MarketplaceInstallerPort {
  listInstalled(): Promise<readonly InstalledMarketplacePlugin[]>;
  uninstall(id: PluginId): Promise<void>;
  install(input: {
    readonly id: PluginId;
    readonly sourceRoot: string;
  }): Promise<MarketplaceInstallResult>;
  update(input: {
    readonly id: PluginId;
    readonly sourceRoot: string;
  }): Promise<MarketplaceInstallResult>;
}

export interface InstalledMarketplacePlugin {
  readonly id: PluginId;
  readonly rootPath: string;
  readonly ownership: 'owned' | 'linked';
  readonly enabled?: boolean;
  readonly version?: string;
  readonly contentDigest?: string;
}

export interface PluginMarketplaceLogger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
}

export interface PluginMarketplaceMetrics {
  incr(name: string, tags?: Record<string, string>): void;
  latency(name: string, durationMs: number, tags?: Record<string, string>): void;
}

export interface PluginMarketplaceServiceOptions {
  readonly dataDir: string;
  readonly installer: MarketplaceInstallerPort;
  readonly isEnabled: () => boolean;
  /** The plugin policy forbids third-party Plugins; a diagnostic, not a build gate. */
  readonly isPolicyBlocked?: () => boolean;
  readonly logger: PluginMarketplaceLogger;
  readonly metrics: PluginMarketplaceMetrics;
  readonly now?: () => number;
  /** Test seam: the Desktop checkout used to materialize Git entries. */
  readonly checkoutEntry?: (source: CatalogEntrySourceGit) => Promise<GitMaterializedEntry>;
  /** Test seam: a registry with a scripted Git checkout. */
  readonly registry?: MarketplaceRegistry;
}

export interface GitMaterializedEntry {
  readonly sourceRoot: string;
  readonly commitSha: string;
  discard(): Promise<void>;
}

export interface AddedMarketplaceView {
  readonly marketplace: MarketplaceView;
  readonly alreadyAdded: boolean;
}

export interface RemovedMarketplace {
  readonly removed: boolean;
  readonly uninstalled: readonly PluginId[];
  readonly failed: readonly { readonly id: PluginId; readonly code: string }[];
}

/**
 * Discovery and acquisition for user-added marketplaces. Installed Plugins are
 * ordinary LOCAL Plugins: every install, update, and uninstall goes through
 * the LocalPluginInstaller port. Mutations run one at a time. Every public
 * operation checks the release gate first, so a disabled build never reaches
 * Git or the marketplace state directory.
 */
export function createPluginMarketplaceService(
  options: PluginMarketplaceServiceOptions,
): PluginMarketplaceService {
  return new MarketplaceService(options);
}

export interface PluginMarketplaceService {
  list(): Promise<readonly MarketplaceView[]>;
  add(input: MarketplaceAddInput): Promise<AddedMarketplaceView>;
  refresh(name?: string): Promise<readonly MarketplaceView[]>;
  setAutoUpdate(name: string, autoUpdate: boolean): Promise<MarketplaceView>;
  remove(name: string): Promise<RemovedMarketplace>;
  listEntries(
    name: string,
    query: { readonly cursor?: string; readonly limit?: number; readonly keyword?: string },
  ): Promise<MarketplaceEntryPage>;
  getEntry(id: PluginId): Promise<MarketplaceEntryView>;
  readEntryPackage(id: PluginId): Promise<ReadPluginPackage>;
  install(id: PluginId): Promise<MarketplaceInstallResult>;
  update(id: PluginId): Promise<MarketplaceInstallResult>;
  describeInstalled(
    plugins: readonly InstalledMarketplacePlugin[],
  ): Promise<ReadonlyMap<string, MarketplaceInstalledState>>;
  start(): void;
  dispose(): Promise<void>;
}

class MarketplaceService implements PluginMarketplaceService {
  private readonly now: () => number;
  private readonly registry: MarketplaceRegistry;
  private readonly installs: InstallRecords;
  private readonly autoUpdater: AutoUpdater;
  private readonly exclusive = createSerialQueue();
  private started = false;
  private disposed = false;

  constructor(private readonly options: PluginMarketplaceServiceOptions) {
    this.now = options.now ?? Date.now;
    this.registry =
      options.registry ?? new MarketplaceRegistry({ dataDir: options.dataDir, now: this.now });
    this.installs = new InstallRecords(this.registry.stateDir);
    this.autoUpdater = new AutoUpdater(
      { candidates: () => this.autoSyncCandidates(), sync: (name) => this.autoSync(name) },
      { now: this.now, onError: (error) => this.reportBackgroundFailure(error) },
    );
  }

  async list(): Promise<readonly MarketplaceView[]> {
    this.assertEnabled();
    const [records, installed] = await Promise.all([this.registry.list(), this.installedOrEmpty()]);
    return Promise.all(records.map((record) => this.view(record, installed)));
  }

  async add(input: MarketplaceAddInput): Promise<AddedMarketplaceView> {
    this.assertUsable();
    let source;
    try {
      source = await resolveMarketplaceSource(input);
    } catch (error) {
      throw normalizeMarketplaceError(error);
    }
    return this.exclusive(async () => {
      const startedAt = this.now();
      const fields = { kind: source.kind, ...hostField(source) };
      try {
        const { record, alreadyAdded } = await this.registry.add(source);
        this.observe('add', { result: 'ok', kind: source.kind }, startedAt);
        this.options.logger.info('plugin marketplace added', {
          ...fields,
          marketplace: record.name,
          alreadyAdded,
        });
        return {
          marketplace: await this.view(record, await this.installedOrEmpty()),
          alreadyAdded,
        };
      } catch (error) {
        const code = errorCodeOf(error);
        this.observe('add', { result: 'error', kind: source.kind, code }, startedAt);
        this.options.logger.warn('plugin marketplace add failed', { ...fields, code });
        throw normalizeMarketplaceError(error);
      }
    });
  }

  async refresh(name?: string): Promise<readonly MarketplaceView[]> {
    this.assertUsable();
    const names = name === undefined ? (await this.registry.list()).map((item) => item.name) : [name];
    const refreshed = [];
    for (const each of names) {
      const record = await this.exclusive(async () =>
        name !== undefined || (await this.registry.find(each))
          ? this.refreshOne(each, 'manual')
          : undefined,
      );
      if (record) refreshed.push(record);
    }
    const installed = await this.installedOrEmpty();
    return Promise.all(refreshed.map((record) => this.view(record, installed)));
  }

  async setAutoUpdate(name: string, autoUpdate: boolean): Promise<MarketplaceView> {
    this.assertUsable();
    const record = await this.exclusive(() => this.registry.setAutoUpdate(name, autoUpdate));
    return this.view(record, await this.installedOrEmpty());
  }

  async remove(name: string): Promise<RemovedMarketplace> {
    this.assertUsable();
    return this.exclusive(async () => {
      if (!(await this.registry.find(name))) throw notFound();
      const installed = (await this.options.installer.listInstalled()).filter(
        (plugin) => plugin.id.marketplace === name,
      );
      const uninstalled: PluginId[] = [];
      for (const plugin of installed) {
        const code = await this.uninstallFailure(plugin.id);
        if (code) {
          // The marketplace stays so the user can retry; nothing else is touched.
          this.observe('remove', { result: 'error', code }, this.now());
          return { removed: false, uninstalled, failed: [{ id: plugin.id, code }] };
        }
        uninstalled.push(plugin.id);
      }
      await this.registry.forget(name);
      this.observe('remove', { result: 'ok' }, this.now());
      this.options.logger.info('plugin marketplace removed', {
        marketplace: name,
        uninstalled: uninstalled.length,
      });
      return { removed: true, uninstalled, failed: [] };
    });
  }

  async listEntries(
    name: string,
    query: { readonly cursor?: string; readonly limit?: number; readonly keyword?: string },
  ): Promise<MarketplaceEntryPage> {
    this.assertEnabled();
    const record = await this.registry.find(name);
    if (!record) throw notFound();
    const market = await this.loadMarket(record);
    if (!market.catalog) {
      throw marketplaceError(
        MarketplaceErrorCode.MANIFEST_NOT_FOUND,
        'Marketplace catalog is unreadable',
      );
    }
    const installed = await this.installedOrEmpty();
    const installedById = new Map(installed.map((item) => [pluginIdKey(item.id), item]));
    const keyword = query.keyword?.trim() ?? '';
    const matching = market.catalog.entries.filter((entry) =>
      pluginMatchesKeyword([entry.name, entry.displayName, entry.description], keyword),
    );
    const offset = cursorOffset(query.cursor);
    const limit = pageSize(query.limit);
    const end = Math.min(offset + limit, matching.length);
    const entries = matching.slice(offset, end).map((entry) =>
      this.entryView(record, entry, installedById.get(pluginIdKey({ name: entry.name, marketplace: name }))),
    );
    return {
      entries,
      total: matching.length,
      hasMore: end < matching.length,
      ...(end < matching.length ? { nextCursor: String(end) } : {}),
    };
  }

  async getEntry(id: PluginId): Promise<MarketplaceEntryView> {
    this.assertEnabled();
    const { record, entry } = await this.requireEntry(id);
    const installed = (await this.installedOrEmpty()).find((item) => samePluginId(item.id, id));
    return this.entryView(record, entry, installed);
  }

  async readEntryPackage(id: PluginId): Promise<ReadPluginPackage> {
    this.assertUsable();
    return this.exclusive(async () => {
      const { record, entry } = await this.requireEntry(id);
      // Install policy may forbid installation without forbidding inspection.
      // Source resolution below still rejects missing or unsupported sources.
      let materialized: GitMaterializedEntry | undefined;
      try {
        let sourceRoot: string | undefined;
        if (entry.source.kind === 'git') {
          materialized = await this.materializeGitEntry(entry, entry.source);
          sourceRoot = materialized.sourceRoot;
        } else if (entry.source.kind === 'relative') {
          const root = this.registry.rootOf(record);
          sourceRoot = root ? await resolveEntryRoot(root, entry) : undefined;
        } else {
          throw marketplaceError(MarketplaceErrorCode.ENTRY_UNAVAILABLE, 'Marketplace entry has no materializable source', 'UNSUPPORTED_SOURCE');
        }
        if (!sourceRoot) throw marketplaceError(MarketplaceErrorCode.ENTRY_UNAVAILABLE, 'Marketplace entry directory is missing', 'SOURCE_MISSING');
        const plugin = await readImportedPluginPackage(sourceRoot, { dataDir: this.options.dataDir, createPluginData: false });
        if (plugin.name.trim().normalize('NFKC').toLocaleLowerCase('en-US') !== id.name.trim().normalize('NFKC').toLocaleLowerCase('en-US')) {
          throw new PluginSystemError('PLUGIN_ID_MISMATCH', 'marketplace entry name and package manifest name disagree');
        }
        return plugin;
      } catch (error) {
        throw normalizeMarketplaceError(error);
      } finally {
        await materialized?.discard();
      }
    });
  }

  async install(id: PluginId): Promise<MarketplaceInstallResult> {
    this.assertUsable();
    return this.exclusive(async () => {
      const { record, entry } = await this.requireEntry(id);
      if (entry.unavailableReason) {
        throw marketplaceError(
          MarketplaceErrorCode.ENTRY_UNAVAILABLE,
          'Marketplace entry is not available',
          entry.unavailableReason,
        );
      }
      if (entry.source.kind === 'git') {
        let materialized: GitMaterializedEntry;
        try {
          materialized = await this.materializeGitEntry(entry, entry.source);
        } catch (error) {
          throw normalizeMarketplaceError(error);
        }
        try {
          const installed = await this.options.installer.install({
            id,
            sourceRoot: materialized.sourceRoot,
          });
          await this.recordInstall(installed, installed.contentDigest, entry.version, materialized.commitSha);
          return {
            ...installed,
            version: entry.version ?? materialized.commitSha,
            remoteHead: materialized.commitSha,
          };
        } finally {
          await materialized.discard();
        }
      }
      if (entry.source.kind !== 'relative') {
        throw marketplaceError(
          MarketplaceErrorCode.ENTRY_UNAVAILABLE,
          'Marketplace entry has no materializable source',
          'UNSUPPORTED_SOURCE',
        );
      }
      const root = this.registry.rootOf(record);
      if (!root) {
        throw marketplaceError(
          MarketplaceErrorCode.MANIFEST_NOT_FOUND,
          'Marketplace root is missing',
        );
      }
      const sourceRoot = await resolveEntryRoot(root, entry);
      if (!sourceRoot) {
        throw marketplaceError(
          MarketplaceErrorCode.ENTRY_UNAVAILABLE,
          'Marketplace entry directory is missing',
          'SOURCE_MISSING',
        );
      }
      try {
        const installed = await this.options.installer.install({ id, sourceRoot });
        await this.recordInstall(installed, installed.contentDigest, entry.version);
        return installed;
      } catch (error) {
        throw normalizeMarketplaceError(error);
      }
    });
  }

  async update(id: PluginId): Promise<MarketplaceInstallResult> {
    this.assertUsable();
    return this.exclusive(async () => {
      const installed = (await this.options.installer.listInstalled()).find((item) =>
        samePluginId(item.id, id),
      );
      if (!installed) throw new PluginSystemError('PLUGIN_NOT_FOUND', 'Plugin is not installed');
      const { record, entry } = await this.requireEntry(id);
      if (entry.source.kind !== 'git' && entry.source.kind !== 'relative') {
        throw marketplaceError(
          MarketplaceErrorCode.UPDATE_UNSUPPORTED,
          'Marketplace entry source cannot be refreshed',
        );
      }
      if (entry.source.kind === 'relative') {
        // Installed entries are owned copies, so a folder entry is refreshed by
        // copying its current source tree again; nothing is linked in place.
        const root = this.registry.rootOf(record);
        const sourceRoot = root ? await resolveEntryRoot(root, entry) : undefined;
        if (!sourceRoot) {
          throw marketplaceError(
            MarketplaceErrorCode.ENTRY_UNAVAILABLE,
            'Marketplace entry directory is missing',
            'SOURCE_MISSING',
          );
        }
        const updated = await this.options.installer.update({ id, sourceRoot });
        await this.recordInstall(updated, updated.contentDigest, entry.version);
        return updated;
      }
      let materialized: GitMaterializedEntry;
      try {
        materialized = await this.materializeGitEntry(entry, entry.source);
      } catch (error) {
        throw normalizeMarketplaceError(error);
      }
      try {
        const updated = await this.options.installer.update({
          id,
          sourceRoot: materialized.sourceRoot,
        });
        await this.recordInstall(updated, updated.contentDigest, entry.version, materialized.commitSha);
        return {
          ...updated,
          version: entry.version ?? materialized.commitSha,
          remoteHead: materialized.commitSha,
        };
      } finally {
        await materialized.discard();
      }
    });
  }

  private async materializeGitEntry(
    entry: CatalogEntry,
    source: CatalogEntrySourceGit,
  ): Promise<GitMaterializedEntry> {
    if (this.options.checkoutEntry) return this.options.checkoutEntry(source);
    const checkout = await checkoutGit(source.remote, {
      stagingParent: path.join(this.options.dataDir, 'v2', 'marketplace-staging'),
      ...(source.sha ? { sha: source.sha } : source.ref ? { ref: source.ref } : {}),
      ...(source.subPath ? { subPath: source.subPath } : {}),
      depth: 1,
    });
    return {
      sourceRoot: checkout.path,
      commitSha: checkout.commitSha,
      discard: checkout.discard,
    };
  }

  /** Update availability and local-edit state of installed marketplace Plugins. */
  async describeInstalled(
    plugins: readonly InstalledMarketplacePlugin[],
  ): Promise<ReadonlyMap<string, MarketplaceInstalledState>> {
    const states = new Map<string, MarketplaceInstalledState>();
    if (plugins.length === 0) return states;
    const [records, list] = await Promise.all([this.installs.read(plugins), this.registry.list()]);
    const markets = new Map<string, MarketplaceCatalog | undefined>();
    for (const plugin of plugins) {
      const record = records.get(pluginIdKey(plugin.id));
      const key = pluginIdKey(plugin.id);
      let catalog: MarketplaceCatalog | undefined = markets.get(plugin.id.marketplace);
      if (!markets.has(plugin.id.marketplace)) {
        const stored = list.find((item) => item.name === plugin.id.marketplace);
        catalog = stored ? (await this.loadMarket(stored)).catalog : undefined;
        markets.set(plugin.id.marketplace, catalog);
      }
      const entry = catalog ? findCatalogEntry(catalog, plugin.id.name) : undefined;
      const latest = entry?.version;
      states.set(key, {
        updateAvailable:
          latest !== undefined &&
          record?.version !== undefined &&
          latest !== record.version &&
          !entry?.unavailableReason,
        ...(record?.installedDigest !== undefined && plugin.contentDigest !== undefined
          ? { hasLocalChanges: plugin.contentDigest !== record.installedDigest }
          : {}),
      });
    }
    return states;
  }

  private async recordInstall(
    installed: MarketplaceInstallResult,
    contentDigest: string | undefined,
    version: string | undefined,
    remoteHead?: string,
  ): Promise<void> {
    if (!contentDigest) return;
    try {
      await this.installs.put(
        {
          id: installed.id,
          rootPath: installed.rootPath,
          installedDigest: contentDigest,
          ...(version ? { version } : {}),
          ...(remoteHead ? { remoteHead } : {}),
        },
        await this.installedOrEmpty(),
      );
    } catch (error) {
      this.options.logger.warn('plugin marketplace install record failed', {
        marketplace: installed.id.marketplace,
        code: errorCodeOf(error),
      });
    }
  }

  private entryView(
    record: StoredMarketplace,
    entry: CatalogEntry,
    installed: InstalledMarketplacePlugin | undefined,
  ): MarketplaceEntryView {
    return {
      id: { name: entry.name, marketplace: record.name },
      name: entry.name,
      ...(entry.version ? { version: entry.version } : {}),
      ...(entry.displayName ? { displayName: entry.displayName } : {}),
      ...(entry.description ? { description: entry.description } : {}),
      category: entry.category,
      dependencies: entry.dependencies,
      capabilities: capabilityCounts(entry),
      installExists: installed !== undefined,
      enabled: installed?.enabled === true,
      ...(installed?.version && entry.version && installed.version !== entry.version
        ? { updateAvailable: true }
        : {}),
      ...(entry.unavailableReason ? { unavailableReason: entry.unavailableReason } : {}),
    };
  }

  private async requireEntry(id: PluginId): Promise<{
    readonly record: StoredMarketplace;
    readonly entry: CatalogEntry;
  }> {
    const record = await this.registry.find(id.marketplace);
    if (!record) throw notFound();
    const market = await this.loadMarket(record);
    if (!market.catalog) {
      throw marketplaceError(
        MarketplaceErrorCode.MANIFEST_NOT_FOUND,
        'Marketplace catalog is unreadable',
      );
    }
    const entry = findCatalogEntry(market.catalog, id.name);
    if (!entry) {
      throw new PluginSystemError('PLUGIN_NOT_FOUND', 'Plugin is not listed in the marketplace');
    }
    return { record, entry };
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    // Snapshots left by an interrupted refresh or removal; a disabled build
    // leaves the state directory untouched.
    if (this.options.isEnabled()) {
      settleInBackground(this.exclusive(() => this.registry.collectGarbage()));
    }
    // Each tick re-reads the gate, so sync resumes when the flag turns on.
    this.autoUpdater.start();
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.autoUpdater.dispose();
    // Drain operations accepted before dispose.
    await this.exclusive(async () => undefined);
  }

  private async refreshOne(name: string, trigger: 'manual' | 'auto') {
    const startedAt = this.now();
    const record = await this.registry.refresh(name);
    const code = record.lastErrorCode;
    if (code) {
      this.observe('refresh', { result: 'error', trigger, code }, startedAt);
      this.options.logger.warn('plugin marketplace refresh failed', {
        marketplace: name,
        trigger,
        code,
      });
      return record;
    }
    this.observe('refresh', { result: 'ok', trigger }, startedAt);
    return record;
  }

  private async view(
    record: StoredMarketplace,
    installed: readonly InstalledMarketplacePlugin[],
  ): Promise<MarketplaceView> {
    const market = await this.loadMarket(record);
    const lastErrorCode = record.lastErrorCode ?? market.errorCode;
    return {
      name: record.name,
      ...definedStrings({
        displayName: market.catalog?.displayName,
        description: market.catalog?.description,
        lastErrorCode,
      }),
      source: record.source,
      autoUpdate: record.source.kind === 'git' && record.autoUpdate,
      pluginCount: market.catalog?.entries.length ?? 0,
      installedPlugins: installed
        .filter((plugin) => plugin.id.marketplace === record.name)
        .map((plugin) => plugin.id),
      ...(record.lastSyncedAtMs === undefined ? {} : { lastSyncedAtMs: record.lastSyncedAtMs }),
    };
  }

  private async loadMarket(record: StoredMarketplace): Promise<{
    readonly catalog?: MarketplaceCatalog;
    readonly errorCode?: string;
  }> {
    const root = this.registry.rootOf(record);
    if (!root) return { errorCode: MarketplaceErrorCode.MANIFEST_NOT_FOUND };
    try {
      return { catalog: (await readCatalog(root)).catalog };
    } catch (error) {
      return { errorCode: errorCodeOf(error) };
    }
  }

  private async autoSyncCandidates() {
    if (this.idle()) return [];
    return (await this.registry.list())
      .filter((record) => record.source.kind === 'git' && record.autoUpdate)
      .map((record) => ({
        name: record.name,
        ...(record.lastSyncedAtMs === undefined ? {} : { lastSyncedAtMs: record.lastSyncedAtMs }),
      }));
  }

  /** Refreshes one marketplace, then updates its installed entries that have no local edits. */
  private async autoSync(name: string): Promise<void> {
    if (this.idle()) return;
    const record = await this.exclusive(async () =>
      (await this.registry.find(name)) ? this.refreshOne(name, 'auto') : undefined,
    );
    if (!record || record.lastErrorCode || this.idle()) return;
    const owned = (await this.installedOrEmpty()).filter(
      (plugin) => plugin.id.marketplace === name && plugin.ownership === 'owned',
    );
    const states = await this.describeInstalled(owned);
    for (const plugin of owned) {
      if (this.idle()) return;
      const state = states.get(pluginIdKey(plugin.id));
      if (state?.updateAvailable && state.hasLocalChanges === false) {
        await this.autoUpdate(plugin.id);
      }
    }
  }

  private async autoUpdate(id: PluginId): Promise<void> {
    const startedAt = this.now();
    try {
      await this.update(id);
      this.observe('update', { result: 'ok', trigger: 'auto' }, startedAt);
    } catch (error) {
      const code = errorCodeOf(error);
      this.observe('update', { result: 'error', trigger: 'auto', code }, startedAt);
      this.options.logger.warn('plugin marketplace auto update failed', {
        marketplace: id.marketplace,
        code,
      });
    }
  }

  private reportBackgroundFailure(error: unknown): void {
    const code = errorCodeOf(error);
    this.options.metrics.incr('plugin_marketplace_auto_sync_failure_total', { code });
    this.options.logger.warn('plugin marketplace auto sync failed', { code });
  }

  private async uninstallFailure(id: PluginId): Promise<string | undefined> {
    try {
      await this.options.installer.uninstall(id);
      return undefined;
    } catch (error) {
      const code = errorCodeOf(error, MarketplaceErrorCode.UNINSTALL_FAILED);
      this.options.logger.warn('plugin marketplace uninstall failed', {
        marketplace: id.marketplace,
        code,
      });
      return code;
    }
  }

  private async installedOrEmpty(): Promise<readonly InstalledMarketplacePlugin[]> {
    try {
      return await this.options.installer.listInstalled();
    } catch (error) {
      this.options.logger.warn('plugin marketplace could not list installed plugins', {
        code: errorCodeOf(error),
      });
      return [];
    }
  }

  private observe(
    operation: string,
    tags: Record<string, string>,
    startedAt: number,
  ): void {
    this.options.metrics.incr(`plugin_marketplace_${operation}_total`, tags);
    this.options.metrics.latency(`plugin_marketplace_${operation}_duration_ms`, this.now() - startedAt, tags);
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw new PluginSystemError('DISPOSED', 'Plugin marketplaces are disposed');
    }
    this.assertEnabled();
  }

  private assertEnabled(): void {
    if (this.options.isEnabled()) return;
    if (this.options.isPolicyBlocked?.()) {
      throw marketplaceError(
        MarketplaceErrorCode.POLICY_DISABLED,
        'The plugin policy only allows official Plugins',
      );
    }
    throw marketplaceError(
      MarketplaceErrorCode.DISABLED,
      'Plugin marketplaces are not available in this build',
    );
  }

  /** Background sync does nothing after dispose or while the release gate is off. */
  private idle(): boolean {
    return this.disposed || !this.options.isEnabled();
  }
}

function hostField(source: { readonly kind: 'git' | 'directory'; readonly remote?: { displayHost(): string } }): Record<string, string> {
  // Logs carry the host only, never a repository path or a local folder.
  return source.kind === 'git' && source.remote ? { host: source.remote.displayHost() } : {};
}

function definedStrings(fields: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(fields).filter((pair): pair is [string, string] => pair[1] !== undefined),
  );
}

function notFound(): ReturnType<typeof marketplaceError> {
  return marketplaceError(MarketplaceErrorCode.NOT_FOUND, 'Marketplace is not added');
}

/** Runs operations one at a time in submission order; a failure does not block the next. */
function createSerialQueue(): <T>(operation: () => Promise<T>) => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return async <T>(operation: () => Promise<T>): Promise<T> => {
    const previous = tail;
    let release = (): void => undefined;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await previous;
      return await operation();
    } finally {
      release();
    }
  };
}

function capabilityCounts(entry: CatalogEntry): MarketplaceEntryView['capabilities'] {
  const list = (key: string): number => {
    const value = entry.manifestFields[key];
    return Array.isArray(value) ? value.length : 0;
  };
  return {
    appCount: list('apps'),
    mcpServerCount: list('mcpServers'),
    skillCount: list('skills'),
    hookCount: list('hooks'),
    agentCount: list('agents'),
  };
}

async function resolveEntryRoot(root: string, entry: CatalogEntry): Promise<string | undefined> {
  if (entry.source.kind !== 'relative') return undefined;
  const candidates = [entry.source.path, entry.source.fallbackPath].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  for (const candidate of candidates) {
    const resolved = path.resolve(root, ...candidate.split('/'));
    try {
      const canonicalRoot = await realpath(root);
      const canonical = await realpath(resolved);
      const relative = path.relative(canonicalRoot, canonical);
      if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) continue;
      if ((await stat(canonical)).isDirectory()) return canonical;
    } catch {
      continue;
    }
  }
  return undefined;
}

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

function cursorOffset(cursor: string | undefined): number {
  const offset = Number.parseInt(cursor ?? '', 10);
  return Number.isSafeInteger(offset) && offset > 0 ? offset : 0;
}

function pageSize(limit: number | undefined): number {
  if (limit === undefined || !Number.isInteger(limit) || limit <= 0) return DEFAULT_PAGE_SIZE;
  return Math.min(limit, MAX_PAGE_SIZE);
}
