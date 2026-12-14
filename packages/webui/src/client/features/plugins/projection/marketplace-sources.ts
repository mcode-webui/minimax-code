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
