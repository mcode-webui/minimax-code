// How a marketplace source answer reads in the management dialog.

export interface WebuiMarketplaceRemoveResult {
  readonly removed?: boolean;
  readonly uninstalledPlugins?: readonly string[];
  readonly failedPlugins?: readonly {
    readonly pluginId?: string;
    readonly errorCode?: string;
  }[];
}

/**
 * The failure text of a removal the runtime refused, or undefined when it
 * succeeded. The runtime may uninstall some entries and then stop, so the
 * message names both counts; retrying without knowing them would look like
 * nothing happened.
 */
export function describeMarketplaceRemoveFailure(
  result: WebuiMarketplaceRemoveResult | undefined,
): string | undefined {
  if (!result || result.removed !== false) return undefined;
  const failed = result.failedPlugins ?? [];
  const uninstalled = result.uninstalledPlugins ?? [];
  if (failed.length === 0) return "移除失败，市场源已保留。";
  const ids = failed.map((item) => item.pluginId ?? "未知插件").join("、");
  const prefix =
    uninstalled.length > 0
      ? `已卸载 ${String(uninstalled.length)} 个，另有 ${String(failed.length)} 个卸载失败`
      : `有 ${String(failed.length)} 个插件卸载失败`;
  return `${prefix}，市场源已保留：${ids}`;
}

/** A folder source ignores ref/sparse; the dialog hides and drops them. */
export function isDirectoryMarketplaceSource(source: string): boolean {
  return /^(?:~[/\\]|[/\\]|[A-Za-z]:[\\/])/u.test(source.trim()) || source.trim() === "~";
}

export interface WebuiMarketplaceEntry {
  readonly name: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly version?: string;
  readonly capabilities?: {
    readonly appCount?: number;
    readonly mcpServerCount?: number;
    readonly skillCount?: number;
    readonly hookCount?: number;
    readonly agentCount?: number;
  };
  readonly installExists?: boolean;
  readonly enabled?: boolean;
  readonly updateAvailable?: boolean;
  readonly unavailableReason?: string;
}

export function readWebuiMarketplaceEntries(
  result: unknown,
): readonly WebuiMarketplaceEntry[] {
  const list =
    result && typeof result === "object"
      ? (result as { plugins?: unknown }).plugins
      : undefined;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (item): item is WebuiMarketplaceEntry =>
      !!item &&
      typeof item === "object" &&
      typeof (item as { name?: unknown }).name === "string",
  );
}

export function describeMarketplaceEntryUnavailable(
  reason: string | undefined,
): string | undefined {
  if (!reason) return undefined;
  if (reason === "GIT_SOURCE_PENDING") {
    return "该源来自 Git，当前版本仅支持目录市场源安装";
  }
  if (reason === "SOURCE_MISSING") return "市场源中找不到该插件的目录";
  if (reason === "NOT_AVAILABLE") return "市场源声明该插件不可安装";
  if (reason === "UNSUPPORTED_SOURCE") return "市场源条目使用了不支持的来源";
  return "该条目当前不可安装";
}
