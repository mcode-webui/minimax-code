import type { PluginId } from '@mavis/shared';

import type { MARKETPLACE_CATEGORY_NAMES } from '../package/types.js';
import type { GitRemote } from '../source/git-remote.js';

export type MarketplaceCategoryName = (typeof MARKETPLACE_CATEGORY_NAMES)[number];

export interface CatalogEntrySourceRelative {
  readonly kind: 'relative';
  readonly path: string;
  /** Authors disagree on whether `pluginRoot` is already part of `path`. */
  readonly fallbackPath?: string;
}

export interface CatalogEntrySourceGit {
  readonly kind: 'git';
  readonly remote: GitRemote;
  readonly ref?: string;
  readonly sha?: string;
  readonly subPath?: string;
}

export interface CatalogEntrySourceUnsupported {
  readonly kind: 'unsupported';
  readonly type: string;
}

export type CatalogEntrySource =
  | CatalogEntrySourceRelative
  | CatalogEntrySourceGit
  | CatalogEntrySourceUnsupported;

export type CatalogEntryUnavailableReason = 'UNSUPPORTED_SOURCE' | 'NOT_AVAILABLE';

export interface CatalogEntry {
  readonly name: string;
  readonly source: CatalogEntrySource;
  readonly version?: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly author?: string;
  readonly homepage?: string;
  readonly category: MarketplaceCategoryName;
  readonly dependencies: readonly string[];
  readonly manifestFields: Readonly<Record<string, unknown>>;
  readonly strict: boolean;
  readonly unavailableReason?: CatalogEntryUnavailableReason;
}

export interface MarketplaceCatalog {
  readonly name: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly entries: readonly CatalogEntry[];
}

export type CatalogDiagnosticCode =
  | 'PLUGIN_ROOT_INVALID'
  | 'ENTRY_INVALID'
  | 'ENTRY_DUPLICATE'
  | 'ENTRY_SOURCE_INVALID';

export interface CatalogDiagnostic {
  readonly code: CatalogDiagnosticCode;
  readonly index?: number;
}

export interface MarketplaceCatalogRead {
  readonly catalog: MarketplaceCatalog;
  readonly diagnostics: readonly CatalogDiagnostic[];
}

/** A source as the user typed it, before it is stored. */
export interface MarketplaceSourceGit {
  readonly kind: 'git';
  readonly remote: GitRemote;
  readonly ref?: string;
  readonly sparsePaths?: readonly string[];
}

export interface MarketplaceSourceDirectory {
  readonly kind: 'directory';
  readonly path: string;
}

export type MarketplaceSource = MarketplaceSourceGit | MarketplaceSourceDirectory;

/** The stored form of a Git source: a URL rather than a parsed remote. */
export interface StoredMarketplaceSourceGit {
  readonly kind: 'git';
  readonly url: string;
  readonly ref?: string;
  readonly sparsePaths?: readonly string[];
}

export interface StoredMarketplaceSourceDirectory {
  readonly kind: 'directory';
  readonly path: string;
}

export type StoredMarketplaceSource = StoredMarketplaceSourceGit | StoredMarketplaceSourceDirectory;

export interface StoredMarketplace {
  readonly name: string;
  readonly source: StoredMarketplaceSource;
  readonly autoUpdate: boolean;
  readonly snapshot?: string;
  readonly lastSyncedAtMs?: number;
  readonly lastErrorCode?: string;
}

export interface AddedMarketplace {
  readonly record: StoredMarketplace;
  readonly alreadyAdded: boolean;
}

/** Public view of one added marketplace, before it becomes a wire DTO. */
export interface MarketplaceView {
  readonly name: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly lastErrorCode?: string;
  readonly source: StoredMarketplaceSource;
  readonly autoUpdate: boolean;
  readonly pluginCount: number;
  readonly installedPlugins: readonly PluginId[];
  readonly lastSyncedAtMs?: number;
}

export interface MarketplaceInstallRecord {
  readonly id: PluginId;
  readonly rootPath: string;
  readonly installedDigest: string;
  readonly version?: string;
  readonly remoteHead?: string;
}

export interface MarketplaceInstalledPlugin {
  readonly id: PluginId;
  readonly rootPath: string;
  readonly ownership: 'owned' | 'linked';
}

/** One catalog entry as the management surface lists it, before install. */
export interface MarketplaceEntryView {
  readonly id: PluginId;
  readonly name: string;
  readonly version?: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly category: MarketplaceCategoryName;
  readonly dependencies: readonly string[];
  readonly capabilities: {
    readonly appCount: number;
    readonly mcpServerCount: number;
    readonly skillCount: number;
    readonly hookCount: number;
    readonly agentCount: number;
  };
  readonly installExists: boolean;
  readonly enabled: boolean;
  readonly updateAvailable?: boolean;
  readonly unavailableReason?: string;
}

export interface MarketplaceEntryPage {
  readonly entries: readonly MarketplaceEntryView[];
  readonly hasMore: boolean;
  readonly nextCursor?: string;
  readonly total: number;
}

export interface MarketplaceInstallResult {
  readonly id: PluginId;
  readonly rootPath: string;
  readonly enabled: boolean;
  readonly contentDigest?: string;
}

export interface MarketplaceInstalledState {
  readonly updateAvailable: boolean;
  readonly hasLocalChanges?: boolean;
}
