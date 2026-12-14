// The plugin detail dialog's markup contract.
//
// This package has no DOM test framework: the shared dialog mounts into a portal,
// so `renderToStaticMarkup` renders none of it. The behaviours that matter are
// therefore asserted on the source, which is how the catalogue's other dialogs are
// pinned (`plugin-dialog-hosting.test.ts`), and the projection those assertions
// assume is tested behaviourally in `plugin-detail-view.test.ts`.
//
// Four claims, each of which a careless edit would break:
//
//  1. the install action is the dialog's footer and is disabled only by busy or by
//     the projection's own verdict — never by an App's connection state;
//  2. an empty section is absent, because every section is guarded by its own
//     length rather than rendered and left blank;
//  3. the showcase pill is inert when no route into a composer exists, and says so
//     through `aria-disabled` instead of accepting a click that goes nowhere;
//  4. the post-install action waits for `installExists && enabled`.

import { describe, expect, it } from "vitest";

import { readWebuiSource, squashWhitespace } from "./support/source-text.js";

const dialog = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginDetailDialog.tsx"),
);
const catalogue = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginCatalogue.tsx"),
);

describe("the plugin detail dialog", () => {
  it("renders the reference order: header, description, showcase, sections", () => {
    const header = dialog.indexOf("webui-plugin-detail-title");
    const description = dialog.indexOf("webui-plugin-detail-description");
    const showcase = dialog.indexOf("webui-plugin-detail-showcase");
    const apps = dialog.indexOf("plugin-detail-apps");
    const skills = dialog.indexOf("plugin-detail-skills");
    for (const index of [header, description, showcase, apps, skills]) {
      expect(index).toBeGreaterThan(-1);
    }
    expect(header).toBeLessThan(description);
    expect(description).toBeLessThan(showcase);
    expect(showcase).toBeLessThan(apps);
    expect(apps).toBeLessThan(skills);
  });

  it("gates the install action on busy and the projection only", () => {
    // The footer's one action: `disabled` reads `busy` and `canInstall`, and
    // nothing about an App. The pending-App case is the reference screenshot.
    const footer = dialog.slice(
      dialog.indexOf("footer={"),
      dialog.indexOf("onClick={onInstall}"),
    );
    expect(footer.length).toBeGreaterThan(0);
    expect(footer).toContain("disabled={busy || !detail.canInstall}");
    expect(footer).not.toContain("apps");
    expect(footer).not.toContain("status");
  });

  it("omits a section whose row list is empty", () => {
    for (const section of ["apps", "skills", "mcpServers", "agents", "showcase"]) {
      expect(dialog, `${section} is not length-guarded`).toContain(
        `detail.${section}.length > 0`,
      );
    }
  });

  it("lets a showcase pill be inert without a route into a composer", () => {
    expect(dialog).toContain("onUseShowcase");
    expect(dialog).toContain("aria-disabled");
    // A pill never gets a click handler that ignores the missing route.
    expect(dialog).toContain("{...(onUseShowcase");
  });

  it("offers the post-install action only after the plugin is installed and enabled", () => {
    expect(dialog).toContain("detail.postInstall && detail.installExists && detail.enabled");
  });

  it("states a failed read and an empty answer differently", () => {
    expect(dialog).toContain("<FeedbackError message={error} />");
    expect(dialog).toContain("该插件暂无详情");
  });
});

describe("the catalogue hosts the plugin detail", () => {
  it("renders it under one open state driven by the target", () => {
    expect(catalogue).toContain("<PluginDetailDialog");
    expect(catalogue).toContain("open={detailTarget !== null}");
    expect(catalogue).toContain("onClose={closePluginDetail}");
  });

  it("installs the plugin the projection names, with the source it was opened from", () => {
    expect(catalogue).toContain('kind: "installPlugin"');
    expect(catalogue).toContain("pluginName: detail.name");
    expect(catalogue).toContain("detailTarget?.source");
  });

  it("opens the detail from both catalogues through one affordance", () => {
    expect(catalogue).toContain("onOpenDetail={openRowDetail}");
    expect(catalogue).toContain("const openRowDetail");
    // A skills row opens a skill, a plugin row opens a plugin.
    expect(catalogue).toContain("openSkillDetail(");
    expect(catalogue).toContain("openPluginDetail(");
  });

  it("gives the showcase no handle it cannot honour", () => {
    // No composer route exists in this layer, so the catalogue passes none and
    // the pills stay inert rather than reaching for a handler that is not there.
    expect(catalogue).not.toContain("onUseShowcase=");
  });
});
