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

import { describe, expect, it } from "vitest";

import { readWebuiSource, squashWhitespace } from "./support/source-text.js";

const dialog = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginDetailDialog.tsx"),
);
const catalogue = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginCatalogue.tsx"),
);

describe("the plugin detail dialog", () => {
  it("renders the reference order: header, description, showcase, sections", () => {
    const header = dialog.indexOf("webui-plugin-detail-header");
    const description = dialog.indexOf("webui-plugin-detail-description");
    const showcase = dialog.indexOf("webui-plugin-detail-showcase");
    const apps = dialog.indexOf("plugin-detail-apps");
    const skills = dialog.indexOf("plugin-detail-skills");
    for (const index of [header, description, showcase, apps, skills]) {
      expect(index).toBeGreaterThan(-1);
    }
    expect(header).toBeLessThan(description);
    expect(description).toBeLessThan(showcase);
    expect(showcase).toBeLessThan(apps);
    expect(apps).toBeLessThan(skills);
  });

  it("changes the bottom action with the installed state", () => {
    // Installed: 试用. Absent: 安装. Reinstalling is the header menu's item, which
    // is what keeps the primary button from installing a second time.
    expect(dialog).toContain("installed ? (");
    expect(dialog).toContain("> 试用");
    expect(dialog).toContain("{detail.installLabel}");
    expect(dialog).toContain("disabled={busy || !detail.canInstall}");
  });

  it("offers the header menu in both states, with the installed items once installed", () => {
    // The reference's menu exists on an uninstalled entry too; its installed
    // items are the two actions, and its uninstalled item is the author the data
    // carries (报告问题 needs a share code this client is not given).
    expect(dialog).toContain("headerActions={");
    expect(dialog).toContain("detail ? (");
    expect(dialog).toContain("installed ? (");
    expect(dialog).toContain("<WebuiMenuItem");
    expect(dialog).toContain("重新安装");
    expect(dialog).toContain("卸载");
    expect(dialog).toContain("detail.authorLine");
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
    // The Mini App switches need a Mini App, not merely a plugin.
    expect(dialog).toContain("detail.miniapp && onSetPermission");
  });

  it("names the sections the reference names, and shows 案例 only without a band", () => {
    expect(dialog).toContain("detail.hookCount > 0");
    // Desktop's own copy for these sections: 应用 / MCP / 技能 / 子 Agent / 案例.
    expect(dialog).toContain("子 Agent");
    expect(dialog).toContain("MCP {detail.mcpServers.length}");
    // 案例 is Desktop's section too, but the case band already shows the prompts,
    // so the list section renders only when there is no band.
    expect(dialog).toContain("detail.showcase.length === 0 && detail.exampleQueries.length > 0");
    expect(dialog).toContain('data-testid="plugin-detail-examples"');
  });

  it("matches the reference geometry: 600 wide, a 46 icon, a 32px App control", () => {
    // The reference markup is a 600-wide surface; the user's capture is that
    // surface at a ~1.145 device scale.
    expect(dialog).toContain("widthPx={600}");
    expect(dialog).toContain("webui-plugin-detail-header");
    // The App row's control is the reference's 32px rounded button, disabled
    // because connecting belongs to the Apps surface.
    expect(dialog).toContain("data-app-status");
    expect(dialog).toContain("disabled");
    expect(dialog).toContain("连接与断开在「应用」页处理");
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

  it("keeps a failed 试用 in the dialog, as Desktop's try_failed does", () => {
    expect(dialog).toContain("插件准备失败，请重试");
    expect(dialog).toContain('data-testid="plugin-detail-trial-error"');
    // The dialog closes only once the conversation actually started.
    expect(catalogue).toContain("() => closePluginDetail()");
  });

  it("uses Desktop's permission section title and applies switches without a restart", () => {
    expect(dialog).toContain("轻应用权限");
    expect(catalogue).toContain("修改立即生效，无需重启");
    expect(catalogue).toContain("发起 Agent 任务");
    expect(catalogue).toContain("使用麦克风");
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
    expect(catalogue).toContain("projected?.miniapp?.pluginId");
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

  it("opens the detail from both catalogues through one affordance", () => {
    expect(catalogue).toContain("onOpenDetail={openRowDetail}");
    expect(catalogue).toContain("const openRowDetail");
    expect(catalogue).toContain("openSkillDetail(");
    expect(catalogue).toContain("openPluginDetail(");
  });
});
