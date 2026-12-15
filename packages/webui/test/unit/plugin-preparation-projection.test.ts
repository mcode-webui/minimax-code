import { describe, expect, it } from "vitest";

import {
  webuiPluginPreparationActionLabel,
  webuiPluginPreparationBlockedMessage,
  webuiPluginPreparationHint,
} from "../../src/client/features/interactions/projection/plugin-preparation.js";

describe("plugin preparation readiness projection", () => {
  it("names what is still missing", () => {
    expect(webuiPluginPreparationHint("needs-install")).toBe("尚未安装");
    expect(webuiPluginPreparationHint("needs-enable")).toBe("尚未启用");
    expect(webuiPluginPreparationHint("needs-app-connection")).toBe("需要连接应用");
    expect(webuiPluginPreparationHint("ready")).toBeUndefined();
  });

  it("blocks continue until the live detail is ready", () => {
    expect(webuiPluginPreparationBlockedMessage("needs-install")).toContain("安装");
    expect(webuiPluginPreparationBlockedMessage("needs-enable")).toContain("启用");
    expect(webuiPluginPreparationBlockedMessage("needs-app-connection")).toContain("连接");
    expect(webuiPluginPreparationBlockedMessage("unknown")).toContain("无法确认");
    expect(webuiPluginPreparationBlockedMessage("ready")).toBeUndefined();
  });

  it("names each primary action from readiness", () => {
    expect(webuiPluginPreparationActionLabel("needs-install")).toBe("安装");
    expect(webuiPluginPreparationActionLabel("needs-enable")).toBe("启用");
    expect(webuiPluginPreparationActionLabel("needs-app-connection")).toBe(
      "去插件市场连接",
    );
    expect(
      webuiPluginPreparationActionLabel("needs-app-connection", {
        canConnectApp: true,
      }),
    ).toBe("连接应用");
    expect(webuiPluginPreparationActionLabel("ready")).toBe("已就绪，继续");
    expect(webuiPluginPreparationActionLabel(undefined)).toBe("检查状态");
  });
});
