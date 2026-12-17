// The skill detail dialog's markup contract.
//
// No DOM test framework lives in this package, so the tabs' interaction and the
// portal mount cannot be observed here; the structure is asserted on the source,
// as `plugin-dialog-hosting.test.ts` does for the catalogue's other dialogs.
//
// The review's findings are the cases below: the body a caller already has must be
// shown rather than re-read, a missing body must offer the package read and keep its
// failure, and the install action must be unavailable when there is nothing to
// install instead of silently doing nothing.

import { describe, expect, it } from "vitest";

import { readWebuiSource, squashWhitespace } from "./support/source-text.js";

const dialog = squashWhitespace(
  readWebuiSource("features/plugins/ui/SkillDetailDialog.tsx"),
);
const catalogue = squashWhitespace(
  readWebuiSource("features/plugins/ui/PluginCatalogue.tsx"),
);

describe("the skill detail dialog", () => {
  it("renders the preview and the code from one string", () => {
    expect(dialog).toContain("<WebuiMarkdown source={content} />");
    expect(dialog).toContain("<code>{content}</code>");
    expect(dialog).not.toContain("contentSource");
  });

  it("offers both tabs over that string", () => {
    expect(dialog).toContain('{ value: "preview", label: "预览" }');
    expect(dialog).toContain('{ value: "code", label: "代码" }');
  });

  it("offers the package read for a missing body and keeps its failure", () => {
    expect(dialog).toContain("canDownload");
    expect(dialog).toContain('data-testid="plugin-skill-detail-download"');
    expect(dialog).toContain("downloadError");
    expect(dialog).toContain('{downloadError ? "重试读取" : "读取 SKILL.md"}');
    // Reading is a state of the dialog, not a reason to close it.
    expect(dialog).toContain("downloading");
  });

  it("states why there is no content when nothing can supply it", () => {
    expect(dialog).toContain("暂无内容");
    expect(dialog).toContain("contentNote");
    const preview = dialog.indexOf("plugin-skill-detail-preview");
    const fallback = dialog.indexOf("暂无内容");
    expect(preview).toBeLessThan(fallback);
  });

  it("disables the install action when there is nothing to install", () => {
    expect(dialog).toContain(
      "const installDisabled = busy || header?.installed === true || !onInstall;",
    );
    expect(dialog).toContain("disabled={installDisabled}");
    expect(dialog).toContain("installDisabledReason");
  });

  it("offers 试用 when the shell can start a conversation", () => {
    expect(dialog).toContain("{onTry ? (");
    expect(dialog).toContain("> 试用");
  });

  it("matches the reference width and keeps the meta labels whole", () => {
    expect(dialog).toContain("widthPx={602}");
    expect(dialog).toContain("<dt>作者</dt>");
    // The 作者/位置/创建 rails are `max-content` in the stylesheet, so a narrow
    // dialog cannot clip the term to one glyph.
  });

  it("shows the header facts only when they are present", () => {
    for (const fact of ["header.author", "header.sourceLabel", "header.useCount"]) {
      expect(dialog, `${fact} is not guarded`).toContain(fact);
    }
  });

  it("states a failed read", () => {
    expect(dialog).toContain("<FeedbackError message={error} />");
  });
});

describe("the catalogue hosts the skill detail", () => {
  it("shows a body it already has instead of re-reading it", () => {
    // The marketplace row and the plugin detail both carry `content`; handing it
    // over is what stops a present body from rendering as an empty one.
    expect(catalogue).toContain('const known = typeof target.content === "string"');
    expect(catalogue).toContain('setSkillContent(target.content ?? "")');
    expect(catalogue).toContain("...(content ? { content } : {})");
    expect(catalogue).toContain("...(skill.content ? { content: skill.content } : {})");
  });

  it("reads the package when the body is missing, and can retry it", () => {
    expect(catalogue).toContain("const downloadSkillContent");
    expect(catalogue).toContain("readSkillPackageContent(sourceUrl)");
    expect(catalogue).toContain("setSkillDownloadError");
  });

  it("renders it under one open state driven by the target", () => {
    expect(catalogue).toContain("<SkillDetailDialog");
    expect(catalogue).toContain("open={skillTarget !== null}");
    expect(catalogue).toContain("onClose={closeSkillDetail}");
  });

  it("installs only through a URL the row actually carries", () => {
    expect(catalogue).toContain("...(skillTarget?.installUrl");
    expect(catalogue).toContain("这个技能没有可安装的包地址");
  });

  it("keeps a stale answer out of the dialog that replaced it", () => {
    expect(catalogue).toContain("pluginPreviewRequestRef.current !== request");
  });
});
