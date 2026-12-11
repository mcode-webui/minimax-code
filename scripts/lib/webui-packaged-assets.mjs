/**
 * The files a packaged WebUI has to carry beside its bundles.
 *
 * A bundled WebUI is ESM, so every file it loads at runtime by path is a
 * file in the package rather than code inside a bundle. All of them are
 * load-bearing:
 *
 * - run_code runs its program in a QuickJS Worker that the runtime starts
 *   from a path beside the bundled runtime (defaultPtcWorkerUrl ->
 *   "./quickjs-worker.js" next to import.meta.url), and that Worker loads
 *   "emscripten-module.wasm" from beside itself.
 * - The image processor (photon) reads "photon_rs_bg.wasm" from beside the
 *   bundle that carries it, through __dirname. Without it the image
 *   processor cannot load at all, and every image a person attaches is
 *   replaced by an "image processor unavailable" note instead of being
 *   resized and sent.
 * - The Browser program Worker ("browser-program-worker.js") is resolved by
 *   the same kind of beside-the-bundle path, and the CLI package ships it
 *   too. A package that does not is correct only for as long as nothing
 *   turns it on.
 *
 * A package that ships none of them installs and starts cleanly while the
 * features behind them fail, so the names live here and the packaging
 * script, the installed-package acceptance and the regression test all read
 * one list.
 */

/** The Worker source the packaging build emits as a separate entry. */
export const PTC_WORKER_ENTRY = "packages/harness/src/agent-host/runner/ptc/quickjs-worker.ts";

/** The files a packaged WebUI must contain, relative to the package root. */
export const PACKAGED_SERVER_ASSETS = [
  "server/quickjs-worker.js",
  "server/emscripten-module.wasm",
  "server/photon_rs_bg.wasm",
  "server/browser-program-worker.js",
];
