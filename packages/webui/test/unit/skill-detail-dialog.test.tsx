// The skill detail dialog's markup contract.
//
// No DOM test framework lives in this package, so the two tabs' interaction and
// the portal mount cannot be observed here. What is asserted is the structure the
// dialog owns, on the source — the same approach `plugin-dialog-hosting.test.ts`
// takes for the catalogue's other dialogs:
//
//  1. both tabs read ONE string, so the preview and the code cannot drift;
//  2. an empty body states its reason instead of rendering an empty preview;
//  3. the header carries the facts the list projection drops (author, source,
//     use count), each only when it is present;
//  4. the action reflects the installed state.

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
    // `content` is the only body source: the preview passes it to the Markdown
    // renderer and the code tab prints the same value. No second read, no
    // second field.
    expect(dialog).toContain("<WebuiMarkdown source={content} />");
    expect(dialog).toContain("<code>{content}</code>");
    expect(dialog).not.toContain("contentSource");
  });

  it("offers both tabs over that string", () => {
    expect(dialog).toContain('{ value: "preview", label: "预览" }');
    expect(dialog).toContain('{ value: "code", label: "代码" }');
  });

  it("states why there is no content instead of an empty preview", () => {
    expect(dialog).toContain("暂无内容");
    expect(dialog).toContain("contentNote");
    // The preview is inside the `content` branch, so an empty body has none.
    const preview = dialog.indexOf("plugin-skill-detail-preview");
    const fallback = dialog.indexOf("暂无内容");
    expect(preview).toBeLessThan(fallback);
  });

  it("shows the header facts only when they are present", () => {
    for (const fact of ["header.author", "header.sourceLabel", "header.useCount"]) {
      expect(dialog, `${fact} is not guarded`).toContain(fact);
    }
  });

  it("reflects the installed state in its one action", () => {
    expect(dialog).toContain('header.installed ? "已添加" : "安装"');
    expect(dialog).toContain("disabled={busy || header.installed}");
  });

  it("states a failed read", () => {
    expect(dialog).toContain("<FeedbackError message={error} />");
  });
});

describe("the catalogue hosts the skill detail", () => {
  it("renders it under one open state driven by the target", () => {
    expect(catalogue).toContain("<SkillDetailDialog");
    expect(catalogue).toContain("open={skillTarget !== null}");
    expect(catalogue).toContain("onClose={closeSkillDetail}");
  });

  it("reads the body with includeBody so both tabs share one answer", () => {
    expect(catalogue).toContain("includeBody: true");
    expect(catalogue).toContain(".getSkill({");
  });

  it("installs only through a URL the row actually carries", () => {
    expect(catalogue).toContain("if (!skillTarget?.installUrl) return;");
    expect(catalogue).toContain('kind: "installSkill"');
  });

  it("keeps a stale answer out of the dialog that replaced it", () => {
    // The attachment identity is the request id: a slower answer for a previous
    // skill cannot fill this one.
    expect(catalogue).toContain("pluginPreviewRequestRef.current !== request");
  });
});
