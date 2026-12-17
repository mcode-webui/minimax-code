/**
 * The Launchpad section's host gate.
 *
 * Rendering is server-side here: the section's data read is an effect, and what
 * this file proves is the wiring decision — a host with the five commands renders
 * the entry, and a host without them renders nothing rather than a form that
 * would fail on submit.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MiniAppLaunchpadSection } from "../../src/client/features/miniapp/ui/MiniAppLaunchpad.public.js";
import { WebuiPortSlicesProvider } from "../../src/client/bindings/port-slices-context.js";
import { webuiMiniAppPublishUrl } from "../../src/shared/miniapp-links.js";
import type { WebuiPortSlices } from "../../src/client/application/port-slices.js";

const command = async () => undefined as never;

function slices(miniapp: Record<string, unknown>): WebuiPortSlices {
  return { miniapp } as unknown as WebuiPortSlices;
}

describe("the Mini App publish link", () => {
  it("uses the agent site of the account's region, not one global URL", () => {
    expect(webuiMiniAppPublishUrl(undefined)).toBe(
      "https://agent.minimax.cn/docs/code/agents/miniapp-overview",
    );
    expect(webuiMiniAppPublishUrl("cn")).toBe(
      "https://agent.minimax.cn/docs/code/agents/miniapp-overview",
    );
    expect(webuiMiniAppPublishUrl("en")).toBe(
      "https://agent.minimax.io/docs/code/agents/miniapp-overview",
    );
  });
});

describe("the Launchpad section", () => {
  it("renders the creation entry when the host exposes the commands", () => {
    const html = renderToStaticMarkup(
      createElement(
        WebuiPortSlicesProvider,
        {
          slices: slices({
            listMiniAppLaunchpad: async () => ({ creations: [] }),
            startMiniAppCreation: command,
            stopMiniAppCreation: command,
            removeMiniAppCreation: command,
          }),
          children: createElement(MiniAppLaunchpadSection),
        },
      ),
    );

    expect(html).toContain('data-testid="miniapp-launchpad"');
    expect(html).toContain('data-testid="miniapp-launchpad-open"');
    expect(html).toContain('data-testid="miniapp-launchpad-publish"');
  });

  it("renders nothing when the host has no Launchpad cell", () => {
    const html = renderToStaticMarkup(
      createElement(
        WebuiPortSlicesProvider,
        { slices: slices({}), children: createElement(MiniAppLaunchpadSection) },
      ),
    );

    expect(html).toBe("");
  });

  it("renders the ideas entry only when the host exposes suggestion ideas", () => {
    const withIdeas = renderToStaticMarkup(
      createElement(
        WebuiPortSlicesProvider,
        {
          slices: slices({
            listMiniAppLaunchpad: async () => ({ creations: [] }),
            startMiniAppCreation: command,
            stopMiniAppCreation: command,
            removeMiniAppCreation: command,
            suggestMiniAppCreationIdeas: async () => ({ ideas: [] }),
          }),
          children: createElement(MiniAppLaunchpadSection),
        },
      ),
    );
    expect(withIdeas).toContain('data-testid="miniapp-launchpad-suggest-ideas"');
    expect(withIdeas).toContain("根据近期对话生成建议");

    const withoutIdeas = renderToStaticMarkup(
      createElement(
        WebuiPortSlicesProvider,
        {
          slices: slices({
            listMiniAppLaunchpad: async () => ({ creations: [] }),
            startMiniAppCreation: command,
            stopMiniAppCreation: command,
            removeMiniAppCreation: command,
          }),
          children: createElement(MiniAppLaunchpadSection),
        },
      ),
    );
    expect(withoutIdeas).not.toContain('data-testid="miniapp-launchpad-suggest-ideas"');
  });
});
