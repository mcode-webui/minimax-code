import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createServer as createTcpProbe } from "node:net";
import { fileURLToPath } from "node:url";

import { prepareFontEnvironment } from "./scripts/lib/webui-font-environment.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const serverId = process.env.WEBUI_BROWSER_SERVER_ID ?? randomUUID();
process.env.WEBUI_BROWSER_SERVER_ID = serverId;

// One isolated loopback port per run: the config is evaluated in the runner and
// in workers, so the first evaluation pins the port in the inherited environment
// and the harness server reads the same value. A caller may pin one explicitly.
async function allocateBrowserPort() {
  if (process.env.WEBUI_BROWSER_PORT) return Number(process.env.WEBUI_BROWSER_PORT);
  return await new Promise((resolve, reject) => {
    const probe = createTcpProbe();
    probe.unref();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : undefined;
      probe.close((error) => {
        if (error) reject(error);
        else if (port) resolve(port);
        else reject(new Error("Could not allocate a loopback port for the WebUI browser suite"));
      });
    });
  });
}
const browserPort = await allocateBrowserPort();
if (!Number.isInteger(browserPort) || browserPort <= 0 || browserPort > 65535) {
  throw new Error(`Invalid WebUI browser port: ${String(browserPort)}`);
}
process.env.WEBUI_BROWSER_PORT = String(browserPort);
const browserOrigin = `http://127.0.0.1:${browserPort}`;

// The visual baselines compare pixels, so the glyphs they draw have to be the
// same on every machine. The host's installed fonts are not: the CI image
// changes, the gate's browser dependency install pulls a different font
// package set over time, and the host's fontconfig decides between LCD
// subpixel fringes and grayscale antialiasing. The browser therefore runs
// under a fontconfig that exposes only the font files committed to
// `packages/webui/test/browser/fonts/`, so the rendering depends on this
// repository and on nothing else.
// Playwright clears outputDir before running. Runtime diagnostics and the
// fontconfig prepared while loading this config must live outside that tree.
const outputDirectory =
  process.env.WEBUI_PLAYWRIGHT_OUTPUT_DIR ?? "/tmp/minimax-webui-playwright-results";
const fontEnvironment = prepareFontEnvironment(root, {
  cacheDirectory: process.env.WEBUI_BROWSER_FONT_CACHE_DIR ?? "/tmp/minimax-webui-browser-font-cache",
});

// `reuseExistingServer` is opt-in. Playwright only probes the url for
// reachability, so reusing by default meant that *any* process answering on the
// harness port was silently adopted: the suite then ran against whatever artifact
// that process was serving, under a server id the in-test guard rejects only if
// the guard happens to run. Reusing is still useful for a deliberate local loop
// against one known-good server, so `WEBUI_BROWSER_REUSE=1` asks for it
// explicitly and anything else fails loudly on a busy port instead. CI never
// reuses: it is a fresh machine per run and has nothing to reuse.
const reuseExistingServer = !process.env.CI && process.env.WEBUI_BROWSER_REUSE === "1";
const headedBrowser = process.env.WEBUI_BROWSER_HEADED === "1";
const playwrightVersion = createRequire(import.meta.url)("@playwright/test/package.json").version;
// Backport Playwright #43605 for the pinned 1.63.0 browser. Chromium treats
// repeated disable-features switches as last-wins, so preserve the existing
// feature list and replace that exact switch instead of adding a second one.
const pinnedDisabledFeatures = "--disable-features=" + [
  "AvoidUnnecessaryBeforeUnloadCheckSync", "DestroyProfileOnBrowserClose",
  "DialMediaRouteProvider", "GlobalMediaControls", "HttpsUpgrades",
  "LensOverlay", "MediaRouter", "PaintHolding", "ThirdPartyStoragePartitioning",
  "BlockOriginHeaderModificationOnRedirect", "Translate", "AutoDeElevate",
  "OptimizationHints", "msForceBrowserSignIn", "msEdgeUpdateLaunchServicesPreferredVersion",
].join(",");
const windowsTcpWorkaround = process.platform === "win32" && playwrightVersion === "1.63.0"
  ? {
      ignoreDefaultArgs: [pinnedDisabledFeatures],
      args: [`${pinnedDisabledFeatures},TcpPortRandomizationWin`],
    }
  : {};

export default defineConfig({
  testDir: "./packages/webui/test/browser",
  outputDir: outputDirectory,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  metadata: { webuiBrowserServerId: serverId, webuiBrowserOrigin: browserOrigin },
  use: {
    baseURL: browserOrigin,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme: "light",
    reducedMotion: "reduce",
    browserName: "chromium",
    channel: headedBrowser ? "chromium" : undefined,
    headless: !headedBrowser,
    trace: "retain-on-failure",
    launchOptions: {
      ...windowsTcpWorkaround,
      env: { ...process.env, ...fontEnvironment.env },
    },
  },
  webServer: {
    command: "node packages/webui/test/browser/server.mjs",
    url: `${browserOrigin}/health`,
    reuseExistingServer,
    env: { ...process.env, WEBUI_BROWSER_SERVER_ID: serverId, WEBUI_BROWSER_PORT: String(browserPort) },
    timeout: 15_000,
  },
});
