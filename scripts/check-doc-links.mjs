// Documentation link gate.
//
// Every relative link in a Markdown file must resolve to a file in this
// repository. Absolute URLs, in-page anchors and site-root paths are not
// repository paths and are skipped; the rules below are the whole skip list, so
// a reviewer can see what the gate does not cover.
//
// Bundled runtime resources under `packages/*/assets/` are product content, not
// contributor documentation. They ship as-is, some quote upstream skill packages
// with links that only resolve inside those packages, and they are not ours to
// rewrite. `third_party/` is vendored with its own licences and its own links.
// Both are out of scope here and are named explicitly.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  WEBUI_DIST_DIRECTORY,
  WEBUI_PACKAGE_DIST_DIRECTORY,
} from "./lib/webui-boundary-constants.mjs";

// A path argument points the gate at another tree. The release-tool test uses it to prove that a
// skipped directory is really skipped, without planting a broken link in this one.
const root = process.argv[2]
  ? path.resolve(process.argv[2])
  : fileURLToPath(new URL("../", import.meta.url));

/** Directory names that are never part of the documentation surface. */
const skippedDirectoryNames = new Set([
  ".git",
  // A worktree under .worktrees/ holds another branch's documentation. Checking it would make this
  // gate report on whatever else happens to be checked out beside this tree.
  ".worktrees",
  "node_modules",
  "dist",
  // Build outputs, by the names the shared boundary constants define. The packaged
  // artifact is written to `dist-webui-npm`, which a hand-written list here had
  // recorded as `dist-webui-package`; deriving both names keeps this gate scanning
  // the directories the build actually creates, on any machine that has built them.
  WEBUI_DIST_DIRECTORY,
  WEBUI_PACKAGE_DIST_DIRECTORY,
  ".pnpm-store",
  ".turbo",
  ".cache",
  ".codegraph",
  ".temp",
  ".idea",
  ".openidea",
]);

/** Repository-relative prefixes that are out of scope, each with its reason. */
const skippedPrefixes = [
  { prefix: "third_party/", reason: "vendored upstream packages with their own links" },
  { prefix: "packages/local-runtime/assets/", reason: "bundled runtime resources" },
  { prefix: "packages/local-runtime-v2/assets/", reason: "bundled runtime resources" },
  { prefix: "packages/tui/assets/", reason: "bundled runtime resources" },
  { prefix: "packages/webui/assets/", reason: "bundled runtime resources" },
];

const fencePattern = /^\s*(`{3}|~{3})/u;
const inlineCodePattern = /`[^`]*`/gu;
const linkPattern = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/gu;
const referenceDefinitionPattern = /^\s*\[[^\]]+\]:\s*(\S+)/u;

function listMarkdownFiles() {
  const files = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (skippedDirectoryNames.has(entry.name)) continue;
        walk(path.join(directory, entry.name));
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) {
        files.push(path.join(directory, entry.name));
      }
    }
  };
  walk(root);
  return files.sort();
}

function skippedPrefix(relativePath) {
  return skippedPrefixes.find(
    (entry) =>
      relativePath === entry.prefix.slice(0, -1) || relativePath.startsWith(entry.prefix),
  );
}

/** Why a target is not a repository path, or null when it must be checked. */
function skippedTargetReason(target) {
  if (target.startsWith("#")) return "in-page anchor";
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(target)) return "absolute URL or URI scheme";
  if (target.startsWith("//")) return "protocol-relative URL";
  if (target.startsWith("/")) return "site-root path, not a repository path";
  if (target.includes("{{")) return "unrendered template expression";
  return null;
}

const files = listMarkdownFiles();
const failures = [];
let linksChecked = 0;
let linksSkipped = 0;
let filesScanned = 0;

for (const file of files) {
  const relativeFile = path.relative(root, file).split(path.sep).join("/");
  if (skippedPrefix(relativeFile)) continue;
  filesScanned += 1;

  const lines = readFileSync(file, "utf8").split("\n");
  let openFence = null;

  lines.forEach((rawLine, index) => {
    const fence = rawLine.match(fencePattern);
    if (fence) {
      if (openFence === null) openFence = fence[1];
      else if (rawLine.trim().startsWith(openFence)) openFence = null;
      return;
    }
    if (openFence !== null) return;

    const line = rawLine.replace(inlineCodePattern, "");
    const targets = [];
    for (const match of line.matchAll(linkPattern)) targets.push(match[1]);
    const definition = line.match(referenceDefinitionPattern);
    if (definition) targets.push(definition[1]);

    for (const rawTarget of targets) {
      if (skippedTargetReason(rawTarget)) {
        linksSkipped += 1;
        continue;
      }
      linksChecked += 1;
      const withoutFragment = rawTarget.split("#")[0].split("?")[0];
      if (!withoutFragment) continue;
      let decoded;
      try {
        decoded = decodeURIComponent(withoutFragment);
      } catch {
        failures.push({
          file: relativeFile,
          line: index + 1,
          target: rawTarget,
          problem: "malformed percent-encoding",
        });
        continue;
      }
      if (!existsSync(path.resolve(path.dirname(file), decoded))) {
        failures.push({
          file: relativeFile,
          line: index + 1,
          target: rawTarget,
          problem: "target does not exist",
        });
      }
    }
  });
}

if (failures.length > 0) {
  const byFile = new Map();
  for (const failure of failures) {
    if (!byFile.has(failure.file)) byFile.set(failure.file, []);
    byFile.get(failure.file).push(failure);
  }
  console.error("");
  console.error(`Documentation link check failed: ${failures.length} broken link(s).`);
  console.error("");
  for (const [file, entries] of [...byFile.entries()].sort()) {
    console.error(file);
    for (const entry of entries)
      console.error(`  ${entry.line}: ${entry.target} - ${entry.problem}`);
    console.error("");
  }
  console.error(
    "Fix the target, or use an absolute URL when the link intentionally leaves this repository.",
  );
  process.exitCode = 1;
} else {
  console.log(
    `Documentation link check passed: ${linksChecked} relative link(s) in ${filesScanned} Markdown file(s); ${linksSkipped} non-repository link(s) skipped.`,
  );
}
