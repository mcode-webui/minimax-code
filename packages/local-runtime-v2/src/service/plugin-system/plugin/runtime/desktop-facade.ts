import { formatPluginId, isValidPluginMarketplaceName, pluginIdKey } from '@mavis/shared';
import {
  InstalledPluginSource,
  MarketplaceCategory,
  PluginInstallationPolicy,
  type ConnectorAppInfo,
  type ConnectorAppStatus,
  type ConnectorConnectOutcome,
  type ConnectorDisconnectOutcome,
  type ConnectorToolInfo,
  type GetMarketplacePluginInput,
  type GetMarketplacePluginResult,
  type ImportGithubPluginInput,
  type ImportGithubPluginResult,
  type InstalledPluginSummary,
  type AddPluginMarketplaceInput,
  type AddPluginMarketplaceResult,
  type ListEnabledPluginsInput,
  type ListEnabledPluginsResult,
  type ListPluginMarketplacesInput,
  type ListPluginMarketplacesResult,
  type PluginMarketplaceInfo,
  type PluginMarketplaceSourceKind,
  type RefreshPluginMarketplacesInput,
  type RefreshPluginMarketplacesResult,
  type RemovePluginMarketplaceInput,
  type RemovePluginMarketplaceResult,
  type SetPluginMarketplaceAutoUpdateInput,
  type SetPluginMarketplaceAutoUpdateResult,
  type ListInstalledPluginsInput,
  type ListInstalledPluginsResult,
  type ListMarketplacePluginsInput,
  type ListMarketplacePluginsResult,
  type MutatePluginInput,
  type MutatePluginResult,
  type PluginMarketplaceDetail,
  type PluginMarketplaceSummary,
  type PluginUninstallWarning,
  type PreviewGithubPluginInput,
  type PreviewGithubPluginResult,
  type SkillInfo,
  type SkillHubItem,
} from '@mavis/protocol/local';

import type { PluginWishResult } from './plugin-wish.js';
import type { PluginRecommendationSettingsView } from './plugin-recommendation-settings.js';
import type {
  LocalPluginMutationResult,
  OfficialPluginLocalState,
  PluginSystem,
} from '../../plugin-system.js';
import type {
  ConnectorAppCatalog,
  ConnectorAppsClient,
  EnabledPluginSkillSummary,
  PluginServiceMetrics,
} from '../../contracts.js';
import type {
  ConnectorConnectInput,
  ConnectorConnectWithCredentialsInput,
} from '../../app/cloud-client.js';
import { withConnectorCatalog } from '../../app/plugin-apps.js';
import type { OfficialPluginInstallationRecord } from './repository.js';
import type { PluginSnapshot } from './snapshot-builder.js';
import type { MarketplaceCategoryName, ReadPluginPackage } from '../package/types.js';
import type { GithubPluginImporter } from '../import/github-plugin-importer.js';
import type { PluginMarketplaceService } from '../marketplace/marketplace-service.js';
import type {
  MarketplaceEntryView,
  MarketplaceView,
  StoredMarketplaceSource,
} from '../marketplace/contracts.js';
import { pluginMatchesKeyword } from '../marketplace/keyword-match.js';
import type { OfficialPluginAuthBarrierOutcome } from './official-operations.js';
import { PluginRegistryClient, type PluginMutationAction } from './registry-client.js';
import { effectiveInstallationPolicy } from './repository.js';
import { declaredMiniAppPermissions } from './miniapp/permissions.js';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const BUILTIN_AGENT_PLUGIN_ICON_URL = 'minimax-builtin://plugin-icons/github';

interface StandaloneSkillIdentities {
  readonly names: ReadonlySet<string>;
  readonly sourceUrls: ReadonlySet<string>;
}

interface StandaloneSkillListInput {
  readonly keyword?: string;
  readonly limit?: number;
  readonly cursor?: string;
}

interface StandaloneSkillListResult {
  readonly skills: readonly SkillInfo[];
  readonly hasMore: boolean;
  readonly nextCursor?: string;
}

export interface PluginDesktopFacadeOptions {
  readonly system: PluginSystem;
  readonly registryClient: PluginRegistryClient;
  readonly listStandaloneSkills: (
    input: StandaloneSkillListInput,
  ) => Promise<StandaloneSkillListResult>;
  readonly standaloneSkillIdentities: () => Promise<StandaloneSkillIdentities>;
  /** Waits only for the Utility process to receive a usable Desktop identity. */
  readonly waitForOfficialAuth: () => Promise<OfficialPluginAuthBarrierOutcome>;
  readonly metrics?: PluginServiceMetrics;
  readonly githubImporter?: GithubPluginImporter;
  /**
   * The Connector catalogue a declared App is decorated from.
   *
   * Optional because the catalogue is the Connector client's read, and a host
   * that has not wired one keeps every App row as its bare declaration.
   */
  readonly connectorCatalog?: ConnectorAppCatalog;
  /**
   * The Connector application reads the management surface owns.
   *
   * Optional for the same reason as the catalogue: a host that has not wired the
   * Connector client answers `CONNECTOR_APPS_UNAVAILABLE` rather than an empty
   * application list, so "not wired" never reads as "no connections".
   */
  readonly connectorApps?: ConnectorAppsClient;
  readonly marketplaces?: PluginMarketplaceService;
  /**
   * Operator opt-in for official Plugin mutation paths that can carry an
   * indirect Connector account effect (uninstall).
   *
   * The exact registry contract's connector association is not established in
   * this repository, so the default is fail-closed before any cloud request.
   * Mirrors `ConnectorCloudClientOptions.allowAccountWrites`.
   */
  readonly allowOfficialUninstall?: boolean;
  /** Submits the Desktop `plugin_wish` feedback ticket through the cloud gateway. */
  readonly submitWish?: (description: string) => Promise<PluginWishResult>;
  readonly submitFeedback?: (input: { readonly pluginName: string; readonly description: string; readonly contact: string; readonly attachments?: readonly unknown[] }) => Promise<{ readonly submitted: true }>;
  /** Records "don't recommend this plugin again" durably. */
  readonly dismissPluginRecommendation?: (pluginName: string) => Promise<readonly string[]>;
  readonly getPluginRecommendationSettings?: () => PluginRecommendationSettingsView;
  readonly setPluginRecommendationSettings?: (input: {
    readonly enabled?: boolean;
    readonly resetDismissed?: boolean;
  }) => Promise<PluginRecommendationSettingsView>;
}

export class PluginDesktopFacadeError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'PluginDesktopFacadeError';
  }
}

/** Desktop projection over the Cloud registry plus the accepted local snapshot. */
export class PluginDesktopFacade {
  constructor(private readonly options: PluginDesktopFacadeOptions) {}

  refresh(): Promise<void> {
    return this.options.system.refresh();
  }

  extensionPackages() {
    return this.options.system.extensionPackages();
  }

  subscribeExtensionPackages(listener: () => void): () => void {
    return this.options.system.subscribeExtensionPackages(listener);
  }

  extensionMcpServers(input: {
    readonly pluginId?: string;
    readonly source?: string;
  }) {
    return this.options.system.extensionMcpServers(input);
  }

  callExtensionMcpTool(input: {
    readonly pluginName: string;
    readonly source?: string;
    readonly server: string;
    readonly tool: string;
    readonly args: Record<string, unknown>;
    readonly signal?: AbortSignal;
  }): Promise<unknown> {
    return this.options.system.callExtensionMcpTool(input);
  }

  setLocalPluginEnabled(name: string, enabled: boolean): Promise<LocalPluginMutationResult> {
    return this.options.system.setLocalPluginEnabled(name, enabled);
  }

  uninstallLocalPlugin(name: string): Promise<LocalPluginMutationResult> {
    return this.options.system.uninstallLocalPlugin(name);
  }

  /**
   * The account's connected Connector applications.
   *
   * A management read, not the App decoration: the page lists these rows with
   * their own connection state, and the server-side `keyword` filter is the same
   * one its search box uses.
   */
  listConnectedConnectorApps(input: {
    readonly keyword?: string;
  } = {}): Promise<readonly ConnectorAppInfo[]> {
    return this.connectorApps().listConnected(input);
  }

  /** One provider's detail, including its sign-in method and credential fields. */
  getConnectorApp(provider: string): Promise<ConnectorAppInfo> {
    return this.connectorApps().getDetail(provider);
  }

  /** One provider's connection status; an unstated status stays `unknown`. */
  getConnectorAppStatus(provider: string): Promise<ConnectorAppStatus> {
    return this.connectorApps().getStatus(provider);
  }

  /** The tools a provider exposes, for the read-only detail. */
  listConnectorAppTools(
    provider: string,
    input: { readonly includeDisabled?: boolean } = {},
  ): Promise<readonly ConnectorToolInfo[]> {
    return this.connectorApps().listTools(provider, input);
  }

  /** Start a connection; the OAuth return URL is built by the runtime, not the browser. */
  connectConnectorApp(input: ConnectorConnectInput): Promise<ConnectorConnectOutcome> {
    return this.connectorApps().connect(input);
  }

  /** Submit credential fields for a credential provider. */
  connectConnectorAppWithCredentials(
    input: ConnectorConnectWithCredentialsInput,
  ): Promise<ConnectorConnectOutcome> {
    return this.connectorApps().connectWithCredentials(input);
  }

  /** End a connection (`DELETE /connectors/{provider}`). */
  disconnectConnectorApp(provider: string): Promise<ConnectorDisconnectOutcome> {
    return this.connectorApps().disconnect(provider);
  }

  private connectorApps(): ConnectorAppsClient {
    const client = this.options.connectorApps;
    if (!client) throw new PluginDesktopFacadeError('CONNECTOR_APPS_UNAVAILABLE');
    return client;
  }

  async listMarketplacePlugins(
    req: ListMarketplacePluginsInput,
  ): Promise<ListMarketplacePluginsResult> {
    if (req.marketplace?.trim()) {
      const marketplace = readUserMarketplaceName(req.marketplace);
      const page = await this.requireMarketplaces().listEntries(marketplace, {
        ...(req.cursor !== undefined ? { cursor: req.cursor } : {}),
        ...(req.limit !== undefined ? { limit: req.limit } : {}),
        ...(req.keyword !== undefined ? { keyword: req.keyword } : {}),
      });
      const snapshot = await this.options.system.refreshLocalPluginsForMarketplace({ reuseCached: true });
      const summaries = await marketplaceSummariesWithLocalChanges(this.requireMarketplaces(), page.entries, snapshot);
      return {
        plugins: summaries,
        hasMore: page.hasMore,
        pluginTotal: page.total,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      };
    }
    const source = readSource(req.source);
    if (source === InstalledPluginSource.OFFICIAL) {
      return this.projectStandaloneSkillAdded(
        await this.overlayOfficialMarketplaceState(
          await this.options.registryClient.listMarketplace(req),
        ),
      );
    }
    const skillLimit = pageLimit(req.skillLimit ?? req.limit);
    const [standaloneSkills, localSnapshot] = await Promise.all([
      this.options.listStandaloneSkills({
        keyword: req.keyword,
        limit: skillLimit,
        cursor: req.skillCursor,
      }),
      this.options.system.refreshLocalPluginsForMarketplace({
        // The watcher invalidates this projection for real filesystem changes.
        // Search/filter/pagination must not repeatedly hash every local package.
        reuseCached: true,
      }),
    ]);
    const local = localMarketplacePage(localSnapshot, req);
    return {
      plugins: local.plugins,
      nextCursor: local.nextCursor,
      hasMore: local.hasMore,
      pluginTotal: local.pluginTotal,
      marketplaceSkills: standaloneSkills.skills.map(localStandaloneSkillSummary),
      skillNextCursor: standaloneSkills.nextCursor,
      skillHasMore: standaloneSkills.hasMore,
    };
  }

  async getMarketplacePlugin(req: GetMarketplacePluginInput): Promise<GetMarketplacePluginResult> {
    if (req.marketplace?.trim()) {
      const id = { name: req.pluginName.trim(), marketplace: readUserMarketplaceName(req.marketplace) };
      const entry = await this.requireMarketplaces().getEntry(id);
      const snapshot = await this.options.system.refreshLocalPluginsForMarketplace({ reuseCached: true });
      const installed = snapshot.localPlugins.find((item) => pluginIdKey(item.id) === pluginIdKey(id));
      const plugin = installed?.plugin ?? await this.requireMarketplaces().readEntryPackage(id);
      const detail = pluginPackageDetail(plugin, Boolean(installed), installed?.enabled === true);
      const [summary] = await marketplaceSummariesWithLocalChanges(this.requireMarketplaces(), [entry], snapshot);
      // A preview is not an installed Mini App and Git staging is discarded on return.
      const { miniapp, ...previewDetail } = detail;
      return { plugin: await this.withConnectorApps({
        ...(installed ? detail : previewDetail),
        dependencies: [...entry.dependencies],
        ...(!installed && plugin.miniapp ? { previewMiniappPermissions: declaredMiniAppPermissions(plugin.miniapp) } : {}),
        summary: { ...summary!, installExists: Boolean(installed), enabled: installed?.enabled === true,
          capabilities: pluginPackageSummary(plugin, Boolean(installed), installed?.enabled === true).capabilities },
      }) };
    }
    const source = readSource(req.source);
    if (source === InstalledPluginSource.OFFICIAL) {
      const response = await this.options.registryClient.getMarketplace(req);
      if (!response.plugin) return response;
      const [installations, states] = await Promise.all([
        this.options.system.listOfficialPluginInstallations(),
        this.options.system.listOfficialPluginStates(),
      ]);
      // The registry detail is not proof of package provenance. Only the installed
      // official package has passed the installer and manifest action validator.
      const { postInstall: _untrustedAction, ...registryDetail } = response.plugin;
      const installed = states.find((state) =>
        normalizedName(state.installation.name) === normalizedName(response.plugin!.summary.name) &&
        state.installation.installed && state.plugin?.source === 'OFFICIAL',
      );
      const overlay: PluginMarketplaceDetail = {
        ...registryDetail,
        ...(installed?.plugin?.postInstall ? { postInstall: installed.plugin.postInstall } : {}),
        summary: overlayOfficialSummary(
          response.plugin.summary,
          installations,
          this.options.system.forbiddenPluginNames,
        ),
        ...this.miniappIdentity(response.plugin.summary.name, response.plugin.miniapp),
      };
      return { ...response, plugin: await this.withConnectorApps(overlay) };
    }
    const localSnapshot = await this.options.system.refreshLocalPluginsForMarketplace({
      reuseCached: true,
    });
    const plugin = localPluginDetail(localSnapshot, req.pluginName);
    if (!plugin) throw new PluginDesktopFacadeError('PLUGIN_NOT_FOUND');
    return { plugin: await this.withConnectorApps(plugin) };
  }

  /**
   * The Mini App identity a detail's permission section is keyed by.
   *
   * The cloud detail does not carry one — the package does — so an official
   * plugin's identity is read from the installed snapshot. A plugin with no Mini
   * App answers no key, and the detail then has no permission section to render.
   */
  private miniappIdentity(
    pluginName: string,
    declared: PluginMarketplaceDetail['miniapp'],
  ): { readonly miniapp?: { readonly pluginId: string } } {
    if (declared) return { miniapp: declared };
    const snapshot = this.options.system.currentSnapshot;
    const key = normalizedName(pluginName);
    const installed = snapshot?.officialPackages.some(
      (entry) => normalizedName(entry.name) === key && !!entry.plugin?.miniapp,
    );
    return installed ? { miniapp: { pluginId: pluginName } } : {};
  }

  /**
   * Fills declared App rows with catalogue branding and the reader's connection
   * state.
   *
   * The decoration is a hint, never a gate: local detail must work offline and
   * signed out, so a missing catalogue or a failed read keeps the bare
   * declaration, and nothing here decides whether the plugin can be installed.
   */
  private async withConnectorApps(
    detail: PluginMarketplaceDetail,
  ): Promise<PluginMarketplaceDetail> {
    const catalog = this.options.connectorCatalog;
    if (!catalog || detail.apps.length === 0) return detail;
    try {
      return {
        ...detail,
        apps: withConnectorCatalog(detail.apps, await catalog.listConnectors()),
      };
    } catch {
      return detail;
    }
  }

  async listInstalledPlugins(req: ListInstalledPluginsInput): Promise<ListInstalledPluginsResult> {
    const filter = normalizedKeyword(req.keyword);
    const limit = pageLimit(req.limit);
    const cursor = decodeInstalledCursor(req.cursor, filter);
    const [officialStates, localSnapshot] = await Promise.all([
      this.options.system.listOfficialPluginStates(),
      this.options.system.refreshLocalPluginsForMarketplace({
        // Management polling reads the watcher-maintained projection. A full
        // hash scan is reserved for a cache miss or explicit refresh.
        reuseCached: true,
      }),
    ]);
    const official = await officialInstalledItems(
      officialStates,
      filter,
      this.options.system.forbiddenPluginNames,
    );
    const officialWithUpdates = await this.withOfficialUpdateState(official);
    const local = localInstalledItems(localSnapshot, filter, officialWithUpdates);
    const enriched =
      this.options.marketplaces && localSnapshot.localPlugins.length > 0
        ? await withInstalledMarketplaceState(
            this.options.marketplaces,
            local,
            localSnapshot,
          )
        : local;
    return installedSnapshotPage(
      [...officialWithUpdates, ...enriched],
      filter,
      limit,
      cursor?.stage === 'snapshot' ? cursor.offset : 0,
    );
  }

  private async withOfficialUpdateState(items: readonly InstalledPluginSummary[]): Promise<InstalledPluginSummary[]> {
    if (items.length === 0) return [];
    try {
      const updates = new Map<string, InstalledPluginSummary>();
      const visited = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await this.options.registryClient.listInstalled({ limit: MAX_LIMIT, ...(cursor ? { cursor } : {}) });
        for (const item of page.plugins) {
          if (item.source === InstalledPluginSource.OFFICIAL) updates.set(normalizedName(item.name), item);
        }
        if (!page.hasMore) break;
        if (!page.nextCursor || visited.has(page.nextCursor)) throw new Error('invalid installed cursor');
        visited.add(page.nextCursor);
        cursor = page.nextCursor;
      } while (true);
      return await Promise.all(items.map(async (item) => {
        const remote = updates.get(normalizedName(item.name));
        if (remote?.version && item.version && remote.version === item.version) {
          return remote.updateAvailable === true ? { ...item, updateAvailable: true } : item;
        }
        // The account's installed version can describe another device, and its
        // `updateAvailable` is computed against that record. Compare this
        // machine's installed version with the catalogue's available version
        // so another device's state never projects onto this list.
        try {
          const detail = await this.options.registryClient.getMarketplace({
            pluginName: item.name, source: InstalledPluginSource.OFFICIAL,
          });
          const summary = detail.plugin?.summary;
          if (!summary || normalizedName(summary.name) !== normalizedName(item.name)) {
            return item;
          }
          const availableVersion = summary.version;
          return item.version && availableVersion && item.version !== availableVersion
            ? { ...item, updateAvailable: true }
            : item;
        } catch {
          return item;
        }
      }));
    } catch {
      // Cloud availability is optional: keep local installation state without inventing updates.
      return [...items];
    }
  }

  getPluginRecommendationSettings(): PluginRecommendationSettingsView {
    if (!this.options.getPluginRecommendationSettings) {
      throw new PluginDesktopFacadeError('PLUGIN_RECOMMENDATION_UNAVAILABLE');
    }
    return this.options.getPluginRecommendationSettings();
  }

  setPluginRecommendationSettings(input: {
    readonly enabled?: boolean;
    readonly resetDismissed?: boolean;
  }): Promise<PluginRecommendationSettingsView> {
    if (!this.options.setPluginRecommendationSettings) {
      throw new PluginDesktopFacadeError('PLUGIN_RECOMMENDATION_UNAVAILABLE');
    }
    return this.options.setPluginRecommendationSettings(input).catch(() => {
      throw new PluginDesktopFacadeError('PLUGIN_RECOMMENDATION_FAILED');
    });
  }

  /** Records the card's "don't recommend again" choice in config.yaml. */
  async dismissPluginRecommendation(pluginName: string): Promise<{ readonly dismissed: readonly string[] }> {
    if (!this.options.dismissPluginRecommendation) {
      throw new PluginDesktopFacadeError('PLUGIN_RECOMMENDATION_UNAVAILABLE');
    }
    try {
      return { dismissed: await this.options.dismissPluginRecommendation(pluginName) };
    } catch {
      throw new PluginDesktopFacadeError('PLUGIN_RECOMMENDATION_FAILED');
    }
  }

  async submitPluginFeedback(input: { readonly pluginName: string; readonly description: string; readonly contact: string; readonly attachments?: readonly unknown[] }): Promise<{ readonly submitted: true }> {
    if (!this.options.submitFeedback) throw new PluginDesktopFacadeError('PLUGIN_FEEDBACK_UNAVAILABLE');
    try { return await this.options.submitFeedback(input); }
    catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code === 'PLUGIN_AUTH_REQUIRED' || code === 'PLUGIN_FEEDBACK_INVALID') throw new PluginDesktopFacadeError(code);
      throw new PluginDesktopFacadeError('PLUGIN_FEEDBACK_FAILED');
    }
  }

  /** Submits a "wish for a new plugin" feedback ticket (Desktop plugin_wish). */
  async submitPluginWish(input: { readonly description: string }): Promise<PluginWishResult> {
    if (!this.options.submitWish) throw new PluginDesktopFacadeError('PLUGIN_WISH_UNAVAILABLE');
    try {
      return await this.options.submitWish(input.description);
    } catch (error) {
      const code =
        error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : '';
      if (code === 'PLUGIN_AUTH_REQUIRED' || code === 'PLUGIN_WISH_INVALID') {
        throw new PluginDesktopFacadeError(code);
      }
      throw new PluginDesktopFacadeError('PLUGIN_WISH_FAILED');
    }
  }

  /** Not supported for official Packages; their updates arrive through reconciliation. */
  updatePlugin(req: MutatePluginInput): Promise<MutatePluginResult> {
    return this.mutate(req, 'update');
  }

  async listEnabledPlugins(_req: ListEnabledPluginsInput): Promise<ListEnabledPluginsResult> {
    const names = new Set<string>();
    const plugins = this.options.system.currentSnapshot.enabledPlugins.flatMap((plugin) => {
      const key = normalizedName(plugin.name);
      if (names.has(key)) return [];
      names.add(key);
      return [
        {
          name: plugin.name,
          ...(plugin.displayName ? { displayName: plugin.displayName } : {}),
          ...optionalPluginIcon(plugin),
        },
      ];
    });
    return { plugins };
  }

  async listEnabledPluginSkillSummaries(): Promise<readonly EnabledPluginSkillSummary[]> {
    const enabledPlugins = new Map(
      this.options.system.currentSnapshot.enabledPlugins.map((plugin) => [
        normalizedName(plugin.name),
        plugin,
      ]),
    );
    const skills = this.options.system.currentSnapshot.turnCapabilities.skills.flatMap((skill) => {
      const plugin = enabledPlugins.get(normalizedName(skill.pluginName));
      if (!plugin) return [];
      const runtimeName = skill.name.trim();
      const pluginName = skill.pluginName.trim();
      const skillName = runtimeName.startsWith(`${pluginName}:`)
        ? runtimeName.slice(pluginName.length + 1)
        : runtimeName;
      if (!runtimeName || !pluginName || !skillName) return [];
      return [
        {
          runtimeName,
          pluginName,
          skillName,
          ...(plugin.displayName ? { pluginDisplayName: plugin.displayName } : {}),
          ...optionalPluginSkillIcon(plugin),
          description: skill.description,
        },
      ];
    });
    return skills;
  }

  installPlugin(req: MutatePluginInput): Promise<MutatePluginResult> {
    return this.mutate(req, 'install');
  }

  uninstallPlugin(req: MutatePluginInput): Promise<MutatePluginResult> {
    return this.mutate(req, 'uninstall');
  }

  enablePlugin(req: MutatePluginInput): Promise<MutatePluginResult> {
    return this.mutate(req, 'enable');
  }

  disablePlugin(req: MutatePluginInput): Promise<MutatePluginResult> {
    return this.mutate(req, 'disable');
  }

  async listPluginMarketplaces(
    _req: ListPluginMarketplacesInput,
  ): Promise<ListPluginMarketplacesResult> {
    const views = this.options.marketplaces ? await this.options.marketplaces.list() : [];
    return { marketplaces: [...builtInMarketplaces(), ...views.map(marketplaceInfo)] };
  }

  async addPluginMarketplace(
    req: AddPluginMarketplaceInput,
  ): Promise<AddPluginMarketplaceResult> {
    const result = await this.requireMarketplaces().add({
      source: req.source,
      ...(req.ref?.trim() ? { ref: req.ref.trim() } : {}),
      ...(req.sparsePaths?.length ? { sparsePaths: [...req.sparsePaths] } : {}),
    });
    return {
      marketplace: marketplaceInfo(result.marketplace),
      alreadyAdded: result.alreadyAdded,
    };
  }

  async refreshPluginMarketplaces(
    req: RefreshPluginMarketplacesInput,
  ): Promise<RefreshPluginMarketplacesResult> {
    const name = req.marketplaceName?.trim()
      ? readUserMarketplaceName(req.marketplaceName)
      : undefined;
    const views = await this.requireMarketplaces().refresh(name);
    return { marketplaces: views.map(marketplaceInfo) };
  }

  async setPluginMarketplaceAutoUpdate(
    req: SetPluginMarketplaceAutoUpdateInput,
  ): Promise<SetPluginMarketplaceAutoUpdateResult> {
    const view = await this.requireMarketplaces().setAutoUpdate(
      readUserMarketplaceName(req.marketplaceName),
      req.autoUpdate,
    );
    return { marketplace: marketplaceInfo(view) };
  }

  async removePluginMarketplace(
    req: RemovePluginMarketplaceInput,
  ): Promise<RemovePluginMarketplaceResult> {
    const result = await this.requireMarketplaces().remove(
      readUserMarketplaceName(req.marketplaceName),
    );
    return {
      removed: result.removed,
      uninstalledPlugins: result.uninstalled.map(formatPluginId),
      failedPlugins: result.failed.map((failure) => ({
        pluginId: formatPluginId(failure.id),
        errorCode: failure.code,
      })),
    };
  }

  private requireMarketplaces(): PluginMarketplaceService {
    if (!this.options.marketplaces) {
      throw new PluginDesktopFacadeError('PLUGIN_MARKETPLACE_UNAVAILABLE');
    }
    return this.options.marketplaces;
  }

  async previewGithubPlugin(
    req: PreviewGithubPluginInput,
    signal?: AbortSignal,
  ): Promise<PreviewGithubPluginResult> {
    if (!this.options.githubImporter) {
      throw new PluginDesktopFacadeError('PLUGIN_IMPORT_UNAVAILABLE');
    }
    const startedAt = Date.now();
    let status = 'success';
    try {
      const preview = await this.options.githubImporter.preview(req.url, signal);
      return {
        source: preview.source,
        plugin: {
          summary: pluginPackageSummary(preview.plugin, false, false),
          skillCount: preview.plugin.skills.length,
          mcpServerCount: preview.plugin.mcpServers.length,
          hasStdioMcp: preview.plugin.mcpServers.some(
            (server) => declaredTransport(server.configJson) === 'stdio',
          ),
        },
        diagnostics: [...preview.plugin.diagnostics],
        packageSizeBytes: preview.packageSizeBytes,
        canImport: preview.canImport,
      };
    } catch (error) {
      status = signal?.aborted ? 'cancelled' : 'error';
      throw error;
    } finally {
      const tags = { status };
      this.options.metrics?.incr('plugin_github_preview_total', tags);
      this.options.metrics?.latency(
        'plugin_github_preview_duration_ms',
        Date.now() - startedAt,
        tags,
      );
    }
  }

  async importGithubPlugin(req: ImportGithubPluginInput): Promise<ImportGithubPluginResult> {
    const startedAt = Date.now();
    let status = 'success';
    try {
      const plugin = await this.options.system.importGithubPlugin(req.source);
      return { plugin: pluginPackageSummary(plugin, true, true) };
    } catch (error) {
      status = 'error';
      throw error;
    } finally {
      const tags = { status };
      this.options.metrics?.incr('plugin_github_import_total', tags);
      this.options.metrics?.latency(
        'plugin_github_import_duration_ms',
        Date.now() - startedAt,
        tags,
      );
    }
  }

  /**
   * Installs, enables, disables or uninstalls one entry of a user marketplace.
   *
   * The PluginId addresses the package, so a same-named LOCAL Plugin is never a
   * substitute; install and uninstall both go through the id-based runtime path.
   */
  private async mutateUserMarketplace(
    req: MutatePluginInput,
    action: PluginMutationAction,
  ): Promise<MutatePluginResult> {
    const marketplace = readUserMarketplaceName(req.marketplace ?? '');
    const id = { name: req.pluginName.trim(), marketplace };
    if (!id.name) throw new PluginDesktopFacadeError('PLUGIN_NAME_REQUIRED');
    if (action === 'install') {
      const installed = await this.requireMarketplaces().install(id);
      return {
        source: InstalledPluginSource.LOCAL,
        installExists: true,
        enabled: installed.enabled,
      };
    }
    if (action === 'uninstall') {
      if (!(await this.options.system.hasLocalPlugin(id))) {
        throw new PluginDesktopFacadeError('PLUGIN_NOT_FOUND');
      }
      await this.options.system.uninstallLocalPluginById(id);
      return { source: InstalledPluginSource.LOCAL, installExists: false, enabled: false };
    }
    if (action === 'update') {
      const updated = await this.requireMarketplaces().update(id);
      return {
        source: InstalledPluginSource.LOCAL,
        installExists: true,
        enabled: updated.enabled,
      };
    }
    const result = await this.options.system.setLocalPluginEnabledById(
      id,
      action === 'enable',
    );
    if (!result.installExists) throw new PluginDesktopFacadeError('PLUGIN_NOT_FOUND');
    return { source: InstalledPluginSource.LOCAL, installExists: true, enabled: result.enabled };
  }

  private async mutate(
    req: MutatePluginInput,
    action: PluginMutationAction,
  ): Promise<MutatePluginResult> {
    if (req.marketplace?.trim()) {
      return this.mutateUserMarketplace(req, action);
    }
    const source = readSource(req.source);
    const sourceLabel = source === InstalledPluginSource.OFFICIAL ? 'official' : 'local';
    const startedAt = Date.now();
    let status = 'success';
    try {
      if (source === InstalledPluginSource.OFFICIAL) {
        return await this.mutateOfficial(req, action);
      }
      return await this.mutateLocal(req, action);
    } catch (error) {
      status = 'error';
      throw error;
    } finally {
      const tags = { source: sourceLabel, action, status };
      this.options.metrics?.incr('plugin_mutation_total', tags);
      this.options.metrics?.latency('plugin_mutation_duration_ms', Date.now() - startedAt, tags);
    }
  }

  private async mutateOfficial(
    req: MutatePluginInput,
    action: PluginMutationAction,
  ): Promise<MutatePluginResult> {
    // Official uninstall is an account mutation whose registry contract may
    // also disconnect a Connector or revoke a provider grant. That contract is
    // not proven here, so the path fails closed before any network write unless
    // the operator explicitly opted in for documented cloud evidence.
    if (action === 'uninstall' && this.options.allowOfficialUninstall !== true) {
      throw new PluginDesktopFacadeError('OFFICIAL_PLUGIN_UNINSTALL_DISABLED');
    }
    const authOutcome = await this.options.waitForOfficialAuth();
    if (authOutcome === 'logged_out') {
      throw new PluginDesktopFacadeError('PLUGIN_AUTH_REQUIRED');
    }
    if (authOutcome !== 'ready') {
      throw new PluginDesktopFacadeError('PLUGIN_AUTH_SYNC_TIMEOUT');
    }
    const scope = this.options.system.captureOfficialScope();
    if (!scope) throw new PluginDesktopFacadeError('PLUGIN_AUTH_REQUIRED');
    const requestedName = req.pluginName.trim();
    const declaredProviders =
      action === 'uninstall' ? await this.officialDeclaredAppProviders(requestedName) : [];
    try {
      const response = await this.options.registryClient.mutate(requestedName, action);
      assertOfficialMutationResponse(response, requestedName);
      await this.options.system.applyOfficialMutation(
        {
          pluginName: requestedName,
          installExists: response.installExists,
          enabled: response.enabled,
          installationPolicy: response.installationPolicy ?? PluginInstallationPolicy.USER_MANAGED,
          ...(response.package ? { package: response.package } : {}),
        },
        scope,
      );
      if (action !== 'uninstall') return response;
      const uninstallWarning = await this.uninstallConnectorSideEffects(declaredProviders);
      return uninstallWarning ? { ...response, uninstallWarning } : response;
    } catch (error) {
      // Once the request is in flight, the registry may already have committed
      // even when validation, transport, download, or local publication fails.
      // Recover from the authoritative full state without delaying this error.
      this.options.system.requestOfficialRecovery(scope);
      throw error;
    }
  }

  /**
   * The Apps the installed official package declares, before uninstall removes
   * its local state. Missing reads are distinguished from a package that
   * declares none so the side-effect pass can fail closed.
   */
  private async officialDeclaredAppProviders(
    pluginName: string,
  ): Promise<readonly string[] | undefined> {
    const readStates = (
      this.options.system as {
        readonly listOfficialPluginStates?: () => Promise<
          readonly { readonly installation: { readonly name: string }; readonly plugin?: { readonly apps: readonly { readonly provider: string }[] } }[]
        >;
      }
    ).listOfficialPluginStates;
    if (typeof readStates !== 'function') return [];
    try {
      const states = await readStates.call(this.options.system);
      const key = normalizedName(pluginName);
      const installed = states.find((item) => normalizedName(item.installation.name) === key);
      const providers = (installed?.plugin?.apps ?? [])
        .map((app) => app.provider.trim())
        .filter((provider) => provider.length > 0);
      return [...new Set(providers)];
    } catch {
      return undefined;
    }
  }

  /**
   * Desktop's uninstall cleanup: disconnect declared Apps the account still
   * holds connected, then report the first unfinished warning.
   *
   * Fail-closed by design: a missing Connector client, an unreadable connected
   * list, or a missing package record leaves cleanup unproven and returns
   * `uninstall_app_disconnect_failed` rather than claiming full success. A
   * GitHub disconnect that does not explicitly report `revoked: true` returns
   * `uninstall_github_revocation_incomplete`. Registry-side effects remain
   * unverified under addendum 7 §11; the operator gate still guards the write.
   */
  private async uninstallConnectorSideEffects(
    declaredProviders: readonly string[] | undefined,
  ): Promise<PluginUninstallWarning | undefined> {
    if (declaredProviders === undefined) return 'uninstall_app_disconnect_failed';
    if (declaredProviders.length === 0) return undefined;
    const client = this.options.connectorApps;
    if (!client) return 'uninstall_app_disconnect_failed';
    let connected: ReadonlySet<string>;
    try {
      const apps = await client.listConnected();
      connected = new Set(apps.map((app) => app.provider));
    } catch {
      return 'uninstall_app_disconnect_failed';
    }
    const targets = declaredProviders.filter((provider) => connected.has(provider));
    if (targets.length === 0) return undefined;
    let appDisconnectFailed = false;
    let githubRevocationIncomplete = false;
    for (const provider of targets) {
      try {
        const outcome = await client.disconnect(provider);
        if (outcome.status !== 'disconnected') {
          appDisconnectFailed = true;
          continue;
        }
        if (provider === 'github' && outcome.revoked !== true) {
          githubRevocationIncomplete = true;
        }
      } catch {
        appDisconnectFailed = true;
      }
    }
    if (appDisconnectFailed) return 'uninstall_app_disconnect_failed';
    if (githubRevocationIncomplete) return 'uninstall_github_revocation_incomplete';
    return undefined;
  }

  private async mutateLocal(
    req: MutatePluginInput,
    action: PluginMutationAction,
  ): Promise<MutatePluginResult> {
    if (action === 'install') {
      throw new PluginDesktopFacadeError('LOCAL_PLUGIN_INSTALL_UNSUPPORTED');
    }
    if (action === 'update') {
      throw new PluginDesktopFacadeError('PLUGIN_UPDATE_UNSUPPORTED');
    }
    const result =
      action === 'uninstall'
        ? await this.options.system.uninstallLocalPlugin(req.pluginName)
        : await this.options.system.setLocalPluginEnabled(req.pluginName, action === 'enable');
    return {
      source: InstalledPluginSource.LOCAL,
      installExists: result.installExists,
      enabled: result.enabled,
    };
  }

  private async overlayOfficialMarketplaceState(
    response: ListMarketplacePluginsResult,
  ): Promise<ListMarketplacePluginsResult> {
    const installations = await this.options.system.listOfficialPluginInstallations();
    return {
      ...response,
      plugins: response.plugins.map((plugin) =>
        overlayOfficialSummary(
          plugin,
          installations,
          this.options.system.forbiddenPluginNames,
        ),
      ),
    };
  }

  private async projectStandaloneSkillAdded(
    response: ListMarketplacePluginsResult,
  ): Promise<ListMarketplacePluginsResult> {
    if (!response.marketplaceSkills) return response;
    const installed = await this.options.standaloneSkillIdentities();
    return {
      ...response,
      marketplaceSkills: response.marketplaceSkills.map((item) => ({
        ...item,
        added: isStandaloneSkillAdded(item, installed),
      })),
    };
  }
}

function assertOfficialMutationResponse(response: MutatePluginResult, requestedName: string): void {
  if (response.source !== InstalledPluginSource.OFFICIAL) {
    throw new PluginDesktopFacadeError('PLUGIN_MUTATION_SOURCE_INVALID');
  }
  if (response.package && normalizedName(response.package.name) !== normalizedName(requestedName)) {
    throw new PluginDesktopFacadeError('PLUGIN_MUTATION_PACKAGE_INVALID');
  }
}

function localStandaloneSkillSummary(skill: SkillInfo): SkillHubItem {
  return {
    id: stableLocalSkillId(skill),
    name: skill.name,
    ...(skill.displayName ? { displayName: skill.displayName } : {}),
    ...(skill.description ? { description: skill.description } : {}),
    ...(skill.displayDescription ? { displayDescription: skill.displayDescription } : {}),
    ...(skill.sourceType !== undefined ? { sourceType: skill.sourceType } : {}),
    ...(skill.creatorInfo ? { creatorInfo: skill.creatorInfo } : {}),
    ...(skill.createdAt !== undefined ? { createdAt: skill.createdAt } : {}),
    ...(skill.updatedAt !== undefined ? { updatedAt: skill.updatedAt } : {}),
    added: true,
  };
}

/** Stable page identity for local Skills that do not own a Marketplace database id. */
function stableLocalSkillId(skill: SkillInfo): number {
  const identity = [skill.locationUri, skill.sourceKind, skill.agentName, skill.name]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join('\u0000');
  let high = 0xdeadbeef;
  let low = 0x41c6ce57;
  for (let index = 0; index < identity.length; index += 1) {
    const code = identity.charCodeAt(index);
    high = Math.imul(high ^ code, 2_654_435_761);
    low = Math.imul(low ^ code, 1_597_334_677);
  }
  high =
    Math.imul(high ^ (high >>> 16), 2_246_822_507) ^ Math.imul(low ^ (low >>> 13), 3_266_489_909);
  low =
    Math.imul(low ^ (low >>> 16), 2_246_822_507) ^ Math.imul(high ^ (high >>> 13), 3_266_489_909);
  const value = 4_294_967_296 * (low & 0x1fffff) + (high >>> 0);
  return -(value || 1);
}

function localMarketplacePage(
  snapshot: PluginSnapshot,
  req: ListMarketplacePluginsInput,
): {
  plugins: PluginMarketplaceSummary[];
  nextCursor?: string;
  hasMore: boolean;
  pluginTotal: number;
} {
  const filter = normalizedKeyword(req.keyword);
  const category = req.category;
  const categoryKey = category ?? -1;
  const cursor = decodeLocalCursor(req.cursor, filter, categoryKey);
  const limit = pageLimit(req.limit);
  const items = snapshot.localPlugins
    .filter((plugin) =>
      pluginMatchesKeyword([plugin.name, plugin.displayName, plugin.description], filter),
    )
    .filter((plugin) => category === undefined || category === categoryId(plugin.plugin.category))
    .map(localMarketplaceSummary);
  const offset = cursor?.offset ?? 0;
  const plugins = items.slice(offset, offset + limit);
  const nextOffset = offset + plugins.length;
  const hasMore = nextOffset < items.length;
  return {
    plugins,
    hasMore,
    pluginTotal: items.length,
    ...(hasMore
      ? {
          nextCursor: encodeCursor({
            version: 1,
            kind: 'marketplace-local',
            filter,
            category: categoryKey,
            offset: nextOffset,
          }),
        }
      : {}),
  };
}

function installedSnapshotPage(
  items: readonly InstalledPluginSummary[],
  filter: string,
  limit: number,
  offset: number,
): ListInstalledPluginsResult {
  const plugins = items.slice(offset, offset + limit);
  const nextOffset = offset + plugins.length;
  const hasMore = nextOffset < items.length;
  return {
    plugins,
    hasMore,
    ...(hasMore
      ? {
          nextCursor: encodeCursor({
            version: 1,
            kind: 'installed',
            filter,
            stage: 'snapshot',
            offset: nextOffset,
          }),
        }
      : {}),
  };
}

async function officialInstalledItems(
  states: readonly OfficialPluginLocalState[],
  filter: string,
  forbiddenPluginNames: ReadonlySet<string>,
): Promise<InstalledPluginSummary[]> {
  return states.flatMap((state) => officialInstalledItem(state, filter, forbiddenPluginNames));
}

function officialInstalledItem(
  { installation, plugin }: OfficialPluginLocalState,
  filter: string,
  forbiddenPluginNames: ReadonlySet<string>,
): InstalledPluginSummary[] {
  if (
    !pluginMatchesKeyword([installation.name, plugin?.displayName, plugin?.description], filter)
  ) {
    return [];
  }
  return [toOfficialInstalledSummary(installation, plugin, forbiddenPluginNames)];
}

function toOfficialInstalledSummary(
  installation: OfficialPluginInstallationRecord,
  plugin: OfficialPluginLocalState['plugin'],
  forbiddenPluginNames: ReadonlySet<string>,
): InstalledPluginSummary {
  return {
    name: installation.name,
    ...officialInstalledMetadata(installation, plugin),
    capabilities: officialInstalledCapabilities(plugin),
    source: InstalledPluginSource.OFFICIAL,
    enabled: installation.enabled,
    installationPolicy: effectiveInstallationPolicy(installation),
    category: plugin ? categoryId(plugin.category) : MarketplaceCategory.OTHER,
    ...(forbiddenPluginNames.has(normalizedName(installation.name))
      ? { unavailableReason: 'FORBIDDEN_BY_CONFIG' }
      : {}),
  };
}

function officialInstalledMetadata(
  installation: OfficialPluginInstallationRecord,
  plugin: OfficialPluginLocalState['plugin'],
) {
  const current = installation.package;
  return {
    ...(current?.version ? { version: current.version } : {}),
    ...(plugin?.displayName ? { displayName: plugin.displayName } : {}),
    ...(plugin?.description ? { description: plugin.description } : {}),
    ...(plugin?.author ? { author: plugin.author } : {}),
    ...(plugin ? optionalPluginIcon(plugin) : {}),
  };
}

function officialInstalledCapabilities(plugin: OfficialPluginLocalState['plugin']) {
  return {
    appCount: plugin?.apps.length ?? 0,
    mcpServerCount: plugin?.mcpServers.length ?? 0,
    skillCount: plugin?.skills.length ?? 0,
    hookCount: plugin?.hooks?.length ?? 0,
    agentCount: plugin?.agents?.length ?? 0,
  };
}

function overlayOfficialSummary(
  summary: PluginMarketplaceSummary,
  installations: readonly OfficialPluginInstallationRecord[],
  forbiddenPluginNames: ReadonlySet<string>,
): PluginMarketplaceSummary {
  const installation = installations.find(
    (item) => normalizedName(item.name) === normalizedName(summary.name),
  );
  return {
    ...summary,
    installExists: installation?.installed ?? false,
    enabled: installation?.enabled ?? false,
    installationPolicy: installation
      ? effectiveInstallationPolicy(installation)
      : (summary.installationPolicy ?? PluginInstallationPolicy.USER_MANAGED),
    ...(forbiddenPluginNames.has(normalizedName(summary.name))
      ? { unavailableReason: 'FORBIDDEN_BY_CONFIG' }
      : {}),
  };
}

/** Adds update/local-change flags from the marketplace's install records. */
async function withInstalledMarketplaceState(
  marketplaces: PluginMarketplaceService,
  local: readonly InstalledPluginSummary[],
  snapshot: PluginSnapshot,
): Promise<InstalledPluginSummary[]> {
  {
    const states = await marketplaces.describeInstalled(
      snapshot.localPlugins.map((plugin) => ({
        id: plugin.id,
        rootPath: plugin.rootPath,
        ownership: 'owned' as const,
        enabled: plugin.enabled,
        ...(plugin.version ? { version: plugin.version } : {}),
        contentDigest: plugin.contentDigest,
      })),
    );
    if (states.size === 0) return [...local];
    return local.map((item) => {
      if (!item.marketplace) return item;
      const state = states.get(
        pluginIdKey({ name: item.name, marketplace: item.marketplace }),
      );
      return state
        ? {
            ...item,
            updateAvailable: state.updateAvailable,
            hasLocalChanges: state.hasLocalChanges,
          }
        : item;
    });
  }
}

function localInstalledItems(
  snapshot: PluginSnapshot,
  filter: string,
  official: readonly InstalledPluginSummary[],
): InstalledPluginSummary[] {
  const reserved = new Set(official.map((item) => normalizedName(item.name)));
  return snapshot.localPlugins.flatMap((plugin) => {
    const key = normalizedName(plugin.name);
    if (
      !pluginMatchesKeyword([plugin.name, plugin.displayName, plugin.description], filter) ||
      reserved.has(key)
    ) {
      return [];
    }
    reserved.add(key);
    const summary = localMarketplaceSummary(plugin);
    return [
      {
        name: summary.name,
        ...(summary.version ? { version: summary.version } : {}),
        ...(summary.displayName ? { displayName: summary.displayName } : {}),
        ...(summary.description ? { description: summary.description } : {}),
        ...(summary.author ? { author: summary.author } : {}),
        ...(summary.iconUrl ? { iconUrl: summary.iconUrl } : {}),
        ...(summary.darkIconUrl ? { darkIconUrl: summary.darkIconUrl } : {}),
        capabilities: summary.capabilities,
        source: InstalledPluginSource.LOCAL,
        enabled: summary.enabled,
        installationPolicy: PluginInstallationPolicy.USER_MANAGED,
        ...(plugin.id.marketplace === 'local' ? {} : { marketplace: plugin.id.marketplace }),
        category: summary.category,
        ...(plugin.unavailableReason ? { unavailableReason: plugin.unavailableReason } : {}),
      },
    ];
  });
}

function localMarketplaceSummary(
  plugin: PluginSnapshot['localPlugins'][number],
): PluginMarketplaceSummary {
  return {
    name: plugin.id.name,
    ...(plugin.id.marketplace === 'local' ? {} : { marketplace: plugin.id.marketplace }),
    ...(plugin.version ? { version: plugin.version } : {}),
    ...(plugin.displayName ? { displayName: plugin.displayName } : {}),
    ...(plugin.description ? { description: plugin.description } : {}),
    ...(plugin.author ? { author: plugin.author } : {}),
    ...optionalPluginIcon(plugin),
    capabilities: {
      appCount: plugin.plugin.apps.length,
      mcpServerCount: plugin.plugin.mcpServers.length,
      skillCount: plugin.plugin.skills.length,
      hookCount: plugin.plugin.hooks?.length ?? 0,
      agentCount: plugin.plugin.agents?.length ?? 0,
    },
    installExists: true,
    enabled: plugin.enabled,
    installationPolicy: PluginInstallationPolicy.USER_MANAGED,
    category: categoryId(plugin.plugin.category),
    ...(plugin.unavailableReason ? { unavailableReason: plugin.unavailableReason } : {}),
  };
}

function localPluginDetail(
  snapshot: PluginSnapshot,
  pluginName: string,
): PluginMarketplaceDetail | undefined {
  const key = normalizedName(pluginName);
  const local = snapshot.localPlugins.find((plugin) => normalizedName(plugin.name) === key);
  if (!local) return undefined;
  return pluginPackageDetail(local.plugin, true, local.enabled);
}

function pluginPackageDetail(
  plugin: ReadPluginPackage,
  installExists: boolean,
  enabled: boolean,
): PluginMarketplaceDetail {
  return {
    summary: pluginPackageSummary(plugin, installExists, enabled),
    // The package declares which providers it uses; the catalogue fills the
    // rest. A declared provider with no catalogue row keeps only its identity,
    // so the detail shows "An app" rather than inventing a connection.
    apps: plugin.apps.map((app) => ({ provider: app.provider })),
    mcpServers: plugin.mcpServers.map((server) => ({
      name: server.name,
      transport: declaredTransport(server.configJson),
      ...(server.description ? { description: server.description } : {}),
      configJson: server.configJson,
    })),
    skills: plugin.skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      content: skill.content,
    })),
    exampleQueries: [...plugin.exampleQueries],
    ...(plugin.diagnostics?.length ? { diagnostics: plugin.diagnostics.map(({ code, capability }) => ({ code, ...(capability ? { capability } : {}) })) } : {}),
    ...(plugin.showcaseConfig ? { showcaseConfig: plugin.showcaseConfig } : {}),
    ...(plugin.miniapp ? { miniapp: { pluginId: plugin.name } } : {}),
    ...(plugin.postInstall ? { postInstall: plugin.postInstall } : {}),
    ...(plugin.agents?.length
      ? {
          agents: plugin.agents.map((agent) => ({
            name: agent.scopedName,
            description: agent.description,
            content: agent.content,
          })),
        }
      : {}),
  };
}

function pluginPackageSummary(
  plugin: ReadPluginPackage,
  installExists: boolean,
  enabled: boolean,
): PluginMarketplaceSummary {
  return {
    name: plugin.name,
    ...(plugin.version ? { version: plugin.version } : {}),
    ...(plugin.displayName ? { displayName: plugin.displayName } : {}),
    ...(plugin.description ? { description: plugin.description } : {}),
    ...(plugin.author ? { author: plugin.author } : {}),
    ...optionalPluginIcon(plugin),
    capabilities: {
      appCount: plugin.apps.length,
      mcpServerCount: plugin.mcpServers.length,
      skillCount: plugin.skills.length,
      hookCount: plugin.hooks?.length ?? 0,
      agentCount: plugin.agents?.length ?? 0,
    },
    installExists,
    enabled,
    installationPolicy: PluginInstallationPolicy.USER_MANAGED,
    category: categoryId(plugin.category),
  };
}

function declaredTransport(configJson: string): string {
  try {
    const parsed = JSON.parse(configJson) as { type?: unknown; command?: unknown; url?: unknown };
    if (typeof parsed.type === 'string') return parsed.type;
    if (typeof parsed.command === 'string') return 'stdio';
    if (typeof parsed.url === 'string') return 'http';
  } catch {
    // The package reader already validated this object; retain a safe label if
    // an in-memory test double supplies an invalid value.
  }
  return 'unknown';
}

function localIconUrl(iconPath: string): string {
  return `/mavis/api/file/preview?path=${encodeURIComponent(iconPath)}`;
}

function optionalPluginIcon(
  plugin: Pick<ReadPluginPackage, 'source' | 'iconPath' | 'darkIconPath'>,
): {
  iconUrl?: string;
  darkIconUrl?: string;
} {
  if (plugin.iconPath) {
    return {
      iconUrl: localIconUrl(plugin.iconPath),
      ...(plugin.darkIconPath ? { darkIconUrl: localIconUrl(plugin.darkIconPath) } : {}),
    };
  }
  if (plugin.source === 'LOCAL_AGENT_PLUGIN') {
    return { iconUrl: BUILTIN_AGENT_PLUGIN_ICON_URL };
  }
  return {};
}

function optionalPluginSkillIcon(plugin: PluginSnapshot['enabledPlugins'][number]): {
  pluginIconUrl?: string;
  pluginDarkIconUrl?: string;
} {
  const icon = optionalPluginIcon(plugin);
  return {
    ...(icon.iconUrl ? { pluginIconUrl: icon.iconUrl } : {}),
    ...(icon.darkIconUrl ? { pluginDarkIconUrl: icon.darkIconUrl } : {}),
  };
}

function isStandaloneSkillAdded(item: SkillHubItem, installed: StandaloneSkillIdentities): boolean {
  const sourceUrl = item.sourceUrl?.trim();
  if (sourceUrl && installed.sourceUrls.has(sourceUrl)) return true;
  return installed.names.has(normalizedName(item.name));
}

function categoryId(value: MarketplaceCategoryName): MarketplaceCategory {
  const mapping: Record<MarketplaceCategoryName, MarketplaceCategory> = {
    Other: MarketplaceCategory.OTHER,
    Office: MarketplaceCategory.OFFICE,
    Studio: MarketplaceCategory.STUDIO,
    'Design & Sites': MarketplaceCategory.DESIGN_AND_SITES,
    Code: MarketplaceCategory.CODE,
    Business: MarketplaceCategory.BUSINESS,
    Sales: MarketplaceCategory.SALES,
    Productivity: MarketplaceCategory.PRODUCTIVITY,
    'Science & Healthcare': MarketplaceCategory.SCIENCE_AND_HEALTHCARE,
    Education: MarketplaceCategory.EDUCATION,
  };
  return mapping[value];
}

function readSource(value: unknown): InstalledPluginSource {
  if (value === undefined || value === InstalledPluginSource.OFFICIAL || value === '1') {
    return InstalledPluginSource.OFFICIAL;
  }
  if (value === InstalledPluginSource.LOCAL || value === '2') return InstalledPluginSource.LOCAL;
  throw new PluginDesktopFacadeError('INVALID_PLUGIN_SOURCE');
}

type InstalledCursor = {
  version: 1;
  kind: 'installed';
  filter: string;
  stage: 'snapshot';
  offset: number;
};

interface LocalCursor {
  readonly version: 1;
  readonly kind: 'marketplace-local';
  readonly filter: string;
  readonly category: number;
  readonly offset: number;
}

function decodeInstalledCursor(
  value: string | undefined,
  filter: string,
): InstalledCursor | undefined {
  if (!value) return undefined;
  const parsed = decodeCursor(value);
  if (parsed.version !== 1 || parsed.kind !== 'installed' || parsed.filter !== filter) {
    throw new PluginDesktopFacadeError('PLUGIN_CURSOR_INVALID');
  }
  return readInstalledStage(parsed, filter);
}

function readInstalledStage(parsed: Record<string, unknown>, filter: string): InstalledCursor {
  if (parsed.stage === 'snapshot' && isOffset(parsed.offset)) {
    return { version: 1, kind: 'installed', filter, stage: 'snapshot', offset: parsed.offset };
  }
  throw new PluginDesktopFacadeError('PLUGIN_CURSOR_INVALID');
}

function decodeLocalCursor(
  value: string | undefined,
  filter: string,
  category: number,
): LocalCursor | undefined {
  if (!value) return undefined;
  const parsed = decodeCursor(value);
  if (
    parsed.version !== 1 ||
    parsed.kind !== 'marketplace-local' ||
    parsed.filter !== filter ||
    parsed.category !== category ||
    !isOffset(parsed.offset)
  ) {
    throw new PluginDesktopFacadeError('PLUGIN_CURSOR_INVALID');
  }
  return { version: 1, kind: 'marketplace-local', filter, category, offset: parsed.offset };
}

function encodeCursor(value: InstalledCursor | LocalCursor): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function decodeCursor(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Mapped to the stable cursor error below.
  }
  throw new PluginDesktopFacadeError('PLUGIN_CURSOR_INVALID');
}

function pageLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_LIMIT;
  if (!Number.isInteger(value) || value <= 0) {
    throw new PluginDesktopFacadeError('PLUGIN_LIMIT_INVALID');
  }
  return Math.min(value, MAX_LIMIT);
}

function isOffset(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function normalizedKeyword(value: string | undefined): string {
  return normalizedName(value ?? '');
}

function normalizedName(value: string): string {
  return value.trim().normalize('NFKC').toLocaleLowerCase('en-US');
}

async function marketplaceSummariesWithLocalChanges(
  marketplaces: PluginMarketplaceService, entries: readonly MarketplaceEntryView[], snapshot: PluginSnapshot,
): Promise<PluginMarketplaceSummary[]> {
  const relevant = snapshot.localPlugins.filter((plugin) => entries.some((entry) => pluginIdKey(entry.id) === pluginIdKey(plugin.id)));
  const states = await marketplaces.describeInstalled(relevant.map((plugin) => ({
    id: plugin.id, rootPath: plugin.rootPath, ownership: 'owned' as const, enabled: plugin.enabled,
    ...(plugin.version ? { version: plugin.version } : {}), contentDigest: plugin.contentDigest,
  })));
  return entries.map((entry) => {
    const key = pluginIdKey(entry.id);
    const state = states.get(key);
    const installed = relevant.find((plugin) => pluginIdKey(plugin.id) === key);
    return { ...userMarketplaceEntrySummary(entry),
      ...(installed ? { capabilities: pluginPackageSummary(installed.plugin, true, installed.enabled).capabilities } : {}),
      ...(state?.hasLocalChanges === undefined ? {} : { hasLocalChanges: state.hasLocalChanges }) };
  });
}

function userMarketplaceEntrySummary(entry: MarketplaceEntryView): PluginMarketplaceSummary {
  return {
    name: entry.name,
    ...(entry.version ? { version: entry.version } : {}),
    ...(entry.displayName ? { displayName: entry.displayName } : {}),
    ...(entry.description ? { description: entry.description } : {}),
    capabilities: {
      appCount: entry.capabilities.appCount,
      mcpServerCount: entry.capabilities.mcpServerCount,
      skillCount: entry.capabilities.skillCount,
      hookCount: entry.capabilities.hookCount,
      agentCount: entry.capabilities.agentCount,
    },
    installExists: entry.installExists,
    enabled: entry.enabled,
    category: categoryId(entry.category),
    marketplace: entry.id.marketplace,
    ...(entry.updateAvailable ? { updateAvailable: true } : {}),
    ...(entry.unavailableReason ? { unavailableReason: entry.unavailableReason } : {}),
  };
}

const OFFICIAL_MARKETPLACE_SOURCE: PluginMarketplaceSourceKind = 1;
const LOCAL_MARKETPLACE_SOURCE: PluginMarketplaceSourceKind = 2;
const GIT_MARKETPLACE_SOURCE: PluginMarketplaceSourceKind = 3;
const DIRECTORY_MARKETPLACE_SOURCE: PluginMarketplaceSourceKind = 4;

/** official and local come first: not removable, not user-upgradable, no catalog count. */
function builtInMarketplaces(): PluginMarketplaceInfo[] {
  return [
    {
      name: 'official',
      source: { kind: OFFICIAL_MARKETPLACE_SOURCE },
      builtIn: true,
      autoUpdate: false,
      installedPlugins: [],
    },
    {
      name: 'local',
      source: { kind: LOCAL_MARKETPLACE_SOURCE },
      builtIn: true,
      autoUpdate: false,
      installedPlugins: [],
    },
  ];
}

function marketplaceInfo(view: MarketplaceView): PluginMarketplaceInfo {
  return {
    name: view.name,
    ...(view.displayName ? { displayName: view.displayName } : {}),
    ...(view.description ? { description: view.description } : {}),
    source: marketplaceSourceInfo(view.source),
    builtIn: false,
    autoUpdate: view.autoUpdate,
    pluginCount: view.pluginCount,
    installedPlugins: view.installedPlugins.map(formatPluginId),
    ...(view.lastSyncedAtMs !== undefined ? { lastSyncedAtMs: view.lastSyncedAtMs } : {}),
    ...(view.lastErrorCode ? { lastErrorCode: view.lastErrorCode } : {}),
  };
}

function marketplaceSourceInfo(source: StoredMarketplaceSource) {
  return source.kind === 'git'
    ? {
        kind: GIT_MARKETPLACE_SOURCE,
        url: source.url,
        ...(source.ref ? { ref: source.ref } : {}),
        ...(source.sparsePaths?.length ? { sparsePaths: [...source.sparsePaths] } : {}),
      }
    : { kind: DIRECTORY_MARKETPLACE_SOURCE, path: source.path };
}

/** Management routes accept user-added marketplaces only. */
function readUserMarketplaceName(value: string): string {
  const name = value.trim();
  if (!name) throw new PluginDesktopFacadeError('PLUGIN_MARKETPLACE_INVALID');
  if (name === 'official' || name === 'local') {
    throw new PluginDesktopFacadeError('PLUGIN_MARKETPLACE_BUILT_IN');
  }
  if (!isValidPluginMarketplaceName(name)) {
    throw new PluginDesktopFacadeError('PLUGIN_MARKETPLACE_INVALID');
  }
  return name;
}
