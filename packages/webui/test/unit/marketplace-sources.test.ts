import { describe, expect, it } from "vitest";

import {
  describeMarketplaceRemoveFailure,
  isDirectoryMarketplaceSource,
} from "../../src/client/features/plugins/projection/marketplace-sources.js";

describe("marketplace source management text", () => {
  it("reports partial uninstalls instead of calling the removal a success", () => {
    expect(describeMarketplaceRemoveFailure({ removed: true })).toBeUndefined();
    expect(describeMarketplaceRemoveFailure(undefined)).toBeUndefined();
    expect(describeMarketplaceRemoveFailure({ removed: false })).toBe(
      "移除失败，市场源已保留。",
    );
    expect(
      describeMarketplaceRemoveFailure({
        removed: false,
        uninstalledPlugins: ["a@team"],
        failedPlugins: [{ pluginId: "b@team", errorCode: "X" }],
      }),
    ).toBe("已卸载 1 个，另有 1 个卸载失败，市场源已保留：b@team");
    expect(
      describeMarketplaceRemoveFailure({
        removed: false,
        failedPlugins: [{ pluginId: "b@team", errorCode: "X" }],
      }),
    ).toBe("有 1 个插件卸载失败，市场源已保留：b@team");
  });

  it("recognises a folder source so ref/sparse are not sent", () => {
    expect(isDirectoryMarketplaceSource("/abs/path")).toBe(true);
    expect(isDirectoryMarketplaceSource("~/plugins")).toBe(true);
    expect(isDirectoryMarketplaceSource("~")).toBe(true);
    expect(isDirectoryMarketplaceSource("C:\\plugins")).toBe(true);
    expect(isDirectoryMarketplaceSource("owner/repo")).toBe(false);
    expect(isDirectoryMarketplaceSource("https://github.com/o/r")).toBe(false);
  });
});
