import path from "node:path";

import { getRuntimeBuildEnv, getRuntimeRegion } from "@mavis/config";
import type { AgentHostTurnCapabilityLifecycle } from "../turn-system/index.js";

import { MARKETPLACE_VISIBILITY_DESKTOP_VERSION } from "@mavis/shared/marketplace-visibility";
import { MINIAPP_LOOPBACK_TOKEN_HEADER, miniAppPermissionId } from "@mavis/shared/miniapp-surface";

import type {
  MiniAppPluginPublicationCapability,
  MiniAppSupervisor,
} from "../miniapp/index.js";
import { initializeHostConnectorSystem } from "../host-connector-system/index.js";
import { ConnectorCloudClient } from "./app/cloud-client.js";
import { DesktopConnectorRuntime } from "./app/runtime.js";
import { PluginSystemCloudTransport } from "./cloud-transport.js";
import { submitPluginWish, submitPluginFeedback } from "./plugin/runtime/plugin-wish.js";
import {
  dismissPluginRecommendation,
  readPluginRecommendationSettings,
  setPluginRecommendationSettings,
} from "./plugin/runtime/plugin-recommendation-settings.js";
import type {
  InitializedPluginService,
  PluginServiceCompatibility,
} from "./contracts.js";
import { PluginSystemError } from "./errors.js";
import { createPluginMcpAuthPort, PluginMcpCredentials } from "./mcp/oauth.js";
import { PluginMcpRuntime, type ManagedMiniAppToolCall } from "./mcp/runtime.js";
import { GithubPluginImporter } from "./plugin/import/github-plugin-importer.js";
import { createPluginMarketplaceService } from "./plugin/marketplace/marketplace-service.js";
import { PluginDesktopFacade } from "./plugin/runtime/desktop-facade.js";
import {
  OfficialPluginAuthBarrier,
  resolveOfficialPluginAuthState,
} from "./plugin/runtime/official-operations.js";
import { OfficialPluginReconciler } from "./plugin/runtime/official-reconciler.js";
import { PluginRegistryClient } from "./plugin/runtime/registry-client.js";
import { SqlitePluginRepository } from "./plugin/runtime/repository.js";
import { PluginSystem } from "./plugin-system.js";

/**
 * The credential the Host presents to a Mini App it published as a managed MCP endpoint.
 *
 * The credential belongs to the running generation, so it is offered only for the
 * generation the endpoint was published for: a credential never reaches a port
 * that now belongs to another process.
 */
function miniAppTokenOverrides(
  supervisor: MiniAppSupervisor | undefined,
  pluginId: string,
  managedIdentity: { readonly processGeneration: string } | undefined,
): { readonly headers: Record<string, string> } | undefined {
  if (!supervisor || !managedIdentity) return undefined;
  const active = supervisor.inspect(pluginId)[0]?.active;
  if (active?.processGeneration !== managedIdentity.processGeneration) return undefined;
  const credential = supervisor.launchCredential(pluginId);
  if (!credential) return undefined;
  return { headers: { [MINIAPP_LOOPBACK_TOKEN_HEADER]: credential } };
}

/** Assembles the Desktop Plugin service over narrow v1 compatibility ports. */
/**
 * Whether this process may use user-added marketplaces.
 *
 * The release flag is necessary but not sufficient: a configuration that only
 * allows official Plugins, or a host whose resolved config does not state its
 * plugin policy at all, must not add a marketplace whose entries would then be
 * refused at install time.
 */
export function isPluginMarketplaceEnabled(
  config:
    | ReturnType<NonNullable<PluginServiceCompatibility["configGetter"]>>
    | undefined,
): boolean {
  // Missing policy is not "no policy": a host that cannot state its plugin
  // rules must not gain a marketplace that installs third-party code.
  return (
    config?.beta?.pluginMarketplaces === true &&
    config.plugins !== undefined &&
    config.plugins.onlyOfficial !== true
  );
}

/** Assembles the Desktop Plugin service over narrow v1 compatibility ports. */
export function initializePluginService(
  compatibility: PluginServiceCompatibility,
  turnCapabilities: Pick<AgentHostTurnCapabilityLifecycle, "attach">,
  onPluginDeactivated?: (pluginName: string) => void,
  onManagedMiniAppToolCall?: (call: ManagedMiniAppToolCall) => void,
): InitializedPluginService & MiniAppPluginPublicationCapability {
  const metricTags = {
    incr: (name: string, tags?: Record<string, string>) =>
      compatibility.metrics.counter(name, 1, tags ?? {}),
    latency: (
      name: string,
      durationMs: number,
      tags?: Record<string, string>,
    ) => compatibility.metrics.histogram(name, durationMs, tags ?? {}),
    gauge: (name: string, value: number, tags?: Record<string, string>) =>
      compatibility.metrics.gauge(name, value, tags ?? {}),
  };
  const deploymentGetter = () =>
    `${getRuntimeRegion()}-${getRuntimeBuildEnv()}`;
  const officialAuthState = () =>
    resolveOfficialPluginAuthState(compatibility.authContextGetter());
  const officialAuthBarrier = new OfficialPluginAuthBarrier({
    isReady: () =>
      officialAuthState() === "ready" && Boolean(deploymentGetter().trim()),
    isLoggedOut: () => officialAuthState() === "logged_out",
    metrics: metricTags,
    ...(onPluginDeactivated ? { onPluginDeactivated } : {}),
  });
  let miniAppSupervisor: MiniAppSupervisor | undefined;
  const mcpCredentials = compatibility.mcpOAuth
    ? new PluginMcpCredentials({
        service: compatibility.mcpOAuth,
        ...(compatibility.publishAuthRequired
          ? { publishAuthRequired: compatibility.publishAuthRequired }
          : {}),
        logger: compatibility.logger,
      })
    : undefined;
  const createPluginMcpRuntime = () =>
    new PluginMcpRuntime({
      names: compatibility.mcp.getRuntimeNameRegistry(),
      resolveMiniAppTokenOverrides: (server) =>
        miniAppTokenOverrides(miniAppSupervisor, server.pluginName, server.managedIdentity),
      ...(onManagedMiniAppToolCall ? { onManagedMiniAppToolCall } : {}),
      ...(mcpCredentials ? { auth: mcpCredentials } : {}),
      logger: {
        info: (message, fields) =>
          compatibility.logger.info(fields ?? {}, message),
        warn: (message, fields) =>
          compatibility.logger.warn(fields ?? {}, message),
        error: (message, fields) =>
          compatibility.logger.error(fields ?? {}, message),
      },
      metrics: metricTags,
    });
  const pluginMcpRuntime = createPluginMcpRuntime();
  const repository = new SqlitePluginRepository(compatibility.database);
  const cloudTransport = new PluginSystemCloudTransport({
    baseUrl: resolveCloudBaseUrl(),
    fetchImpl: compatibility.fetchImpl,
    authContextGetter: compatibility.authContextGetter,
    appVersion: compatibility.appVersion,
    previewSecret: process.env.PREVIEW_SECRET,
    lane: process.env.MAVIS_PLUGIN_CLOUD_LANE,
  });
  const registryClient = new PluginRegistryClient(
    cloudTransport,
    compatibility.marketplaceVisibilityVersion,
    metricTags,
  );
  const githubImporter = new GithubPluginImporter({
    dataDir: compatibility.dataDir,
    fetchImpl: compatibility.fetchImpl,
  });
  const allowConnectorAccountWrites = process.env.MAVIS_CONNECTOR_ACCOUNT_WRITES === "true";
  const connectorClient = new ConnectorCloudClient(cloudTransport, {
    consoleBaseUrl: resolveCloudBaseUrl(),
    allowAccountWrites: allowConnectorAccountWrites,
    // The Connector cloud surface rejects a non-release client version; WebUI
    // identifies as the desktop release it mirrors, on reads and writes alike.
    desktopVersion: MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
  });
  const hostConnectorSystem = initializeHostConnectorSystem({
    client: connectorClient.asHostProcessClient(),
    credentialGetter: compatibility.authContextGetter,
    audit: {
      record: (event) =>
        compatibility.logger.info({ ...event }, "Host-process Connector audit"),
    },
    onAuditFailure: (error) =>
      compatibility.logger.warn(
        { errorType: error instanceof Error ? error.name : typeof error },
        "Host-process Connector audit failed",
      ),
  });
  const connectorRuntime = new DesktopConnectorRuntime({
    client: connectorClient,
    logger: {
      warn: (message, fields) =>
        compatibility.logger.warn(fields ?? {}, message),
    },
    metrics: metricTags,
    scopeKeyGetter: () => {
      const principalId = compatibility.authContextGetter()?.realUserID?.trim();
      const deployment = `${getRuntimeRegion()}-${getRuntimeBuildEnv()}`;
      return principalId
        ? JSON.stringify([principalId, deployment])
        : "custom-only";
    },
  });
  const officialCacheRoot = path.join(
    compatibility.dataDir,
    "v2",
    "plugin-cache",
    "official",
  );
  const system = new PluginSystem({
    mcpNames: compatibility.mcp.getRuntimeNameRegistry(),
    forbiddenPluginNames: compatibility.configGetter?.().plugins?.forbidden,
    ...(compatibility.configGetter?.().plugins?.onlyOfficial ? { onlyOfficialPlugins: true } : {}),
    ...(mcpCredentials ? { mcpCredentials } : {}),
    dataDir: compatibility.dataDir,
    officialCacheRoot,
    ...(compatibility.appVersion ? { appVersion: compatibility.appVersion } : {}),
    repository,
    authContextGetter: compatibility.authContextGetter,
    deploymentGetter,
    listReservations: compatibility.listReservations,
    connectorRuntime,
    mcpRuntime: pluginMcpRuntime,
    mcpRuntimeFactory: createPluginMcpRuntime,
    officialReconciler: new OfficialPluginReconciler({
      cacheRoot: officialCacheRoot,
      repository,
      client: registryClient,
    }),
    githubImporter,
    metrics: metricTags,
  });
  const unsubscribeMcpChanges = compatibility.mcp.onDidChangeServers(() =>
    system.markReservationsDirty(),
  );
  const unsubscribeSkillChanges =
    compatibility.skill.onDidChangeRuntimeSkills?.(() =>
      system.markReservationsDirty(),
    ) ?? (() => undefined);
  system.attachPublicationPort(turnCapabilities.attach(system));
  const marketplaces = createPluginMarketplaceService({
    dataDir: compatibility.dataDir,
    installer: {
      listInstalled: async () => {
        const snapshot = await system.refreshLocalPluginsForMarketplace({ reuseCached: true });
        // Every local package is an owned copy below `<dataDir>/plugins` or
        // a linked root from the link registry; the snapshot carries which.
        return snapshot.localPlugins.map((local) => ({
          id: local.id,
          rootPath: local.rootPath,
          ownership: local.ownership,
          enabled: local.enabled,
          ...(local.version ? { version: local.version } : {}),
          contentDigest: local.contentDigest,
        }));
      },
      install: async (input) => system.installMarketplaceEntry(input),
      update: async (input) => system.updateMarketplaceEntry(input),
      uninstall: async (id) => {
        // The id selects the package: a same-named LOCAL Plugin is not a
        // substitute for a marketplace entry. The lifecycle reports whether
        // anything was removed; a missing entry is an error.
        const removed = await system.localInstaller.uninstall(id);
        if (!removed) {
          throw new PluginSystemError('PLUGIN_NOT_FOUND', 'Plugin is not installed');
        }
      },
    },
    isEnabled: () => isPluginMarketplaceEnabled(compatibility.configGetter?.()),
    isPolicyBlocked: () => compatibility.configGetter?.().plugins?.onlyOfficial === true,
    logger: {
      info: (message, fields) => compatibility.logger.info(fields ?? {}, message),
      warn: (message, fields) => compatibility.logger.warn(fields ?? {}, message),
    },
    metrics: { incr: metricTags.incr, latency: metricTags.latency },
  });
  const plugin = new PluginDesktopFacade({
    system,
    registryClient,
    allowOfficialUninstall: allowConnectorAccountWrites,
    // The catalogue a declared App is decorated from. Its read is the Connector
    // client's, and its failure is decoration loss, never a detail failure.
    connectorCatalog: { listConnectors: () => connectorClient.listConnectors() },
    // The management page's application reads. Same client, different budget:
    // the page's reads fail visibly and are retried, where the decoration's
    // drop silently.
    connectorApps: connectorClient,
    listStandaloneSkills: (input) => compatibility.skill.listSkills(input),
    standaloneSkillIdentities: compatibility.standaloneSkillIdentities,
    waitForOfficialAuth: () => officialAuthBarrier.waitUntilReady(),
    githubImporter,
    marketplaces,
    dismissPluginRecommendation: (pluginName) =>
      dismissPluginRecommendation(pluginName),
    getPluginRecommendationSettings: () => readPluginRecommendationSettings(),
    setPluginRecommendationSettings: (input) => setPluginRecommendationSettings(input),
    submitFeedback: (input) => submitPluginFeedback(cloudTransport, { ...input, ...(compatibility.appVersion ? { appVersion: compatibility.appVersion } : {}) }, compatibility.fetchImpl),
    submitWish: (description) =>
      submitPluginWish(cloudTransport, {
        description,
        ...(compatibility.appVersion ? { appVersion: compatibility.appVersion } : {}),
      }),
    metrics: metricTags,
  });
  let readyPromise: Promise<void> | undefined;
  let closePromise: Promise<void> | undefined;

  return {
    plugin,
    mcp: compatibility.mcp,
    mcpAuthPort: createPluginMcpAuthPort({
      get currentSnapshot() {
        return system.currentSnapshot;
      },
      waitUntilReady: () => system.waitUntilReady(),
      probeMcpServer: (serverName) => system.probeMcpServer(serverName),
      rediscoverMcpServers: (serverNames) => system.rediscoverMcpServers(serverNames),
    }),
    skill: compatibility.skill,
    hostConnectorGateway: hostConnectorSystem.gateway,
    /**
     * The page channel's MCP half.
     *
     * A page reaches the same servers the Agent path does, through the runtime serving
     * them now; the join of "which servers" and "which tools" stays in the Plugin system,
     * and the Mini App service only names them for a page.
     */
    miniAppMcp: {
      servers: () => system.pageMcpServers(),
      listTools: (serverName) => system.listPageMcpTools(serverName),
      callTool: (input) => system.callPageMcpTool(input),
    },
    /**
     * Whether the installed package's manifest grants a page the Host's tools.
     *
     * Read from the same declared list the permission switches are, so "declared" cannot
     * come to mean two different things; an unreadable package is a refusal.
     */
    declaresMiniAppToolAccess: async (pluginId) => {
      try {
        const list = await system.miniAppPublication.permissionList(pluginId);
        return list.items.some((item) => item.id === miniAppPermissionId('tool', 'call'));
      } catch {
        return false;
      }
    },
    attachMiniAppPublication: (input) => {
      miniAppSupervisor = input.supervisor;
      system.miniAppPublication.attach(input);
    },
    listAcceptedMiniApps: () =>
      system.miniAppPublication.listAcceptedMiniApps(),
    isAcceptedMiniAppRunning: (pluginId) =>
      system.miniAppPublication.isAcceptedMiniAppRunning(pluginId),
    listAvailableMiniApps: () =>
      system.miniAppPublication.listAvailableMiniApps(),
    listInstalledMiniApps: () =>
      system.miniAppPublication.listInstalledMiniApps(),
    listMiniAppPermissions: (pluginId) =>
      system.miniAppPublication.permissionList(pluginId),
    setMiniAppPermission: (input) => system.miniAppPublication.setPermission(input),
    watchMiniAppPermissionChanges: (listener) =>
      system.miniAppPublication.permissionSwitches.subscribe(listener),
    /** The switches the Mini App service reads; a stored change reaches the gateways through it. */
    miniAppPermissionSwitches: system.miniAppPublication.permissionSwitches,
    activateMiniApp: (input) => system.miniAppPublication.activate(input),
    initializeWorkspaceMiniApp: (input) =>
      system.miniAppPublication.initializeWorkspace(input),
    publishWorkspaceMiniApp: (input) =>
      system.miniAppPublication.publishWorkspace(input),
    restartMiniApp: (input) => system.miniAppPublication.restart(input),
    applyUpdateMiniApp: (input) => system.miniAppPublication.applyUpdate(input),
    stopMiniApp: (input) => system.miniAppPublication.stop(input),
    verifyMiniAppCandidate: (candidate) =>
      system.miniAppPublication.verifyCandidate(candidate),
    materializeMiniAppRuntimePackage: (input) =>
      system.miniAppPublication.materializeRuntimePackage(input),
    authContextChanged: () => {
      officialAuthBarrier.authContextChanged();
      hostConnectorSystem.authContextChanged();
      connectorRuntime.authContextChanged();
      system.authContextChanged();
    },
    enabledHookPluginNames: () =>
      new Set(
        (system.currentSnapshot.turnCapabilities.hooks ?? []).map(
          (handler) => handler.pluginName,
        ),
      ),
    ready: () => {
      readyPromise ??= (async () => {
        await system.initialize();
        // Background marketplace sync refreshes catalogs through the initialized registry.
        // Installed Plugin updates land with the install/update block, not this slice.
        marketplaces.start();
      })();
      return readyPromise;
    },
    close: () => {
      closePromise ??= (async () => {
        officialAuthBarrier.dispose();
        unsubscribeMcpChanges();
        unsubscribeSkillChanges();
        try {
          await marketplaces.dispose();
          await system.dispose();
        } finally {
          await hostConnectorSystem.close();
        }
      })();
      return closePromise;
    },
  };
}

export function resolveCloudBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_DOMAIN_URL?.trim();
  if (configured) return configured;
  const region = getRuntimeRegion();
  const build = getRuntimeBuildEnv();
  if (region === "cn") {
    if (build === "test" || build === "dev")
      return "https://matrix-test.example.invalid";
    if (build === "staging") return "https://matrix-pre.example.invalid";
    return "https://agent.minimax.cn";
  }
  if (build === "test" || build === "dev")
    return "https://matrix-overseas-test.example.invalid";
  if (build === "staging") return "https://matrix-overseas-pre.example.invalid";
  return "https://agent.minimax.io";
}

/** Standalone Skill and ordinary MCP names reserve the namespace before Plugin snapshots are built. */
export function createPluginNameReservations(
  skill: PluginServiceCompatibility["skill"],
  mcp: PluginServiceCompatibility["mcp"],
): PluginServiceCompatibility["listReservations"] {
  return async () => {
    const [skills, servers] = await Promise.all([
      skill.listRuntimeSkills(),
      mcp.listServers(),
    ]);
    return {
      skillNames: skills.skills.map((entry) => entry.name),
      mcpServerNames: servers.flatMap((server) =>
        server["enabled"] !== false && typeof server["name"] === "string"
          ? [server["name"]]
          : [],
      ),
      toolNames: [],
    };
  };
}
