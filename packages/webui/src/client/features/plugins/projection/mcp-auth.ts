// How one MCP server's authorization state reads in the plugin manager.
//
// The runtime owns the state machine (`needs_auth` / `authorizing` /
// `authorized` / `needs_reauth` / `failed`); this projection only names it for
// the row and says which states are waiting on the person.

import type { WebuiPluginRow as Row } from "../contracts/plugin-rows.js";
import { readWebuiPluginRow as read } from "../contracts/plugin-rows.js";

export type WebuiMcpAuthState =
  | "unknown"
  | "not_required"
  | "static"
  | "needs_auth"
  | "authorizing"
  | "authorized"
  | "needs_reauth"
  | "failed";

export interface WebuiMcpAuthView {
  readonly state: WebuiMcpAuthState;
  readonly label: string;
  readonly reason?: string;
  readonly needsAttention: boolean;
}

export function describeWebuiMcpAuth(row: Row): WebuiMcpAuthView | undefined {
  const value = read(row, "authState");
  if (!value) return undefined;
  const state = [
    "unknown",
    "not_required",
    "static",
    "needs_auth",
    "authorizing",
    "authorized",
    "needs_reauth",
    "failed",
  ].includes(value)
    ? (value as WebuiMcpAuthState)
    : "unknown";
  const reason = read(row, "authReason") || undefined;
  return {
    state,
    label: labelOf(state, reason),
    ...(reason ? { reason } : {}),
    needsAttention: state === "needs_auth" || state === "needs_reauth",
  };
}

function labelOf(state: WebuiMcpAuthState, reason: string | undefined): string {
  switch (state) {
    case "authorized":
      return "已授权";
    case "authorizing":
      return "授权中";
    case "needs_auth":
      return "需要授权";
    case "needs_reauth":
      return reason === "insufficient_scope" ? "需要更多权限" : "授权已过期";
    case "failed":
      return "授权失败";
    case "static":
      return "已配置凭据";
    case "not_required":
      return "无需授权";
    default:
      return "未检查";
  }
}

/** Only HTTPS, or HTTP on a loopback host, may be opened (same rule as Desktop). */
export function isSafeMcpAuthorizationUrl(rawUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return (
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
  );
}
