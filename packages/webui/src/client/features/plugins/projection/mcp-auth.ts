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

/** The runtime's stable authorization codes, in the surface's words. */
const MCP_AUTH_ERROR_TEXT: Readonly<Record<string, string>> = {
  MCP_OAUTH_ATTEMPT_NOT_FOUND: "授权尝试已失效，请重新授权",
  MCP_OAUTH_CALLBACK_PORT_IN_USE: "本机回调端口被占用，请稍后重试，或改用粘贴回调地址",
  MCP_OAUTH_ACCESS_DENIED: "授权被拒绝",
  MCP_OAUTH_UNSUPPORTED: "该服务器不支持 OAuth 授权",
  MCP_OAUTH_STATIC_AUTHORIZATION: "该服务器使用固定凭据，无需 OAuth 授权",
  MCP_OAUTH_TRANSPORT_UNSUPPORTED: "该服务器不支持 OAuth 需要的传输方式",
  MCP_OAUTH_PRIVATE_NETWORK_BLOCKED: "服务器地址位于受限网络，已拒绝授权",
  MCP_OAUTH_TARGET_NOT_FOUND: "找不到该 MCP 服务器的授权目标",
  MCP_OAUTH_DISCOVERY_FAILED: "无法读取服务器的授权配置",
  MCP_OAUTH_METADATA_INVALID: "服务器的授权配置无效",
  MCP_OAUTH_REGISTRATION_FAILED: "客户端注册失败，请稍后重试",
  MCP_OAUTH_TOKEN_EXCHANGE_FAILED: "授权码换取凭据失败，请重试",
  MCP_OAUTH_ISSUER_MISMATCH: "授权服务器与预期不一致，已拒绝",
  MCP_OAUTH_CLIENT_REJECTED: "授权服务器拒绝了该客户端",
  MCP_OAUTH_PKCE_UNSUPPORTED: "授权服务器不支持安全校验方式",
  MCP_OAUTH_CIMD_CLIENT_ID: "授权服务器不接受动态客户端标识",
  MCP_OAUTH_UNSAFE_URL: "授权地址不安全，已取消",
  MCP_OAUTH_CONFIRMATION_MISSING: "该服务器的来源需要确认，但运行时没有提供来源信息，已取消授权",
  MCP_OAUTH_ATTEMPT_EXPIRED: "授权尝试已过期，请重试",
  MCP_OAUTH_POPUP_BLOCKED: "浏览器拦截了授权窗口，请手动打开链接",
  MCP_OAUTH_FAILED: "授权失败，请重试",
};

export function describeMcpAuthError(code: string | undefined): string {
  if (!code) return "授权失败，请重试";
  return MCP_AUTH_ERROR_TEXT[code] ?? "授权失败，请重试";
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
