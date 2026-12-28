import type { NativeDesignToolAdapter, NativeDesignExecution } from './design-host-contract.js';
export type { NativeDesignToolAdapter, NativeDesignExecution } from './design-host-contract.js';
import type { LanDesktopToolAdapter } from './lan-desktop-host-contract.js';
export type {
  LanDesktopAgentToolName,
  LanDesktopGuiToolName,
  LanDesktopToolAdapter,
  LanDesktopToolInvokeResult,
  LanDesktopToolSensitiveHit,
} from './lan-desktop-host-contract.js';
import type { PromptSuggestionRemotePolicy, RunawayGuardOverride } from '@mavis/config';
import type { ManagedAccountsPort } from '../service/model-system/managed-accounts-contract.js';
export type { BoundAuth, ManagedAccountStatus, ManagedAccountsErrorCode, ManagedAccountsPort, ManagedAccountsSnapshot, ManagedAccountSummary, ManagedSource, PrincipalBinding } from '../service/model-system/managed-accounts-contract.js';
export { MANAGED_ACCOUNTS_ERROR_CODES, ManagedAccountsPortError, SINGLE_ACCOUNT_AUTHORIZATION_REVISION, SINGLE_ACCOUNT_HOST_REF } from '../service/model-system/managed-accounts-contract.js';
import type {
  CreateLocalRuntimeHostOptions as V1CreateLocalRuntimeHostOptions,
  CreatedLocalRuntimeHost as V1CreatedLocalRuntimeHost,
  LocalRuntimeProductHostOptions as V1LocalRuntimeProductHostOptions,
} from '@mavis/local-runtime';
import type { LocalBrowserAdapter, LocalBrowserToolExposure } from '@mavis/agent-tools/desktop';
import type {
  MiniAppPresenter,
  LocalRuntimeApplication,
  LocalRuntimePendingPermission,
} from '../application/session/process-local-application-contract.js';

export type { LocalRuntimeAuthContext, LocalRuntimeConfig } from '@mavis/local-runtime';

/** Process-local DTO; runtime.ts checks compatibility with the DB-owned observation. */
type DatabaseMigrationObservation = {
  readonly startedAtEpochMs: number;
  readonly pendingMigrationCount: number;
} & (
  | { readonly phase: 'started' }
  | { readonly phase: 'completed' | 'failed'; readonly durationMs: number }
);

/** Process-local DTO for durable ToolResult compaction thresholds. */
interface ToolResultCompactionConfig {
  readonly enabled?: boolean;
  /** Per-result pre-History safety fuse. Independent from enabled. */
  readonly maxInlineBytes?: number;
  /** Raw MCP detail fuse applied after Plugin hooks and before History. */
  readonly mcpDetailsMaxInlineBytes?: number;
  readonly watermarkBytes?: number;
  readonly minSavingsBytes?: number;
  readonly minCandidateBytes?: number;
  readonly keepRecentRounds?: number;
}

/** `customPrompt` replaces the main-Agent identity prompt; `appendSystemPrompt` follows it. */
interface LocalRuntimeSystemPromptOverrides {
  readonly customPrompt?: string;
  readonly appendSystemPrompt?: string;
}

/** Product-facing options owned by the Runtime V2 process-local host. */
interface LocalRuntimeProductHostOptions extends V1LocalRuntimeProductHostOptions {
  readonly designTool?: NativeDesignToolAdapter;
  readonly lanDesktopTools?: LanDesktopToolAdapter;
  /** Best-effort DB upgrade observations; never awaited by startup. */
  onDatabaseMigration?: (event: DatabaseMigrationObservation) => undefined;
  configSource?: 'default' | 'explicit';
  miniAppSurface?: MiniAppPresenter;
  /** Raw product provider consumed directly by the V2 Browser Use owner. */
  browserAdapter?: LocalBrowserAdapter;
  browserToolExposure?: LocalBrowserToolExposure;
  /** Optional live config source; missing/invalid fields retain runtime defaults. */
  readonly getRunawayGuardConfig?: () => RunawayGuardOverride | undefined;
  /** Optional live remote rollout policy for the next-message suggestion. */
  readonly getPromptSuggestionPolicy?: () => PromptSuggestionRemotePolicy | undefined;
  /**
   * Whether this host renders the next-message suggestion in an interactive
   * composer. Command-line owners (`cli`, `tui`) default to `false`: headless
   * exec, ACP and provider commands share the `tui` owner but have no
   * composer, so a suggestion would cost a request nobody can see. The
   * interactive TUI opts in explicitly. Other owners keep the default `true`.
   */
  readonly promptSuggestionSurface?: boolean;
  readonly partialStreamRecoverySurface?: boolean;
  readonly bunnyBuildVariant?: { readonly internalBuild?: boolean; readonly insideBuild?: boolean };
  getToolResultCompactionConfig?: () => ToolResultCompactionConfig | undefined;
  promptConfigKey?: Uint8Array;
  /** Selects a complete package-local mode template and freezes prompt assets for this process. */
  promptMode?: 'tui' | 'coding' | 'work';
  /** Launch-scoped main-Agent prompt overrides; held in process memory and never persisted. */
  systemPromptOverrides?: LocalRuntimeSystemPromptOverrides;
  /**
   * Host-owned multi-account catalog and credential binding. Absent hosts are
   * single-account command-line hosts: follow-active keeps the global login,
   * and any pinned source is refused rather than silently mapped to it.
   */
  readonly managedAccounts?: ManagedAccountsPort;
}

/** Runtime V2 host options after process-local compatibility wiring. */
interface CreateLocalRuntimeHostOptions extends V1CreateLocalRuntimeHostOptions {
  /**
   * The WebUI-owned remote PTC default port. Injected only by the WebUI host and
   * only when its owner flag is on; every other host omits it, so their Session
   * policy is unchanged.
   */
  readonly webuiPtcDefaultPort?: import("../application/session/ptc-webui-default-policy.js").PtcWebuiDefaultPort;
  readonly designTool?: NativeDesignToolAdapter;
  readonly lanDesktopTools?: LanDesktopToolAdapter;
  /** Owned process-local user entrypoint; never read from config or an HTTP request. */
  readonly cliPtcEntrypoint?: "interactive" | "exec";
  /** Best-effort DB upgrade observations; never awaited by startup. */
  onDatabaseMigration?: (event: DatabaseMigrationObservation) => undefined;
  configSource?: 'default' | 'explicit';
  miniAppSurface?: MiniAppPresenter;
  browserAdapter?: LocalBrowserAdapter;
  browserToolExposure?: LocalBrowserToolExposure;
  /** Optional live config source; missing/invalid fields retain runtime defaults. */
  readonly getRunawayGuardConfig?: () => RunawayGuardOverride | undefined;
  /** Optional live remote rollout policy for the next-message suggestion. */
  readonly getPromptSuggestionPolicy?: () => PromptSuggestionRemotePolicy | undefined;
  /**
   * Whether this host renders the next-message suggestion in an interactive
   * composer. Command-line owners (`cli`, `tui`) default to `false`: headless
   * exec, ACP and provider commands share the `tui` owner but have no
   * composer, so a suggestion would cost a request nobody can see. The
   * interactive TUI opts in explicitly. Other owners keep the default `true`.
   */
  readonly promptSuggestionSurface?: boolean;
  /**
   * Lifts the beta billing gates (confirmed subscription, platform-billed
   * models only) so every model may produce a suggestion, billed to whichever
   * account or key runs the Turn. The user's `promptSuggestion.enabled` switch
   * still applies. Internal builds are always ungated.
   */
  readonly promptSuggestionUngated?: boolean;
  readonly bunnyBuildVariant?: { readonly internalBuild?: boolean; readonly insideBuild?: boolean };
  getToolResultCompactionConfig?: () => ToolResultCompactionConfig | undefined;
  promptConfigKey?: Uint8Array;
  /** Selects a complete package-local mode template and freezes prompt assets for this process. */
  promptMode?: 'tui' | 'coding' | 'work';
  /** Launch-scoped main-Agent prompt overrides; held in process memory and never persisted. */
  systemPromptOverrides?: LocalRuntimeSystemPromptOverrides;
  /**
   * Host-owned multi-account catalog and credential binding. Absent hosts are
   * single-account command-line hosts: follow-active keeps the global login,
   * and any pinned source is refused rather than silently mapped to it.
   */
  readonly managedAccounts?: ManagedAccountsPort;
}

/** Runtime V2 owner host with its process-local application facade. */
interface CreatedLocalRuntimeHost extends V1CreatedLocalRuntimeHost {
  readonly designExecution?: NativeDesignExecution;
  application?: LocalRuntimeApplication;
  cliService?: import('./cli-service.js').CliService;
}

export type {
  CreateLocalRuntimeHostOptions,
  CreatedLocalRuntimeHost,
  LocalRuntimeApplication,
  LocalRuntimePendingPermission,
  LocalRuntimeProductHostOptions,
  ToolResultCompactionConfig,
};
