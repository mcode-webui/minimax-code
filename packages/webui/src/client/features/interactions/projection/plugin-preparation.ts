// Reading of a Plugin preparation card's readiness.
//
// Readiness is authored by the runtime (shared `PluginPreparationReadiness`);
// this projection owns only what the card says and whether "continue" is a
// truthful action before the card re-checks the live plugin detail.

import type { WebuiPluginPreparationReadiness } from "../../../../shared/contracts/interactions.js";

export type { WebuiPluginPreparationReadiness };

export function webuiPluginPreparationHint(
  readiness: WebuiPluginPreparationReadiness | undefined,
): string | undefined {
  switch (readiness) {
    case "needs-install":
      return "尚未安装";
    case "needs-enable":
      return "尚未启用";
    case "needs-app-connection":
      return "需要连接应用";
    default:
      return undefined;
  }
}

export function webuiPluginPreparationBlockedMessage(
  readiness: WebuiPluginPreparationReadiness,
): string | undefined {
  switch (readiness) {
    case "needs-install":
      return "请先在插件市场安装并启用该插件。";
    case "needs-enable":
      return "请先在插件市场启用该插件。";
    case "needs-app-connection":
      return "请先在插件详情里连接所需应用。";
    case "unknown":
      return "暂时无法确认插件状态，请稍后再试。";
    default:
      return undefined;
  }
}

/**
 * The card's primary button reflects what is actually missing. A connection
 * step only names itself when the host can start it; otherwise it stays an
 * honest navigation to the plugin marketplace where that connection is set up.
 */
export function webuiPluginPreparationActionLabel(
  readiness: WebuiPluginPreparationReadiness | undefined,
  options: { readonly canConnectApp?: boolean } = {},
): string {
  switch (readiness) {
    case "needs-install":
      return "安装";
    case "needs-enable":
      return "启用";
    case "needs-app-connection":
      return options.canConnectApp ? "连接应用" : "去插件市场连接";
    case "ready":
      return "已就绪，继续";
    default:
      return "检查状态";
  }
}
