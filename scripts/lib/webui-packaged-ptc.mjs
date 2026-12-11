/**
 * The PTC files a packaged WebUI has to carry.
 *
 * run_code runs its program in a QuickJS Worker that the runtime starts from
 * a path beside the bundled runtime (defaultPtcWorkerUrl ->
 * "./quickjs-worker.js" next to import.meta.url). That Worker loads
 * "emscripten-module.wasm" from beside itself. Both are therefore files in
 * the package, not code inside a bundle, and a package that ships neither
 * installs and starts cleanly while every run_code call fails.
 *
 * The names live here so the packaging script, the installed-package
 * acceptance and the regression test all read one list.
 */

/** The Worker source the packaging build emits as a separate entry. */
export const PTC_WORKER_ENTRY = "packages/harness/src/agent-host/runner/ptc/quickjs-worker.ts";

/** The files a packaged WebUI must contain, relative to the package root. */
export const PTC_PACKAGED_FILES = [
  "server/quickjs-worker.js",
  "server/emscripten-module.wasm",
];
