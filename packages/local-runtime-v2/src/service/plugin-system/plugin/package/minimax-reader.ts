import path from 'node:path';
import type { PluginShowcaseConfig, PluginShowcaseReference } from '@mavis/protocol/local';

import { readAppReference } from '../../app/reader.js';
import { readOfficialMcpFile } from '../../mcp/config.js';
import { readPluginSkill } from '../../skill/reader.js';
import {
  canonicalizePluginRoot,
  readPluginJsonObject,
  resolvePluginFile,
  type CanonicalPluginRoot,
} from './filesystem.js';
import { readMiniMaxPluginAgents } from './agent/minimax.js';
import { readOptionalMiniAppContribution } from './miniapp/reader.js';
import { PluginPackageContractError } from './package-contract.js';
import { ignoredManifestFieldDiagnostics, PluginReaderError, readerFail } from './reader-errors.js';
import { readPluginHooks } from './hook/reader.js';
import {
  MARKETPLACE_CATEGORY_NAMES,
  type MarketplaceCategoryName,
  type PluginAppReference,
  type PluginHostBinding,
  type PluginHostBindingSurface,
  type PluginPackageSource,
  type PluginPostInstallAction,
  type PluginReaderDiagnostic,
  type ReadPluginPackage,
} from './types.js';

const MANIFEST_PATH = '.minimax-plugin/plugin.json';
const PLUGIN_NAME = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;
const SEMVER =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/u;
const ICON_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:png|jpe?g|webp)$/u;
const APP_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.app\.json$/u;
const MCP_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.mcp\.json$/u;
const SKILL_PATH = /^skills\/[A-Za-z0-9._-]+\/SKILL\.md$/u;
const AGENT_PATH = /^agents\/[a-z][a-z0-9_-]*\.md$/u;
const HOOK_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.json$/u;
const HOST_BINDING_PATH = /^bindings\/[A-Za-z0-9._-]+\.binding\.json$/u;
const HOST_BINDING_IDENTIFIER = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;
const HOST_BINDING_FIELDS = new Set([
  '$schema',
  'schemaVersion',
  'bindingId',
  'logicalToolName',
  'hostCapability',
  'requiredSkills',
  'allowedSurfaces',
]);
const HOST_CAPABILITY_FIELDS = new Set(['id', 'version']);
const SUPPORTED_HOST_BINDING_SURFACES = new Set<PluginHostBindingSurface>(['interactive']);
const MANIFEST_FIELDS = new Set([
  '$schema',
  'schemaVersion',
  'name',
  'displayName',
  'version',
  'description',
  'author',
  'icon',
  'darkIcon',
  'category',
  'exampleQueries',
  'apps',
  'mcpServers',
  'skills',
  'hooks',
  'hostBindings',
  'agents',
  // `postInstall` and `showcase` are read below. Appearance remains accepted
  // without projection because this integration does not implement it.
  'postInstall',
  'showcase',
  'appearance',
]);

const POST_INSTALL_FIELDS = {
  openUrl: new Set(['type', 'label', 'url', 'browser']),
  openSettings: new Set(['type', 'label', 'page']),
} as const;
const POST_INSTALL_LABEL_MAX = 40;
const POST_INSTALL_URL_MAX = 2048;
/** A named browser only opens that vendor's extension store. */
const POST_INSTALL_BROWSER_HOSTS = {
  chrome: 'chromewebstore.google.com',
  edge: 'microsoftedge.microsoft.com',
} as const;

export async function readMiniMaxPluginPackage(
  packageRoot: string,
  options: {
    source: Extract<PluginPackageSource, 'OFFICIAL' | 'LOCAL_MINIMAX'>;
    requireMiniApp?: boolean;
  },
): Promise<ReadPluginPackage> {
  const root = await canonicalizePluginRoot(packageRoot, { rejectSymlink: true });
  const { path: manifestPath, value } = await readPluginJsonObject(root, MANIFEST_PATH, {
    portable: true,
  });
  const { manifest, diagnostics: postInstallDiagnostics } = readManifest(
    value,
    options.source,
  );
  const iconPath = await resolvePluginFile(root, manifest.icon, { portable: true });
  const darkIconPath = manifest.darkIcon
    ? await resolvePluginFile(root, manifest.darkIcon, { portable: true })
    : undefined;
  const appResult = await readManifestApps(root, manifest.apps, options.source);
  const apps = appResult.apps;
  const mcpGroups = await Promise.all(
    manifest.mcpServers.map((relativePath) => readOfficialMcpFile(root, relativePath)),
  );
  const mcpServers = mcpGroups.flatMap((group) => group.servers);
  assertUniqueNames(mcpServers, 'MCP', (server) => server.name);
  const skills = await Promise.all(
    manifest.skills.map((relativePath) =>
      readPluginSkill(root, relativePath, {
        portable: true,
        expectedName: path.posix.basename(path.posix.dirname(relativePath)),
      }),
    ),
  );
  assertUniqueNames(skills, 'Skill', (skill) => skill.name);
  const hostBindings = await readPluginHostBindings(root, manifest.hostBindings);
  const skillNames = new Set(skills.map((skill) => skill.name));
  const invalidBinding = hostBindings.find((binding) =>
    binding.requiredSkills.some((skill) => !skillNames.has(skill)),
  );
  if (invalidBinding) {
    readerFail(
      'HOST_BINDING_SKILL_MISSING',
      `Host Binding ${invalidBinding.bindingId} references an undeclared Skill`,
    );
  }
  const hookResult = await readPluginHooks(root, {
    pluginName: manifest.name,
    declared: manifest.hooks,
    sourceFormat: 'MINIMAX',
  });
  const agentResult = await readMiniMaxPluginAgents(root, {
    pluginName: manifest.name,
    declared: manifest.agents,
    skills,
  });
  const miniapp = await readOptionalMiniAppContribution(
    root.path,
    mcpServers.map((server) => server.name),
  );
  assertRequiredMiniApp(miniapp, options.requireMiniApp);
  if (
    apps.length +
      mcpServers.length +
      skills.length +
      hostBindings.length +
      hookResult.hooks.length +
      hookResult.extensionModules.length +
      agentResult.agents.length ===
      0 &&
    !miniapp
  ) {
    failWithoutCapability(appResult.diagnostics);
  }

  const showcase = readSafeShowcase(value.showcase);
  return {
    source: options.source,
    manifestKind: 'MINIMAX',
    rootPath: root.path,
    manifestPath,
    name: manifest.name,
    ...(manifest.displayName ? { displayName: manifest.displayName } : {}),
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    iconPath,
    ...(darkIconPath ? { darkIconPath } : {}),
    category: manifest.category,
    exampleQueries: manifest.exampleQueries,
    apps,
    mcpServers,
    skills,
    hostBindings,
    hooks: hookResult.hooks,
    ...(hookResult.extensionModules.length > 0
      ? { extensionModules: hookResult.extensionModules }
      : {}),
    ...(agentResult.agents.length > 0 ? { agents: agentResult.agents } : {}),
    ...(manifest.postInstall ? { postInstall: manifest.postInstall } : {}),
    ...(showcase ? { showcaseConfig: showcase } : {}),
    ...(miniapp ? { miniapp } : {}),
    diagnostics: [
      ...appResult.diagnostics,
      ...hookResult.diagnostics,
      ...agentResult.diagnostics,
      ...postInstallDiagnostics,
      ...(value.showcase !== undefined && !showcase ? [{ code: 'SHOWCASE_INVALID_IGNORED', name: 'showcase' }] : []),
      ...ignoredManifestFieldDiagnostics(value, MANIFEST_FIELDS),
    ],
  };
}

/** A package's optional showcase is untrusted; never project unsafe URLs or unbounded fields. */
function readSafeShowcase(value: unknown): PluginShowcaseConfig | undefined {
  if (value === undefined) return undefined;
  try {
    const text = (v: unknown, max: number): string => {
      if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(v)) throw new Error('invalid showcase');
      return v;
    };
    const url = (v: unknown): string => {
      const raw = text(v, 2048);
      const parsed = new URL(raw);
      if (/[\u0000-\u0020\u007f]/u.test(raw) || parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('invalid showcase url');
      return raw;
    };
    const references = (v: unknown): PluginShowcaseReference[] => {
      if (!Array.isArray(v) || v.length > 20) throw new Error('invalid showcase references');
      return v.map((ref) => {
        if (!isRecord(ref)) throw new Error('invalid showcase reference');
        return { url: url(ref.url), ...(ref.fileName === undefined ? {} : { fileName: text(ref.fileName, 255) }), ...(ref.mimeType === undefined ? {} : { mimeType: text(ref.mimeType, 128) }), ...(ref.sizeBytes === undefined ? {} : Number.isSafeInteger(ref.sizeBytes) && (ref.sizeBytes as number) >= 0 ? { sizeBytes: ref.sizeBytes as number } : (() => { throw new Error('invalid size'); })()) };
      });
    };
    if (!isRecord(value) || !Array.isArray(value.items) || value.items.length > 50) throw new Error('invalid showcase');
    return { items: value.items.map((item) => {
      if (!isRecord(item)) throw new Error('invalid showcase item');
      const media = item.media;
      if (media !== undefined && !isRecord(media)) throw new Error('invalid showcase media');
      const m = media as Record<string, unknown> | undefined;
      let pages: string[] | undefined;
      if (m?.pageUrls !== undefined) {
        if (!Array.isArray(m.pageUrls) || m.pageUrls.length > 50) throw new Error('invalid showcase pages');
        pages = m.pageUrls.map(url);
      }
      return { id: text(item.id, 128), text: text(item.text, 1000), query: text(item.query, 10000),
        ...(m ? { media: { type: text(m.type, 32), url: url(m.url), ...(m.posterUrl === undefined ? {} : { posterUrl: url(m.posterUrl) }), ...(m.alt === undefined ? {} : { alt: text(m.alt, 500) }), ...(pages ? { pageUrls: pages } : {}), ...(m.fileUrl === undefined ? {} : { fileUrl: url(m.fileUrl) }), ...(m.fileName === undefined ? {} : { fileName: text(m.fileName, 255) }) } } : {}),
        ...(item.referenceImages === undefined ? {} : { referenceImages: references(item.referenceImages) }),
        ...(item.referenceFiles === undefined ? {} : { referenceFiles: references(item.referenceFiles) }) };
    }) };
  } catch { return undefined; }
}

/** An App-only package whose every reference was skipped reports why, not just emptiness. */
function failWithoutCapability(appDiagnostics: readonly PluginReaderDiagnostic[]): never {
  const skippedApp = appDiagnostics[0];
  if (!skippedApp) {
    readerFail('MANIFEST_SCHEMA_INVALID', 'MiniMax Plugin has no executable capability');
  }
  readerFail(
    skippedApp.code,
    `MiniMax Plugin has no executable capability after skipping App reference ${skippedApp.name}`,
  );
}

/**
 * Official packages are release-validated, so a broken App reference rejects the package. A local
 * package keeps its other capabilities and records each skipped reference, including a repeated
 * provider, as a diagnostic.
 */
async function readManifestApps(
  root: CanonicalPluginRoot,
  relativePaths: readonly string[],
  source: Extract<PluginPackageSource, 'OFFICIAL' | 'LOCAL_MINIMAX'>,
): Promise<{ apps: PluginAppReference[]; diagnostics: PluginReaderDiagnostic[] }> {
  if (source === 'OFFICIAL') {
    return {
      apps: await Promise.all(
        relativePaths.map((relativePath) => readAppReference(root, relativePath)),
      ),
      diagnostics: [],
    };
  }
  const apps: PluginAppReference[] = [];
  const diagnostics: PluginReaderDiagnostic[] = [];
  for (const relativePath of relativePaths) {
    let app: PluginAppReference;
    try {
      app = await readAppReference(root, relativePath);
    } catch (error) {
      // Portable-path violations come from the package contract layer, not the reader.
      if (!(error instanceof PluginReaderError || error instanceof PluginPackageContractError)) {
        throw error;
      }
      diagnostics.push({ code: error.code, capability: 'APP', name: relativePath });
      continue;
    }
    if (apps.some(({ provider }) => provider === app.provider)) {
      diagnostics.push({ code: 'APP_PROVIDER_DUPLICATE', capability: 'APP', name: app.provider });
      continue;
    }
    apps.push(app);
  }
  return { apps, diagnostics };
}

function assertRequiredMiniApp(
  miniapp: ReadPluginPackage['miniapp'],
  required: boolean | undefined,
): void {
  if (required && !miniapp) {
    readerFail('MINIAPP_MCODE_SCHEMA_INVALID', 'package.json#mcode must declare a MiniApp');
  }
}

async function readPluginHostBindings(
  root: CanonicalPluginRoot,
  relativePaths: readonly string[],
): Promise<PluginHostBinding[]> {
  if (relativePaths.length === 0) return [];
  const bindings = await Promise.all(
    relativePaths.map(async (relativePath) => {
      const { value } = await readPluginJsonObject(root, relativePath, { portable: true });
      return readHostBinding(value, relativePath);
    }),
  );
  assertUniqueHostBindingValues(
    bindings.map((binding) => binding.bindingId),
    'bindingId',
  );
  assertUniqueHostBindingValues(
    bindings.map((binding) => binding.logicalToolName),
    'logicalToolName',
  );
  return bindings;
}

function readHostBinding(
  value: Readonly<Record<string, unknown>>,
  sourcePath: string,
): PluginHostBinding {
  if (
    Object.keys(value).some((key) => !HOST_BINDING_FIELDS.has(key)) ||
    (value.$schema !== undefined && typeof value.$schema !== 'string') ||
    value.schemaVersion !== 1
  ) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', 'Host Binding must use strict schemaVersion 1');
  }
  const bindingId = readHostBindingIdentifier(value.bindingId, 'bindingId');
  const logicalToolName = readHostBindingIdentifier(value.logicalToolName, 'logicalToolName');
  const hostCapability = readHostCapability(value.hostCapability);
  const requiredSkills = readUniqueHostBindingIdentifiers(value.requiredSkills, 'requiredSkills');
  if (requiredSkills.length === 0) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', 'requiredSkills must not be empty');
  }
  const allowedSurfaces = readAllowedHostBindingSurfaces(value.allowedSurfaces);
  return {
    schemaVersion: 1,
    bindingId,
    logicalToolName,
    hostCapability,
    requiredSkills,
    allowedSurfaces,
    sourcePath,
  };
}

function readHostCapability(value: unknown): { readonly id: string; readonly version: number } {
  if (
    !isRecord(value) ||
    Object.keys(value).some((key) => !HOST_CAPABILITY_FIELDS.has(key)) ||
    !Number.isSafeInteger(value.version) ||
    (value.version as number) < 1
  ) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', 'hostCapability is invalid');
  }
  return {
    id: readHostBindingIdentifier(value.id, 'hostCapability.id'),
    version: value.version as number,
  };
}

function readAllowedHostBindingSurfaces(value: unknown): PluginHostBindingSurface[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some(
      (surface) =>
        typeof surface !== 'string' || !SUPPORTED_HOST_BINDING_SURFACES.has(surface as never),
    ) ||
    new Set(value).size !== value.length
  ) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', 'allowedSurfaces is invalid');
  }
  return value as PluginHostBindingSurface[];
}

function readUniqueHostBindingIdentifiers(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', `${label} must be a string array`);
  }
  const identifiers = (value as string[]).map((item) => readHostBindingIdentifier(item, label));
  if (new Set(identifiers).size !== identifiers.length) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', `${label} contains a duplicate`);
  }
  return identifiers;
}

function readHostBindingIdentifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length > 128 || !HOST_BINDING_IDENTIFIER.test(value)) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', `${label} is invalid`);
  }
  return value;
}

function assertUniqueHostBindingValues(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) {
    readerFail('HOST_BINDING_SCHEMA_INVALID', `Host Binding contains duplicate ${label}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

interface MiniMaxManifest {
  readonly name: string;
  readonly displayName?: string;
  readonly version: string;
  readonly description: string;
  readonly author: string;
  readonly icon: string;
  readonly darkIcon?: string;
  readonly category: MarketplaceCategoryName;
  readonly exampleQueries: string[];
  readonly apps: string[];
  readonly mcpServers: string[];
  readonly skills: string[];
  readonly hooks: string[];
  readonly hostBindings: string[];
  readonly agents: string[];
  readonly postInstall?: PluginPostInstallAction;
}

function readManifest(
  value: Record<string, unknown>,
  source: Extract<PluginPackageSource, 'OFFICIAL' | 'LOCAL_MINIMAX'>,
): { manifest: MiniMaxManifest; diagnostics: PluginReaderDiagnostic[] } {
  assertManifestEnvelope(value);
  const identity = readManifestIdentity(value);
  const icon = readManifestIcon(value.icon);
  const darkIcon =
    value.darkIcon === undefined ? undefined : readManifestIcon(value.darkIcon, 'darkIcon');
  const category = readManifestCategory(value.category);
  const exampleQueries = readExampleQueries(value.exampleQueries);
  const capabilities = readManifestCapabilities(value);
  const agents =
    value.agents === undefined ? [] : referenceArray(value.agents, 'agents', AGENT_PATH);
  const postInstall = readPostInstall(value.postInstall, source);
  return {
    manifest: {
      ...identity,
      icon,
      ...(darkIcon ? { darkIcon } : {}),
      category,
      exampleQueries,
      ...capabilities,
      agents,
      ...(postInstall.action ? { postInstall: postInstall.action } : {}),
    },
    diagnostics: postInstall.diagnostics,
  };
}

/**
 * `postInstall` puts a button beside the install action, so only an official
 * package may declare it: a local or imported package's declaration is dropped
 * and reported rather than projected into the catalogue. Within that boundary a
 * malformed declaration still never blocks installation — it is dropped and
 * reported too. Only `https` URLs are accepted, and a browser-named action is
 * limited to that vendor's extension store host. `openSettings` names one Host
 * settings page (`page: 'browser'`) and carries no URL.
 */
function readPostInstall(
  value: unknown,
  source: Extract<PluginPackageSource, 'OFFICIAL' | 'LOCAL_MINIMAX'>,
): {
  action?: PluginPostInstallAction;
  diagnostics: PluginReaderDiagnostic[];
} {
  if (value === undefined) return { diagnostics: [] };
  if (source !== 'OFFICIAL') {
    return { diagnostics: [{ code: 'POST_INSTALL_SOURCE_IGNORED', name: 'postInstall' }] };
  }
  const action = parsePostInstall(value);
  return action
    ? { action, diagnostics: [] }
    : { diagnostics: [{ code: 'POST_INSTALL_INVALID_IGNORED', name: 'postInstall' }] };
}

function parsePostInstall(value: unknown): PluginPostInstallAction | undefined {
  if (!isRecord(value)) return undefined;
  const { type } = value;
  if (type !== 'openUrl' && type !== 'openSettings') return undefined;
  const allowed: ReadonlySet<string> = POST_INSTALL_FIELDS[type];
  if (Object.keys(value).some((key) => !allowed.has(key))) return undefined;
  const label = postInstallLabel(value.label);
  if (!label) return undefined;
  if (type === 'openSettings') {
    return value.page === 'browser' ? { type, label, settingsPage: 'browser' } : undefined;
  }
  return parseOpenUrlPostInstall(value, label);
}

function parseOpenUrlPostInstall(
  value: Record<string, unknown>,
  label: string,
): PluginPostInstallAction | undefined {
  const url = postInstallUrl(value.url);
  if (!url) return undefined;
  if (value.browser === undefined) return { type: 'openUrl', label, url: url.href };
  const browser = postInstallBrowser(value.browser);
  if (!browser || url.hostname !== POST_INSTALL_BROWSER_HOSTS[browser]) return undefined;
  return { type: 'openUrl', label, url: url.href, browser };
}

function postInstallLabel(value: unknown): string | undefined {
  const label = typeof value === 'string' ? value.trim() : '';
  return label && label.length <= POST_INSTALL_LABEL_MAX ? label : undefined;
}

function postInstallUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > POST_INSTALL_URL_MAX) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  return url.protocol === 'https:' && !url.username && !url.password ? url : undefined;
}

function postInstallBrowser(value: unknown): keyof typeof POST_INSTALL_BROWSER_HOSTS | undefined {
  return value === 'chrome' || value === 'edge' ? value : undefined;
}

function assertManifestEnvelope(value: Record<string, unknown>): void {
  // Host capabilities are granted only through Host Bindings, never by a manifest claim.
  if (Object.hasOwn(value, 'hostCapabilities')) {
    readerFail('MANIFEST_SCHEMA_INVALID', 'MiniMax manifest cannot declare host capabilities');
  }
  if (
    (value.$schema !== undefined && typeof value.$schema !== 'string') ||
    value.schemaVersion !== 1
  ) {
    readerFail('MANIFEST_SCHEMA_INVALID', 'MiniMax manifest schemaVersion must be 1');
  }
}

function readManifestIdentity(
  value: Record<string, unknown>,
): Pick<MiniMaxManifest, 'name' | 'displayName' | 'version' | 'description' | 'author'> {
  const name = requiredString(value.name, 'name');
  if (name.length > 80 || !PLUGIN_NAME.test(name)) {
    readerFail('MANIFEST_SCHEMA_INVALID', 'MiniMax Plugin name is invalid');
  }
  const version = requiredString(value.version, 'version');
  if (version.length > 128 || !SEMVER.test(version)) {
    readerFail('MANIFEST_SCHEMA_INVALID', 'MiniMax Plugin version is not semver');
  }
  const displayName = optionalString(value.displayName, 'displayName');
  const description = requiredString(value.description, 'description');
  const author = requiredString(value.author, 'author');
  return {
    name,
    ...(displayName ? { displayName } : {}),
    version,
    description,
    author,
  };
}

function readManifestIcon(value: unknown, label = 'icon'): string {
  const icon = requiredString(value, label);
  if (icon.length > 512 || !ICON_PATH.test(icon)) {
    readerFail('MANIFEST_SCHEMA_INVALID', `MiniMax Plugin ${label} path is invalid`);
  }
  return icon;
}

function readManifestCategory(category: unknown): MarketplaceCategoryName {
  // Category id 8 / name "Tools" is retired. Keep old installed packages
  // readable without exposing the retired category to current projections.
  if (category === 'Tools') return 'Other';
  if (
    typeof category !== 'string' ||
    !MARKETPLACE_CATEGORY_NAMES.includes(category as MarketplaceCategoryName)
  ) {
    readerFail('MANIFEST_SCHEMA_INVALID', 'MiniMax Plugin category is invalid');
  }
  return category as MarketplaceCategoryName;
}

function readExampleQueries(value: unknown): string[] {
  const exampleQueries = stringArray(value, 'exampleQueries');
  if (exampleQueries.some((query) => !query.trim())) {
    readerFail('MANIFEST_SCHEMA_INVALID', 'MiniMax Plugin example query is blank');
  }
  return exampleQueries;
}

function readManifestCapabilities(
  value: Record<string, unknown>,
): Pick<MiniMaxManifest, 'apps' | 'mcpServers' | 'skills' | 'hooks' | 'hostBindings'> {
  const apps = referenceArray(value.apps, 'apps', APP_PATH);
  const mcpServers = referenceArray(value.mcpServers, 'mcpServers', MCP_PATH);
  const skills = referenceArray(value.skills, 'skills', SKILL_PATH);
  const hooks = value.hooks === undefined ? [] : referenceArray(value.hooks, 'hooks', HOOK_PATH);
  const hostBindings =
    value.hostBindings === undefined
      ? []
      : referenceArray(value.hostBindings, 'hostBindings', HOST_BINDING_PATH);
  return { apps, mcpServers, skills, hooks, hostBindings };
}

function referenceArray(value: unknown, label: string, pattern: RegExp): string[] {
  const items = uniqueStringArray(value, label);
  if (items.some((item) => item.length > 512 || !pattern.test(item))) {
    readerFail('MANIFEST_SCHEMA_INVALID', `${label} contains an invalid path`);
  }
  return items;
}

function stringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    readerFail('MANIFEST_SCHEMA_INVALID', `${label} must be a string array`);
  }
  return value as string[];
}

function uniqueStringArray(value: unknown, label: string): string[] {
  const items = stringArray(value, label);
  if (new Set(items).size !== items.length) {
    readerFail('MANIFEST_SCHEMA_INVALID', `${label} contains a duplicate`);
  }
  return items;
}

function requiredString(value: unknown, label: string): string {
  const parsed = optionalString(value, label);
  if (!parsed) readerFail('MANIFEST_SCHEMA_INVALID', `${label} is required`);
  return parsed;
}

function optionalString(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) {
    readerFail('MANIFEST_SCHEMA_INVALID', `${label} must be a non-empty string`);
  }
  return value.trim();
}

function assertUniqueNames<T>(
  values: readonly T[],
  label: string,
  nameOf: (value: T) => string,
): void {
  const names = values.map(nameOf);
  if (new Set(names).size !== names.length) {
    readerFail('MANIFEST_SCHEMA_INVALID', `MiniMax Plugin contains duplicate ${label} names`);
  }
}
