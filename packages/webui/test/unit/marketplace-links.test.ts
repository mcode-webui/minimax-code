import { describe, expect, it } from "vitest";

import { webuiPluginPublishUrl } from "../../src/client/features/plugins/projection/marketplace-links.js";

describe("plugin publish destination", () => {
  it("uses the regional code site and the plugin submission guide", () => {
    expect(webuiPluginPublishUrl("cn")).toBe(
      "https://code.minimax.cn/docs/code/agents/plugin-submission",
    );
    expect(webuiPluginPublishUrl("intl")).toBe(
      "https://code.minimax.io/docs/code/agents/plugin-submission",
    );
    expect(webuiPluginPublishUrl(undefined)).toBe(
      "https://code.minimax.io/docs/code/agents/plugin-submission",
    );
  });
});
