import {
  InstalledPluginSource,
  PluginInstallationPolicy,
  type EnabledPluginSummary,
  type GetMarketplacePluginInput,
  type GetMarketplacePluginResult,
  type InstalledPluginSummary,
  type ListEnabledPluginsResult,
  type ListInstalledPluginsInput,
  type ListInstalledPluginsResult,
  type ListMarketplacePluginsInput,
  type ListMarketplacePluginsResult,
  type MutatePluginResult,
  type PluginAppInfo,
  type PluginMarketplaceDetail,
  type PluginMarketplaceSummary,
  type PluginMarketplaceTag,
  type PluginInstallationPolicy as PluginInstallationPolicyType,
  type PluginShowcase,
  type PluginShowcaseConfig,
  type PluginShowcaseMedia,
  type PluginShowcaseReference,
  type SkillHubItem,
} from '@mavis/protocol/local';

import {
  CLIENT_VERSION_REJECTED,
  PluginSystemCloudTransport,
  PluginSystemCloudTransportError,
} from '../../cloud-transport.js';
import type { PluginServiceMetrics } from '../../contracts.js';

const CLOUD_BASE = '/minimax-cloud/api/v1';
const ARCHIVE_SHA = /^[0-9a-f]{64}$/u;
const CONTENT_DIGEST = /^sha256-tree-v1:[0-9a-f]{64}$/u;

export interface PluginPackageVersion {
  readonly name: string;
  readonly version: string;
  readonly archiveSha256: string;
  readonly contentDigest: string;
}

interface PluginInstallationState {
  readonly package: PluginPackageVersion;
  readonly enabled: boolean;
  readonly installationPolicy?: PluginInstallationPolicyType;
  readonly updatedAtMs?: number;
}

export interface PluginFullState {
  readonly runtimeEnabled: boolean;
  readonly installations: readonly PluginInstallationState[];
  readonly effectivePlugins: readonly PluginPackageVersion[];
}

export interface PluginDownloadAuthorization {
  readonly package: PluginPackageVersion;
  readonly downloadUrl: string;
  readonly expiresAtMs: number;
}

export type PluginMutationAction = 'install' | 'uninstall' | 'enable' | 'disable' | 'update';

/** Typed CloudPluginService client. It never calls the Desktop HTTP front door. */
export class PluginRegistryClient {
  constructor(
    private readonly transport: PluginSystemCloudTransport,
    /**
     * The desktop version the marketplace is filtered by, when the host
     * declares one. The client attaches it to the marketplace requests and to
     * nothing else.
     */
    private readonly marketplaceVisibilityVersion?: string,
    private readonly metrics?: PluginServiceMetrics,
  ) {}

  /**
   * The marketplace requests, and only those, declare the visibility version.
   *
   * The cloud filters the catalogue by the desktop version a client declares,
   * so a request that reads or changes what the marketplace offers has to
   * declare the same one — a listing that declares one and a detail that
   * declares another are two different clients to the cloud. Every other
   * request keeps the host's own version: it is not about what the
   * marketplace shows.
   *
   * The refusal is counted here because this is the only place that knows
   * both the declared version and that the cloud refused it.
   */
  private async requestMarketplaceVisibility(
    request: Parameters<PluginSystemCloudTransport['request']>[0],
  ): Promise<unknown> {
    const declared = this.marketplaceVisibilityVersion;
    try {
      return await this.transport.request({
        ...request,
        ...(declared ? { appVersion: declared } : {}),
      });
    } catch (error) {
      if (declared && error instanceof PluginSystemCloudTransportError && error.code === CLIENT_VERSION_REJECTED) {
        this.metrics?.incr('plugin_marketplace_version_rejected_total', { version: declared });
      }
      throw error;
    }
  }

  async listMarketplace(req: ListMarketplacePluginsInput): Promise<ListMarketplacePluginsResult> {
    const payload = await this.requestMarketplaceVisibility({
      method: 'GET',
      path: `${CLOUD_BASE}/marketplace/plugins`,
      query: marketplaceQuery(req),
      // Authentication enriches catalog metadata such as creator names while
      // still allowing signed-out browsing. Desktop installation state remains
      // authoritative because the facade overlays every personalized state field.
      auth: 'optional',
    });
    return readMarketplaceResponse(payload);
  }

  async getMarketplace(req: GetMarketplacePluginInput): Promise<GetMarketplacePluginResult> {
    const pluginName = pathSegment(req.pluginName, 'Plugin name');
    const payload = await this.requestMarketplaceVisibility({
      method: 'GET',
      path: `${CLOUD_BASE}/marketplace/plugins/${pluginName}`,
      query: { source: req.source },
      auth: 'optional',
    });
    return readMarketplaceDetailResponse(payload);
  }

  async listInstalled(req: ListInstalledPluginsInput): Promise<ListInstalledPluginsResult> {
    const payload = await this.transport.request({
      method: 'GET',
      path: `${CLOUD_BASE}/plugins/installed`,
      query: { cursor: req.cursor, limit: req.limit, keyword: req.keyword },
      auth: 'required',
    });
    return readInstalledResponse(payload);
  }

  async listEnabled(): Promise<ListEnabledPluginsResult> {
    const payload = await this.transport.request({
      method: 'GET',
      path: `${CLOUD_BASE}/plugins/enabled`,
      auth: 'required',
    });
    return readEnabledResponse(payload);
  }

  async getFullState(signal?: AbortSignal): Promise<PluginFullState> {
    const payload = await this.requestMarketplaceVisibility({
      method: 'GET',
      path: `${CLOUD_BASE}/plugins/full-state`,
      auth: 'required',
      signal,
    });
    return readFullState(payload);
  }

  async mutate(pluginName: string, action: PluginMutationAction): Promise<MutatePluginResult> {
    const name = pathSegment(pluginName, 'Plugin name');
    const request = {
      method: 'POST' as const,
      path: `${CLOUD_BASE}/plugins/${name}/${action}`,
      auth: 'required' as const,
    };
    // Only installing is a marketplace question: the catalogue decides what a
    // client may install. Enabling, disabling and uninstalling act on what the
    // client already has, so they keep the host's own version.
    const payload =
      action === 'install'
        ? await this.requestMarketplaceVisibility(request)
        : await this.transport.request(request);
    return readMutationResponse(payload);
  }

  async authorizeDownload(
    pluginName: string,
    version: string,
    signal?: AbortSignal,
  ): Promise<PluginDownloadAuthorization> {
    const name = pathSegment(pluginName, 'Plugin name');
    const packageVersion = pathSegment(version, 'Plugin version');
    const payload = await this.requestMarketplaceVisibility({
      method: 'POST',
      path: `${CLOUD_BASE}/plugins/${name}/versions/${packageVersion}/download-authorization`,
      auth: 'required',
      signal,
    });
    const record = requireRecord(payload, 'download authorization response');
    const authorization = requireRecordField(
      record,
      'authorization',
      'authorization',
      'download authorization',
    );
    const downloadUrl = requireString(authorization, 'download_url', 'downloadUrl');
    const expiresAtMs = requireNumber(authorization, 'expires_at_ms', 'expiresAtMs');
    return {
      package: readPackage(requireRecordField(authorization, 'package', 'package', 'package')),
      downloadUrl,
      expiresAtMs,
    };
  }

  downloadToFile(url: string, targetPath: string, signal?: AbortSignal): Promise<void> {
    return this.transport.downloadToFile(url, targetPath, signal);
  }
}

function marketplaceQuery(req: ListMarketplacePluginsInput) {
  return {
    cursor: req.cursor,
    limit: req.limit,
    keyword: req.keyword,
    category: req.category,
    skill_cursor: req.skillCursor,
    skill_limit: req.skillLimit,
    source: req.source,
    source_type: req.skillSourceType,
    sort_type: req.skillSortType,
  };
}

function readMarketplaceResponse(value: unknown): ListMarketplacePluginsResult {
  const record = requireRecord(value, 'Marketplace response');
  return {
    plugins: readArray(record, 'plugins', 'plugins').map(readMarketplaceSummary),
    ...optionalArrayProjection(record, ['tag_definitions', 'tagDefinitions'], 'tagDefinitions', readMarketplaceTag),
    ...optionalStringProjection(record, 'next_cursor', 'nextCursor', 'nextCursor'),
    ...optionalBooleanProjection(record, 'has_more', 'hasMore', 'hasMore'),
    ...optionalNumberProjection(record, 'plugin_total', 'pluginTotal', 'pluginTotal'),
    ...optionalBooleanProjection(
      record,
      'cursor_reset_required',
      'cursorResetRequired',
      'cursorResetRequired',
    ),
    ...optionalArrayProjection(
      record,
      ['marketplace_skills', 'marketplaceSkills'],
      'marketplaceSkills',
      readSkillHubItem,
    ),
    ...optionalStringProjection(record, 'skill_next_cursor', 'skillNextCursor', 'skillNextCursor'),
    ...optionalBooleanProjection(record, 'skill_has_more', 'skillHasMore', 'skillHasMore'),
    ...baseRespProjection(record),
  };
}

function readMarketplaceDetailResponse(value: unknown): GetMarketplacePluginResult {
  const record = requireRecord(value, 'Marketplace detail response');
  const raw = field(record, 'plugin', 'plugin');
  return {
    ...(raw === undefined ? {} : { plugin: readMarketplaceDetail(raw) }),
    ...baseRespProjection(record),
  };
}

function readMarketplaceDetail(value: unknown): PluginMarketplaceDetail {
  const record = requireRecord(value, 'Plugin detail');
  return {
    summary: readMarketplaceSummary(field(record, 'summary', 'summary')),
    apps: readArray(record, 'apps', 'apps').map(readPluginApp),
    mcpServers: readArray(record, 'mcp_servers', 'mcpServers').map((item) => {
      const server = requireRecord(item, 'Plugin MCP server');
      return {
        name: requireString(server, 'name', 'name'),
        transport: requireString(server, 'transport', 'transport'),
        ...optionalStringProjection(server, 'description', 'description', 'description'),
        configJson: requireString(server, 'config_json', 'configJson'),
      };
    }),
    skills: readArray(record, 'skills', 'skills').map((item) => {
      const skill = requireRecord(item, 'Plugin Skill');
      return {
        name: requireString(skill, 'name', 'name'),
        ...optionalStringProjection(skill, 'display_name', 'displayName', 'displayName'),
        ...optionalStringProjection(skill, 'description', 'description', 'description'),
        content: requireString(skill, 'content', 'content'),
      };
    }),
    ...optionalArrayProjection(
      record,
      ['example_queries', 'exampleQueries'],
      'exampleQueries',
      requireStringValue,
    ),
    ...optionalArrayProjection(record, ['agents', 'agents'], 'agents', readPluginAgent),
    ...(field(record, 'showcase_config', 'showcaseConfig') === undefined
      ? {}
      : {
          showcaseConfig: readShowcaseConfig(
            field(record, 'showcase_config', 'showcaseConfig'),
          ),
        }),
    ...optionalArrayProjection(
      record,
      ['dependencies', 'dependencies'],
      'dependencies',
      requireStringValue,
    ),
  };
}

/**
 * The showcase section, read exactly as far as a card renders it.
 *
 * A case without its prompt (`text`/`query`) would render as a blank pill, so a
 * malformed case is refused here instead of being projected into a section that
 * looks present and does nothing.
 */
function readShowcaseConfig(value: unknown): PluginShowcaseConfig {
  // Showcase is display metadata: a malformed case is skipped like Desktop's
  // projection rather than failing the whole plugin detail.
  if (!isRecord(value) || !Array.isArray(value.items)) return { items: [] };
  return { items: value.items.flatMap(readShowcase) };
}

function readShowcase(value: unknown): PluginShowcase[] {
  if (!isRecord(value)) return [];
  const id = trimmedString(value.id);
  const query = trimmedString(value.query);
  if (!id || !query) return [];
  const text = trimmedString(value.text) ?? query;
  const media = readShowcaseMedia(field(value, 'media', 'media'));
  const referenceImages = readShowcaseReferences(
    field(value, 'reference_images', 'referenceImages'),
  );
  const referenceFiles = readShowcaseReferences(
    field(value, 'reference_files', 'referenceFiles'),
  );
  return [{
    id,
    text,
    query,
    ...(media ? { media } : {}),
    ...(referenceImages ? { referenceImages } : {}),
    ...(referenceFiles ? { referenceFiles } : {}),
  }];
}

/** Thrift schema maps media `type` to an enum number; package JSON uses the name. */
const SHOWCASE_MEDIA_TYPES_BY_NUMBER: Readonly<Record<number, string>> = {
  1: 'image',
  2: 'video',
  3: 'ppt',
  4: 'word',
  5: 'excel',
  6: 'pdf',
};
const SHOWCASE_MEDIA_TYPE_NAMES = new Set(Object.values(SHOWCASE_MEDIA_TYPES_BY_NUMBER));

function readShowcaseMediaType(value: unknown): string | undefined {
  if (typeof value === 'number') return SHOWCASE_MEDIA_TYPES_BY_NUMBER[value];
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  return SHOWCASE_MEDIA_TYPE_NAMES.has(normalized) ? normalized : undefined;
}

function readShowcaseMedia(value: unknown): PluginShowcaseMedia | undefined {
  if (!isRecord(value)) return undefined;
  const type = readShowcaseMediaType(field(value, 'type', 'type'));
  const url = trimmedString(field(value, 'url', 'url'));
  if (!type || !url) return undefined;
  return {
    type,
    url,
    ...optionalDisplayString(value, 'poster_url', 'posterUrl', 'posterUrl'),
    ...optionalDisplayString(value, 'alt', 'alt', 'alt'),
    ...optionalDisplayStrings(value, ['page_urls', 'pageUrls'], 'pageUrls'),
    ...optionalDisplayString(value, 'file_url', 'fileUrl', 'fileUrl'),
    ...optionalDisplayString(value, 'file_name', 'fileName', 'fileName'),
  };
}

function readShowcaseReferences(value: unknown): PluginShowcaseReference[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [];
  const references: PluginShowcaseReference[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const url = trimmedString(field(item, 'url', 'url'));
    if (!url) continue;
    const fileName = trimmedString(field(item, 'file_name', 'fileName'));
    const mimeType = trimmedString(field(item, 'mime_type', 'mimeType'));
    const sizeBytes = field(item, 'size_bytes', 'sizeBytes');
    references.push({
      url,
      ...(fileName ? { fileName } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) ? { sizeBytes } : {}),
    });
  }
  return references;
}

function trimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function optionalDisplayString(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  key: string,
): Record<string, string> {
  const value = trimmedString(field(record, snake, camel));
  return value === undefined ? {} : { [key]: value };
}

function optionalDisplayStrings(
  record: Record<string, unknown>,
  keys: readonly [string, string],
  key: string,
): Record<string, string[]> {
  const value = field(record, keys[0], keys[1]);
  if (!Array.isArray(value)) return {};
  const strings = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
  return strings.length === 0 ? {} : { [key]: strings };
}

/** Official Marketplace Plugin subagent as the registry API returns it. */
interface PluginAgentInfo {
  readonly name: string;
  readonly description?: string;
  readonly content: string;
}

function readPluginAgent(value: unknown): PluginAgentInfo {
  const agent = requireRecord(value, 'Plugin Agent');
  return {
    name: requireString(agent, 'name', 'name'),
    ...optionalStringProjection(agent, 'description', 'description', 'description'),
    content: requireString(agent, 'content', 'content'),
  };
}

function readMarketplaceSummary(value: unknown): PluginMarketplaceSummary {
  const record = requireRecord(value, 'Plugin Marketplace summary');
  return {
    name: requireString(record, 'name', 'name'),
    ...optionalArrayProjection(record, ['tags', 'tags'], 'tags', readMarketplaceTag),
    ...optionalStringProjection(record, 'version', 'version', 'version'),
    ...optionalStringProjection(record, 'display_name', 'displayName', 'displayName'),
    ...optionalStringProjection(record, 'description', 'description', 'description'),
    ...optionalStringProjection(record, 'author', 'author', 'author'),
    ...optionalStringProjection(record, 'icon_url', 'iconUrl', 'iconUrl'),
    ...optionalStringProjection(record, 'dark_icon_url', 'darkIconUrl', 'darkIconUrl'),
    capabilities: readCapabilities(field(record, 'capabilities', 'capabilities')),
    installExists: requireBoolean(record, 'install_exists', 'installExists'),
    enabled: requireBoolean(record, 'enabled', 'enabled'),
    ...optionalNumberProjection(record, 'category', 'category', 'category'),
    installationPolicy: readInstallationPolicy(record),
    ...optionalStringProjection(record, 'marketplace', 'marketplace', 'marketplace'),
    ...optionalStringProjection(record, 'name_owner', 'nameOwner', 'nameOwner'),
    ...optionalStringProjection(
      record,
      'unavailable_reason',
      'unavailableReason',
      'unavailableReason',
    ),
    ...optionalBooleanProjection(record, 'update_available', 'updateAvailable', 'updateAvailable'),
    ...optionalBooleanProjection(record, 'has_local_changes', 'hasLocalChanges', 'hasLocalChanges'),
  };
}

function readMarketplaceTag(value: unknown): PluginMarketplaceTag {
  const record = requireRecord(value, 'Plugin tag');
  return { key: requireString(record, 'key', 'key'), displayName: requireString(record, 'display_name', 'displayName') };
}

function readInstalledResponse(value: unknown): ListInstalledPluginsResult {
  const record = requireRecord(value, 'installed Plugin response');
  const response: ListInstalledPluginsResult = {
    plugins: readArray(record, 'plugins', 'plugins').map(readInstalledSummary),
    ...optionalStringProjection(record, 'next_cursor', 'nextCursor', 'nextCursor'),
    hasMore: requireBoolean(record, 'has_more', 'hasMore'),
    ...baseRespProjection(record),
  };
  if (response.hasMore && !response.nextCursor) {
    throw invalidResponse('installed Plugin response is missing next_cursor');
  }
  return response;
}

function readInstalledSummary(value: unknown): InstalledPluginSummary {
  const record = requireRecord(value, 'installed Plugin summary');
  return {
    name: requireString(record, 'name', 'name'),
    ...optionalStringProjection(record, 'version', 'version', 'version'),
    ...optionalStringProjection(record, 'display_name', 'displayName', 'displayName'),
    ...optionalStringProjection(record, 'description', 'description', 'description'),
    ...optionalStringProjection(record, 'author', 'author', 'author'),
    ...optionalStringProjection(record, 'icon_url', 'iconUrl', 'iconUrl'),
    ...optionalStringProjection(record, 'dark_icon_url', 'darkIconUrl', 'darkIconUrl'),
    capabilities: readCapabilities(field(record, 'capabilities', 'capabilities')),
    source: readInstalledSource(record),
    enabled: requireBoolean(record, 'enabled', 'enabled'),
    ...optionalNumberProjection(record, 'category', 'category', 'category'),
    installationPolicy: readInstallationPolicy(record),
    ...optionalBooleanProjection(record, 'update_available', 'updateAvailable', 'updateAvailable'),
  };
}

function readEnabledResponse(value: unknown): ListEnabledPluginsResult {
  const record = requireRecord(value, 'enabled Plugin response');
  return {
    plugins: readArray(record, 'plugins', 'plugins').map(readEnabledSummary),
    ...baseRespProjection(record),
  };
}

function readEnabledSummary(value: unknown): EnabledPluginSummary {
  const record = requireRecord(value, 'enabled Plugin summary');
  return {
    name: requireString(record, 'name', 'name'),
    ...optionalStringProjection(record, 'display_name', 'displayName', 'displayName'),
    ...optionalStringProjection(record, 'icon_url', 'iconUrl', 'iconUrl'),
    ...optionalStringProjection(record, 'dark_icon_url', 'darkIconUrl', 'darkIconUrl'),
  };
}

function readMutationResponse(value: unknown): MutatePluginResult {
  const record = requireRecord(value, 'Plugin mutation response');
  const packageValue = field(record, 'package', 'package');
  return {
    source: readInstalledSource(record),
    installExists: requireBoolean(record, 'install_exists', 'installExists'),
    enabled: requireBoolean(record, 'enabled', 'enabled'),
    ...(packageValue === undefined ? {} : { package: readPackage(packageValue) }),
    installationPolicy: readInstallationPolicy(record),
    ...baseRespProjection(record),
  };
}

function readFullState(value: unknown): PluginFullState {
  const record = requireRecord(value, 'Plugin full-state response');
  const runtimeEnabled = requireBoolean(record, 'runtime_enabled', 'runtimeEnabled');
  const effectivePlugins = readArray(record, 'effective_plugins', 'effectivePlugins').map(
    readPackage,
  );
  if (!runtimeEnabled && effectivePlugins.length > 0) {
    throw invalidResponse('explicit-off full-state contains effective Plugins');
  }
  return {
    runtimeEnabled,
    installations: readArray(record, 'installations', 'installations').map(readInstallation),
    effectivePlugins,
  };
}

function readInstallation(value: unknown): PluginInstallationState {
  const record = requireRecord(value, 'Plugin installation');
  return {
    package: readPackage(field(record, 'package', 'package')),
    enabled: requireBoolean(record, 'enabled', 'enabled'),
    installationPolicy: readInstallationPolicy(record),
    ...optionalNumberProjection(record, 'updated_at_ms', 'updatedAtMs', 'updatedAtMs'),
  };
}

function readInstallationPolicy(record: Record<string, unknown>): PluginInstallationPolicyType {
  const value = field(record, 'installation_policy', 'installationPolicy');
  if (value === undefined || value === null || value === 0) {
    return PluginInstallationPolicy.USER_MANAGED;
  }
  if (
    value === PluginInstallationPolicy.USER_MANAGED ||
    value === PluginInstallationPolicy.DEFAULT_INSTALLED_UNREMOVABLE
  ) {
    return value;
  }
  throw invalidResponse('Plugin installation policy is invalid');
}

function readPackage(value: unknown): PluginPackageVersion {
  const record = requireRecord(value, 'Plugin package');
  const item = {
    name: requireString(record, 'name', 'name'),
    version: requireString(record, 'version', 'version'),
    archiveSha256: requireString(record, 'archive_sha256', 'archiveSha256'),
    contentDigest: requireString(record, 'content_digest', 'contentDigest'),
  };
  if (!ARCHIVE_SHA.test(item.archiveSha256) || !CONTENT_DIGEST.test(item.contentDigest)) {
    throw invalidResponse('Plugin package has an invalid digest');
  }
  return item;
}

function readCapabilities(value: unknown) {
  const record = requireRecord(value, 'Plugin capabilities');
  return {
    appCount: requireNumber(record, 'app_count', 'appCount'),
    mcpServerCount: requireNumber(record, 'mcp_server_count', 'mcpServerCount'),
    skillCount: requireNumber(record, 'skill_count', 'skillCount'),
    ...optionalNumberProjection(record, 'hook_count', 'hookCount', 'hookCount'),
    ...optionalNumberProjection(record, 'agent_count', 'agentCount', 'agentCount'),
  };
}

function readPluginApp(value: unknown): PluginAppInfo {
  const record = requireRecord(value, 'Plugin App');
  const connection = field(record, 'connection', 'connection');
  const actions = field(record, 'actions', 'actions');
  return {
    provider: requireString(record, 'provider', 'provider'),
    ...optionalStringProjection(record, 'display_name', 'displayName', 'displayName'),
    ...optionalStringProjection(record, 'logo_url', 'logoUrl', 'logoUrl'),
    ...optionalStringProjection(record, 'dark_logo_url', 'darkLogoUrl', 'darkLogoUrl'),
    ...optionalStringProjection(record, 'status', 'status', 'status'),
    ...(isRecord(connection) ? { connection: connection as PluginAppInfo['connection'] } : {}),
    ...(isRecord(actions) ? { actions: actions as PluginAppInfo['actions'] } : {}),
  };
}

function readSkillHubItem(value: unknown): SkillHubItem {
  const record = requireRecord(value, 'Skill Marketplace item');
  return {
    id: requireI64(record, 'id', 'id'),
    name: requireString(record, 'name', 'name'),
    ...optionalStringProjection(record, 'display_name', 'displayName', 'displayName'),
    ...optionalStringProjection(record, 'description', 'description', 'description'),
    ...optionalStringProjection(
      record,
      'display_description',
      'displayDescription',
      'displayDescription',
    ),
    ...optionalStringProjection(record, 'content', 'content', 'content'),
    ...optionalStringProjection(record, 'source_url', 'sourceUrl', 'sourceUrl'),
    ...optionalNumberProjection(record, 'source_type', 'sourceType', 'sourceType'),
    ...optionalCreatorInfoProjection(record),
    ...optionalI64Projection(record, 'use_count', 'useCount', 'useCount'),
    ...optionalBooleanProjection(record, 'added', 'added', 'added'),
    ...optionalI64Projection(record, 'created_at', 'createdAt', 'createdAt'),
    ...optionalI64Projection(record, 'updated_at', 'updatedAt', 'updatedAt'),
    ...optionalNumberProjection(record, 'category', 'category', 'category'),
  };
}

function optionalCreatorInfoProjection(
  record: Record<string, unknown>,
): Pick<SkillHubItem, 'creatorInfo'> {
  const value = field(record, 'creator_info', 'creatorInfo');
  if (value === undefined || value === null) return {};
  const creator = requireRecord(value, 'Skill Marketplace creator');
  const creatorInfo = {
    ...optionalStringProjection(creator, 'user_id', 'userId', 'userId'),
    ...optionalStringProjection(creator, 'user_name', 'userName', 'userName'),
    ...optionalStringProjection(creator, 'avatar_url', 'avatarUrl', 'avatarUrl'),
  };
  return Object.keys(creatorInfo).length > 0 ? { creatorInfo } : {};
}

function baseRespProjection(record: Record<string, unknown>) {
  const baseResp = field(record, 'base_resp', 'baseResp');
  return isRecord(baseResp) ? { baseResp } : {};
}

function optionalStringProjection(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  output: string,
): Record<string, string> {
  const value = field(record, snake, camel);
  return typeof value === 'string' ? { [output]: value } : {};
}

function optionalNumberProjection(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  output: string,
): Record<string, number> {
  const value = field(record, snake, camel);
  return typeof value === 'number' ? { [output]: value } : {};
}

function optionalI64Projection(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  output: string,
): Record<string, number> {
  const value = field(record, snake, camel);
  return typeof value === 'number' ? { [output]: value } : {};
}

function optionalBooleanProjection(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  output: string,
): Record<string, boolean> {
  const value = field(record, snake, camel);
  return typeof value === 'boolean' ? { [output]: value } : {};
}

function optionalArrayProjection<T>(
  record: Record<string, unknown>,
  keys: readonly [string, string],
  output: string,
  mapper: (value: unknown) => T,
): Record<string, T[]> {
  const value = field(record, keys[0], keys[1]);
  return Array.isArray(value) ? { [output]: value.map(mapper) } : {};
}

function field(record: Record<string, unknown>, snake: string, camel: string): unknown {
  return record[snake] ?? record[camel];
}

function readArray(record: Record<string, unknown>, snake: string, camel: string): unknown[] {
  const snakeValue = record[snake];
  const value = snakeValue === undefined ? record[camel] : snakeValue;
  if (value === null) return [];
  if (!Array.isArray(value)) throw invalidResponse(`${snake} is not an array`);
  return value;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw invalidResponse(`${label} is invalid`);
  return value;
}

function requireRecordField(
  record: Record<string, unknown>,
  snake: string,
  camel: string,
  label: string,
): Record<string, unknown> {
  return requireRecord(field(record, snake, camel), label);
}

function requireString(record: Record<string, unknown>, snake: string, camel: string): string {
  return requireStringValue(field(record, snake, camel));
}

function requireStringValue(value: unknown): string {
  if (typeof value !== 'string' || !value.trim())
    throw invalidResponse('required string is missing');
  return value;
}

function requireBoolean(record: Record<string, unknown>, snake: string, camel: string): boolean {
  const value = field(record, snake, camel);
  if (typeof value !== 'boolean') throw invalidResponse(`${snake} is not a boolean`);
  return value;
}

function requireNumber(record: Record<string, unknown>, snake: string, camel: string): number {
  const value = field(record, snake, camel);
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidResponse(`${snake} is not a number`);
  }
  return value;
}

function requireI64(record: Record<string, unknown>, snake: string, camel: string): number {
  const value = field(record, snake, camel);
  if (typeof value !== 'number') {
    throw invalidResponse(`${snake} is not an i64`);
  }
  return value;
}

function readInstalledSource(record: Record<string, unknown>) {
  const value = requireNumber(record, 'source', 'source');
  if (value === InstalledPluginSource.OFFICIAL || value === InstalledPluginSource.LOCAL)
    return value;
  throw invalidResponse('Plugin source is invalid');
}

function pathSegment(value: string, label: string): string {
  const normalized = value.trim();
  if (!normalized || normalized.includes('/') || normalized.includes('\\')) {
    throw new PluginSystemCloudTransportError('REQUEST_INVALID', `${label} is invalid`);
  }
  return encodeURIComponent(normalized);
}

function invalidResponse(detail: string): PluginSystemCloudTransportError {
  return new PluginSystemCloudTransportError('RESPONSE_INVALID', detail);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
