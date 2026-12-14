// The Mini App pages Desktop's create menu opens.
//
// Desktop resolves these against the region's agent site: the same origin the
// account signs in to, followed by the docs path. A cn build opens the cn site
// and an international build the .io site; there is no single global URL.

/** The region names the account scope uses; anything unknown is treated as cn. */
export type WebuiMiniAppLinkRegion = string | undefined;

function agentSite(region: WebuiMiniAppLinkRegion): string {
  return region === "en" ? "https://agent.minimax.io" : "https://agent.minimax.cn";
}

/**
 * Desktop's `plugin_marketplace.create_menu.publish_miniapp` target
 * (module 80231 `Hg`): the agent site's Mini App overview/submission page.
 */
export function webuiMiniAppPublishUrl(region: WebuiMiniAppLinkRegion): string {
  return `${agentSite(region)}/docs/code/agents/miniapp-overview`;
}
