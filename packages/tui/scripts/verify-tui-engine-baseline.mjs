#!/usr/bin/env node
// Validates that the MCode TUI engine is exactly what BASELINE.json and
// LOCAL_CHANGES.json say it is.
//
// The two files beside the engine source carry three kinds of claim, and this
// script checks each of them against the bytes on disk:
//
//   * BASELINE.json lists every upstream-derived file with the hash it had
//     upstream (upstreamSha256) and the hash it had after the NodeNext import
//     rewrite (adaptedSha256). It also declares how many files it covers.
//   * LOCAL_CHANGES.json records, for the files the fork has since changed, the
//     hash the working tree is expected to have (currentSha256).
//   * The two lists must describe the same tree: the adapted tree digest in the
//     baseline must match the one the ledger reuses as its root, and no .ts file
//     may sit in the engine directory without one of the two files naming it.
//
// A file has an expected hash from the ledger when it has a ledger entry and
// from the baseline otherwise. That rule matters: on a clean checkout 24 of the
// 39 baseline files differ from adaptedSha256 precisely because LOCAL_CHANGES.md
// records them as local deltas.
//
// Usage:
//   node packages/tui/scripts/verify-tui-engine-baseline.mjs
//       Offline self-check. Needs nothing but this repository.
//   node packages/tui/scripts/verify-tui-engine-baseline.mjs \
//       --upstream-root /path/to/pi/packages/tui/src
//       Also compares every file against the upstream hash in BASELINE.json.
//       The path must be a checkout of earendil-works/pi at the commit the
//       baseline names; a different revision fails by design, not by accident.
//
// Exit status is 0 when every claim holds and 1 when any of them does not.
// Diagnostics go to stdout as "FAIL <check>: <detail>" lines so a CI log shows
// the drift without anyone re-running the script.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const engineDir = fileURLToPath(new URL("../src/tui/engine/", import.meta.url));

const { values } = parseArgs({
  options: {
    "upstream-root": { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (values.help) {
  console.log(
    "Usage: verify-tui-engine-baseline.mjs [--upstream-root <pi packages/tui/src>]",
  );
  process.exit(0);
}

const failures = [];
const fail = (check, detail) => failures.push(`FAIL ${check}: ${detail}`);

function readJson(file) {
  const absolute = path.join(engineDir, file);
  if (!existsSync(absolute)) {
    fail("missing-file", `${file} is not present in ${engineDir}`);
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(absolute, "utf8"));
  } catch (error) {
    fail("unreadable-json", `${file}: ${error.message}`);
    return undefined;
  }
}

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

// Every .ts file under the engine directory, as engine-relative POSIX paths.
function engineTypeScriptFiles(directory = engineDir, prefix = "") {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...engineTypeScriptFiles(path.join(directory, entry.name), relative));
    else if (entry.isFile() && entry.name.endsWith(".ts")) found.push(relative);
  }
  return found;
}

const baseline = readJson("BASELINE.json");
const ledger = readJson("LOCAL_CHANGES.json");

if (baseline && ledger) {
  const files = Array.isArray(baseline.files) ? baseline.files : [];
  const localSourceFiles = Array.isArray(baseline.localSourceFiles) ? baseline.localSourceFiles : [];
  const ledgerFiles = Array.isArray(ledger.files) ? ledger.files : [];

  // The baseline describes one tree; a count or digest that disagrees with the
  // list it summarises means the summary was edited without the list.
  if (baseline.sourceFileCount !== files.length)
    fail(
      "source-file-count",
      `BASELINE.json declares sourceFileCount ${baseline.sourceFileCount} but lists ${files.length} file(s)`,
    );

  if (ledger.baselineAdaptedTreeDigest !== baseline.adaptedTreeDigest)
    fail(
      "adapted-tree-digest",
      `LOCAL_CHANGES.json reuses ${ledger.baselineAdaptedTreeDigest} but BASELINE.json declares ${baseline.adaptedTreeDigest}`,
    );

  const ledgerByPath = new Map(ledgerFiles.map((entry) => [entry.path, entry]));
  const baselinePaths = new Set(files.map((entry) => entry.path));
  const recorded = new Set([...baselinePaths, ...localSourceFiles]);

  // A ledger entry that names neither a baseline file nor a declared local
  // source file is unreachable documentation: nothing verifies it.
  for (const entry of ledgerFiles) {
    if (!recorded.has(entry.path))
      fail(
        "ledger-orphan",
        `LOCAL_CHANGES.json records ${entry.path}, which is neither in BASELINE.json files nor in localSourceFiles`,
      );
    if (!existsSync(path.join(engineDir, entry.path)))
      fail("missing-file", `LOCAL_CHANGES.json records ${entry.path}, which does not exist`);
  }

  let adaptedCount = 0;
  let recordedAsLocalCount = 0;
  for (const entry of files) {
    const absolute = path.join(engineDir, entry.path);
    if (!existsSync(absolute)) {
      fail("missing-file", `${entry.path} is listed in BASELINE.json but does not exist`);
      continue;
    }
    // The ledger wins when it has an entry: it names the hash of the current
    // working tree, which is the adapted hash only for files the fork left alone.
    const ledgerEntry = ledgerByPath.get(entry.path);
    const expected = ledgerEntry?.currentSha256 ?? entry.adaptedSha256;
    if (ledgerEntry) recordedAsLocalCount += 1;
    else adaptedCount += 1;
    const actual = sha256(absolute);
    if (actual !== expected)
      fail(
        "adapted-hash",
        `${entry.path} is ${actual} but ${ledgerEntry ? "LOCAL_CHANGES.json currentSha256" : "BASELINE.json adaptedSha256"} is ${expected}`,
      );
  }

  let localSourceCount = 0;
  for (const relative of localSourceFiles) {
    localSourceCount += 1;
    if (!existsSync(path.join(engineDir, relative)))
      fail("missing-file", `local source file ${relative} does not exist`);
  }

  // Nothing may live in the engine directory that the two files do not account
  // for: an unrecorded file is either a baseline update nobody finished or
  // source that drifted in without provenance.
  for (const relative of engineTypeScriptFiles()) {
    if (!recorded.has(relative))
      fail(
        "engine-closure",
        `${relative} is not recorded in BASELINE.json files or localSourceFiles`,
      );
  }

  if (values["upstream-root"]) {
    const upstreamRoot = path.resolve(values["upstream-root"]);
    if (!existsSync(upstreamRoot) || !statSync(upstreamRoot).isDirectory())
      fail("upstream-root", `${upstreamRoot} is not a directory`);
    else {
      let compared = 0;
      for (const entry of files) {
        const upstreamFile = path.join(upstreamRoot, entry.path);
        if (!existsSync(upstreamFile)) {
          fail(
            "upstream-missing",
            `${entry.path} is listed in BASELINE.json but not present in ${upstreamRoot}`,
          );
          continue;
        }
        compared += 1;
        const actual = sha256(upstreamFile);
        if (actual !== entry.upstreamSha256)
          fail(
            "upstream-hash",
            `${entry.path} is ${actual} upstream but BASELINE.json records ${entry.upstreamSha256} (expected commit ${baseline.upstream?.head ?? "unknown"})`,
          );
      }
      console.log(
        `Compared ${compared} upstream file(s) against ${baseline.upstream?.repository ?? "the recorded upstream"} at ${baseline.upstream?.head ?? "an unrecorded commit"}.`,
      );
    }
  }

  if (failures.length === 0) {
    console.log(
      `TUI engine baseline verified: ${files.length} upstream-derived file(s) (${recordedAsLocalCount} with a recorded local delta, ${adaptedCount} at the adapted baseline), ${localSourceCount} local source file(s), ${ledgerFiles.length} ledger entr${ledgerFiles.length === 1 ? "y" : "ies"}; no drift.`,
    );
  }
}

if (failures.length > 0) {
  for (const line of failures) console.log(line);
  console.log(
    `\nTUI engine baseline check failed with ${failures.length} problem(s). If the engine was intentionally updated, refresh BASELINE.json and LOCAL_CHANGES.json in the same change; see packages/tui/src/tui/engine/UPSTREAM.md.`,
  );
  process.exit(1);
}
