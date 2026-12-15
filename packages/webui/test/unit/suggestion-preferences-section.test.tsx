import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SuggestionPreferencesSection } from "../../src/client/features/settings/ui/SuggestionPreferencesSection.js";

describe("SuggestionPreferencesSection markup", () => {
  it("renders both Desktop switches with their copy and unavailable state", () => {
    const markup = renderToStaticMarkup(<SuggestionPreferencesSection />);
    expect(markup).toContain('data-testid="suggestion-preferences-section"');
    expect(markup).toContain('data-testid="prompt-suggestion-switch-row"');
    expect(markup).toContain('data-testid="miniapp-suggestion-switch-row"');
    expect(markup).toContain("下一句建议（Beta）");
    expect(markup).toContain(
      "回复结束后，在输入框中给出一句可以接着发送的建议，按 Tab、→、Enter 或点击建议后的“Tab 填入”即可填入。会额外消耗少量额度。",
    );
    expect(markup).toContain("轻应用创建建议");
    expect(markup).toContain(
      "任务结束后，在对应回复下推荐适合做成轻应用的方案。不影响轻应用页中的推荐和手动创建。此开关按当前登录账号保存，只在这台机器上生效。",
    );
    expect(markup).toContain('data-testid="prompt-suggestion-settings-unavailable"');
    expect(markup).toContain('data-testid="miniapp-suggestion-settings-unavailable"');
    expect(markup).toMatch(
      /<button(?=[^>]*aria-checked="false")(?=[^>]*data-testid="prompt-suggestion-switch")(?=[^>]*disabled="")[^>]*>/u,
    );
    expect(markup).toMatch(
      /<button(?=[^>]*aria-checked="false")(?=[^>]*data-testid="miniapp-suggestion-switch")(?=[^>]*disabled="")[^>]*>/u,
    );
  });

  it("hides unavailable notices when both capabilities are provided", () => {
    const markup = renderToStaticMarkup(
      <SuggestionPreferencesSection
        getPromptSuggestionEnabled={() => Promise.resolve(true)}
        setPromptSuggestionEnabled={({ enabled }) => Promise.resolve(enabled)}
        getMiniAppSuggestionEnabled={() => Promise.resolve(true)}
        setMiniAppSuggestionEnabled={({ enabled }) => Promise.resolve(enabled)}
      />,
    );
    expect(markup).not.toContain('data-testid="prompt-suggestion-settings-unavailable"');
    expect(markup).not.toContain('data-testid="miniapp-suggestion-settings-unavailable"');
    expect(markup).toContain('data-testid="prompt-suggestion-switch"');
    expect(markup).toContain('data-testid="miniapp-suggestion-switch"');
  });
});
