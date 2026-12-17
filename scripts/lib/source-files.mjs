import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import {
  WEBUI_DIST_DIRECTORY,
  WEBUI_PACKAGE_DIST_DIRECTORY,
} from "./webui-boundary-constants.mjs";

// Export previews run outside Git, sometimes inside another checkout. Keep
// the existing build and tool exclusions there without consulting a parent index.
const archiveExclusions = new Set([
  "node_modules",
  "dist",
  WEBUI_DIST_DIRECTORY,
  WEBUI_PACKAGE_DIST_DIRECTORY,
  ".cache",
  ".pnpm-store",
  ".turbo",
  ".idea",
  ".DS_Store",
  ".codegraph",
  ".openidea",
  ".temp",
  ".venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  "dist-store-chrome",
  "dist-store-edge",
]);

function ignoredPaths(root) {
  if (!existsSync(path.join(root, ".git"))) return null;

  // Only repository .gitignore files define shared exclusions. --others
  // keeps tracked files in scope even when a later rule matches them.
  const output = execFileSync(
    "git",
    [
      "ls-files",
      "--others",
      "--ignored",
      "--directory",
      "--exclude-per-directory=.gitignore",
      "-z",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  return new Set(output.split("\0").map((file) => file.replace(/\/$/u, "")));
}

export function sourceFiles(root) {
  const ignored = ignoredPaths(root);

  function filesIn(directory, prefix = "") {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const name = entry.name;
      const relative = prefix ? `${prefix}/${name}` : name;
      // Nested worktrees and locally packed npm releases are never source.
      if (name === ".git" || name === ".worktrees" || name.endsWith(".tgz"))
        return [];
      if (ignored) {
        if (ignored.has(relative)) return [];
      } else if (
        archiveExclusions.has(name) ||
        name.endsWith(".tsbuildinfo") ||
        (name.startsWith("dist-") && name.endsWith(".zip")) ||
        relative === ".codex/config.toml"
      ) {
        return [];
      }
      if (entry.isSymbolicLink())
        throw new Error(`Source symlink requires explicit review: ${relative}`);
      return entry.isDirectory()
        ? filesIn(path.join(directory, name), relative)
        : [relative];
    });
  }

  return filesIn(root).sort();
}
