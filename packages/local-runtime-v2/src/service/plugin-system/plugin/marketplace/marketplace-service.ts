import { pluginIdKey, type PluginId } from '@mavis/shared';

import { PluginSystemError } from '../../errors.js';
import { settleInBackground } from '../../plugin-system-helpers.js';
import { AutoUpdater } from './auto-updater.js';
import { readCatalog } from './catalog.js';
import type { MarketplaceCatalog, MarketplaceView, StoredMarketplace } from './contracts.js';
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
}

export interface InstalledMarketplacePlugin {
  readonly id: PluginId;
  readonly rootPath: string;
  readonly ownership: 'owned' | 'linked';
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
  start(): void;
  dispose(): Promise<void>;
}

class MarketplaceService implements PluginMarketplaceService {
  private readonly now: () => number;
  private readonly registry: MarketplaceRegistry;
  private readonly autoUpdater: AutoUpdater;
  private readonly exclusive = createSerialQueue();
  private started = false;
  private disposed = false;

  constructor(private readonly options: PluginMarketplaceServiceOptions) {
    this.now = options.now ?? Date.now;
    this.registry = new MarketplaceRegistry({ dataDir: options.dataDir, now: this.now });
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

  /** Refreshes one marketplace catalog. Installed Plugin updates land with the install block. */
  private async autoSync(name: string): Promise<void> {
    if (this.idle()) return;
    await this.exclusive(async () =>
      (await this.registry.find(name)) ? this.refreshOne(name, 'auto') : undefined,
    );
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
