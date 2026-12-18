// The plugin surfaces' shared reading of a failed plugin request.
//
// The runtime's own code is the fact, and for most refusals the code is all it
// sends — `PLUGIN_AUTH_REQUIRED` is a wire name, not an instruction. This
// module is where a refusal becomes something a person can act on, and it is
// shared by every plugin surface: the marketplace, the management list and the
// Mini App catalogue's apps area all report the same failure the same way.
//
// A code this client does not know keeps the runtime's own text: a refusal
// nobody prepared for is still shown rather than swallowed.

import { MARKETPLACE_VISIBILITY_DESKTOP_VERSION } from "@mavis/shared/marketplace-visibility";
import type { PluginUninstallWarning } from "@mavis/protocol/local";

export function webuiPluginFailureText(input: {
  readonly code: string;
  readonly message: string;
}): string {
  switch (input.code) {
    case "CLIENT_VERSION_REJECTED":
      // The cloud refuses to serve a client it does not accept. The declared
      // version is named because the person can act on it: it is the one the
      // cloud answered for, not the one the runtime happened to send.
      return `市场拒绝了当前声明的客户端版本（本客户端声明的是 ${MARKETPLACE_VISIBILITY_DESKTOP_VERSION}）。请更新 WebUI 或联系维护者。`;
    case "PLUGIN_AUTH_REQUIRED":
      return "官方账号未登录，无法操作市场插件。";
    case "PLUGIN_WISH_INVALID":
      return "请填写 1 到 2000 字的插件愿望描述。";
    case "PLUGIN_WISH_UNAVAILABLE":
      return "当前环境无法提交插件许愿。";
    case "PLUGIN_WISH_FAILED":
      return "许愿提交失败，请稍后再试。";
    case "PLUGIN_AUTH_SYNC_TIMEOUT":
      return "官方账号登录状态同步超时，请稍后再试。";
    case "PLUGIN_NOT_FOUND":
      return "找不到该插件，它可能已经被卸载。";
    case "LOCAL_PLUGIN_INSTALL_UNSUPPORTED":
      return "本地插件不能从市场安装。";
    case "PLUGIN_MUTATION_SOURCE_INVALID":
      return "插件来源与这次操作不符，请刷新后重试。";
    case "PLUGIN_MUTATION_PACKAGE_INVALID":
      return "插件包不可用，无法完成这次操作。";
    case "PLUGIN_ALREADY_EXISTS":
      return "已安装同名插件；请先卸载现有插件。";
    case "PLUGIN_ID_MISMATCH":
      return "市场源条目名与插件包名不一致，已拒绝安装。";
    case "PLUGIN_NO_SUPPORTED_CAPABILITY":
      return "插件包没有可用的技能、MCP、Hook 或 Mini App。";
    case "PLUGIN_INSTALL_INVALID":
      return "安装后的插件包不可读，已回滚。";
    case "PLUGIN_ID_INVALID":
      return "插件标识不合法，无法安装。";
    case "SYMLINK_NOT_ALLOWED":
      return "插件包含符号链接，已拒绝安装。";
    case "HARDLINK_NOT_ALLOWED":
      return "插件包含硬链接，已拒绝安装。";
    case "SPECIAL_ENTRY_NOT_ALLOWED":
      return "插件包含不支持的特殊文件，已拒绝安装。";
    case "FILE_TOO_LARGE":
    case "PACKAGE_TOO_LARGE":
    case "TOO_MANY_FILES":
    case "TOO_MANY_ENTRIES":
      return "插件包超过大小或数量限制，已拒绝安装。";
    case "PLUGIN_UPDATE_UNSUPPORTED":
    case "PLUGIN_MARKETPLACE_UPDATE_UNSUPPORTED":
      return "该插件来源不支持更新。";
    default:
      return input.message;
  }
}

/** The cloud's `base_resp.status_code` for a refused client version declaration. */
export const PLUGIN_CLIENT_VERSION_REJECTED_STATUS = 1406010011;

/** The local runtime transport's code for that same refusal. */
export const PLUGIN_CLIENT_VERSION_REJECTED_CODE = "CLIENT_VERSION_REJECTED";

/**
 * The code a failed plugin request carries, when it names one.
 *
 * A numeric cloud status is kept as its decimal string so a caller can match
 * the cloud's own code (1406010011); otherwise the runtime's stable string code
 * is used. Undefined means the failure named neither.
 */
export function webuiPluginFailureCodeFrom(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as {
    readonly code?: unknown;
    readonly errorCode?: unknown;
    readonly statusCode?: unknown;
    readonly business?: { readonly statusCode?: unknown } | null;
  };
  const numeric =
    typeof record.errorCode === "number"
      ? record.errorCode
      : typeof record.statusCode === "number"
        ? record.statusCode
        : typeof record.business?.statusCode === "number"
          ? record.business.statusCode
          : undefined;
  if (numeric !== undefined && Number.isFinite(numeric)) return String(numeric);
  return typeof record.code === "string" && record.code ? record.code : undefined;
}

/** The Connector side-effect warning a successful uninstall result carries. */
export function readWebuiUninstallWarning(result: unknown): PluginUninstallWarning | undefined {
  if (!result || typeof result !== "object" || Array.isArray(result)) return undefined;
  const warning = (result as { uninstallWarning?: unknown }).uninstallWarning;
  return warning === "uninstall_app_disconnect_failed" ||
    warning === "uninstall_github_revocation_incomplete"
    ? warning
    : undefined;
}

/** Desktop's two uninstall warnings, naming the plugin that is already gone. */
export function webuiUninstallWarningText(
  warning: PluginUninstallWarning,
  pluginName: string,
): string {
  switch (warning) {
    case "uninstall_app_disconnect_failed":
      return `${pluginName} 已卸载，但应用连接未能断开。请在应用中手动断开连接。`;
    case "uninstall_github_revocation_incomplete":
      return `${pluginName} 已卸载，并已在 MiniMax 断开连接，但 GitHub 侧撤销未完成。如需撤销访问，请前往 GitHub 设置操作。`;
  }
}

/**
 * The reading of a failed plugin request, from the error itself.
 *
 * The runtime's code is read when it carries one; the message is the runtime's
 * own text, which is what an unrecognised refusal shows.
 */
export function webuiPluginFailureTextFrom(error: unknown): string {
  const code =
    error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "harness_error";
  const message = error instanceof Error ? error.message : String(error);
  return webuiPluginFailureText({ code, message });
}
