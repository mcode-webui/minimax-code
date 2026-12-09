import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { restoreAcceptanceRecords } from "./lib/acceptance-records.mjs";

// Single definition of the full verification pipeline, shared by local and
// release verification. The WebUI CI workflow also runs individual gates.
// Platform-conditional gates declare the platforms they support instead of being
// filtered by workflow `if:` expressions.
const root = fileURLToPath(new URL("../", import.meta.url));
const { values } = parseArgs({
  options: {
    profile: { type: "string", default: "full" },
    list: { type: "boolean", default: false },
    "keep-going": { type: "boolean", default: false },
  },
});
const profile = values.profile;
const cpuThreads = availableParallelism();
const parallelRuntime = profile === "full" && process.platform === "linux" && cpuThreads >= 16;
if (!["full", "platform", "windows", "docs", "archive", "package"].includes(profile))
  throw new Error(`Unknown verification profile: ${profile}`);
if (profile === "windows" && process.platform !== "win32")
  throw new Error("Windows verification profile requires a Windows host");
if (profile === 'package' && !['darwin', 'linux'].includes(process.platform))
  throw new Error('Package verification currently supports Linux and macOS only.');
// Listing must not leave a temporary export directory behind.
const temporary = values.list
  ? undefined
  : mkdtempSync(path.join(tmpdir(), "mcode-verify-"));
const preview = path.join(temporary ?? tmpdir(), "minimax-code-source.tar.gz");

const steps = [
  { name: "check:source", script: "check:source", docs: true, windows: true },
  { name: "check:tsconfig", script: "check:tsconfig", docs: true, windows: true },
  // The two documentation gates are filesystem-only and deterministic: no network, no build output,
  // no platform behaviour. `check:doc-links` proves every relative link in a Markdown file resolves and
  // that a `#fragment` on one names a heading in the file it points at;
  // `check:module-map` proves every path a module map names exists and, in the other direction, that
  // every source directory under the declared roots is named by the map that owns it. They run early
  // because a broken link or a map that no longer matches the tree is a cheap thing to learn first.
  { name: "check:doc-links", script: "check:doc-links", docs: true, windows: true },
  { name: "check:module-map", script: "check:module-map", docs: true, windows: true },
  // The TUI engine is a fork with a recorded baseline: BASELINE.json carries the
  // upstream and adapted hash of every imported file, LOCAL_CHANGES.json carries
  // the current hash of every file the fork has since changed. This gate re-reads
  // both against the working tree, so a silent edit to the engine -- the one part
  // of the terminal product whose provenance is a hashed snapshot -- is caught
  // here instead of in a future selective sync. It is offline and needs no build
  // output, so it runs with the other source-level checks rather than after build.
  { name: "check:tui-baseline", script: "check:tui-baseline", windows: true },
  {
    name: "export source preview",
    docs: true,
    windows: true,
    requiresGit: true,
    command: ["scripts/export-source-preview.mjs", "--out", preview],
  },
  { name: "test:release-tools", script: "test:release-tools", docs: true, windows: true },
  { name: "lint:tui", sourceOnly: true, script: "lint:tui", windows: true },
  // Compiler inputs are identical across the matrix. One Linux job runs this;
  // all platforms still build and validate native artifacts on their own platform.
  { name: "typecheck", sourceOnly: true, script: "typecheck", fullOnly: true },
  { name: "build", script: "build", windows: true },
  { name: "check:standalone", script: "check:standalone", windows: true, needs: ["build"] },
  { name: "typecheck:webui", sourceOnly: true, script: "typecheck:webui" },
  // There is deliberately no second WebUI typecheck program. There used to be
  // one — a `test-full` config that held the whole test tree and the client
  // sources under `strict` while the ordinary `typecheck:test` named four test
  // files — and having the complete one behind a separate name meant the gate an
  // author ran locally did not see most of the package. `tsconfig.test.json` now
  // carries the full program, so this one step checks every source and every
  // test file on every platform.
  //
  // Source-level direction check: it must surface before the build and the
  // metafile check, because `import type` edges never reach build output.
  { name: "check:webui-dependency", sourceOnly: true, script: "check:webui-dependency" },
  // Coverage of the presentation layer: the source-level check above proves
  // where a module may sit, this one proves that every client UI module has
  // been classified against the shared layer (ADR 0028).
  { name: "check:webui-presentation", sourceOnly: true, script: "check:webui-presentation" },
  { name: "check:webui-motion", sourceOnly: true, script: "check:webui-motion" },
  { name: "check:webui-overlays", sourceOnly: true, script: "check:webui-overlays" },
  { name: "check:webui-feedback", sourceOnly: true, script: "check:webui-feedback" },
  { name: "build:webui", script: "build:webui" },
  { name: "check:webui-boundary", script: "check:webui-boundary", needs: ["build:webui"] },
  { name: "test:webui-package", script: "test:webui-package", platforms: ["linux", "darwin"] },
  // Both the WebUI integration suites and browser gate use Chromium. Install
  // the browser before either suite; the individual test commands use the
  // installed binary without installing system packages or requesting sudo.
  // System dependencies are an explicit environment setup step. Visual
  // baselines use the committed fonts through webui-font-environment.mjs.
  { name: "install:webui-browsers", script: "install:webui-browsers" },
  { name: "test:webui", script: "test:webui", needs: ["build:webui", "install:webui-browsers"] },
  { name: "test:webui-browser", script: "test:webui-browser", platforms: ["linux"], needs: ["build:webui", "install:webui-browsers"] },
  { name: "test:artifact", script: "test:artifact", windows: true, needs: ["build"] },
  { name: "test:capabilities", script: "test:capabilities" },
  // The SDK is outside the CLI compiler graph; its type check is small enough to
  // run in every Linux/macOS profile.
  { name: "typecheck:code-sdk", script: "typecheck:code-sdk" },
  // The SDK cancels `mcode` with POSIX signals; Windows only supports a hard kill.
  { name: "test:code-sdk", script: "test:code-sdk", platforms: ["darwin", "linux"] },
  { name: "test:windows", script: "test:windows", platforms: ["win32"], windows: true },
  { name: "test:status-contract", script: "test:status-contract" },
  { name: "test:smoke", script: "test:smoke", needs: ["build"] },
  { name: "test:byok", script: "test:byok", needs: ["build"] },
  // The permission facade uses POSIX process and filesystem semantics.
  {
    name: "test:policy",
    script: "test:policy",
    platforms: ["darwin", "linux"],
  },
  // Seatbelt sandbox backend; only macOS provides the native helper.
  { name: "test:sandbox", script: "test:sandbox", platforms: ["darwin"] },
  {
    name: "test:release-package",
    command: ['scripts/verify-cli-release.mjs'],
    packageOnly: true,
    platforms: ['darwin', 'linux'],
  },
];

function skipReason(step) {
  if (profile === 'package' && !step.packageOnly) return 'validating an npm release archive';
  if (profile !== 'package' && step.packageOnly) return 'requires an npm release archive';
  if (profile === "windows" && !step.windows) return "not part of Windows contract";
  if (profile === "docs" && !step.docs) return "documentation-only change";
  if (profile === "archive" && step.requiresGit)
    return "validating an already exported archive";
  if (step.platforms && !step.platforms.includes(process.platform))
    return "not applicable on this platform";
  if (step.fullOnly && profile === "platform")
    return "covered by the full profile";
  return null;
}
const planned = steps.filter((step) => !skipReason(step));

if (values.list) {
  for (const step of planned) console.log(step.name);
  process.exit(0);
}

// `npm_execpath` may be a JavaScript entry point or a native package-manager
// binary depending on how pnpm was installed, so dispatch on what it actually is
// instead of assuming it can be passed to node.
function invocation(step) {
  if (!step.script) return [process.execPath, step.command, false];

  const args = ["run", step.script];
  // Playwright keeps tests within a file on one worker and shares the same
  // fixture server. Leave direct invocations and smaller hosts at one worker.
  if (step.name === "test:webui-browser" && cpuThreads >= 8)
    args.push(`--workers=${cpuThreads >= 16 ? 3 : 2}`);

  const execPath = process.env.npm_execpath;
  if (execPath && /\.[cm]?js$/u.test(execPath))
    return [process.execPath, [execPath, ...args], false];

  const command = execPath ?? "pnpm";
  const shell = process.platform === "win32";
  return [shell ? `"${command}"` : command, args, shell];
}

async function run(step, logPath) {
  const [command, args, shell] = invocation(step);
  const options = { stdio: "inherit", cwd: root, shell };
  if (step.name === "test:webui-browser") {
    // Seed the identity before Playwright loads its config, so replacement
    // workers keep checking against the same fixture server after a failure.
    options.env = {
      ...process.env,
      WEBUI_BROWSER_SERVER_ID: process.env.WEBUI_BROWSER_SERVER_ID ?? randomUUID(),
    };
  }
  if (!logPath) return spawnSync(command, args, options);

  const fd = openSync(logPath, "w");
  try {
    return await new Promise((resolve) => {
      const child = spawn(command, args, { ...options, stdio: ["ignore", fd, fd] });
      child.once("error", (error) => resolve({ error, status: null, signal: null }));
      child.once("close", (status, signal) => resolve({ status, signal }));
    });
  } finally {
    closeSync(fd);
  }
}

const started = performance.now();
const revision = spawnSync("git", ["rev-parse", "HEAD"], {
  cwd: root,
  encoding: "utf8",
});
const report = {
  schemaVersion: 1,
  // The candidate workflow authenticates its receipt before running this
  // profile in a source-only directory that deliberately contains no .git.
  revision:
    revision.status === 0
      ? revision.stdout.trim()
      : profile === "archive" &&
          /^[a-f0-9]{40}$/u.test(process.env.MCODE_VERIFY_REVISION ?? "")
        ? process.env.MCODE_VERIFY_REVISION
        : null,
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  profile,
  startedAt: new Date().toISOString(),
  durationMs: 0,
  status: "RUNNING",
  gates: steps.map((step) => ({
    name: step.name,
    status: skipReason(step) ? "SKIP" : "NOT_RUN",
    reason: skipReason(step),
    durationMs: null,
  })),
};
const reportDir = process.env.MCODE_VERIFY_REPORT_DIR;
function saveReport() {
  report.durationMs = Math.round(performance.now() - started);
  if (!reportDir) return;
  mkdirSync(reportDir, { recursive: true });
  const target = path.join(reportDir, "verification.json");
  // Keep the last complete JSON readable even if the runner is interrupted.
  writeFileSync(`${target}.tmp`, `${JSON.stringify(report, null, 2)}\n`);
  renameSync(`${target}.tmp`, target);
}
function summary() {
  return [
    `## Verification: ${report.status}`,
    "",
    `${report.platform}/${report.arch}, Node ${report.node}, profile ${profile}`,
    `Revision: ${report.revision ?? "unavailable"}`,
    `Elapsed: ${(report.durationMs / 1000).toFixed(1)}s`,
    "",
    "| Gate | Result | Seconds | Detail |",
    "| --- | --- | ---: | --- |",
    ...report.gates.map((gate) => {
      const detail =
        gate.reason ??
        (gate.errorCode
          ? `spawn error ${gate.errorCode}`
          : gate.signal
            ? `signal ${gate.signal}`
            : gate.exitCode != null
              ? `exit ${gate.exitCode}`
              : "");
      return `| ${gate.name} | ${gate.status} | ${gate.durationMs == null ? "—" : (gate.durationMs / 1000).toFixed(1)} | ${detail} |`;
    }),
    "",
    "Reports contain gate metadata only. Failure output remains in the corresponding job log.",
    "",
  ].join("\n");
}

const failed = [];
const github = Boolean(process.env.GITHUB_ACTIONS);

async function execute(step, parallel = false) {
  const gate = report.gates.find((entry) => entry.name === step.name);
  const blockedBy = step.needs?.find(
    (name) => report.gates.find((entry) => entry.name === name)?.status !== "PASS",
  );
  if (blockedBy) {
    gate.reason = `prerequisite did not pass: ${blockedBy}`;
    console.log(`${step.name}: NOT_RUN (${gate.reason})`);
    saveReport();
    return;
  }
  gate.status = "RUNNING";
  saveReport();
  if (parallel) console.log(`${step.name}: RUNNING`);
  const gateStarted = performance.now();
  const logPath = parallel ? path.join(temporary, `gate-${report.gates.indexOf(gate)}.log`) : null;
  if (!parallel) console.log(github ? `::group::${step.name}` : `\n=== ${step.name} ===`);
  let result;
  try {
    result = await run(step, logPath);
  } catch (error) {
    result = { error, status: null, signal: null };
  }
  gate.durationMs = Math.round(performance.now() - gateStarted);
  gate.exitCode = result.status;
  gate.signal = result.signal;
  gate.errorCode = result.error ? (result.error.code ?? "SPAWN_ERROR") : null;
  gate.status = result.status === 0 && !result.error ? "PASS" : "FAIL";
  if (parallel) {
    console.log(github ? `::group::${step.name}` : `\n=== ${step.name} ===`);
    if (!result.error) process.stdout.write(readFileSync(logPath));
  }
  if (github) console.log("::endgroup::");
  console.log(`${step.name}: ${gate.status} (${(gate.durationMs / 1000).toFixed(1)}s)`);
  if (gate.status === "FAIL") failed.push(step.name);
  saveReport();
}

try {
  saveReport();
  // Keep source preflight and artifact preparation ahead of runtime suites.
  // The compiler memory footprint limits the source-check concurrency.
  const jobs = process.platform === "win32" ? 1 : Math.min(3, Math.max(1, Math.floor(cpuThreads / 2)));
  const sourceChecks = planned.filter((step) => step.sourceOnly);
  for (const step of planned) {
    if (failed.length && !values["keep-going"]) break;
    if (jobs > 1 && step.sourceOnly) {
      if (step !== sourceChecks[0]) continue;
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(jobs, sourceChecks.length) }, async () => {
        while (next < sourceChecks.length && (!failed.length || values["keep-going"])) {
          await execute(sourceChecks[next++], true);
        }
      }));
    } else if (parallelRuntime && step.name === "test:webui") {
      // WebUI Vitest keeps its single worker and uses per-test runtime data
      // and loopback ports. Playwright owns the fixture server on port 4179
      // and the built client and CLI bundles are read-only to both lanes.
      const browserAndCli = planned.slice(planned.indexOf(step) + 1);
      await Promise.all([
        execute(step, true),
        (async () => {
          for (const testStep of browserAndCli) {
            if (failed.length && !values["keep-going"]) break;
            await execute(testStep, true);
          }
        })(),
      ]);
      break;
    } else {
      await execute(step);
    }
  }
  report.status = failed.length ? "FAIL" : "PASS";
} finally {
  // The browser acceptance records are tracked files that a test run rewrites,
  // and the release packaging runs in a separate process after this one and
  // refuses to run with a dirty tree. Put them back before the run is over, so
  // a verification run leaves the checkout the way it found it. A failure to
  // restore is reported rather than thrown: the gate that failed is the
  // interesting one, and the packaging step says so plainly if the tree is
  // still dirty.
  try {
    const restored = restoreAcceptanceRecords(root);
    if (restored.length > 0)
      console.log(`acceptance records restored: ${restored.length} file(s)`);
  } catch (error) {
    console.error(
      `could not restore the acceptance records: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  rmSync(temporary, { recursive: true, force: true });
  for (const gate of report.gates)
    if (gate.status === "NOT_RUN" && !gate.reason)
      gate.reason = "verification stopped before this gate";
  saveReport();
  const markdown = summary();
  if (reportDir)
    writeFileSync(path.join(reportDir, "verification.md"), markdown);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
}
if (failed.length) {
  console.error(`\nVerification failed at: ${failed.join(", ")}`);
  process.exitCode = 1;
} else {
  const skipped = steps
    .filter((step) => !planned.includes(step))
    .map((step) => `${step.name} (${skipReason(step)})`);
  console.log(
    `\nVerification passed: ${planned.length} gates on ${process.platform}.` +
      (skipped.length ? ` Skipped: ${skipped.join(", ")}.` : ""),
  );
}
