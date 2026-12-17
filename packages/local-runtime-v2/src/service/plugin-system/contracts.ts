import type { McpNameRegistry } from "@mavis/mcp";
import type { LocalMcpService, McpOAuthService, PluginMcpAuthPort } from "../mcp/index.js";
import type {
  CreatedLocalRuntimeHost,
  LocalSkillService,
} from "@mavis/local-runtime";
import type {
  ConnectorAppInfo,
  ConnectorAppStatus,
  ConnectorConnectOutcome,
  ConnectorDisconnectOutcome,
  ConnectorToolInfo,
  AddPluginMarketplaceInput,
  AddPluginMarketplaceResult,
  GetMarketplacePluginInput,
  GetMarketplacePluginResult,
  ListEnabledPluginsInput,
  ListEnabledPluginsResult,
  ListInstalledPluginsInput,
  ListInstalledPluginsResult,
  ListMarketplacePluginsInput,
  ListMarketplacePluginsResult,
  ImportGithubPluginInput,
  ImportGithubPluginResult,
  MutatePluginInput,
  MutatePluginResult,
  PluginAppInfo,
  PreviewGithubPluginInput,
  PreviewGithubPluginResult,
  ListPluginMarketplacesInput,
  ListPluginMarketplacesResult,
  RefreshPluginMarketplacesInput,
  RefreshPluginMarketplacesResult,
  RemovePluginMarketplaceInput,
  RemovePluginMarketplaceResult,
  SetPluginMarketplaceAutoUpdateInput,
  SetPluginMarketplaceAutoUpdateResult,
} from "@mavis/protocol/local";
import type { AppDb } from "../../infra/db/client.js";
import type { HostProcessConnectorGateway } from "../host-connector-system/index.js";
import type { ConnectorRuntimePort } from "./app/runtime.js";
import type {
  ConnectorConnectInput,
  ConnectorConnectWithCredentialsInput,
} from "./app/cloud-client.js";
import type {
  PluginExtensionMcpServerTarget,
  PluginMcpRuntimePort,
} from "./mcp/runtime.js";
import type { PluginMcpAuthRequiredEvent, PluginMcpCredentialCleanup } from "./mcp/oauth.js";
import type { GithubPluginImporter } from "./plugin/import/github-plugin-importer.js";
import type {
  ReadPluginPackage,
  RuntimeEligibleScannedReadPluginPackage,
} from "./plugin/package/types.js";
import type {
  OfficialPluginMutationState,
  PreparedOfficialPluginReconciliation,
} from "./plugin/runtime/official-reconciler.js";
import type {
  MiniAppPermissionChange,
  MiniAppPermissionListResult,
} from './plugin/runtime/miniapp/permissions.js';
import type {
  OfficialPluginInstallationRecord,
  OfficialPluginRepositoryState,
  PluginRepositoryScope,
  SqlitePluginRepository,
} from "./plugin/runtime/repository.js";
import type { LocalPluginDirectoryWatcherPort } from "./plugin/runtime/local-directory-watcher.js";
import type { AcceptedMiniApp } from "./plugin/runtime/miniapp/candidate.js";
import type { PluginExtensionSnapshot } from "./plugin/runtime/snapshot-builder.js";

interface PluginCapabilityReservations {
  readonly skillNames: readonly string[];
  readonly mcpServerNames: readonly string[];
  readonly toolNames: readonly string[];
}

interface StandaloneSkillIdentities {
  readonly names: ReadonlySet<string>;
  readonly sourceUrls: ReadonlySet<string>;
}

export interface PluginServiceLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export interface PluginServiceMetrics {
  incr(name: string, tags?: Record<string, string>): void;
  gauge(name: string, value: number, tags?: Record<string, string>): void;
  latency(
    name: string,
    durationMs: number,
    tags?: Record<string, string>,
  ): void;
}

interface PluginSystemAuthContext {
  readonly accessToken?: string;
  readonly realUserID?: string;
  readonly authState?: "pending" | "authenticated" | "logged_out";
}

export interface PluginSystemOptions {
  readonly forbiddenPluginNames?: readonly string[];
  readonly onlyOfficialPlugins?: boolean;
  readonly mcpCredentials?: PluginMcpCredentialCleanup;
  readonly mcpNames?: McpNameRegistry;
  readonly dataDir: string;
  readonly officialCacheRoot: string;
  /** The Host's own release, when it declares one; a Mini App's `engines.mcode` is compared to it. */
  readonly appVersion?: string;
  readonly repository: SqlitePluginRepository;
  readonly authContextGetter: () => PluginSystemAuthContext | undefined;
  readonly deploymentGetter: () => string;
  readonly listReservations: () => Promise<PluginCapabilityReservations>;
  readonly connectorRuntime?: ConnectorRuntimePort;
  readonly mcpRuntime?: PluginMcpRuntimePort;
  readonly mcpRuntimeFactory?: () => PluginMcpRuntimePort;
  readonly metrics?: PluginServiceMetrics;
  readonly officialReconciler?: {
    prepareReconcile?(
      scope: PluginRepositoryScope,
      shouldCommit?: () => boolean,
      signal?: AbortSignal,
    ): Promise<PreparedOfficialPluginReconciliation>;
    prepareMutation?(
      scope: PluginRepositoryScope,
      mutation: OfficialPluginMutationState,
      shouldCommit?: () => boolean,
      signal?: AbortSignal,
    ): Promise<PreparedOfficialPluginReconciliation>;
    reconcile(
      scope: PluginRepositoryScope,
      shouldCommit?: () => boolean,
    ): Promise<boolean>;
    reconcileMutation?(
      scope: PluginRepositoryScope,
      mutation: OfficialPluginMutationState,
      shouldCommit?: () => boolean,
    ): Promise<boolean>;
  };
  readonly githubImporter?: GithubPluginImporter;
  /** Test seam; production uses the native recursive filesystem watcher. */
  readonly localDirectoryWatcherFactory?: (
    onChange: () => Promise<void>,
  ) => LocalPluginDirectoryWatcherPort;
  /** Test seam; production admission waits at most 20 seconds for cached restore. */
  readonly cacheRestoreAdmissionTimeoutMs?: number;
  /** Test seam; production retries incomplete official sync after bounded backoff. */
  readonly officialRecoveryDelaysMs?: readonly number[];
  /** Test seam; production retries incomplete MCP discovery after bounded backoff. */
  readonly mcpDiscoveryDelaysMs?: readonly number[];
  /** Test seam; production waits at most five seconds for MCP discovery shutdown. */
  readonly mcpDiscoveryDrainTimeoutMs?: number;
  /** Composition callback used to invalidate per-session activation after disable/uninstall. */
  readonly onPluginDeactivated?: (pluginName: string) => void;
}

export interface LocalPluginMutationResult {
  readonly installExists: boolean;
  readonly enabled: boolean;
}

export interface OfficialPluginLocalState {
  readonly installation: OfficialPluginInstallationRecord;
  readonly plugin?: ReadPluginPackage;
}

export interface PluginSnapshotBuildOptions {
  readonly officialState?: OfficialPluginRepositoryState;
  readonly excludedLocalRoots?: ReadonlySet<string>;
  readonly localEnabledOverrides?: ReadonlyMap<string, boolean>;
}

export interface PluginSnapshotBuildInputs {
  readonly officialPackages: readonly {
    readonly plugin: RuntimeEligibleScannedReadPluginPackage;
    readonly contentDigest: string;
  }[];
  readonly localPackages: readonly {
    readonly plugin: RuntimeEligibleScannedReadPluginPackage;
    readonly contentDigest: string;
    readonly id?: import('@mavis/shared').PluginId;
    readonly ownership?: 'owned' | 'linked';
    readonly unavailableReason?: 'SOURCE_MISSING';
  }[];
  readonly reservations: PluginCapabilityReservations;
}

export interface PluginServiceFacade {
  refresh(): Promise<void>;
  /** Installed plugin packages that declare an extension module. */
  extensionPackages(): readonly PluginExtensionSnapshot[];
  /** Follows installed extension package revisions. */
  subscribeExtensionPackages(listener: () => void): () => void;
  /** Installed plugin MCP servers reachable by a plugin extension, with identity. */
  extensionMcpServers(input: {
    readonly pluginId?: string;
    readonly source?: string;
  }): readonly PluginExtensionMcpServerTarget[];
  /** Calls an installed plugin MCP server under its plugin identity. */
  callExtensionMcpTool(input: {
    readonly pluginName: string;
    readonly source?: string;
    readonly server: string;
    readonly tool: string;
    readonly args: Record<string, unknown>;
    readonly signal?: AbortSignal;
  }): Promise<unknown>;
  listMarketplacePlugins(
    req: ListMarketplacePluginsInput,
  ): Promise<ListMarketplacePluginsResult>;
  getMarketplacePlugin(
    req: GetMarketplacePluginInput,
  ): Promise<GetMarketplacePluginResult>;
  listInstalledPlugins(
    req: ListInstalledPluginsInput,
  ): Promise<ListInstalledPluginsResult>;
  listEnabledPlugins(
    req: ListEnabledPluginsInput,
  ): Promise<ListEnabledPluginsResult>;
  listEnabledPluginSkillSummaries(): Promise<
    readonly EnabledPluginSkillSummary[]
  >;
  installPlugin(req: MutatePluginInput): Promise<MutatePluginResult>;
  uninstallPlugin(req: MutatePluginInput): Promise<MutatePluginResult>;
  enablePlugin(req: MutatePluginInput): Promise<MutatePluginResult>;
  disablePlugin(req: MutatePluginInput): Promise<MutatePluginResult>;
  updatePlugin(req: MutatePluginInput): Promise<MutatePluginResult>;
  dismissPluginRecommendation(
    pluginName: string,
  ): Promise<{ readonly dismissed: readonly string[] }>;
  getPluginRecommendationSettings(): {
    readonly enabled: boolean;
    readonly dismissedPlugins: readonly string[];
  };
  setPluginRecommendationSettings(input: {
    readonly enabled?: boolean;
    readonly resetDismissed?: boolean;
  }): Promise<{
    readonly enabled: boolean;
    readonly dismissedPlugins: readonly string[];
  }>;
  submitPluginFeedback(input: { readonly pluginName: string; readonly description: string; readonly contact: string; readonly attachments?: readonly unknown[] }): Promise<{ readonly submitted: true }>;
  submitPluginWish(input: { readonly description: string }): Promise<{
    readonly ticketId: string;
    readonly status?: string;
    readonly createdAt?: string;
  }>;
  listPluginMarketplaces(
    req: ListPluginMarketplacesInput,
  ): Promise<ListPluginMarketplacesResult>;
  addPluginMarketplace(
    req: AddPluginMarketplaceInput,
  ): Promise<AddPluginMarketplaceResult>;
  refreshPluginMarketplaces(
    req: RefreshPluginMarketplacesInput,
  ): Promise<RefreshPluginMarketplacesResult>;
  setPluginMarketplaceAutoUpdate(
    req: SetPluginMarketplaceAutoUpdateInput,
  ): Promise<SetPluginMarketplaceAutoUpdateResult>;
  removePluginMarketplace(
    req: RemovePluginMarketplaceInput,
  ): Promise<RemovePluginMarketplaceResult>;
  previewGithubPlugin(
    req: PreviewGithubPluginInput,
    signal?: AbortSignal,
  ): Promise<PreviewGithubPluginResult>;
  importGithubPlugin(
    req: ImportGithubPluginInput,
  ): Promise<ImportGithubPluginResult>;
  /**
   * The Connector application reads, forwarded to the same facade the plugin
   * detail uses. Kept on this view because the composition root composes the
   * process-local application from it; the reads stay read-only here.
   */
  listConnectedConnectorApps(input?: {
    readonly keyword?: string;
  }): Promise<readonly ConnectorAppInfo[]>;
  getConnectorApp(provider: string): Promise<ConnectorAppInfo>;
  getConnectorAppStatus(provider: string): Promise<ConnectorAppStatus>;
  listConnectorAppTools(
    provider: string,
    input?: { readonly includeDisabled?: boolean },
  ): Promise<readonly ConnectorToolInfo[]>;
  /**
   * The write half: start a connection, submit credential fields, or end one.
   *
   * The OAuth completion URL is built server-side from the configured console
   * base; the browser names only the origin/plugin context. Disconnect keeps
   * Desktop's github/gitlab rule that the answer must report disconnected.
   */
  connectConnectorApp(input: ConnectorConnectInput): Promise<ConnectorConnectOutcome>;
  connectConnectorAppWithCredentials(
    input: ConnectorConnectWithCredentialsInput,
  ): Promise<ConnectorConnectOutcome>;
  disconnectConnectorApp(provider: string): Promise<ConnectorDisconnectOutcome>;
}

export interface EnabledPluginSkillSummary {
  readonly runtimeName: string;
  readonly pluginName: string;
  readonly skillName: string;
  readonly pluginDisplayName?: string;
  readonly skillDisplayName?: string;
  readonly description?: string;
  readonly pluginIconUrl?: string;
  readonly pluginDarkIconUrl?: string;
}

/**
 * One Connector the client can offer, as the App decoration reads it.
 *
 * This is the projection an App row joins by `provider`, not the Connector
 * detail surface: it carries only the branding and state a plugin's declared
 * App can show.
 */
export interface ConnectorAppSummary {
  readonly provider: string;
  readonly displayName?: string;
  readonly logoUrl?: string;
  readonly status?: string;
  readonly connection?: PluginAppInfo["connection"];
  readonly actions?: PluginAppInfo["actions"];
}

/**
 * The Connector catalogue read the App decoration is built from.
 *
 * A capability, not an action: the plugin detail asks this one read and joins
 * its rows by provider. The Connector client owns it, and a host that wires no
 * catalogue leaves every App row as its bare declaration.
 */
export interface ConnectorAppCatalog {
  listConnectors(): Promise<readonly ConnectorAppSummary[]>;
}

/**
 * The Connector application surface the management page owns: the four reads
 * and the three writes (start, credential submission, end). The browser names
 * the context; the runtime builds the OAuth completion URL server-side and
 * keeps all cloud credentials out of the page.
 */
export interface ConnectorAppsClient {
  /** The account's connected applications, filtered server-side by `keyword`. */
  listConnected(input?: {
    readonly keyword?: string;
  }): Promise<readonly ConnectorAppInfo[]>;
  /** One provider's detail: branding, connection, auth method and fields. */
  getDetail(provider: string): Promise<ConnectorAppInfo>;
  /** One provider's connection status; an unstated status reads as `unknown`. */
  getStatus(provider: string): Promise<ConnectorAppStatus>;
  /** The tools the provider exposes, for the read-only detail. */
  listTools(
    provider: string,
    input?: { readonly includeDisabled?: boolean },
  ): Promise<readonly ConnectorToolInfo[]>;
  /** Start a connection; the OAuth completion URL is built by the runtime. */
  connect(input: ConnectorConnectInput): Promise<ConnectorConnectOutcome>;
  /** Submit credential fields; values are validated and normalised server-side. */
  connectWithCredentials(
    input: ConnectorConnectWithCredentialsInput,
  ): Promise<ConnectorConnectOutcome>;
  /** End a connection; github/gitlab must report `disconnected`. */
  disconnect(provider: string): Promise<ConnectorDisconnectOutcome>;
}

/** Enabled, validated package definition; it does not imply an accepted runtime generation. */
export interface AvailableMiniAppDefinition {
  readonly pluginId: string;
  readonly source: "official" | "local";
  readonly displayName?: string;
  readonly description?: string;
  readonly iconPath?: string;
  /** File handlers declared by the serving package; absent when it declares none. */
  readonly fileHandlers?: readonly import('@mavis/shared/miniapp-surface').MiniAppFileHandler[];
  /**
   * Whether the runtime may start this package.
   *
   * Absent on `listAvailableMiniApps`, whose entries are enabled by definition;
   * set by `listInstalledMiniApps`, which also answers for a disabled local
   * package so a management surface can offer to enable it.
   */
  readonly enabled?: boolean;
  /**
   * The marketplace carries a newer package than the one this client accepted.
   *
   * Absent means "no update this surface can offer": a package this client never
   * accepted is installed, not outdated, and one whose candidate still matches is
   * current. The flag is the row's reason to show an update action; the update
   * itself still goes through `applyUpdateMiniApp`, which refuses when nothing
   * changed between the read and the click.
   */
  readonly updateAvailable?: boolean;
}

export interface WorkspaceMiniAppInitializationResult {
  readonly pluginId: string;
  readonly mode: "create" | "update";
  readonly packagePath: `miniapps/${string}` | `liveboards/${string}`;
}

/** Plugin-owned controls consumed by later MiniApp application workflows. */
export interface MiniAppPluginControl {
  listAcceptedMiniApps(): readonly AcceptedMiniApp[];
  /** True only when the accepted candidate still owns the authoritative active generation. */
  isAcceptedMiniAppRunning(pluginId: string): boolean;
  listAvailableMiniApps(): Promise<readonly AvailableMiniAppDefinition[]>;
  /**
   * Every installed Mini App, enabled or not.
   *
   * A read only: activation, publication and the projection keep reading
   * `listAvailableMiniApps`, so a disabled package stays unstartable while still
   * being visible to the surface that can enable it.
   */
  listInstalledMiniApps(): Promise<readonly AvailableMiniAppDefinition[]>;
  /**
   * One package's declared Mini App permissions with their stored switches.
   *
   * The declared items come from the installed manifest, not from a client list: a switch a package
   * no longer declares cannot be read, listed, or turned back on.
   */
  listMiniAppPermissions(pluginId: string): Promise<MiniAppPermissionListResult>;
  /**
   * Stores one switch and tells the gateways.
   *
   * An id the package does not declare is refused; writing the stored value again is a no-op.
   */
  setMiniAppPermission(input: {
    readonly pluginId: string;
    readonly permission: string;
    readonly enabled: boolean;
  }): Promise<MiniAppPermissionListResult>;
  /**
   * A stored switch actually changed.
   *
   * The same publication the Mini App gateways subscribe to, exposed so the
   * WebUI can keep every open document's permission list in step without
   * polling. A no-op write publishes nothing, matching the gateways' view.
   */
  watchMiniAppPermissionChanges(
    listener: (change: MiniAppPermissionChange) => void,
  ): () => void;
  activateMiniApp(input: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
  restartMiniApp(input: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
  /**
   * Switches an accepted official Mini App to its newest available package.
   *
   * Refused with `MINIAPP_NO_UPDATE` when the accepted candidate already matches
   * the available one, and with `MINIAPP_NOT_AVAILABLE` when the package is no
   * longer enabled; the restart itself is the ordinary publication transaction.
   */
  applyUpdateMiniApp(input: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
  initializeWorkspaceMiniApp(input: {
    readonly workspaceRoot: string;
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<WorkspaceMiniAppInitializationResult>;
  publishWorkspaceMiniApp(input: {
    readonly workspaceRoot: string;
    readonly pluginId: string;
    readonly sourcePath?: string;
    readonly signal?: AbortSignal;
  }): Promise<AcceptedMiniApp>;
  stopMiniApp(input: {
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<void>;
}

interface MiniAppRuntimePackageMaterializer {
  materializeMiniAppRuntimePackage(input: {
    readonly sourceRoot: string;
    readonly targetRoot: string;
  }): Promise<void>;
}

/** Narrow v1 capabilities borrowed while Plugin System is migrated into v2 ownership. */
export interface PluginServiceCompatibility {
  readonly dataDir: string;
  readonly configGetter?: () => {
    readonly plugins?: { readonly forbidden: readonly string[]; readonly onlyOfficial?: boolean };
    readonly beta?: { readonly pluginMarketplaces?: boolean };
  };
  readonly mcpOAuth?: McpOAuthService;
  readonly publishAuthRequired?: (event: PluginMcpAuthRequiredEvent) => void;
  readonly database: AppDb;
  readonly logger: PluginServiceLogger;
  readonly authContextGetter: () => PluginSystemAuthContext | undefined;
  readonly fetchImpl: typeof fetch;
  readonly appVersion?: string;
  /**
   * The desktop version declared for marketplace visibility, when the host
   * declares one. The runtime carries the declaration; the host owns the
   * value, because the runtime does not know which client it runs for.
   */
  readonly marketplaceVisibilityVersion?: string;
  readonly metrics: CreatedLocalRuntimeHost["metricsClient"];
  readonly mcp: LocalMcpService;
  readonly skill: LocalSkillService;
  readonly listReservations: () => Promise<PluginCapabilityReservations>;
  readonly standaloneSkillIdentities: () => Promise<StandaloneSkillIdentities>;
}

export interface InitializedPluginService
  extends MiniAppPluginControl,
    MiniAppRuntimePackageMaterializer {
  readonly plugin: PluginServiceFacade;
  readonly mcp: LocalMcpService;
  readonly mcpAuthPort?: PluginMcpAuthPort;
  readonly skill: LocalSkillService;
  /** Host-process capability boundary for consumers composed by later feature slices. */
  readonly hostConnectorGateway: HostProcessConnectorGateway;
  /** Starts fail-open cache/full-state restoration after Desktop identity rotates. */
  authContextChanged(): void;
  /** Current enabled Plugin owners that contain at least one executable Hook. */
  enabledHookPluginNames(): ReadonlySet<string>;
  ready(): Promise<void>;
  close(): Promise<void>;
}
