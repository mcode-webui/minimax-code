import fs from "node:fs";
import path from "node:path";

import type { ToolPermissionChecker } from "../engine.js";
import type { ToolPermissionContext } from "../context.js";
import type { PermissionRule, ToolCheckResult } from "../types.js";
import {
  EXTENSION_DEV_ROOT_SEGMENTS,
  EXTENSION_DEV_SESSION_SEGMENT,
} from "./extension-dev-directory.js";

const EXTENSION_TOOL_NAME = "extension";
const PLUGIN_ID = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u;
const MAX_PLUGIN_ID_LENGTH = 80;

/**
 * `extension` tool permission checker, matching the Desktop contract:
 *
 * - `preview` loads package code into the session, so it always asks unless a
 *   rule already decides it.
 * - `test` runs package code in an isolated test worker; it asks only when
 *   `sourcePath` names a directory outside this session's dev directory. Code
 *   the Agent wrote into its dev directory is already covered by the write
 *   permission that produced it.
 * - `init`, `inspect` and `withdraw` run no package code and are allowed.
 *
 * The rule content is the action name (`preview`, `test`, `*`) or a whole-tool
 * matcher, matching how Desktop stores `.allow always` rules.
 */
export class ExtensionToolPermissionChecker implements ToolPermissionChecker {
  checkPermissions(
    _toolName: string,
    input: Record<string, unknown>,
    context: ToolPermissionContext,
  ): ToolCheckResult {
    const action = typeof input.action === "string" ? input.action : "";
    if (!asksForApproval(action, input, context)) {
      return {
        behavior: "allow",
        reason: {
          type: "safetyCheck",
          description: `extension ${action || "call"} needs no approval`,
        },
      };
    }
    const denyRule = findActionRule(context.rules, action, "deny");
    if (denyRule) {
      return { behavior: "deny", reason: { type: "rule", rule: denyRule } };
    }
    const askRule = findActionRule(context.rules, action, "ask");
    if (askRule) return ask(action, { type: "rule", rule: askRule });
    const allowRule = findActionRule(context.rules, action, "allow");
    if (allowRule) {
      return { behavior: "allow", reason: { type: "rule", rule: allowRule } };
    }
    return ask(action, {
      type: "safetyCheck",
      description:
        action === "preview"
          ? "extension preview loads Agent-written code into this session"
          : "extension test runs code from outside this session's dev directory",
    });
  }
}

function asksForApproval(
  action: string,
  input: Record<string, unknown>,
  context: ToolPermissionContext,
): boolean {
  if (action === "preview") return true;
  if (action !== "test" || input.sourcePath === undefined) return false;
  return !insideDevDirectory(input.sourcePath, input.pluginId, context);
}

/** `sourcePath` is the session's dev directory of the plugin or inside it, by real path. */
function insideDevDirectory(
  sourcePath: unknown,
  pluginId: unknown,
  context: Pick<ToolPermissionContext, "dataDir" | "sessionId">,
): boolean {
  const { dataDir, sessionId } = context;
  if (typeof sourcePath !== "string" || !path.isAbsolute(sourcePath)) return false;
  if (typeof pluginId !== "string" || pluginId.length > MAX_PLUGIN_ID_LENGTH) return false;
  if (!PLUGIN_ID.test(pluginId)) return false;
  if (!sessionId || !EXTENSION_DEV_SESSION_SEGMENT.test(sessionId) || !dataDir) return false;
  const devDirectory = realPath(
    path.join(dataDir, ...EXTENSION_DEV_ROOT_SEGMENTS, sessionId, pluginId),
  );
  const source = realPath(sourcePath);
  const relative = path.relative(devDirectory, source);
  if (relative === "") return true;
  return !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative);
}

/** Resolves the existing part of a path so a symlink cannot alias another directory in. */
function realPath(target: string): string {
  try {
    return fs.realpathSync.native(target);
  } catch {
    const parent = path.dirname(target);
    return parent === target ? target : path.join(realPath(parent), path.basename(target));
  }
}

function ask(action: string, reason: ToolCheckResult["reason"]): ToolCheckResult {
  return {
    behavior: "ask",
    reason,
    ruleContents: [action],
    ruleMatchers: [{ kind: "command", pattern: action }],
  };
}

function findActionRule(
  rules: readonly PermissionRule[],
  action: string,
  behavior: PermissionRule["ruleBehavior"],
): PermissionRule | undefined {
  const names = (value: string | undefined): boolean =>
    value === undefined || value === "" || value === "*" || value === action;
  return rules.find((rule) => {
    const { toolName, ruleContent, matcher } = rule.ruleValue;
    if (toolName !== EXTENSION_TOOL_NAME || rule.ruleBehavior !== behavior) return false;
    if (matcher?.kind === "tool") return true;
    if (matcher?.kind === "command") return names(matcher.pattern);
    if (matcher) return false;
    return names(ruleContent);
  });
}
