import type { ResolvedMcpServer } from '@mavis/mcp';
import type { PluginHookCommandHandler } from '@mavis/plugin-hooks';
import type { PluginPostInstallAction, PluginShowcaseConfig } from '@mavis/protocol/local';
import type {
  MiniAppAgentCapability,
  MiniAppDeviceAccessItem,
  MiniAppFileHandler,
  MiniAppHostAccessItem,
  MiniAppSurfaceWindow,
} from '@mavis/shared/miniapp-surface';

/**
 * Re-exported so this package's own modules read every manifest type from one
 * place: a reader that reached into the protocol package for the action would
 * import the same name twice under two homes.
 */
export type { PluginPostInstallAction };

export const MARKETPLACE_CATEGORY_NAMES = [
  'Office',
  'Studio',
  'Design & Sites',
  'Code',
  'Business',
  'Sales',
  'Productivity',
  'Science & Healthcare',
  'Education',
  'Other',
] as const;

export type MarketplaceCategoryName = (typeof MARKETPLACE_CATEGORY_NAMES)[number];
export type PluginPackageSource =
  | 'OFFICIAL'
  | 'LOCAL_MINIMAX'
  | 'LOCAL_AGENT_PLUGIN'
  | 'LOCAL_\u0043\u004c\u0041\u0055\u0044\u0045'
  | 'LOCAL_CODEX';
type PluginManifestKind =
  | 'MINIMAX'
  | 'AGENT_PLUGINS_V1'
  | '\u0043\u004c\u0041\u0055\u0044\u0045_CODE'
  | 'CODEX';

export interface PluginReaderDiagnostic {
  readonly code: string;
  readonly capability?: 'MCP' | 'SKILL' | 'APP' | 'HOOK' | 'AGENT' | 'EXTENSION';
  readonly name?: string;
  readonly fix?: string;
}

export interface PluginAppReference {
  readonly provider: string;
}

export interface PluginDeclaredTool {
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: Record<string, unknown>;
}

export interface PluginMcpOAuthDescriptor {
  readonly redirectFormat: 'localhost-callback' | 'codex';
  readonly clientId?: string;
  readonly scopes?: readonly string[];
  readonly callbackPort?: number;
  readonly authServerMetadataUrl?: string;
  readonly codexCallbackUrl?: string;
}

export interface PluginResolvedMcpServer extends ResolvedMcpServer {
  readonly oauth?: PluginMcpOAuthDescriptor;
}

export interface PluginMcpServer {
  readonly name: string;
  readonly description?: string;
  readonly resolvedServer: PluginResolvedMcpServer;
  readonly declaredTools: readonly PluginDeclaredTool[];
  readonly configJson: string;
}

export interface PluginSkill {
  readonly name: string;
  readonly description: string;
  readonly content: string;
  readonly skillFilePath: string;
  readonly skillRoot: string;
}

export type PluginAgentSourceFormat = 'MINIMAX' | '\u0043\u004c\u0041\u0055\u0044\u0045';

/**
 * Markdown subagent accepted from an official or LOCAL package. Selector fields keep the
 * Custom Agent encoding: `undefined` inherits, `[]` explicitly disables.
 */
export interface PluginAgent {
  /** Segments after the Plugin name, e.g. `reviewer` or `review:security`. */
  readonly name: string;
  /** Task target `<plugin>:<name>`. */
  readonly scopedName: string;
  readonly sourceFormat: PluginAgentSourceFormat;
  readonly description: string;
  readonly displayName?: string;
  /** Complete Markdown file, including frontmatter. */
  readonly content: string;
  /** Markdown body; Plugin path variables are substituted only when a Task captures it. */
  readonly systemPrompt: string;
  readonly agentFilePath: string;
  readonly model?: string;
  readonly effort?: string;
  readonly tools?: readonly string[];
  readonly disallowedTools?: readonly string[];
  readonly mcpServers?: readonly string[];
  readonly skills?: readonly string[];
  /** Same-Plugin Skills are addressed by their runtime name `<plugin>:<skill>`. */
  readonly extensionSkills?: readonly string[];
  readonly contextWindow?: number;
  readonly maxOutputTokens?: number;
}

export type PluginHostBindingSurface = 'interactive';

interface PluginHostCapabilityReference {
  readonly id: string;
  readonly version: number;
}

/**
 * Declarative request for a MiniMax Plugin to reuse a Host-owned capability.
 * The package supplies no executable implementation and receives no permission
 * by declaring this record; resolution remains a Host policy decision.
 */
export interface PluginHostBinding {
  readonly schemaVersion: 1;
  readonly bindingId: string;
  readonly logicalToolName: string;
  readonly hostCapability: PluginHostCapabilityReference;
  readonly requiredSkills: readonly string[];
  readonly allowedSurfaces: readonly PluginHostBindingSurface[];
  readonly sourcePath: string;
}

export interface MiniAppArtifacts {
  readonly client: readonly string[];
  readonly node: readonly string[];
}

export interface MiniAppProcessRuntime {
  readonly kind: 'process';
  readonly entry: string;
  readonly lifecycle: 'on-demand';
}

export interface MiniAppMcpEndpoint {
  readonly server: string;
  readonly path: string;
}

export interface MiniAppContribution {
  readonly manifestPath: string;
  readonly artifacts: MiniAppArtifacts;
  readonly runtime: MiniAppProcessRuntime;
  readonly surface: {
    readonly path: string;
    readonly window?: MiniAppSurfaceWindow;
  };
  readonly mcpEndpoints: readonly MiniAppMcpEndpoint[];
  readonly hostConnectorAccess?: { readonly providers: readonly string[] };
  readonly agentAccess?: readonly MiniAppAgentCapability[];
  /** Agent runs of this Mini App at once; absent means the Host default. */
  readonly agentConcurrency?: number;
  /** The Host release the package requires, as declared; absent means no requirement. */
  readonly engines?: { readonly mcode: string };
  /** Host-tool abilities the page may use; `call` is the only one defined today. */
  readonly toolAccess?: readonly 'call'[];
  /** Device permissions the page may hold, each a user switch. */
  readonly deviceAccess?: readonly MiniAppDeviceAccessItem[];
  /** Host observations the page may make; each declaration has its own user switch. */
  readonly hostAccess?: readonly MiniAppHostAccessItem[];
  /** File extensions this Mini App opens, and the page that handles each. */
  readonly fileHandlers?: readonly MiniAppFileHandler[];
}

type ScannedMiniAppContribution = MiniAppContribution & {
  readonly contentDigest: string;
  readonly clientDigest: string;
  readonly nodeDigest: string;
};

export interface ReadPluginPackage {
  readonly source: PluginPackageSource;
  readonly manifestKind: PluginManifestKind;
  readonly rootPath: string;
  readonly manifestPath: string;
  readonly name: string;
  readonly displayName?: string;
  readonly version?: string;
  readonly description?: string;
  readonly author?: string;
  readonly iconPath?: string;
  readonly darkIconPath?: string;
  readonly category: MarketplaceCategoryName;
  readonly exampleQueries: readonly string[];
  readonly apps: readonly PluginAppReference[];
  readonly mcpServers: readonly PluginMcpServer[];
  readonly skills: readonly PluginSkill[];
  readonly hostBindings?: readonly PluginHostBinding[];
  readonly hooks?: readonly PluginHookCommandHandler[];
  /** Hooks documents that declare an extension module (`modules` key), relative to the package. */
  readonly extensionModules?: readonly string[];
  /** MiniMax (official and local) and compatible-format packages carry subagents. */
  readonly agents?: readonly PluginAgent[];
  /** The action a local package asks the client to offer once it is installed. */
  readonly postInstall?: PluginPostInstallAction;
  readonly showcaseConfig?: PluginShowcaseConfig;
  readonly miniapp?: MiniAppContribution;
  readonly diagnostics: readonly PluginReaderDiagnostic[];
}

type ScannedPluginPackageBase = Omit<ReadPluginPackage, 'miniapp'>;

export type RuntimeEligibleScannedReadPluginPackage = ScannedPluginPackageBase & {
  readonly miniapp?: ScannedMiniAppContribution;
};

export type ScannedReadPluginPackage = RuntimeEligibleScannedReadPluginPackage;

export interface LocalPluginScanResult {
  readonly plugins: readonly ScannedLocalPluginPackage[];
  readonly diagnostics: readonly LocalPluginScanDiagnostic[];
}

export interface ScannedLocalPluginPackage {
  readonly plugin: ScannedReadPluginPackage;
  readonly contentDigest: string;
}

export interface LocalPluginScanDiagnostic {
  readonly code: string;
  readonly directoryName: string;
}
