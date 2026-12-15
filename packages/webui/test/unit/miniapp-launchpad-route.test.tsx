import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MiniAppLaunchpadPage } from "../../src/client/features/miniapp/ui/MiniAppLaunchpadPage.public.js";

describe("MiniAppLaunchpadPage markup", () => {
  it("renders the Launchpad page shell and the apps composition", () => {
    const markup = renderToStaticMarkup(<MiniAppLaunchpadPage />);
    expect(markup).toContain('data-testid="miniapp-launchpad-page"');
    expect(markup).toContain("Launchpad");
    expect(markup).toContain("从近期对话生成灵感，或用一句话创建轻应用。");
    expect(markup).toContain('data-testid="miniapp-apps"');
  });

  it("embeds inside the shell's main column without nesting a second main", () => {
    const markup = renderToStaticMarkup(<MiniAppLaunchpadPage embedded />);
    expect(markup).toContain('data-testid="miniapp-launchpad-page"');
    expect(markup).toContain("Launchpad");
    expect(markup).toContain('data-testid="miniapp-apps"');
    expect(markup).not.toContain("<main");
  });
});
