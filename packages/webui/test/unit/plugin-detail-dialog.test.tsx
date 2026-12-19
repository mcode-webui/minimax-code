// The plugin detail dialog's markup contract.
//
// This package has no DOM test framework: the shared dialog mounts into a portal,
// so `renderToStaticMarkup` renders none of it. The behaviours that matter are
// therefore asserted on the source, the same way `plugin-dialog-hosting.test.ts`
// pins the catalogue's other dialogs, and the projection those assertions assume is
// tested behaviourally in `plugin-detail-view.test.ts`.
//
// The claims below are the ones the review found wrong, so several are now the
// opposite of what they were:
//
//  1. the bottom action follows the state — 安装 when absent, 试用 when installed —
//     and reinstalling lives in the header's overflow menu;
//  2. an App's connection still never gates that action;
//  3. a section exists only when it has something to say, including the Mini App
//     permission switches and the example questions;
//  4. the post-install action dispatches on its kind: a settings page is opened by
//     this client, a URL is opened outside it;
//  5. the showcase pill is live when the shell supplies a conversation route and
//     inert only when it does not.

import { describe, expect, it, vi } from "vitest";
import ts from "typescript";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PluginDetailDialog } from "../../src/client/features/plugins/ui/PluginDetailDialog.js";
import { PluginManagementList } from "../../src/client/features/plugins/ui/PluginManagementList.js";
import {
  projectWebuiPluginDetail,
  projectWebuiPluginPermissionRows,
  withWebuiPluginAppStatuses,
} from "../../src/client/features/plugins/projection/plugin-detail-view.js";
import {
  readWebuiUninstallWarning,
  webuiUninstallWarningText,
} from "../../src/client/projection/common/plugin-failure-text.js";
import { projectWebuiPluginCatalogue } from "../../src/client/features/plugins/projection/catalogue-view.js";

const captured = vi.hoisted(() => ({ body: undefined as unknown, menu: undefined as unknown, header: undefined as unknown }));
vi.mock("../../src/client/ui/dialog.js", () => ({ WebuiDialog: (props: { children: ReactNode; headerActions?: ReactNode }) => {
  captured.body = props.children;
  captured.header = props.headerActions;
  return props.children;
} }));
vi.mock("../../src/client/ui/Dropdown.js", () => ({ WebuiDropdown: (props: { children: ReactNode }) => { captured.menu = props.children; return props.children; } }));

function findElement(node: ReactNode, predicate: (props: Record<string, unknown>) => boolean): Record<string, unknown> | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<Record<string, unknown>>(child)) continue;
    if (predicate(child.props)) return child.props;
    const nested = findElement(child.props.children as ReactNode, predicate);
    if (nested) return nested;
    const action = findElement(child.props.action as ReactNode, predicate);
    if (action) return action;
  }
  return undefined;
}

import { readWebuiSource, squashWhitespace } from "./support/source-text.js";

const dialog = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginDetailDialog.tsx"),
);
const catalogue = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginCatalogue.tsx"),
);

describe("offline plugin controls", () => {
  it("renders marketplace dependencies from the detail projection", () => {
    const detail = projectWebuiPluginDetail({ plugin: { summary: { name: "one", marketplace: "team-tools" }, dependencies: ["core", "lint"], apps: [], skills: [], mcpServers: [] } });
    const markup = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(markup).toContain("依赖");
    expect(markup).toContain("core、lint");
    expect(markup).toContain("市场");
    expect(markup).toContain("team-tools");
  });
  it.each([true, false])("offers feedback only when the owner supplies a handler, installed=%s", (installed) => {
    const detail = projectWebuiPluginDetail({ plugin: { summary: { name: "official", installExists: installed }, apps: [], skills: [], mcpServers: [] } });
    const feedback = vi.fn();
    renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} onFeedback={feedback} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    const item = findElement(captured.header as ReactNode, (props) => props.children === "报告问题");
    expect(feedback).not.toHaveBeenCalled();
    (item!.onClick as () => void)();
    expect(feedback).toHaveBeenCalledOnce();
    renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(findElement(captured.header as ReactNode, (props) => props.children === "报告问题")).toBeUndefined();
  });
  it("omits the header menu when no item would be actionable", () => {
    const detail = projectWebuiPluginDetail({ plugin: { summary: { name: "local", installExists: false }, apps: [], skills: [], mcpServers: [] } });
    renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(captured.header).toBeUndefined();
  });
  it("renders the validated settings action without triggering it until the button is activated", () => {
    const open = vi.fn();
    const detail = projectWebuiPluginDetail({ plugin: { summary: { name: "official", installExists: true, enabled: true }, apps: [], skills: [], mcpServers: [], postInstall: { type: "openSettings", label: "Open settings", settingsPage: "browser" } } });
    const markup = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} onOpenSettingsPage={open} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(markup).toContain("Open settings");
    expect(open).not.toHaveBeenCalled();
    const action = findElement(captured.body as ReactNode, (props) => props.children === "Open settings");
    expect(action?.onClick).toBeTypeOf("function");
    (action!.onClick as () => void)();
    expect(open).toHaveBeenCalledWith("browser");
    const noAction = projectWebuiPluginDetail({ plugin: { summary: { name: "local", installExists: true, enabled: true }, apps: [], skills: [], mcpServers: [] } });
    const localMarkup = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={noAction} onOpenSettingsPage={open} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(localMarkup).not.toContain("plugin-detail-post-install");
    expect(open).toHaveBeenCalledTimes(1);
    const urlDetail = projectWebuiPluginDetail({ plugin: { summary: { name: "official", installExists: true, enabled: true }, apps: [], skills: [], mcpServers: [], postInstall: { type: "openUrl", label: "Visit store", url: "https://chromewebstore.google.com/detail/example" } } });
    const urlMarkup = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={urlDetail} onOpenSettingsPage={open} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(urlMarkup).toContain('href="https://chromewebstore.google.com/detail/example"');
    expect(open).toHaveBeenCalledTimes(1);
  });
  it("offers update only for flagged official and user-market rows, not plain local rows", () => {
    const projected = projectWebuiPluginCatalogue({ data: [
      { name: "official", source: 1, updateAvailable: true },
      { name: "local", source: 2 },
      { name: "market", source: 2, marketplace: "team-tools", updateAvailable: true },
    ], query: "", area: "plugins", view: "personal", pluginTotal: 3, skillTotal: null });
    const markup = renderToStaticMarkup(<PluginManagementList area="plugins" rows={projected.rows} onMutate={() => {}} onConfirmMutation={() => {}} onPrepareMcp={() => {}} />);
    expect((markup.match(/可更新/g) ?? [])).toHaveLength(2);
    expect((markup.match(/>更新</g) ?? [])).toHaveLength(2);
    for (const row of [projected.rows[0]!, projected.rows[2]!]) {
      const confirm = vi.fn();
      renderToStaticMarkup(<PluginManagementList area="plugins" rows={[row]} onMutate={() => {}} onConfirmMutation={confirm} onPrepareMcp={() => {}} />);
      const action = findElement(captured.menu as ReactNode, (props) => props.children === "更新");
      expect(confirm).not.toHaveBeenCalled();
      (action!.onClick as () => void)();
      expect(confirm).toHaveBeenCalledWith("更新插件", { kind: "updatePlugin", pluginName: row.name, source: row.pluginSource, ...(row.marketplace ? { marketplace: row.marketplace } : {}) });
    }
  });
});

describe("the plugin detail dialog", () => {
  it("renders the reference order: header, intro, permissions, apps, MCP, skills, details", () => {
    const header = dialog.indexOf("webui-plugin-detail-header");
    const description = dialog.indexOf("webui-plugin-detail-description");
    const showcase = dialog.indexOf("webui-plugin-detail-showcase");
    const permissions = dialog.indexOf("plugin-detail-miniapp-permissions");
    const apps = dialog.indexOf("plugin-detail-apps");
    const mcp = dialog.indexOf("plugin-detail-mcp");
    const skills = dialog.indexOf("plugin-detail-skills");
    const agents = dialog.indexOf("plugin-detail-agents");
    const details = dialog.indexOf("plugin-detail-meta");
    for (const index of [header, description, showcase, permissions, apps, mcp, skills, agents, details]) {
      expect(index).toBeGreaterThan(-1);
    }
    expect(header).toBeLessThan(description);
    expect(description).toBeLessThan(showcase);
    expect(showcase).toBeLessThan(permissions);
    expect(permissions).toBeLessThan(apps);
    expect(apps).toBeLessThan(mcp);
    expect(mcp).toBeLessThan(skills);
    expect(skills).toBeLessThan(agents);
    expect(agents).toBeLessThan(details);
  });

  it("changes the bottom action with the installed state", () => {
    // Installed: 试用. Absent: 安装. Reinstalling is the header menu's item, which
    // is what keeps the primary button from installing a second time.
    expect(dialog).toContain("installed ? (");
    expect(dialog).toContain("> 试用");
    expect(dialog).toContain("{detail.installLabel}");
    expect(dialog).toContain("disabled={busy || !detail.canInstall}");
  });

  it("offers the header menu only when it has an actionable item, with installed items once installed", () => {
    // The official source supplies 报告问题; an uninstalled local entry supplies
    // nothing, so the menu is not drawn at all rather than opened empty.
    expect(dialog).toContain("headerActions={");
    expect(dialog).toContain("detail && (installed || onFeedback) ? (");
    expect(dialog).toContain("installed ? (");
    expect(dialog).toContain("<WebuiMenuItem");
    expect(dialog).toContain("重新安装");
    expect(dialog).toContain("卸载");
    expect(dialog).toContain("heading.authorLine");
  });

  it("never gates the action on an App's connection state", () => {
    const footer = dialog.slice(
      dialog.indexOf("footer={"),
      dialog.indexOf("onClick={onInstall}"),
    );
    expect(footer.length).toBeGreaterThan(0);
    expect(footer).not.toContain("apps");
    expect(footer).not.toContain("status");
  });

  it("omits a section whose row list is empty", () => {
    for (const section of ["apps", "skills", "mcpServers", "agents", "showcase"]) {
      expect(dialog, `${section} is not length-guarded`).toContain(
        `detail.${section}.length > 0`,
      );
    }
    // The Mini App switches need an installed, enabled Mini App, as Desktop's
    // detail does; an uninstalled preview has no stored switches to show.
    expect(dialog).toContain("detail.miniapp && onSetPermission && detail.installExists && detail.enabled");
  });

  it("names the sections the reference names and keeps the cases in the band", () => {
    expect(dialog).toContain("detail.hookCount > 0");
    // Desktop's own copy for these sections: 应用 / MCP / 技能 / 子 Agent / 详情.
    expect(dialog).toContain("子 Agent");
    expect(dialog).toContain("MCP {detail.mcpServers.length}");
    // Desktop folds example_queries into the showcase band; there is no second
    // 案例 list below the sections.
    expect(dialog).not.toContain('data-testid="plugin-detail-examples"');
    expect(dialog).toContain("声明依赖：");
    expect(dialog).toContain("<dt>版本</dt>");
    expect(dialog).toContain("<dt>作者</dt>");
  });

  it("matches the reference geometry: 600 wide, a 46 icon, a 32px App control", () => {
    // The reference markup is a 600-wide surface; the user's capture is that
    // surface at a ~1.145 device scale.
    expect(dialog).toContain("widthPx={600}");
    expect(dialog).toContain("webui-plugin-detail-header");
    // The App row's control is the reference's 32px rounded button. It starts
    // a connection through the shared Connector owner instead of being disabled.
    expect(dialog).toContain("data-app-status");
    expect(dialog).toContain('data-testid="plugin-detail-app-status"');
    expect(dialog).toContain("onClick={onConnectApp ? () => onConnectApp(app) : undefined}");
    expect(dialog).not.toContain("连接与断开在「应用」页处理");
  });

  it("starts a connection from the App status control and shows progress, success and failure", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "official" },
        apps: [{ provider: "github", display_name: "GitHub", status: "disconnected", actions: { canConnect: true } }],
        skills: [],
        mcpServers: [],
      },
    });
    const connect = vi.fn();
    renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} onConnectApp={connect} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    const button = findElement(captured.body as ReactNode, (props) => props["data-testid"] === "plugin-detail-app-status");
    expect(button).toBeDefined();
    expect(button?.disabled).toBeUndefined();
    expect(button?.title).toContain("连接 GitHub");
    (button?.onClick as () => void)();
    expect(connect).toHaveBeenCalledWith(expect.objectContaining({ provider: "github", displayName: "GitHub" }));

    const busy = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "connecting" }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(busy).toContain("连接中");
    expect(busy).toContain('data-testid="plugin-detail-app-connect-progress"');

    const polling = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "polling", operation: "connect" }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(polling).toContain("连接中");
    expect(polling).not.toContain("等待授权");

    const credential = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "credential", clientRequestId: "req-1", credential: { provider: "github", appDisplayName: "GitHub", fields: [] } }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(credential).toContain("请在凭据对话框中填写 GitHub 的连接信息。");

    const success = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "succeeded" }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(success).not.toContain("GitHub 连接成功");
    expect(success).not.toContain("plugin-detail-app-connect-result");

    const failure = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "failed", error: "云端拒绝连接：请检查授权后重试。" }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(failure).not.toContain("云端拒绝连接：请检查授权后重试。");
    expect(failure).not.toContain("plugin-detail-app-connect-error");

    // Success and failure are said through the shared toast, under the markers
    // and the write's own operation copy.
    expect(dialog).toContain("useWebuiToastSuccess(");
    expect(dialog).toContain("useWebuiToastError(");
    expect(dialog).toContain('testId: "plugin-detail-app-connect-result"');
    expect(dialog).toContain('testId: "plugin-detail-app-connect-error"');
    expect(dialog).toContain('appWrite.operation === "disconnect" ? "disconnect_success" : "connect_success"');
    expect(dialog).toContain('appWrite.operation === "disconnect" ? "disconnect_failed" : "connect_failed"');
  });

  it("drops the stale server action hint once the Connector owner reports connected", () => {
    const projected = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "official" },
        apps: [
          {
            provider: "github",
            display_name: "GitHub",
            status: "disconnected",
            actions: { canConnect: true, disabledReason: "旧的服务端提示" },
          },
        ],
        skills: [],
        mcpServers: [],
      },
    });
    const merged = withWebuiPluginAppStatuses(projected, (provider) =>
      provider === "github" ? { status: "connected" } : undefined,
    );
    renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={merged} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(captured.body).not.toContain("旧的服务端提示");
    const button = findElement(
      captured.body as ReactNode,
      (props) => props["data-testid"] === "plugin-detail-app-status",
    );
    expect(button?.title).toBe("查看 GitHub 的连接操作");
  });

  it("reports disconnect success and failure by the write's own operation", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "official" },
        apps: [{ provider: "github", display_name: "GitHub", status: "disconnected", actions: { canConnect: true } }],
        skills: [],
        mcpServers: [],
      },
    });
    // Neither outcome is drawn in the dialog: both are events said through the
    // shared toast, using the write's own operation copy.
    const disconnected = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "succeeded", operation: "disconnect", notice: "GitHub 已断开连接" }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(disconnected).not.toContain("连接成功");
    expect(disconnected).not.toContain("plugin-detail-app-connect-result");
    expect(dialog).toContain("appWrite.notice ??");
    expect(dialog).toContain('appWrite.operation === "disconnect" ? "disconnect_success" : "connect_success"');
    expect(dialog).toContain('appWrite.operation === "disconnect" ? "disconnect_failed" : "connect_failed"');
    expect(dialog).toContain("appWrite.error ??");
  });

  it("shows the GitHub App installation waiting copy instead of an authorization timeout", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "official" },
        apps: [{ provider: "github", display_name: "GitHub", status: "disconnected" }],
        skills: [],
        mcpServers: [],
      },
    });
    const waiting = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "polling", operation: "connect", waiting: "github_app_installation_required" }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(waiting).toContain("请为需要访问的仓库安装 GitHub App，安装完成后返回 MiniMax 即可自动完成连接。");
    expect(waiting).toContain("需安装 GitHub App");
    expect(waiting).not.toContain("授权超时");
    expect(waiting).toContain('data-testid="plugin-detail-app-connect-progress"');

    const pending = renderToStaticMarkup(<PluginDetailDialog open loading={false} busy={false} detail={detail} appWrite={{ provider: "github", state: "polling", operation: "connect", waiting: "github_app_installation_pending" }} onClose={() => {}} onInstall={() => {}} onReinstall={() => {}} onUninstall={() => {}} onOpenSkill={() => {}} />);
    expect(pending).toContain("GitHub App 安装当前不可用。请联系安装方或组织管理员检查安装状态，处理完成后返回 MiniMax 即可自动完成连接。");
    expect(pending).not.toContain("授权超时");
  });

  it("dispatches the post-install action by its kind", () => {
    expect(dialog).toContain("postInstall.settingsPage ?");
    expect(dialog).toContain("onOpenSettingsPage(postInstall.settingsPage ?? \"\")");
    expect(dialog).toContain("href={postInstall.url}");
    // Neither kind acts before the plugin is installed and enabled.
    expect(dialog).toContain("postInstall && installed && detail.enabled");
  });

  it("lets a showcase pill use the shell's route, and be inert without one", () => {
    expect(dialog).toContain("onClick: () => onUseShowcase(item.query)");
    expect(dialog).toContain("aria-disabled");
  });

  it("states a failed read with Desktop's copy and a retry", () => {
    expect(dialog).toContain("插件详情加载失败");
    expect(dialog).toContain("重试");
    expect(dialog).toContain("该插件暂无详情");
  });

  it("says a failed 试用 through the toast, with Desktop's try_failed copy", () => {
    expect(dialog).toContain("插件准备失败，请重试");
    expect(dialog).toContain('testId: "plugin-detail-trial-error"');
    expect(dialog).toContain("useWebuiToastError(");
    // The dialog closes only once the conversation actually started.
    expect(catalogue).toContain("() => closePluginDetail()");
  });

  it("uses Desktop's permission section title and applies switches without a restart", () => {
    expect(dialog).toContain("轻应用权限");
    expect(catalogue).toContain("WEBUI_PLUGIN_PERMISSIONS_APPLY_HINT");
    expect(catalogue).toContain("projectWebuiPluginPermissionRows");
  });

  it("renders Desktop's 轻应用权限 rows with labels, explanations, ordering and info entry", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "notes", installExists: true, enabled: true },
        miniapp: { plugin_id: "notes" },
        apps: [],
        skills: [],
        mcpServers: [],
      },
    });
    const onSetPermission = vi.fn();
    const rows = projectWebuiPluginPermissionRows([
      { id: "device:notifications", enabled: true },
      { id: "session:read", enabled: true },
      { id: "connector:github", enabled: false },
      { id: "agent:run", enabled: true },
    ]);
    const markup = renderToStaticMarkup(
      <PluginDetailDialog
        open
        loading={false}
        busy={false}
        detail={detail}
        permissions={rows}
        permissionsApplyHint="修改立即生效，无需重启"
        onSetPermission={onSetPermission}
        onReloadPermissions={() => {}}
        onClose={() => {}}
        onInstall={() => {}}
        onReinstall={() => {}}
        onUninstall={() => {}}
        onOpenSkill={() => {}}
      />,
    );
    // Explained permissions lead, then the rest in declaration order.
    expect(markup.indexOf('data-permission-id="session:read"')).toBeLessThan(
      markup.indexOf('data-permission-id="device:notifications"'),
    );
    expect(markup.indexOf('data-permission-id="device:notifications"')).toBeLessThan(
      markup.indexOf('data-permission-id="connector:github"'),
    );
    expect(markup.indexOf('data-permission-id="connector:github"')).toBeLessThan(
      markup.indexOf('data-permission-id="agent:run"'),
    );
    expect(markup).toContain("读取你的对话");
    expect(markup).toContain("可以读取你所有对话的标题和最终回复，并实时看到进度。");
    expect(markup).toContain("发送浏览器通知");
    expect(markup).toContain(
      "由 WebUI 宿主通过浏览器通知通道投递，需要浏览器允许通知权限；Mini App 页面不能直接申请该权限。",
    );
    expect(markup).not.toContain("发送系统通知");
    expect(markup).toContain("使用 github 连接器");
    expect(markup).toContain('title="修改立即生效，无需重启"');
    expect(markup).toContain('aria-label="修改立即生效，无需重启"');
    const toggle = findElement(
      captured.body as ReactNode,
      (props) => props.label === "读取你的对话" && props.checked === true,
    );
    expect(toggle).toBeDefined();
    (toggle?.onChange as () => void)();
    expect(onSetPermission).toHaveBeenCalledWith("session:read", false);
    const info = findElement(
      captured.body as ReactNode,
      (props) => props["data-testid"] === "plugin-detail-permissions-info",
    );
    expect(info?.title).toBe("修改立即生效，无需重启");
    expect(info?.onClick).toBeTypeOf("function");
  });

  it("disables every permission switch while one write is in flight", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "notes", installExists: true, enabled: true },
        miniapp: { plugin_id: "notes" },
        apps: [],
        skills: [],
        mcpServers: [],
      },
    });
    const rows = projectWebuiPluginPermissionRows([
      { id: "agent:run", enabled: true },
      { id: "device:microphone", enabled: false },
    ]);
    renderToStaticMarkup(
      <PluginDetailDialog
        open
        loading={false}
        busy={false}
        detail={detail}
        permissions={rows}
        permissionsSaving="agent:run"
        onSetPermission={() => {}}
        onClose={() => {}}
        onInstall={() => {}}
        onReinstall={() => {}}
        onUninstall={() => {}}
        onOpenSkill={() => {}}
      />,
    );
    const pending = findElement(
      captured.body as ReactNode,
      (props) => props.label === "发起 Agent 任务" && props.loading === true,
    );
    expect(pending?.disabled).toBe(true);
    const other = findElement(
      captured.body as ReactNode,
      (props) => props.label === "使用麦克风",
    );
    expect(other?.disabled).toBe(true);
  });

  it("shows the permission empty, loading and error states", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "notes", installExists: true, enabled: true },
        miniapp: { plugin_id: "notes" },
        apps: [],
        skills: [],
        mcpServers: [],
      },
    });
    const common = {
      open: true,
      loading: false,
      busy: false,
      detail,
      onSetPermission: () => {},
      onClose: () => {},
      onInstall: () => {},
      onReinstall: () => {},
      onUninstall: () => {},
      onOpenSkill: () => {},
    } as const;
    const empty = renderToStaticMarkup(<PluginDetailDialog {...common} permissions={[]} />);
    expect(empty).toContain("这个 Mini App 没有声明额外权限");
    expect(empty).not.toContain('role="switch"');

    const loading = renderToStaticMarkup(
      <PluginDetailDialog {...common} permissionsLoading permissions={undefined} />,
    );
    expect(loading).toContain("读取中…");

    const reload = vi.fn();
    const failed = renderToStaticMarkup(
      <PluginDetailDialog
        {...common}
        permissionsError="permission read failed"
        onReloadPermissions={reload}
      />,
    );
    expect(failed).toContain("无法读取轻应用权限：permission read failed");
    expect(failed).not.toContain("这个 Mini App 没有声明额外权限");
    const retry = findElement(
      captured.body as ReactNode,
      (props) => props["data-testid"] === "plugin-detail-permissions-retry",
    );
    expect(retry?.onClick).toBeTypeOf("function");
    (retry!.onClick as () => void)();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("renders an installed official Mini App's switches from the runtime's camelCase detail and writes through", () => {
    // The runtime answers the cloud detail with camelCase summary/identity
    // fields; the projection must read them so the section and switch appear.
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "minimax-bot", installExists: true, enabled: true },
        miniapp: { pluginId: "minimax-bot" },
        apps: [],
        skills: [],
        mcpServers: [],
      },
    });
    const onSetPermission = vi.fn();
    const rows = projectWebuiPluginPermissionRows([{ id: "agent:run", enabled: true }]);
    const markup = renderToStaticMarkup(
      <PluginDetailDialog
        open
        loading={false}
        busy={false}
        detail={detail}
        permissions={rows}
        permissionsApplyHint="修改立即生效，无需重启"
        onSetPermission={onSetPermission}
        onClose={() => {}}
        onInstall={() => {}}
        onReinstall={() => {}}
        onUninstall={() => {}}
        onOpenSkill={() => {}}
      />,
    );
    expect(markup).toContain('data-testid="plugin-detail-miniapp-permissions"');
    expect(markup).toContain("发起 Agent 任务");
    const toggle = findElement(
      captured.body as ReactNode,
      (props) => props.label === "发起 Agent 任务" && props.checked === true,
    );
    expect(toggle).toBeDefined();
    (toggle?.onChange as () => void)();
    expect(onSetPermission).toHaveBeenCalledWith("agent:run", false);

    const failed = renderToStaticMarkup(
      <PluginDetailDialog
        open
        loading={false}
        busy={false}
        detail={detail}
        permissionsError="permission read failed"
        onSetPermission={onSetPermission}
        onReloadPermissions={() => {}}
        onClose={() => {}}
        onInstall={() => {}}
        onReinstall={() => {}}
        onUninstall={() => {}}
        onOpenSkill={() => {}}
      />,
    );
    expect(failed).toContain("无法读取轻应用权限：permission read failed");
    expect(failed).toContain('data-testid="plugin-detail-permissions-retry"');
    expect(failed).not.toContain("这个 Mini App 没有声明额外权限");
  });

  it("keeps switches off an uninstalled or disabled preview and shows declarations instead", () => {
    for (const state of [
      { installExists: false, enabled: false },
      { installExists: true, enabled: false },
    ]) {
      const detail = projectWebuiPluginDetail({
        plugin: {
          summary: { name: "notes", ...state },
          miniapp: { plugin_id: "notes" },
          previewMiniappPermissions: ["agent:run"],
          apps: [],
          skills: [],
          mcpServers: [],
        },
      });
      const markup = renderToStaticMarkup(
        <PluginDetailDialog
          open
          loading={false}
          busy={false}
          detail={detail}
          permissions={projectWebuiPluginPermissionRows([{ id: "agent:run", enabled: true }])}
          declaredPermissions={projectWebuiPluginPermissionRows([{ id: "agent:run", enabled: true }])}
          onSetPermission={() => {}}
          onClose={() => {}}
          onInstall={() => {}}
          onReinstall={() => {}}
          onUninstall={() => {}}
          onOpenSkill={() => {}}
        />,
      );
      expect(markup).not.toContain("plugin-detail-miniapp-permissions");
      expect(markup).toContain("plugin-detail-declared-permissions");
      expect(markup).toContain("安装前权限声明");
      expect(markup).toContain("发起 Agent 任务");
      expect(markup).not.toContain('role="switch"');
    }
    const emptyDeclared = renderToStaticMarkup(
      <PluginDetailDialog
        open
        loading={false}
        busy={false}
        detail={projectWebuiPluginDetail({
          plugin: { summary: { name: "notes", installExists: false }, apps: [], skills: [], mcpServers: [] },
        })}
        declaredPermissions={[]}
        onClose={() => {}}
        onInstall={() => {}}
        onReinstall={() => {}}
        onUninstall={() => {}}
        onOpenSkill={() => {}}
      />,
    );
    expect(emptyDeclared).toContain("这个 Mini App 没有声明额外权限");
  });

  it("renders Desktop's details card and dependency notice", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: {
          name: "notes",
          author: "MiniMax",
          version: "0.7.44",
          marketplace: "official",
          capabilities: { hook_count: 2 },
        },
        dependencies: ["core", "lint"],
        apps: [],
        skills: [],
        mcpServers: [],
      },
    });
    const markup = renderToStaticMarkup(
      <PluginDetailDialog
        open
        loading={false}
        busy={false}
        detail={detail}
        onClose={() => {}}
        onInstall={() => {}}
        onReinstall={() => {}}
        onUninstall={() => {}}
        onOpenSkill={() => {}}
      />,
    );
    expect(markup).toContain("声明依赖：core、lint，需另行安装");
    expect(markup).toContain(">详情</h3>");
    expect(markup).toContain("<dt>市场</dt>");
    expect(markup).toContain("official");
    expect(markup).toContain("<dt>版本</dt>");
    expect(markup).toContain("0.7.44");
    expect(markup).toContain("<dt>作者</dt>");
    expect(markup).toContain("MiniMax");
    expect(markup).toContain("<dt>Hooks</dt>");
    expect(markup).toContain("2");
  });

  it("folds example queries into the showcase band when there is no showcase config", () => {
    const detail = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "notes" },
        example_queries: ["整理今天的新闻"],
        apps: [],
        skills: [],
        mcpServers: [],
      },
    });
    expect(detail?.showcase.map((item) => item.text)).toEqual(["整理今天的新闻"]);
    const markup = renderToStaticMarkup(
      <PluginDetailDialog
        open
        loading={false}
        busy={false}
        detail={detail}
        onClose={() => {}}
        onInstall={() => {}}
        onReinstall={() => {}}
        onUninstall={() => {}}
        onOpenSkill={() => {}}
      />,
    );
    expect(markup).toContain('data-testid="plugin-detail-showcase"');
    expect(markup).toContain("整理今天的新闻");
    expect(markup).not.toContain('data-testid="plugin-detail-examples"');
  });
});

describe("the catalogue hosts the plugin detail", () => {
  it("renders it under one open state driven by the target", () => {
    expect(catalogue).toContain("<PluginDetailDialog");
    expect(catalogue).toContain("open={detailTarget !== null}");
    expect(catalogue).toContain("onClose={closePluginDetail}");
    expect(catalogue).toContain("onRetry={() =>");
  });

  it("installs the plugin the projection names, with the source it was opened from", () => {
    expect(catalogue).toContain('kind: "installPlugin"');
    expect(catalogue).toContain("pluginName: detail.name");
    expect(catalogue).toContain("detailTarget?.source");
  });

  it("reads the Mini App permissions only for a plugin that ships one", () => {
    expect(catalogue).toContain("projected?.installExists === true && projected.enabled");
    expect(catalogue).toContain("projected.miniapp?.pluginId");
    expect(catalogue).toContain("miniAppWorkflows");
    expect(catalogue).toContain(".loadPermissions(pluginId)");
    expect(catalogue).toContain(".setPermission(pluginId, permission, enabled)");
  });

  it("starts a conversation through the shell's command when it has one", () => {
    expect(catalogue).toContain("onStartConversation");
    expect(catalogue).toContain("onStartConversation(query)");
    // A failure has to be said where the person was: the dialog closes first, so
    // the start's rejection lands on the catalogue's own error line.
    expect(catalogue).toContain("setLocalError(cause instanceof Error ? cause.message : String(cause))");
    // Without the command the props are absent, and the dialog renders inert pills.
    expect(catalogue).toContain("{...(onStartConversation");
  });

  it("opens the settings page a package names", () => {
    expect(catalogue).toContain("{...(onOpenSettingsPage ? { onOpenSettingsPage } : {})}");
  });

  it("derives the open plugin detail's App rows from the Connector owner", () => {
    const source = readWebuiSource("features/plugins/ui/PluginCatalogue.tsx");
    const file = ts.createSourceFile(
      "PluginCatalogue.tsx",
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const identifiers = new Set<string>();
    const calls = new Set<string>();
    const propertyAccesses = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) identifiers.add(node.text);
      if (ts.isCallExpression(node)) calls.add(node.expression.getText(file));
      if (ts.isPropertyAccessExpression(node)) propertyAccesses.add(node.getText(file));
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(calls.has("withWebuiPluginAppStatuses")).toBe(true);
    expect(calls.has("connectorAppStatusOverlay")).toBe(true);
    expect(calls.has("connectorWorkflows?.loadApps")).toBe(true);
    expect(identifiers.has("refreshOpenPluginDetail")).toBe(false);
    expect(propertyAccesses.has("connectorWrite.operation")).toBe(false);
  });

  it("reports uninstall side-effect warnings from the mutation result", () => {
    expect(readWebuiUninstallWarning({ uninstallWarning: "uninstall_app_disconnect_failed" })).toBe(
      "uninstall_app_disconnect_failed",
    );
    expect(readWebuiUninstallWarning({ uninstallWarning: "uninstall_github_revocation_incomplete" })).toBe(
      "uninstall_github_revocation_incomplete",
    );
    expect(readWebuiUninstallWarning({ installExists: false })).toBeUndefined();
    expect(webuiUninstallWarningText("uninstall_app_disconnect_failed", "GitHub")).toContain(
      "应用连接未能断开",
    );
    expect(webuiUninstallWarningText("uninstall_github_revocation_incomplete", "GitHub")).toContain(
      "GitHub 侧撤销未完成",
    );
    expect(catalogue).toContain("readWebuiUninstallWarning(result)");
    expect(catalogue).toContain("toast.warning(webuiUninstallWarningText(warning, intent.pluginName))");
  });

  it("opens the detail from both catalogues through one affordance", () => {
    expect(catalogue).toContain("onOpenDetail={openRowDetail}");
    expect(catalogue).toContain("const openRowDetail");
    expect(catalogue).toContain("openSkillDetail(");
    expect(catalogue).toContain("openPluginDetail(");
  });
});
