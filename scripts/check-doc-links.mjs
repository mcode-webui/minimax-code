// Documentation link gate.
//
// Every relative link in a Markdown file must resolve to a file in this
// repository, and a `#fragment` on it must name a heading in the file it
// resolves to. The fragment is compared against GitHub's heading anchors: the
// heading text is lowercased, punctuation is dropped, spaces become hyphens, a
// repeated heading gains `-1`, `-2` and so on, and the comparison ignores case.
// A fragment-only link (`#section`) is checked against the file that contains
// it, because that fragment also names a heading. A heading is the only anchor
// form this gate can see: no Markdown page here writes an `id="..."` anchor by
// hand, and one that did would be invisible to this check.
//
// Absolute URLs and site-root paths are not repository paths and are skipped; a
// fragment on a target that is not Markdown is left alone, since a heading
// anchor has no meaning in a `.ts` or `.json` file. The rules below are the
// whole skip list, so a reviewer can see what the gate does not cover.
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
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(target)) return "absolute URL or URI scheme";
  if (target.startsWith("//")) return "protocol-relative URL";
  if (target.startsWith("/")) return "site-root path, not a repository path";
  if (target.includes("{{")) return "unrendered template expression";
  return null;
}

// A heading anchor keeps letters, digits, combining marks, underscores and hyphens; every other
// punctuation character is dropped, and a space becomes a hyphen. That is GitHub's rule, including
// the double hyphen a removed dash leaves behind (" — " becomes "--").
const headingAnchorPunctuation = /[^\p{L}\p{N}\p{M}_\- ]/gu;

/** The text a heading contributes to its anchor, before punctuation is removed. */
function headingAnchorText(heading) {
  return heading
    .replace(/<[^>]*>/gu, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, "$1")
    .replace(/`([^`]*)`/gu, "$1")
    .trim();
}

const anchorCache = new Map();

/** Every heading anchor a file offers, with repeated headings numbered as GitHub numbers them. */
function anchorsFor(file) {
  const cached = anchorCache.get(file);
  if (cached) return cached;

  const anchors = new Set();
  const occurrences = new Map();
  let openFence = null;
  for (const rawLine of readFileSync(file, "utf8").split("\n")) {
    const fence = rawLine.match(fencePattern);
    if (fence) {
      if (openFence === null) openFence = fence[1];
      else if (rawLine.trim().startsWith(openFence)) openFence = null;
      continue;
    }
    if (openFence !== null) continue;

    const heading = rawLine.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/u);
    if (!heading) continue;
    const anchor = headingAnchorText(heading[1])
      .toLowerCase()
      .replace(headingAnchorPunctuation, "")
      .replace(/ /gu, "-");
    const repeat = occurrences.get(anchor) ?? 0;
    occurrences.set(anchor, repeat + 1);
    anchors.add(repeat === 0 ? anchor : `${anchor}-${repeat}`);
  }

  anchorCache.set(file, anchors);
  return anchors;
}

const files = listMarkdownFiles();
const failures = [];
let linksChecked = 0;
let linksSkipped = 0;
let fragmentsChecked = 0;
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

      const hashIndex = rawTarget.indexOf("#");
      const pathPart = (hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex)).split("?")[0];
      const fragmentPart = hashIndex === -1 ? "" : rawTarget.slice(hashIndex + 1);
      let decodedPath;
      let decodedFragment;
      try {
        decodedPath = decodeURIComponent(pathPart);
        decodedFragment = decodeURIComponent(fragmentPart);
      } catch {
        failures.push({
          file: relativeFile,
          line: index + 1,
          target: rawTarget,
          problem: "malformed percent-encoding",
        });
        continue;
      }

      // An empty path means the link points into the file that holds it.
      const targetFile = decodedPath ? path.resolve(path.dirname(file), decodedPath) : file;
      if (!existsSync(targetFile)) {
        failures.push({
          file: relativeFile,
          line: index + 1,
          target: rawTarget,
          problem: "target does not exist",
        });
        continue;
      }
      if (!decodedFragment || !targetFile.toLowerCase().endsWith(".md")) continue;

      fragmentsChecked += 1;
      if (!anchorsFor(targetFile).has(decodedFragment.toLowerCase())) {
        failures.push({
          file: relativeFile,
          line: index + 1,
          target: rawTarget,
          problem: "fragment names no heading in the target",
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
    "Fix the target, point the fragment at a heading the target has, or use an absolute URL when the link intentionally leaves this repository.",
  );
  process.exitCode = 1;
} else {
  console.log(
    `Documentation link check passed: ${linksChecked} relative link(s) in ${filesScanned} Markdown file(s); ${fragmentsChecked} fragment(s) matched a heading; ${linksSkipped} non-repository link(s) skipped.`,
  );
}
