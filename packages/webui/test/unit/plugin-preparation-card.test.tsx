import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { WebuiPluginPreparationCard } from "../../src/client/features/interactions/ui/PluginPreparationCard.js";
import type {
  WebuiPluginPreparationReadiness,
  WebuiQuestionnaireRequest,
} from "../../src/shared/contracts/interactions.js";

const request: WebuiQuestionnaireRequest = {
  schemaVersion: 2,
  id: "ask_plugin_1",
  mode: "plugin-preparation",
  presentation: { replaceComposer: false, showProgress: false, allowBackNavigation: false },
  modePayload: {
    pluginPreparation: {
      pluginName: "feishu",
      reason: "汇总飞书群待办时需要它",
      requiredApps: ["feishu"],
    },
  },
  steps: [
    {
      id: "plugin-preparation",
      question: "汇总飞书群待办时需要它",
      options: [{ id: "ready", label: "Ready" }],
      selectionMode: 1,
      allowOther: false,
      otherPlaceholder: "",
      required: true,
    },
  ],
};

describe("plugin preparation card", () => {
  it("names the plugin and offers marketplace, not-now, don't-recommend and a readiness action", () => {
    const html = renderToStaticMarkup(
      <WebuiPluginPreparationCard
        request={request}
        onReady={async () => undefined}
        onDismiss={async () => undefined}
        onOpenPlugins={() => undefined}
        onDismissPlugin={async () => undefined}
      />,
    );

    expect(html).toContain("插件推荐");
    expect(html).toContain("feishu");
    expect(html).toContain("汇总飞书群待办时需要它");
    expect(html).toContain("去插件市场");
    expect(html).toContain("暂不");
    expect(html).toContain("不再推荐");
    expect(html).toContain("检查状态");
  });

  it("labels the primary action from the readiness it was given", () => {
    const preparation = request.modePayload!.pluginPreparation!;
    const withReadiness = (
      readiness: WebuiPluginPreparationReadiness,
    ): WebuiQuestionnaireRequest => ({
      ...request,
      modePayload: {
        ...request.modePayload,
        pluginPreparation: {
          ...preparation,
          readiness,
        },
      },
    });

    const install = renderToStaticMarkup(
      <WebuiPluginPreparationCard
        request={withReadiness("needs-install")}
        onReady={async () => undefined}
        onDismiss={async () => undefined}
        onInstallPlugin={async () => undefined}
      />,
    );
    expect(install).toContain("安装");
    expect(install).toContain("尚未安装");

    const enable = renderToStaticMarkup(
      <WebuiPluginPreparationCard
        request={withReadiness("needs-enable")}
        onReady={async () => undefined}
        onDismiss={async () => undefined}
        onEnablePlugin={async () => undefined}
      />,
    );
    expect(enable).toContain("启用");

    const connectWithoutWriter = renderToStaticMarkup(
      <WebuiPluginPreparationCard
        request={withReadiness("needs-app-connection")}
        onReady={async () => undefined}
        onDismiss={async () => undefined}
      />,
    );
    expect(connectWithoutWriter).toContain("去插件市场连接");

    const connectWithWriter = renderToStaticMarkup(
      <WebuiPluginPreparationCard
        request={withReadiness("needs-app-connection")}
        onReady={async () => undefined}
        onDismiss={async () => undefined}
        onConnectPluginApp={async () => "ready"}
      />,
    );
    expect(connectWithWriter).toContain("连接应用");
  });

  it("does not render a marketplace shortcut when the host cannot open it", () => {
    const html = renderToStaticMarkup(
      <WebuiPluginPreparationCard
        request={request}
        onReady={async () => undefined}
        onDismiss={async () => undefined}
      />,
    );

    expect(html).not.toContain("去插件市场");
    expect(html).toContain("检查状态");
  });
});
