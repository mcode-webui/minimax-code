import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ExtensionBand } from "../../src/client/features/extension/ui/ExtensionHost.public.js";
import {
  ExtensionCodeBlock,
  ExtensionMarkdownBody,
  isSafeExtensionHref,
} from "../../src/client/features/extension/ui/extension-markdown.js";
import type { WebuiExtensionResponse } from "../../src/shared/contracts/extension.js";

function ownerFor(view: WebuiExtensionResponse) {
  return {
    getSnapshot: () => ({
      status: "ready" as const,
      sessionId: "session-1",
      band: view.band,
      panes: view.panes,
      commands: view.commands,
    }),
    subscribe: () => () => undefined,
    read: async () => undefined,
    press: async () => undefined,
    closePane: async () => undefined,
    runCommand: async () => undefined,
  } as never;
}

describe("extension renderer", () => {
  it("renders markdown without raw HTML or images and keeps only safe links", () => {
    expect(isSafeExtensionHref("https://example.com/a")).toBe(true);
    expect(isSafeExtensionHref("http://localhost:4321/x")).toBe(true);
    expect(isSafeExtensionHref("http://example.com")).toBe(false);
    expect(isSafeExtensionHref("https://user:pass@example.com")).toBe(false);
    expect(isSafeExtensionHref("javascript:alert(1)")).toBe(false);

    const markup = renderToStaticMarkup(
      <ExtensionMarkdownBody
        text={[
          "**bold** `code` [safe](https://example.com) [bad](http://evil.test)",
          "![alt text](https://example.com/pic.png)",
          "<script>alert(1)</script>",
          "",
          "- one",
          "- two",
          "",
          "```ts",
          "const x = 1;",
          "```",
        ].join("\n")}
      />,
    );
    expect(markup).toContain("<strong>bold</strong>");
    expect(markup).toContain("webui-extension-md-code");
    expect(markup).toContain('href="https://example.com"');
    expect(markup).not.toContain("evil.test");
    expect(markup).not.toContain("<img");
    expect(markup).not.toContain("<script>");
    expect(markup).toContain("&lt;script&gt;");
    expect(markup).toContain("alt text");
    expect(markup).toContain("hljs");
    expect(markup).toContain("<li>one</li>");
  });

  it("highlights a Code block and exposes a wrap toggle when wrap is not fixed", () => {
    const auto = renderToStaticMarkup(
      <ExtensionCodeBlock source="const x = 1;" language="ts" />,
    );
    expect(auto).toContain("webui-extension-code-toggle");
    expect(auto).toContain('data-wrap="false"');
    expect(auto).toContain("hljs");
    const fixed = renderToStaticMarkup(
      <ExtensionCodeBlock source={"a long line"} language="text" wrap />,
    );
    expect(fixed).not.toContain("webui-extension-code-toggle");
    expect(fixed).toContain('data-wrap="true"');
  });

  it("renders hover scope attributes, icons, tone colors and maxLines on band rows", () => {
    const markup = renderToStaticMarkup(
      <ExtensionBand
        sessionId="session-1"
        owner={ownerFor({
          band: {
            rows: [
              {
                pluginId: "sprint-board",
                title: "Sprint Board",
                renderSeq: 7,
                tree: {
                  type: "Box",
                  props: { scope: "row", hover: { background: "accent", display: "show" } },
                  children: [
                    {
                      type: "Text",
                      props: { tone: "danger", maxLines: 2 },
                      children: ["A long status text"],
                    },
                    {
                      type: "Button",
                      props: {
                        label: "Refresh",
                        icon: "refresh",
                        onPress: { plugin: "sprint-board", handle: 3 },
                      },
                    },
                    {
                      type: "Link",
                      props: { href: "http://localhost:3000/path", label: "Local" },
                    },
                    {
                      type: "Link",
                      props: { href: "http://insecure.example", label: "Plain" },
                    },
                  ],
                },
              },
            ],
          },
          panes: [],
          commands: [
            {
              pluginId: "sprint-board",
              name: "tick",
              description: "Increment",
            },
          ],
          diagnostics: [],
        })}
      />,
    );
    expect(markup).toContain('data-extension-scope="row"');
    expect(markup).toContain('data-extension-hover="show"');
    expect(markup).toContain('-webkit-line-clamp:2');
    expect(markup).toContain("#e5484d");
    expect(markup).toContain("webui-extension-button-icon");
    expect(markup).toContain('href="http://localhost:3000/path"');
    expect(markup).not.toContain('href="http://insecure.example"');
  });
});
