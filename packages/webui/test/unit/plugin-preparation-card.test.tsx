import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { WebuiPluginPreparationCard } from "../../src/client/features/interactions/ui/PluginPreparationCard.js";
import type { WebuiQuestionnaireRequest } from "../../src/shared/contracts/interactions.js";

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
  it("names the plugin and offers marketplace, continue and decline actions", () => {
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
    expect(html).toContain("已就绪，继续");
    expect(html).toContain("不再推荐");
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
    expect(html).toContain("已就绪，继续");
  });
});
