// The plugin detail, projected from its wire answer.
//
// The dialog renders this projection and nothing else: which sections exist, what
// each row says and whether the install action is available are decided here, so
// a section that would render empty is absent rather than blank, and a state the
// answer does not carry is not invented.
//
// The two sources answer one DTO, so both land here: an official entry's cloud
// detail and a local package's read. The differences that remain are what each
// source knows — package and cloud fields are projected when present and never faked.
//
// Two rules come from the reference detail and are load-bearing:
//
//  1. **The install action does not depend on App connection.** The screenshot
//     shows a pending App ("待连接") beside an enabled, full-width "安装"; the
//     readiness gate (`needs-app-connection`) belongs to the recommendation and
//     use paths, never to this button. Disabling install because an App is not
//     connected would make an installable plugin look blocked.
//  2. **An unknown App state is a pending App, not a success.** A catalogue that
//     was never wired, or a row whose provider the catalogue does not hold, keeps
//     the declared identity and shows the neutral pending state.

import {
  PLUGIN_APP_STATUS_LABELS,
  pluginAppConnectionStatus,
  pluginAppStatusLabel,
} from "@mavis/shared/questionnaire";

import { parseMiniAppPermissionId } from "@mavis/shared/miniapp-permissions";

import { WEBUI_MINIAPP_NOTIFICATIONS_PERMISSION_NOTE } from "../../../../shared/contracts/miniapp-notifications.js";

import type { WebuiPluginRow } from "../contracts/plugin-rows.js";
import { readWebuiPluginRow as read } from "../contracts/plugin-rows.js";

/** One showcase case: the prompt the card offers and the media that presents it. */
export interface WebuiPluginShowcaseCase {
  readonly id: string;
  readonly text: string;
  readonly query: string;
  readonly mediaUrl?: string;
  readonly mediaType?: string;
  readonly posterUrl?: string;
  readonly mediaAlt?: string;
  readonly pageUrls: readonly string[];
  readonly referenceImages: readonly WebuiShowcaseReference[];
  readonly referenceFiles: readonly WebuiShowcaseReference[];
}

export interface WebuiShowcaseReference {
  readonly url: string;
  readonly fileName?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: number;
}

/** One App row: branding, the connection state the catalogue reported, and its actions. */
export interface WebuiPluginAppRow {
  readonly provider: string;
  readonly displayName: string;
  readonly logoUrl?: string;
  /**
   * The state a row shows. `undefined` means "the catalogue did not say", which
   * renders as the neutral pending label and offers no connect action.
   */
  readonly status?: string;
  readonly statusLabel: string;
  readonly hasConnection: boolean;
  readonly actions?: WebuiPluginAppActions;
}

export interface WebuiPluginAppActions {
  readonly canConnect?: boolean;
  readonly canDisconnect?: boolean;
  readonly connectButtonText?: string;
  readonly disabledReason?: string;
}

export interface WebuiPluginSkillRow {
  readonly name: string;
  readonly displayName: string;
  readonly description?: string;
  readonly content: string;
}

export interface WebuiPluginMcpRow {
  readonly name: string;
  readonly transport: string;
  readonly description?: string;
  readonly configJson: string;
}

export interface WebuiPluginAgentRow {
  readonly name: string;
  readonly description?: string;
  readonly content: string;
}

/**
 * One Mini App permission switch.
 *
 * The Host owns both the list and the value; the detail only renders them for a
 * plugin that actually ships a Mini App.
 */
export interface WebuiPluginPermissionRow {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  /** A WebUI-specific note about the channel behind a permission; not Desktop copy. */
  readonly note?: string;
  readonly enabled: boolean;
}

/** Desktop's copy for the permission section's info entry. */
export const WEBUI_PLUGIN_PERMISSIONS_APPLY_HINT = "修改立即生效，无需重启";

interface WebuiPluginPermissionCopy {
  readonly label: string;
  readonly description?: string;
  readonly note?: string;
}

/**
 * The permission labels Desktop shows, keyed by the canonical Host id.
 *
 * The wording lives here rather than in the dialog so the same id maps to the
 * same label and explanation wherever the plugin detail projects a permission.
 */
const WEBUI_PLUGIN_PERMISSION_COPY: Readonly<Record<string, WebuiPluginPermissionCopy>> = {
  "agent:run": { label: "发起 Agent 任务" },
  "session:read": {
    label: "读取你的对话",
    description: "可以读取你所有对话的标题和最终回复，并实时看到进度。",
  },
  "host:navigation.read": {
    label: "感知 Host 页面切换",
    description: "仅在轻应用可见时感知主窗口的页面、会话上下文变化和设置是否打开，不包含会话 ID 或内容。",
  },
  "tool:call": {
    label: "调用你安装的工具",
    description: "可以请求使用你安装的 MCP 工具和连接器，每次调用按你的工具权限规则判定。",
  },
  "device:microphone": {
    label: "使用麦克风",
    description: "可以通过麦克风录音，并把录音发送到语音识别服务。",
  },
  "device:camera": {
    label: "使用摄像头",
    description: "可以打开摄像头，在页面里拍摄画面或视频。",
  },
  "device:notifications": {
    label: "发送浏览器通知",
    // The WebUI delivers through the host's browser-notification channel rather
    // than Desktop's OS notification; keep the single shared explanation beside
    // the switch instead of letting the label imply desktop-native notifications.
    note: WEBUI_MINIAPP_NOTIFICATIONS_PERMISSION_NOTE,
  },
};

/** One permission id's label and, for the ones Desktop explains, its description. */
export function webuiPluginPermissionCopy(permissionId: string): WebuiPluginPermissionCopy {
  const parsed = parseMiniAppPermissionId(permissionId);
  if (!parsed) return { label: permissionId };
  const copy = WEBUI_PLUGIN_PERMISSION_COPY[parsed.id];
  if (copy) return copy;
  if (parsed.domain === "connector") return { label: `使用 ${parsed.item} 连接器` };
  return { label: parsed.id };
}

/**
 * The permission rows Desktop renders: labels and explanations attached, with
 * the explained rows first and the rest in the package's declaration order.
 */
export function projectWebuiPluginPermissionRows(
  items: readonly { readonly id: string; readonly enabled: boolean }[],
): readonly WebuiPluginPermissionRow[] {
  const rows = items.map((item) => ({
    id: item.id,
    enabled: item.enabled,
    ...webuiPluginPermissionCopy(item.id),
  }));
  return [
    ...rows.filter((row) => row.description !== undefined),
    ...rows.filter((row) => row.description === undefined),
  ];
}

/** What the post-install button does, once the plugin is installed and enabled. */
export interface WebuiPluginPostInstall {
  readonly label: string;
  readonly url?: string;
  readonly settingsPage?: string;
  readonly browser?: string;
}

export interface WebuiPluginDetailView {
  readonly name: string;
  readonly displayName: string;
  /** The header's second line: `开发者 <author>`, or empty when nobody is named. */
  readonly authorLine: string;
  /** The author name alone, for surfaces that show skill metadata from the plugin. */
  readonly author?: string;
  readonly description: string;
  readonly iconUrl?: string;
  readonly version?: string;
  readonly marketplace?: string;
  readonly dependencies: readonly string[];
  readonly showcase: readonly WebuiPluginShowcaseCase[];
  readonly apps: readonly WebuiPluginAppRow[];
  readonly skills: readonly WebuiPluginSkillRow[];
  readonly mcpServers: readonly WebuiPluginMcpRow[];
  readonly agents: readonly WebuiPluginAgentRow[];
  /** Present only when the plugin ships a Mini App; its id keys the Host's switches. */
  readonly miniapp?: { readonly pluginId: string };
  readonly previewMiniappPermissions?: readonly string[];
  readonly diagnostics?: readonly string[];
  readonly exampleQueries: readonly string[];
  /** The declared hook count, when the catalogue reports one. */
  readonly hookCount: number;
  readonly postInstall?: WebuiPluginPostInstall;
  /** Whether this plugin is installed at all, from the summary the detail carries. */
  readonly installExists: boolean;
  readonly enabled: boolean;
  readonly updateAvailable: boolean;
  readonly hasLocalChanges?: boolean;
  /**
   * The label of the primary action while the plugin is not installed.
   *
   * Deliberately not a function of the installed state: once installed the
   * primary action is 试用, and reinstalling is the header menu's item. A
   * "重新安装" label here was a second install path wearing the primary button's
   * clothes.
   */
  readonly installLabel: string;
  /** False while busy or when the marketplace marks the entry unavailable. */
  readonly canInstall: boolean;
}

/**
 * Shown when nothing reported the App's state.
 *
 * Deliberately not 待连接: that is the label for a *reported* disconnected App,
 * and using it for an unknown one turns "we were not told" into "we checked and
 * you are not connected" — which, for a signed-in account whose catalogue did not
 * answer, is a false statement about the person's connection. The copy lives in
 * the shared status display table with the other App labels.
 */
const APP_UNKNOWN_LABEL = PLUGIN_APP_STATUS_LABELS.unknown;

/**
 * Project one detail answer.
 *
 * Returns `undefined` when the answer carries no detail at all, which is the
 * empty state rather than an error: the caller shows "该插件暂无详情" and keeps
 * the install action available from the catalogue row it came from.
 */
export function projectWebuiPluginDetail(
  result: unknown,
  options: { readonly busy?: boolean } = {},
): WebuiPluginDetailView | undefined {
  const detail = unwrapPlugin(result);
  if (!detail) return undefined;
  const summary = asRow(detail.summary);
  const name = read(summary, "name", "pluginName", "plugin_name");
  if (!name) return undefined;
  const installExists = summary.installExists === true || summary.install_exists === true;
  const enabled = summary.enabled === true;
  const author = read(summary, "author");
  const exampleQueries = stringArray(detail.exampleQueries ?? detail.example_queries);
  const rawShowcase = detail.showcaseConfig ?? detail.showcase_config;
  const showcase = asRow(rawShowcase).items !== undefined
    ? readShowcase(rawShowcase)
    : exampleQueries.map((query, index) => ({
        id: `legacy-${index}`,
        text: query,
        query,
        pageUrls: [],
        referenceImages: [],
        referenceFiles: [],
      }));
  return {
    name,
    displayName: read(summary, "displayName", "display_name") || name,
    authorLine: author ? `开发者 ${author}` : "",
    ...(author ? { author } : {}),
    description: read(summary, "description"),
    ...optionalIcon(summary),
    ...optionalText(read(summary, "version"), "version"),
    ...optionalText(read(summary, "marketplace"), "marketplace"),
    dependencies: stringArray(detail.dependencies),
    showcase,
    apps: readApps(detail.apps),
    skills: readSkills(detail.skills),
    mcpServers: readMcpServers(detail.mcpServers ?? detail.mcp_servers),
    agents: readAgents(detail.agents),
    ...readMiniapp(detail.miniapp),
    diagnostics: rows(detail.diagnostics).map((item) => read(item, "code")).filter(Boolean),
    ...(Array.isArray(detail.previewMiniappPermissions) ? { previewMiniappPermissions: stringArray(detail.previewMiniappPermissions) } : {}),
    exampleQueries,
    hookCount: readHookCount(summary),
    ...optionalPostInstall(detail.postInstall ?? detail.post_install),
    installExists,
    enabled,
    updateAvailable:
      summary.updateAvailable === true || summary.update_available === true,
    ...(typeof (summary.hasLocalChanges ?? summary.has_local_changes) === "boolean" ? { hasLocalChanges: (summary.hasLocalChanges ?? summary.has_local_changes) as boolean } : {}),
    installLabel: "安装",
    canInstall: options.busy !== true && !read(summary, "unavailableReason", "unavailable_reason"),
  };
}

/** The detail object itself, tolerating a `{ plugin: {...} }` envelope. */
function unwrapPlugin(value: unknown): WebuiPluginRow | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as WebuiPluginRow;
  const nested = row.plugin;
  if (nested && typeof nested === "object" && !Array.isArray(nested)) {
    return nested as WebuiPluginRow;
  }
  return row;
}

function asRow(value: unknown): WebuiPluginRow {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as WebuiPluginRow)
    : {};
}

function rows(value: unknown): readonly WebuiPluginRow[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is WebuiPluginRow =>
          !!item && typeof item === "object" && !Array.isArray(item),
      )
    : [];
}

function stringArray(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && !!item.trim())
    : [];
}

function optionalText<K extends string>(
  value: string,
  key: K,
): { readonly [P in K]?: string } | Record<string, never> {
  return value ? ({ [key]: value } as { readonly [P in K]: string }) : {};
}

function optionalIcon(summary: WebuiPluginRow): { readonly iconUrl?: string } {
  const icon = read(summary, "iconUrl", "icon_url", "darkIconUrl", "dark_icon_url");
  return icon ? { iconUrl: icon } : {};
}

function optionalPostInstall(value: unknown): { readonly postInstall?: WebuiPluginPostInstall } {
  const row = asRow(value);
  const label = read(row, "label");
  if (!label) return {};
  const url = read(row, "url");
  const settingsPage = read(row, "settingsPage", "settings_page");
  const browser = read(row, "browser");
  return {
    postInstall: {
      label,
      ...(url ? { url } : {}),
      ...(settingsPage ? { settingsPage } : {}),
      ...(browser ? { browser } : {}),
    },
  };
}

function readShowcase(value: unknown): readonly WebuiPluginShowcaseCase[] {
  const items = rows(asRow(value).items);
  const cases: WebuiPluginShowcaseCase[] = [];
  for (const item of items) {
    const id = read(item, "id");
    const text = read(item, "text");
    const query = read(item, "query");
    // A case without its prompt cannot be offered: the pill would read blank.
    if (!text || !query) continue;
    const media = asRow(item.media);
    const mediaUrl = safeShowcaseUrl(read(media, "url"));
    const mediaType = read(media, "type");
    const posterUrl = safeShowcaseUrl(read(media, "posterUrl", "poster_url"));
    const pageUrls = stringArray(media.pageUrls ?? media.page_urls).map(safeShowcaseUrl).filter((url): url is string => !!url);
    const references = (value: unknown) => rows(value).flatMap((ref) => {
      const url = safeShowcaseUrl(read(ref, "url"));
      const fileName = read(ref, "fileName", "file_name");
      const mimeType = read(ref, "mimeType", "mime_type");
      const sizeBytes = ref.sizeBytes ?? ref.size_bytes;
      return url ? [{ url, ...(fileName ? { fileName } : {}), ...(mimeType ? { mimeType } : {}), ...(typeof sizeBytes === "number" && Number.isSafeInteger(sizeBytes) && sizeBytes >= 0 ? { sizeBytes } : {}) }] : [];
    });
    cases.push({
      id: id || `${text.slice(0, 24)}`,
      text,
      query,
      ...(mediaUrl ? { mediaUrl } : {}),
      ...(mediaType ? { mediaType } : {}),
      ...(posterUrl ? { posterUrl } : {}),
      ...optionalText(read(media, "alt"), "mediaAlt"),
      pageUrls,
      referenceImages: references(item.referenceImages ?? item.reference_images),
      referenceFiles: references(item.referenceFiles ?? item.reference_files),
    });
  }
  return cases;
}

function safeShowcaseUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    return !/[\u0000-\u0020\u007f]/u.test(value) && url.protocol === 'https:' && !url.username && !url.password ? value : undefined;
  } catch { return undefined; }
}

function readApps(value: unknown): readonly WebuiPluginAppRow[] {
  return rows(value).map((app) => {
    const provider = read(app, "provider");
    const connection = asRow(app.connection);
    // Use the shared Connector precedence: waiting reason over a generic error,
    // and an explicit top-level status over its connection.
    const status = pluginAppConnectionStatus({
      status: read(app, "status"),
      statusReason: read(app, "statusReason", "status_reason", "errorReason", "error_reason"),
      connection: {
        status: read(connection, "status"),
        statusReason: read(
          connection,
          "statusReason",
          "status_reason",
          "errorReason",
          "error_reason",
        ),
      },
    });
    return {
      provider,
      displayName: read(app, "displayName", "display_name") || provider,
      ...optionalLogo(app),
      ...(status ? { status } : {}),
      // An unlisted status keeps its own word rather than being mapped to a guess.
      statusLabel: status ? (pluginAppStatusLabel(status) ?? status) : APP_UNKNOWN_LABEL,
      hasConnection: Object.keys(connection).length > 0,
      ...readAppActions(app.actions),
    };
  });
}

/** Overlay the Connector owner's fresher status onto the plugin detail's App rows. */
export function withWebuiPluginAppStatuses(
  detail: WebuiPluginDetailView | undefined,
  overlay: (
    provider: string,
  ) => { readonly status?: string; readonly statusReason?: string } | undefined,
): WebuiPluginDetailView | undefined {
  if (!detail) return detail;
  return {
    ...detail,
    apps: detail.apps.map((app) => {
      const patch = overlay(app.provider);
      if (!patch || (!patch.status && !patch.statusReason)) return app;
      const status =
        pluginAppConnectionStatus({
          status: patch.status ?? app.status,
          statusReason: patch.statusReason,
        }) ?? app.status;
      return {
        ...app,
        ...(status ? { status } : {}),
        statusLabel: status ? (pluginAppStatusLabel(status) ?? status) : APP_UNKNOWN_LABEL,
        // The detail's actions describe the old server snapshot; once the
        // Connector owner supplies a fresher state they are stale hints.
        ...(app.actions && status ? { actions: syncAppActions(app.actions, status) } : {}),
      };
    }),
  };
}

/** Drop the stale server hint and align the actions with the fresher status. */
function syncAppActions(
  actions: WebuiPluginAppActions,
  status: string,
): WebuiPluginAppActions {
  return {
    ...(actions.connectButtonText ? { connectButtonText: actions.connectButtonText } : {}),
    canConnect: status !== "connected" && status !== "connecting",
    canDisconnect:
      status === "connected" ||
      status === "needs_reconnect" ||
      status === "error",
  };
}

function readAppActions(value: unknown): { readonly actions?: WebuiPluginAppActions } {
  const row = asRow(value);
  const pick = (camel: string, snake: string): unknown => row[camel] ?? row[snake];
  const canConnect = pick('canConnect', 'can_connect');
  const canDisconnect = pick('canDisconnect', 'can_disconnect');
  const connectButtonText = pick('connectButtonText', 'connect_button_text');
  const disabledReason = pick('disabledReason', 'disabled_reason');
  const actions: WebuiPluginAppActions = {
    ...(typeof canConnect === 'boolean' ? { canConnect } : {}),
    ...(typeof canDisconnect === 'boolean' ? { canDisconnect } : {}),
    ...(typeof connectButtonText === 'string' && connectButtonText ? { connectButtonText } : {}),
    ...(typeof disabledReason === 'string' && disabledReason ? { disabledReason } : {}),
  };
  return Object.keys(actions).length > 0 ? { actions } : {};
}

function optionalLogo(app: WebuiPluginRow): { readonly logoUrl?: string } {
  const logo = read(app, "logoUrl", "logo_url", "darkLogoUrl", "dark_logo_url");
  return logo ? { logoUrl: logo } : {};
}

function readSkills(value: unknown): readonly WebuiPluginSkillRow[] {
  return rows(value).map((skill) => {
    const name = read(skill, "name");
    const description = read(skill, "description");
    return {
      name,
      displayName: read(skill, "displayName", "display_name") || name,
      ...(description ? { description } : {}),
      content: read(skill, "content"),
    };
  });
}

function readMcpServers(value: unknown): readonly WebuiPluginMcpRow[] {
  return rows(value).map((server) => {
    const description = read(server, "description");
    return {
      name: read(server, "name"),
      transport: read(server, "transport"),
      ...(description ? { description } : {}),
      configJson: read(server, "configJson", "config_json"),
    };
  });
}

/**
 * The Mini App identity, when the answer carries one.
 *
 * An absent value means "no Mini App", which is why the section is absent rather
 * than empty: a section of switches over nothing would be worse than no section.
 */
function readMiniapp(value: unknown): { readonly miniapp?: { readonly pluginId: string } } {
  const row = asRow(value);
  const pluginId = read(row, "pluginId", "plugin_id");
  return pluginId ? { miniapp: { pluginId } } : {};
}

/** The hook count the summary's capabilities carry, when it carries one. */
function readHookCount(summary: WebuiPluginRow): number {
  const capabilities = asRow(summary.capabilities);
  const value = capabilities.hookCount ?? capabilities.hook_count;
  return typeof value === "number" && value > 0 ? value : 0;
}

function readAgents(value: unknown): readonly WebuiPluginAgentRow[] {
  return rows(value).map((agent) => {
    const description = read(agent, "description");
    return {
      name: read(agent, "name"),
      ...(description ? { description } : {}),
      content: read(agent, "content"),
    };
  });
}
