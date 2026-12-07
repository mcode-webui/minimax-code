// Module-map consistency gate.
//
// A module map claims to describe a source tree. This gate holds that claim to
// the tree in both directions:
//
//   1. every literal path a map table names must exist under the scope root;
//   2. every directory under that root holding source files directly must be
//      named by the map, or be covered by an aggregate declared in
//      scripts/lib/module-map-scopes.mjs.
//
// A row whose path contains a wildcard or an angle-bracket placeholder describes a
// pattern rather than one path: it is not resolved, but the directory prefix
// before the placeholder still counts as named. A row naming a file names that
// file's directory too, which is why a table of one file per row still covers the
// directory those files live in.
//
// What the gate cannot see, and does not claim to: whether a row's prose is still
// true. It catches a moved directory, an added directory and a stale path - the
// three ways a directory map rots without anyone noticing.
//
// An aggregate declared in scripts/lib/module-map-scopes.mjs covers its whole
// subtree, so a directory added inside one is covered without a row and without a
// warning. The gate checks the two things it can: the aggregate still exists, and it
// still holds source files. A subtree that has emptied out is an exemption that has
// outlived what it exempted, and it fails rather than sitting there quietly.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  exemptDirectoryNames,
  moduleMaps,
  sourceExtensions,
} from "./lib/module-map-scopes.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const exemptNames = new Set(exemptDirectoryNames.map((entry) => entry.name));

/**
 * A map row: its first cell names the map's declared units, each in its own code
 * span. A row may name one path or several (`a.ts`, `b.ts`); every span in that
 * first cell is a declared path, so a combined row is checked as strictly as a
 * single-path row. A span that is a bare file name continues the directory of the
 * span before it, which is how a map writes `runtime/a.ts`, `b.ts` for two files
 * in one directory. Prose after the first cell is never parsed.
 */
const rowPattern = /^\|\s*([^|]*)\|/u;
const codeSpanPattern = /`([^`]+)`/gu;
const placeholderPattern = /[<*{[]/u;

function parseMap(doc) {
  const lines = readFileSync(path.join(root, doc), "utf8").split("\n");
  const rows = [];
  lines.forEach((line, index) => {
    const match = line.match(rowPattern);
    if (!match) return;
    let base = "";
    for (const span of match[1].matchAll(codeSpanPattern)) {
      const raw = span[1].trim();
      if (!raw) continue;
      const nested = raw.includes("/");
      const declared = !nested && base !== "" ? path.posix.join(base, raw) : raw;
      if (nested) base = path.posix.dirname(raw);
      rows.push({ path: declared, line: index + 1 });
    }
  });
  return rows;
}

/** The directory a row is about, ignoring a file basename and any placeholder. */
function directoryOf(declared) {
  const placeholder = declared.search(placeholderPattern);
  if (placeholder >= 0) return declared.slice(0, placeholder).replace(/\/+$/u, "");
  if (declared.endsWith("/")) return declared.replace(/\/+$/u, "");
  const directory = path.posix.dirname(declared);
  return directory === "." ? "" : directory;
}

function countSourceFiles(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return 0;
  }
  let count = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (sourceExtensions.some((suffix) => entry.name.endsWith(suffix))) count += 1;
  }
  return count;
}

/** Source files anywhere below a directory, which is the subtree an aggregate claims to cover. */
function countSourceFilesBelow(directory) {
  let count = countSourceFiles(directory);
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return count;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (exemptNames.has(entry.name) || entry.name.startsWith(".")) continue;
    count += countSourceFilesBelow(path.join(directory, entry.name));
  }
  return count;
}

const problems = [];
const summaries = [];

for (const scope of moduleMaps) {
  const absoluteRoot = path.join(root, scope.root);
  const result = { doc: scope.doc, rows: 0 };

  if (!existsSync(absoluteRoot) || !statSync(absoluteRoot).isDirectory()) {
    problems.push({
      doc: scope.doc,
      kind: "scope",
      line: null,
      detail: `scope root ${scope.root} does not exist`,
    });
    summaries.push(result);
    continue;
  }

  if (!existsSync(path.join(root, scope.doc))) {
    problems.push({
      doc: scope.doc,
      kind: "scope",
      line: null,
      detail: "module map file not found",
    });
    summaries.push(result);
    continue;
  }

  const rows = parseMap(scope.doc);
  result.rows = rows.length;
  if (rows.length === 0) {
    problems.push({
      doc: scope.doc,
      kind: "scope",
      line: null,
      detail: "no directory table found (expected table rows whose first cell is one code-span path)",
    });
    summaries.push(result);
    continue;
  }

  const named = new Set();
  for (const row of rows) {
    if (row.path.startsWith("/") || row.path.split("/").includes("..")) {
      problems.push({
        doc: scope.doc,
        kind: "forward",
        line: row.line,
        detail: `${row.path} is not a relative path`,
      });
      continue;
    }
    const directory = directoryOf(row.path);
    if (directory) named.add(directory);
    if (placeholderPattern.test(row.path)) continue;
    if (!existsSync(path.join(absoluteRoot, row.path.replace(/\/+$/u, "")))) {
      problems.push({
        doc: scope.doc,
        kind: "forward",
        line: row.line,
        detail: `${row.path} is named by the map but does not exist under ${scope.root}`,
      });
    }
  }

  for (const aggregate of scope.aggregates) {
    if (!existsSync(path.join(absoluteRoot, aggregate.path))) {
      problems.push({
        doc: scope.doc,
        kind: "aggregate",
        line: null,
        detail: `aggregate ${aggregate.path} does not exist under ${scope.root}`,
      });
      continue;
    }
    if (countSourceFilesBelow(path.join(absoluteRoot, aggregate.path)) === 0) {
      problems.push({
        doc: scope.doc,
        kind: "aggregate",
        line: null,
        detail: `aggregate ${aggregate.path} holds no source file, so it exempts nothing`,
      });
    }
  }
  const aggregatePaths = scope.aggregates.map((entry) => entry.path);
  const coveredByAggregate = (directory) =>
    aggregatePaths.some(
      (aggregate) => directory === aggregate || directory.startsWith(`${aggregate}/`),
    );

  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (exemptNames.has(entry.name) || entry.name.startsWith(".")) continue;
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(absoluteRoot, absolute).split(path.sep).join("/");
      const sourceFiles = countSourceFiles(absolute);
      if (sourceFiles > 0 && !named.has(relative) && !coveredByAggregate(relative)) {
        problems.push({
          doc: scope.doc,
          kind: "reverse",
          line: null,
          detail: `${relative}/ holds ${sourceFiles} source file(s) but no map row names it`,
        });
      }
      walk(absolute);
    }
  };
  walk(absoluteRoot);

  summaries.push(result);
}

if (problems.length > 0) {
  console.error("");
  console.error(`Module map check failed: ${problems.length} problem(s).`);
  console.error("");
  for (const problem of problems) {
    const location = problem.line === null ? "" : `:${problem.line}`;
    console.error(`${problem.doc}${location}  [${problem.kind}]`);
    console.error(`  ${problem.detail}`);
  }
  console.error("");
  console.error(
    "Add the row, correct the path, or declare a reviewed aggregate in scripts/lib/module-map-scopes.mjs.",
  );
  process.exitCode = 1;
} else {
  const rows = summaries.reduce((total, entry) => total + entry.rows, 0);
  console.log(
    `Module map check passed: ${rows} row(s) across ${summaries.length} map(s); every named path exists and every source directory is named or covered by a declared aggregate.`,
  );
}
