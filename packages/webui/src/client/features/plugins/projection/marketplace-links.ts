// External destinations the plugin surface hands to the browser.
//
// Desktop's create menu opens the plugin submission guide on the regional code
// site (docs/code/agents/plugin-submission, cn vs international base). The
// WebUI opens the same page; it never submits anything itself.

const CN_BASE = "https://code.minimax.cn";
const INTL_BASE = "https://code.minimax.io";

export function webuiPluginPublishUrl(region: string | undefined): string {
  const base = region === "cn" ? CN_BASE : INTL_BASE;
  return `${base}/docs/code/agents/plugin-submission`;
}
