// The 应用 page's truthfulness rules, asserted on the source because this
// package's unit environment has no DOM and the shared dialog renders into a
// portal. The behaviour behind them is covered in connector-workflows.test.ts
// and the browser spec connector-apps.spec.mjs.
//
// Three claims the review asked for:
//
//  1. A host without the Connector capability (no provider, or `canRead` false)
//     shows "未接入", never the empty-account state — "idle" is not "empty".
//  2. A failed tool read shows a failure with a retry, never the definite
//     "该应用没有报告可用的工具。" claim.
//  3. The plugin detail's App row opens the shared Connector detail dialog,
//     so the row is wired to the real getDetail/getStatus/listTools chain.

import { describe, expect, it } from "vitest";

import { readWebuiSource, squashWhitespace } from "./support/source-text.js";

const page = squashWhitespace(
  readWebuiSource("features/connectors/ui/ConnectorAppsPage.public.tsx"),
);
const dialog = squashWhitespace(
  readWebuiSource("features/connectors/ui/ConnectorAppDetailDialog.public.tsx"),
);
const pluginDialog = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginDetailDialog.tsx"),
);
const catalogue = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginCatalogue.tsx"),
);

describe("the connector apps page", () => {
  it("reports an unwired host as unavailable instead of an empty account", () => {
    expect(page).toContain(
      "const unavailable = !workflows || !workflows.canRead || listing.state === \"unavailable\";",
    );
    expect(page).toContain("listing.state === \"idle\" || listing.state === \"loading\"");
    expect(page.indexOf("connector-apps-unavailable")).toBeLessThan(
      page.indexOf("connector-apps-empty"),
    );
    // The effect must not treat "no owner" as a load that could reach a ready state.
    expect(page).toContain("if (!workflows) return;");
  });

  it("does not let a failed tool read read as an application with no tools", () => {
    expect(dialog).toContain("readConnectorToolsSection(toolsState, toolsErrorCode)");
    expect(dialog).toContain("connector-app-detail-tools-error");
    expect(dialog).toContain("工具列表读取失败");
    const errorBranch = dialog.indexOf("toolsSection.kind === \"error\"");
    const emptyBranch = dialog.indexOf("该应用没有报告可用的工具。");
    expect(errorBranch).toBeGreaterThan(-1);
    expect(emptyBranch).toBeGreaterThan(errorBranch);
    // The empty sentence lives only after the ready/empty check, not in the page.
    expect(dialog).toContain("tools.length === 0 ?");
  });

  it("shows Desktop's connect-to-view copy for 1406010011 instead of the error copy and retry", () => {
    expect(dialog).toContain("readConnectorToolsSection(toolsState, toolsErrorCode)");
    expect(dialog).toContain('data-testid="connector-app-detail-tools-requires-connect"');
    expect(dialog).toContain("{toolsSection.message}");
    expect(dialog).not.toContain("连接后查看权限操作项");
    const requiresConnect = dialog.indexOf("connector-app-detail-tools-requires-connect");
    const errorBranch = dialog.indexOf("toolsSection.kind === \"error\"");
    expect(requiresConnect).toBeGreaterThan(-1);
    expect(requiresConnect).toBeLessThan(errorBranch);
    const requiresConnectBranch = dialog.slice(requiresConnect, errorBranch);
    expect(requiresConnectBranch).toContain("{toolsSection.message}");
    expect(requiresConnectBranch).not.toContain("FeedbackError");
    expect(requiresConnectBranch).not.toContain("重试");
  });

  it("names the truncation when a provider reports more tools than it lists", () => {
    expect(dialog).toContain("仅显示前");
    expect(dialog).toContain("const VISIBLE_TOOLS = 20;");
  });

  it("uses the shared App row control copy instead of local labels", () => {
    expect(page).toContain("PLUGIN_APP_CONTROL_LABELS.reconnect");
    expect(page).toContain("PLUGIN_APP_CONTROL_LABELS.connect");
    expect(page).toContain("PLUGIN_APP_CONTROL_LABELS.connecting");
    expect(page).toContain("PLUGIN_APP_CONTROL_LABELS.disconnecting");
    expect(page).toContain("PLUGIN_APP_CONTROL_LABELS.disconnect");
    expect(dialog).toContain("PLUGIN_APP_CONTROL_LABELS.reconnect");
    expect(dialog).toContain("PLUGIN_APP_CONTROL_LABELS.disconnect");
    expect(pluginDialog).toContain("PLUGIN_APP_CONTROL_LABELS.connecting");
    expect(pluginDialog).toContain("pluginAppWriteResultCopy(");
    // Desktop's App detail control uses the locale status label, never a
    // runtime-supplied connect_button_text (which rendered an English 待连接
    // button as "Authorize").
    expect(page).not.toContain("connectButtonText");
    expect(dialog).not.toContain("connectButtonText");
    expect(page).not.toContain("等待授权");
    expect(dialog).not.toContain("等待授权");
    expect(pluginDialog).not.toContain("等待授权");
  });

  it("shows the GitHub App waiting copy in both shared write surfaces instead of a timeout", () => {
    expect(dialog).toContain("connectorWaitingCopy(write.waiting)");
    expect(page).toContain("connectorWaitingCopy(writeState.waiting)");
    expect(dialog).not.toContain("授权超时");
  });

  it("reads the settled write overlay and re-derives actions instead of trusting stale snapshot actions", () => {
    expect(dialog).toContain("connectorWriteStatusOverlay(");
    expect(dialog).toContain('statusView.key === "disconnected"');
    expect(dialog).not.toContain("app?.actions?.canDisconnect ?? connectedish");
    expect(dialog).not.toContain("app?.actions?.canConnect ?? statusView.key !== \"connected\"");
    expect(page).toContain("readConnectorSourceStatusView(");
    expect(page).not.toContain("app.actions?.canDisconnect ?? connectedish");
    expect(page).not.toContain("app.actions?.canConnect ?? status.key !== \"connected\"");
  });
});

describe("the plugin detail's App row", () => {
  it("opens the shared Connector detail from the row's name", () => {
    expect(pluginDialog).toContain("plugin-detail-app-open");
    expect(pluginDialog).toContain("onOpenApp");
    expect(pluginDialog).toContain("onClick={() => onOpenApp(app)}");
  });

  it("starts a connect from the App status control through the shared Connector workflow", () => {
    expect(pluginDialog).toContain('data-testid="plugin-detail-app-status"');
    expect(pluginDialog).toContain("onClick={onConnectApp ? () => onConnectApp(app) : undefined}");
    expect(pluginDialog).toContain("plugin-detail-app-connect-progress");
    expect(pluginDialog).toContain("plugin-detail-app-connect-result");
    expect(pluginDialog).toContain("plugin-detail-app-connect-error");
    expect(catalogue).toContain("connectorWorkflows?.beginConnect");
    expect(catalogue).toContain('origin: "plugin"');
    expect(catalogue).toContain("pluginName: detail.name");
    expect(catalogue).toContain("appWrite={connectorWrite}");
  });

  it("mounts the Connector detail dialog from the catalogue with the live provider", () => {
    expect(catalogue).toContain("WebuiConnectorAppDetailDialog");
    expect(catalogue).toMatch(/onOpenApp=\{\(app\)\s*=>/);
    expect(catalogue).toContain("provider={connectorAppTarget?.provider}");
    expect(catalogue).toContain('origin={connectorAppTarget?.origin ?? "plugin"}');
    // The Mini App permission panel reaches the same Connector detail through
    // the management origin, so OAuth/credential writes are allowed there.
    expect(catalogue).toContain("onOpenConnector={(provider) =>");
    expect(catalogue).toContain('origin: "management"');
  });
});
