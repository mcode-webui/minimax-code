// Safety net — the shell stylesheet's structure.
//
// `webui-design-tokens.test.ts` guards the token surface and the compiled
// stylesheet's `var()` closure. This file guards the layer those assertions do
// not reach: the structural declarations and the at-rules a deduplication may
// touch when it collapses the two stacked generations of the same selector.
//
// Why it matters: `shell.css` defines 39 selectors more than once, and the
// winner is decided by cascade order. A deduplication that keeps the *wrong*
// declaration, or that deletes a `@media (prefers-reduced-motion: reduce)`
// override while keeping the base rule, produces a stylesheet that still parses
// and still contains every class name — the existing assertions would stay
// green. Every value below is copied from the current source, so such an edit
// fails here.
//
// This reads the SOURCE stylesheets, not `dist-webui/client/styles.css`, so it
// does not depend on `pnpm build:styles` having run.

import { describe, it, expect, beforeAll } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { SKELETON_CONTENT_MAX_WIDTH_PX } from "../../src/client/features/transcript/ui/TranscriptSkeletons.public.js";
import { WEBUI_LAYOUT_THRESHOLDS } from "../../src/client/ui/layout-thresholds.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const stylesDir = path.resolve(here, "../../src/client/styles");
const clientDir = path.resolve(here, "../../src/client");

/**
 * The class names the shared dropdown is given by its call sites.
 *
 * A popup is the shared layer's element: it is `position: fixed` and the
 * placement writes its `top`/`left`. The class a call site adds is the popup's
 * own class, so a rule that places it takes the placement away — and the
 * popup falls back into the page flow, a viewport below the reader.
 *
 * The list is read from the call sites rather than written out here, so a new
 * popup is covered the moment it is written.
 */
function dropdownPopupClasses(): string[] {
  const classes = new Set<string>();
  const files = readdirSync(clientDir, { recursive: true, encoding: "utf8" })
    .filter((entry) => entry.endsWith(".tsx"))
    .map((entry) => path.join(clientDir, entry));
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/<WebuiDropdown\b([\s\S]*?)\/>/gu)) {
      const className = match[1].match(/\bclassName="([^"]+)"/u);
      if (className) classes.add(className[1]);
    }
  }
  return [...classes];
}

interface CssRule {
  readonly selector: string;
  readonly body: string;
  /** At-rule preludes this rule is nested inside, outermost first. */
  readonly context: readonly string[];
}

function normalizeSelector(value: string): string {
  return value.replace(/\s+/gu, " ").trim();
}

/**
 * A brace-matching scanner rather than a full CSS parser: enough to answer
 * "what is the winning declaration for this selector", which is all the
 * cascade checks below need. Comments are skipped so a commented-out rule is
 * never mistaken for a live one.
 */
function parseRules(css: string): CssRule[] {
  const rules: CssRule[] = [];
  const context: string[] = [];
  let buffer = "";
  let index = 0;

  while (index < css.length) {
    const char = css[index];
    if (char === "/" && css[index + 1] === "*") {
      const end = css.indexOf("*/", index + 2);
      index = end < 0 ? css.length : end + 2;
      continue;
    }
    if (char === "{") {
      const prelude = normalizeSelector(buffer);
      buffer = "";
      if (prelude.startsWith("@")) {
        context.push(prelude);
        index += 1;
        continue;
      }
      let depth = 1;
      let cursor = index + 1;
      while (cursor < css.length && depth > 0) {
        const inner = css[cursor];
        if (inner === "/" && css[cursor + 1] === "*") {
          const end = css.indexOf("*/", cursor + 2);
          cursor = end < 0 ? css.length : end + 2;
          continue;
        }
        if (inner === "{") depth += 1;
        else if (inner === "}") depth -= 1;
        if (depth === 0) break;
        cursor += 1;
      }
      rules.push({
        selector: prelude,
        body: css.slice(index + 1, cursor),
        context: [...context],
      });
      index = cursor + 1;
      continue;
    }
    if (char === "}") {
      context.pop();
      buffer = "";
      index += 1;
      continue;
    }
    buffer += char;
    index += 1;
  }
  return rules;
}

function declaration(body: string, property: string): string | undefined {
  const match = body.match(
    new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+);`, "u"),
  );
  return match ? normalizeSelector(match[1]) : undefined;
}

let shellRules: CssRule[];
let transcriptCss: string;
let shellCss: string;
let indexCss: string;

/**
 * A rule that participates in the file's normal cascade: inside the
 * `@layer components` wrapper, but not inside a conditional at-rule. Rules
 * nested in `@media`, `@container` or `@supports` are a separate concern and
 * are asserted separately.
 */
function isCascading(rule: CssRule): boolean {
  return (
    rule.context.includes("@layer components") &&
    !rule.context.some(
      (entry) =>
        entry.startsWith("@media") ||
        entry.startsWith("@container") ||
        entry.startsWith("@supports") ||
        entry.startsWith("@keyframes"),
    )
  );
}

/** The rule that wins for a selector: the last cascading one. */
function winning(selector: string, rules: CssRule[] = shellRules): CssRule {
  const matches = rules.filter(
    (rule) => rule.selector === selector && isCascading(rule),
  );
  expect(
    matches.length,
    `no cascading rule found for ${selector}`,
  ).toBeGreaterThan(0);
  return matches[matches.length - 1];
}

function declarationsFor(selector: string, rules: CssRule[] = shellRules): string {
  return rules
    .filter((rule) => rule.selector === selector && isCascading(rule))
    .map((rule) => rule.body)
    .join("\n");
}

/** The selectors a rule targets: a rule may group several of them. */
function targetsOf(rule: CssRule): readonly string[] {
  return rule.selector.split(",").map((part) => part.trim());
}

/** Whether a rule targets the selector, naming it alone or in a group. */
function targets(rule: CssRule, selector: string): boolean {
  return targetsOf(rule).includes(selector);
}

/**
 * The value the cascade gives a property for a selector.
 *
 * A rule may group several selectors, and the declaration a reader cares
 * about may live in the grouped rule rather than in a rule that names the
 * selector on its own — a stylesheet that collapses three scroll areas into
 * one rule keeps the behaviour and loses the single-selector lookup. So the
 * lookup considers every rule that targets the selector, and among those the
 * last one that actually declares the property.
 */
function winningDeclaration(
  selector: string,
  property: string,
  rules: CssRule[] = shellRules,
): string | undefined {
  const declaring = rules.filter(
    (rule) =>
      targets(rule, selector) &&
      isCascading(rule) &&
      declaration(rule.body, property) !== undefined,
  );
  if (declaring.length === 0) return undefined;
  return declaration(declaring[declaring.length - 1]!.body, property);
}

/** Every declaration that reaches a selector, grouped rules included. */
function declarationsForTargeting(
  selector: string,
  rules: CssRule[] = shellRules,
): string {
  return rules
    .filter((rule) => targets(rule, selector) && isCascading(rule))
    .map((rule) => rule.body)
    .join("\n");
}

beforeAll(() => {
  indexCss = readFileSync(path.join(stylesDir, "index.css"), "utf8");
  // The rules under test are the shell's own population: the feature rules
  // live in their own business files rather than `shell.css`, so reading that
  // file alone would assert over the shared remainder only. The sources are
  // that file plus the business files — taken from the entry's import list so
  // this stays in step — and deliberately *not* the singleton files
  // (`tokens.css`, the single token authority, and
  // `transcript-widgets.css` / `plan-mode.css`), which would add rules the
  // assertions below never counted.
  const carved = new Set([
    "tokens.css",
    "transcript-widgets.css",
    "plan-mode.css",
  ]);
  const sources = [...indexCss.matchAll(/@import\s+"([^"]+\.css)"/gu)]
    .map((match) => match[1])
    .filter(
      (specifier) =>
        // Only the shell's own stylesheets count. A package stylesheet —
        // `katex/`, and now `@xterm/` — is not the shell's CSS: its rules sit
        // outside the components layer, so counting them would answer questions
        // the assertions below never asked.
        specifier.startsWith(".") &&
        !carved.has(specifier.replace(/^.*\//u, "")),
    )
    .map((specifier) => path.resolve(stylesDir, specifier));
  shellCss = sources.map((source) => readFileSync(source, "utf8")).join("\n");
  transcriptCss = readFileSync(
    path.resolve(stylesDir, "../features/transcript/ui/transcript-widgets.css"),
    "utf8",
  );
  shellRules = parseRules(shellCss);
});

describe("W0 · the section save button's three states", () => {
  it("is a black primary button, 76x30, and takes its states from the contract", () => {
    // Both personalization headers pass `variant: "black"`, a filled primary.
    // Its fill, its disabled state and its hover belong to the variant in
    // `client/styles/button.css`; the settings stylesheet used to restate all
    // three, which is the drift the shared contract removes. The assertions
    // moved with the declarations.
    const black = winning(".webui-mavis-button-black").body;
    expect(declaration(black, "background")).toBe(
      "var(--bg_interaction_primary_default)",
    );
    expect(declaration(black, "color")).toBe(
      "var(--text_label_primary_default)",
    );

    // The caller keeps the box: 76x30, no padding, the label centred.
    const geometry = winning(".webui-section-save-button").body;
    expect(declaration(geometry, "width")).toBe("76px");
    expect(declaration(geometry, "min-width")).toBe("76px");
    expect(declaration(geometry, "height")).toBe("30px");
    expect(declaration(geometry, "padding")).toBe("0");
    expect(declaration(geometry, "text-align")).toBe("center");
    expect(declaration(geometry, "line-height")).toBe("var(--line_height_20)");

    // The disabled state is the variant's: the fill
    // swaps to the inactive grey, the label stays and the control keeps its
    // opacity. The settings stylesheet's half-transparent override is gone.
    const disabled = winning(".webui-mavis-button-black:disabled").body;
    expect(declaration(disabled, "background")).toBe(
      "var(--bg_interaction_primary_inactive)",
    );
    expect(declaration(disabled, "opacity")).toBe("1");
    expect(declaration(disabled, "cursor")).toBe("not-allowed");

    // The live state lifts the fill; the dark theme dims the whole control.
    // There is deliberately no hover on a disabled control: it cannot act, so
    // it must not look like one that can.
    const hover = winning(".webui-mavis-button-black:hover:not(:disabled)").body;
    expect(declaration(hover, "background")).toBe(
      "var(--bg_interaction_primary_hover) !important",
    );
    const dark = winning(".dark .webui-mavis-button-black:hover:not(:disabled)")
      .body;
    expect(declaration(dark, "opacity")).toBe("0.8 !important");
  });
});

describe("W0 · the memory manager's header controls", () => {
  it("sizes the controls off the bundle: 26px, 8px apart, tertiary fill", () => {
    // Transcribed, not measured. The dialog's title row states all of it:
    // `size-[26px]`, `rounded-lg`, `gap-2`, and a rest fill of
    // `bg-bg_interaction_tertiary_default` that the hover rule replaces.
    //
    // That token is `--opacity_black_1_0` in the light theme, so the rest fill
    // is declared rather than left off: it is transparent here, and it is not
    // transparent in a theme that raises it. An earlier pass dropped the boxes
    // to 20px on a 4px gap from a dark capture whose two ink centres measured
    // 24px apart -- but a centre distance cannot pin a box size without knowing
    // the glyph inset, and the bundle states the box outright.
    const actions = winning(".webui-memory-manager-header-actions").body;
    expect(declaration(actions, "gap")).toBe("var(--spacing_8)");

    // The icon button is the shared contract (styles/button.css), not a
    // per-surface class string: the same 26px box, the same radius and the
    // same tertiary fill every header in the client draws. The bare variant
    // is a named sibling of the contract, so the box is read off the
    // contract's own rule rather than off whichever rule happens to come
    // last in the stylesheet.
    expect(winningDeclaration(".webui-icon-button", "width")).toBe("26px");
    expect(winningDeclaration(".webui-icon-button", "height")).toBe("26px");
    expect(winningDeclaration(".webui-icon-button", "border-radius")).toBe(
      "var(--radius_8)",
    );
    expect(winningDeclaration(".webui-icon-button", "background")).toBe(
      "var(--bg_interaction_tertiary_default)",
    );

    expect(
      winningDeclaration(".webui-icon-button:hover:not(:disabled)", "background"),
    ).toBe("var(--bg_interaction_tertiary_hover)");

    // Pressing a panel control must not leave a fill after hover ends.
    const restFills = shellRules
      .filter(isCascading)
      .filter((rule) => rule.selector.includes(".webui-icon-button"))
      .filter((rule) => rule.selector === ".webui-icon-button")
      .map((rule) => declaration(rule.body, "background"))
      .filter((value) => value !== undefined && value !== "transparent");
    expect(restFills).toEqual(["var(--bg_interaction_tertiary_default)"]);
  });

  it("parks the character count inside the editor, 14px off both edges", () => {
    // 1:1 off the dialog -- the digits sit 14px left of the
    // border and 14px above it, inside the field.
    //
    // On its own class, and the assertion is deliberately narrow. The count used
    // to ride on `.webui-personalization-meta`, whose shared rule carries
    // `width: 100%` for the 「path · size」 row. A scoped override only wins the
    // properties it declares, so the width survived: `position: absolute` +
    // `width: 100%` + `right: 14px` put the box's left edge at -14px, and
    // `space-between` then aligned the digits to it -- bottom left, inside 12px
    // of the shared padding, on top of the text. The fix was the class, not the
    // offsets; `width` below is what has to stay unset for that to hold.
    const count = winning(".webui-memory-manager-count").body;
    expect(declaration(count, "position")).toBe("absolute");
    expect(declaration(count, "right")).toBe("0");
    expect(declaration(count, "bottom")).toBe("0");
    // The whole reserved band, painted: it has to read as the count's row
    // rather than as a gap the summary text shows through.
    expect(declaration(count, "left")).toBe("0");
    expect(declaration(count, "height")).toBe("28px");
    expect(declaration(count, "background")).toBe("var(--bg_grouped_secondary)");
    expect(declaration(count, "justify-content")).toBe("flex-end");
    expect(declaration(count, "padding")).toBe("0 14px");
    expect(declaration(count, "color")).toBe("var(--text_default_tertiary)");
    // The band's bottom corners, paired with the editor's radius below. The band
    // paints after the textarea -- it is positioned, the textarea is not -- so an
    // opaque square band covered the editor's 12px corner curve and the corner
    // read as a right angle. Concentric with the editor's border box, because
    // `.webui-memory-manager-editor` has no padding or border and the textarea
    // has no margin: `right/bottom/left: 0` lands on the same box, so the outer
    // radius matches as-is with no 1px inset arithmetic.
    expect(declaration(count, "border-radius")).toBe(
      "0 0 var(--radius_12) var(--radius_12)",
    );

    // The shared rule must not reach it. If a future edit puts the shared class
    // back on the element, the scoped rules here stop winning by default and
    // the count drifts to the bottom left again.
    const shared = winning(".webui-personalization-meta").body;
    expect(declaration(shared, "width")).toBe("100%");
  });

  it("sizes the dialog editor from the shared large control, with room for the count", () => {
    // The dialog's editor is a shared `WebuiTextarea` at `controlSize="large"`:
    // the box comes from the shared size, and the dialog reserves only the row
    // its character count draws in. The scoped `field-sizing` pair that used to
    // size this one editor is gone, so what is pinned here is the size it takes
    // from the contract plus the padding its own count needs.
    const large = winning(".webui-control--large").body;
    expect(declaration(large, "min-height")).toBe("360px");
    const multiline = winning(".webui-control--multiline").body;
    expect(declaration(multiline, "resize")).toBe("vertical");
    const count = winning(".webui-memory-manager-textarea").body;
    expect(declaration(count, "padding-bottom")).toBe("28px");
  });

  it("keeps the dialog editor on the shared bordered control", () => {
    // One control contract, one border: the dialog's editor is a `.webui-control`
    // like every other field, and the state it shows on focus is the shared
    // recoloured border rather than a per-dialog ring.
    const base = winning(".webui-control").body;
    expect(declaration(base, "border")).toBe("1px solid var(--border_default)");
    expect(declaration(base, "border-radius")).toBe("9px");
    const focus = winning(".webui-control:focus").body;
    expect(declaration(focus, "border-color")).toBe("var(--border_accent)");
    expect(declaration(focus, "box-shadow")).toBe("none");
  });
  it("separates the dialog's footer with space, not a rule", () => {
    // The last row is `flex justify-between`: the timestamp on the
    // left, 取消/保存 on the right, 20px from the editor above and 16px between
    // the two buttons. There is no divider -- the gap is the divider.
    const footer = winning(".webui-dialog-footer.webui-memory-manager-footer").body;
    expect(declaration(footer, "justify-content")).toBe("space-between");
    // The divider and padding belong to the shared shell footer.
    expect(declaration(footer, "border-top")).toBeUndefined();
    expect(declaration(footer, "padding")).toBeUndefined();
    const sharedFooter = winning(".webui-dialog-footer").body;
    expect(declaration(sharedFooter, "padding")).toBe("var(--spacing_16) var(--spacing_24) var(--spacing_20)");

    const actions = winning(".webui-memory-manager-actions").body;
    expect(declaration(actions, "gap")).toBe("var(--spacing_16)");
  });
});

describe("W0 · stylesheet composition", () => {
  it("layers the stylesheets in the documented order", () => {
    const imports = [...indexCss.matchAll(/@import\s+"([^"]+)"/gu)].map(
      (match) => match[1],
    );
    // The shell's rules live in per-business files; the composition order below
    // is the documented one, and the layered order is what keeps the split
    // harmless (every file wraps its rules in `@layer components`).
    expect(imports).toEqual([
      "./tokens.css",
      // The wordmark's own font, carried by the client so the mark is drawn
      // the same way on every machine. A font declaration is not part of the
      // layered composition, so it sits next to the tokens.
      "./brand-font.css",
      // The shared contracts (ADR 0028): the motion foundations every surface
      // animates with, the field's own arrangement, the feedback family's
      // states, and the shell's own rules.
      "./motion.css",
      // The shared tooltip bubble: the one dark shape with an arrow that every
      // floating label draws. It comes before the surfaces that call it, so a
      // caller's own box wins over the shared shape.
      "./tooltip.css",
      "./field.css",
      // The avatar and the segmented control: two shared controls whose own
      // appearance travels with them rather than living in a caller.
      "./agent-avatar.css",
      "./segmented-control.css",
      "./feedback.css",
      // The notice (ADR 0030): drawn over the client, so it loads after the
      // shell and the surfaces it interrupts.
      "./toast.css",
      "./shell.css",
      // The shared menu-item contract: the row, its two slots and its states.
      "./menu-item.css",
      // The layout threshold contract (ADR 0025): the widths the client adapts
      // at, and the shell skeleton's own rules.
      "./layout.css",
      // The terminal's own stylesheet, brought in by the package that owns it
      // rather than copied into the shell's tree.
      "@xterm/xterm/css/xterm.css",
      // The shared dropdown surface: the look, the motion and the shape every
      // floating popup in the client shares.
      "./dropdown.css",
      // The shared modal shell: the scrim, the surface, its header, body and
      // footer, and the action slot's geometry.
      "./dialog.css",
      // The shared block surface: the hairline border over the soft layer that
      // a card in the main column is made of.
      "./card.css",
      // The published markdown renderer's appearance and the code palette.
      "./markdown.css",
      "../features/plugins/ui/plugins.css",
      // The 应用 page's connector rows and read-only detail body.
      "../features/connectors/ui/connectors.css",
      // The shared button contract: the base, the sizes and the variants.
      "./button.css",
      "../features/settings/ui/settings.css",
      "../features/models/ui/models.css",
      "../features/interactions/ui/interactions.css",
      "../features/composer/ui/composer.css",
      "../features/transcript/ui/transcript.css",
      "../features/sessions/ui/sessions.css",
      "../features/workspace/ui/workspace.css",
      "../features/miniapp/ui/miniapp-apps.css",
      "../features/design/ui/design.css",
      "../features/scheduling/ui/scheduling.css",
      "../features/space/ui/space.css",
      "../features/extension/ui/extension.css",
      "../features/workspace/ui/workspace-progress.css",
      "../features/browser/ui/browser.css",
      "../features/goal/ui/goal.css",
      "../features/account/ui/account.css",
      "../features/transcript/ui/transcript-widgets.css",
      "../features/interactions/ui/plan-mode.css",
      "../features/remote-control/ui/remote-control.css",
      // The 接入 IM tab's list/detail layout follows its own content width.
      "../features/channel/ui/channel.css",
      // The SSH terminal window's own rules: the terminal's title, its
      // connection state and the dark viewport it is drawn in.
      "../features/ssh/ui/ssh.css",
      "../features/lan-desktop/ui/lan-desktop.css",
      "../features/lan-hive/ui/lan-hive.css",
      "katex/dist/katex.min.css",
    ]);
  });

  it("emits the three tailwind directives exactly once each", () => {
    for (const directive of ["base", "components", "utilities"])
      expect(indexCss).toContain(`@tailwind ${directive};`);
    expect([...indexCss.matchAll(/@tailwind\s+\w+;/gu)]).toHaveLength(3);
  });

  it("wraps shell.css in the components layer", () => {
    expect(shellCss).toContain("@layer components {");
    // Every rule in the file is inside that layer, so none of them may sit at
    // the top level of the parsed output.
    expect(shellRules.filter((rule) => rule.context.length === 0)).toHaveLength(
      0,
    );
  });
});

describe("W0 · the wordmark's own font", () => {
  it("names the font files the client actually carries", () => {
    const fontCss = readFileSync(path.join(stylesDir, "brand-font.css"), "utf8");
    const urls = [...fontCss.matchAll(/url\("([^"]+)"\)/gu)].map((match) => match[1]);
    // Two faces: the mark is set at 700 and its lower line at 600.
    expect(urls).toHaveLength(2);
    for (const url of urls) {
      // The path is absolute: one stylesheet serves every surface, so a
      // relative path would resolve against the page rather than the font.
      expect(url.startsWith("/assets/fonts/brand/")).toBe(true);
      // The file has to be there. Nothing else in the gate checks that a URL
      // in a stylesheet resolves — the build copies what the script tells it
      // to, and the browser asks for the font and is answered with a 404,
      // which is a blank mark rather than a failure.
      expect(existsSync(path.join(clientDir, url))).toBe(true);
    }
  });

  it("asks for the wordmark's own face first and keeps the old faces behind it", () => {
    const workspaceCss = readFileSync(
      path.join(clientDir, "features/workspace/ui/workspace.css"),
      "utf8",
    );
    const rule = workspaceCss.match(/\.webui-workspace-launcher-wordmark\s*\{([^}]*)\}/u);
    expect(rule).not.toBeNull();
    const stack = rule?.[1].match(/font-family:\s*([^;]+);/u)?.[1] ?? "";
    const families = stack.split(",").map((family) => family.trim());
    // The bundled face comes first: it is the one that answers on every
    // machine, so the mark does not depend on what the host happens to have.
    expect(families[0]).toBe('"MiniMax Wordmark"');
    // The faces that came before are still behind it: if the font file does
    // not make it into an artifact, the mark is still drawn — just not in
    // its own face.
    expect(families).toContain('"Century Gothic"');
  });
});

describe("W0 · structural declarations W5 must preserve", () => {
  it("keeps the rail at its fixed width", () => {
    // The rail's width is the shell skeleton's, and it is declared once: the
    // markup used to carry `w-[240px]` as well, so the two had to keep
    // agreeing — a rail that is 240 in CSS but 256 in markup renders at
    // whichever wins, which is how the two drifted apart in the first place.
    expect(winningDeclaration(".webui-rail", "width")).toBe("240px");
    // The collapsed rail is narrower, and the collapsed state is carried by the
    // attribute the markup already publishes.
    expect(winningDeclaration('.webui-rail[data-webui-rail-width="64"]', "width")).toBe("64px");
  });

  it("reserves a right gutter for the progress panel that floats over the conversation", () => {
    expect(declarationsFor(".webui-session-layout")).toContain("min-height: 0");
    expect(declaration(winning(".webui-session-layout").body, "position")).toBe(
      "relative",
    );
    expect(declaration(winning(".webui-session-layout").body, "width")).toBe(
      "100%",
    );
    // The progress panel is a card that floats over the conversation's right
    // edge, and the conversation keeps a gutter for it so the card lands in
    // the gutter instead of on top of the text. Below the width the
    // conversation cannot spare the gutter, so the card closes itself rather
    // than float over the corner — and the gutter is dropped at the same
    // width, so the card is never open without a place of its own.
    expect(
      declaration(winning(".webui-session-has-progress-panel").body, "padding-right"),
    ).toBe("312px");
    expect(shellCss).toContain(
      `@media (max-width: ${WEBUI_LAYOUT_THRESHOLDS.progressPanelMinWidth - 1}px)`,
    );

    const viewport = winning(".webui-session-scroll-viewport");
    expect(declaration(viewport.body, "min-height")).toBe("0");
    expect(declaration(viewport.body, "flex")).toBe("1 1 auto");
    expect(declaration(viewport.body, "overflow-y")).toBe("auto");
    const sessionViewport = winning(
      ".webui-session-layout .webui-session-scroll-viewport",
    );
    expect(declaration(sessionViewport.body, "min-width")).toBe("0");
    expect(declaration(sessionViewport.body, "align-items")).toBe("stretch");

    // The card is anchored to the window, so the window is what decides how
    // much room it has, and the card keeps the shape it has always had.
    const progressMotion = winning(".webui-progress-panel-motion");
    expect(declaration(progressMotion.body, "position")).toBe("fixed");
    expect(declaration(progressMotion.body, "overflow")).toBe("hidden");
    expect(declaration(progressMotion.body, "max-width")).toBe(
      "min(288px, calc(100vw - 24px))",
    );
    const progressPanel = winning(".webui-progress-overview-panel");
    expect(declaration(progressPanel.body, "min-height")).toBe("0");
    const workspaceSectionTitle = winning(".webui-workspace-section-title");
    expect(declaration(workspaceSectionTitle.body, "padding")).toBe("0 var(--spacing_6)");
    // The disclosure is a shared header-size button now, so the label's type is
    // the button contract's and the feature rule keeps only the row's
    // arrangement. Asserting a font here would pin a value no rule declares.
    expect(declaration(workspaceSectionTitle.body, "font-size")).toBeUndefined();
    const headerButton = winning(".webui-mavis-button-header").body;
    expect(declaration(headerButton, "font-size")).toBe("13px");
    expect(declaration(headerButton, "line-height")).toBe("18.57px");
    expect(declaration(winning(".webui-progress-overview-main").body, "flex")).toBe("0 1 auto");
    const progressCard = winning(".webui-progress-overview-card");
    expect(declaration(progressCard.body, "height")).toBe("auto");
    expect(declaration(progressCard.body, "box-shadow")).toBe("none");
    expect(progressCard.body).toContain(
      "max-height: max(0px, min(560px, calc(100vh - 88px)))",
    );
    expect(progressCard.body).toContain(
      "max-height: max(0px, min(560px, calc(100dvh - 88px)))",
    );

    expect(declarationsFor(".webui-progress-overview-card.has-extended-content")).toHaveLength(0);
    const sectionTitleText = winning(".webui-workspace-section-title > [data-workspace-section-title]");
    expect(declaration(sectionTitleText.body, "flex")).toBe("1 1 auto");
    expect(declaration(sectionTitleText.body, "min-width")).toBe("0");
    expect(declaration(winning(".webui-progress-section").body, "height")).toBe("auto");
    expect(declaration(winning(".webui-progress-section").body, "max-height")).toBe("200px");
    expect(declaration(winning(".webui-progress-section.is-collapsed").body, "height")).toBe("auto");
    expect(declaration(winning(".webui-progress-section.webui-environment-panel").body, "height")).toBe("auto");
    expect(declaration(winning(".webui-progress-section.webui-environment-panel").body, "flex")).toBe("0 0 auto");
    const environmentLoading = winning(".webui-environment-loading");
    expect(declaration(environmentLoading.body, "min-height")).toBe("132px");
    expect(declaration(environmentLoading.body, "box-sizing")).toBe("border-box");
    // The progress scroll sits inside the shared disclosure's body now.
    const progressScroll = winning(
      ".webui-progress-section-body .webui-progress-scroll",
    );
    expect(declaration(progressScroll.body, "overflow-y")).toBe("auto");
    expect(declaration(progressScroll.body, "overflow-x")).toBe("hidden");
    expect(winningDeclaration(".webui-progress-scroll", "scrollbar-width")).toBe("none");
    expect(winningDeclaration(".webui-subagents-scroll", "scrollbar-width")).toBe("none");
    expect(winningDeclaration(".webui-progress-scroll", "scrollbar-gutter")).toBe("auto");
    expect(winningDeclaration(".webui-subagents-scroll", "scrollbar-gutter")).toBe("auto");
    expect(declarationsForTargeting(".webui-progress-scroll::-webkit-scrollbar")).toContain("display: none");
    expect(declarationsForTargeting(".webui-subagents-scroll::-webkit-scrollbar")).toContain("display: none");
    expect(
      declaration(winning(".webui-progress-section.is-collapsed").body, "flex-basis"),
    ).toBe("auto");

    const scroll = declarationsFor(
      ".webui-session-layout .webui-session-transcript-scroll",
    );
    expect(scroll).toContain("order: 1");
    expect(scroll).toContain("min-height: 0");
    expect(scroll).toContain("min-width: 0");
    expect(scroll).toContain("flex: 0 0 auto");
    expect(scroll).toContain("align-self: stretch");
    expect(scroll).toContain("overflow: visible");

    const emptyTranscript = winning(
      '.webui-session-layout .webui-session-transcript-scroll[data-webui-transcript-empty="true"]',
    );
    expect(declaration(emptyTranscript.body, "flex")).toBe("1 1 auto");

    const emptyMessageList = winning(
      '.webui-session-layout .webui-session-transcript-scroll[data-webui-transcript-empty="true"] .message-list',
    );
    expect(declaration(emptyMessageList.body, "flex")).toBe("1 1 auto");
    expect(declaration(emptyMessageList.body, "align-items")).toBe("center");
    expect(declaration(emptyMessageList.body, "justify-content")).toBe("center");

    const emptyState = winning(".webui-transcript-empty-state");
    expect(declaration(emptyState.body, "display")).toBe("flex");
    expect(declaration(emptyState.body, "align-items")).toBe("center");
    expect(declaration(emptyState.body, "justify-content")).toBe("center");
    expect(declaration(emptyState.body, "text-align")).toBe("center");

    const messageList = winning(".webui-session-layout .message-list");
    // Narrowed 768 → 736 together with the rail so the measure still clears
    // the collapsed rail plus the floating progress panel.
    expect(declaration(messageList.body, "max-width")).toBe("736px");
    expect(declaration(messageList.body, "margin-left")).toBe("auto");
    expect(declaration(messageList.body, "margin-right")).toBe("auto");
    expect(declaration(messageList.body, "min-width")).toBe("0");
  });

  it("keeps the loading skeletons on the message list's measure", () => {
    // The skeletons are the stand-in for the message list while history loads.
    // When `.message-list` was narrowed to 736px the skeletons were left at
    // 768px, so the transcript visibly jumped sideways as content landed — and
    // nothing failed, because the two numbers lived in different files.
    const messageListWidth = declaration(
      winning(".webui-session-layout .message-list").body,
      "max-width",
    );
    expect(messageListWidth).toBe(`${SKELETON_CONTENT_MAX_WIDTH_PX}px`);

    // And the skeletons must actually use that constant, not a literal that
    // can drift again.
    const skeletons = readFileSync(
      new URL(
        "../../src/client/features/transcript/ui/TranscriptSkeletons.public.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(skeletons).toContain("SKELETON_CONTENT_MAX_WIDTH_PX}px");
    expect(skeletons).not.toMatch(/max-w-\[\d+px\]/u);

    const liveStatus = winning(
      ".webui-session-layout .message-list > .webui-session-stream-status",
    );
    expect(declaration(liveStatus.body, "width")).toBe("100%");
    expect(declaration(liveStatus.body, "min-width")).toBe("0");
    expect(declaration(liveStatus.body, "align-self")).toBe("stretch");

    const message = winning(".webui-session-layout .webui-message");
    expect(declaration(message.body, "min-width")).toBe("0");
    expect(declaration(message.body, "max-width")).toBe("100%");

    const composer = winning(".webui-session-layout .webui-session-composer");
    expect(declaration(composer.body, "display")).toBe("contents");

    const bottomPadding = winning(
      ".webui-session-layout .webui-session-bottom-padding",
    );
    expect(declaration(bottomPadding.body, "height")).toBe(
      "var(--webui-composer-bottom-padding, 168px)",
    );

    const composerContent = winning(
      ".webui-session-layout .webui-session-composer-overlay > *",
    );
    expect(declaration(composerContent.body, "max-width")).toBe("768px");
    expect(declaration(composerContent.body, "margin-left")).toBe("auto");
    expect(declaration(composerContent.body, "margin-right")).toBe("auto");
  });

  it("keeps the workspace beside the session and preserves a right-side explorer", () => {
    const panel = winning(".webui-workspace-panel");
    expect(declaration(panel.body, "position")).toBe("relative");
    expect(declaration(panel.body, "flex")).toBe("0 1 50%");
    expect(declaration(panel.body, "width")).toBe("50%");
    // The panel may cover the full surface while the conversation retains its
    // own layout floor. The surface excludes the navigation rail.
    expect(declaration(panel.body, "min-width")).toBe("var(--webui-panel-min)");
    expect(declaration(panel.body, "max-width")).toBe("100%");
    expect(declaration(panel.body, "margin-left")).toBe(
      "min(0px, calc(100% - var(--webui-conversation-min) - var(--webui-workspace-width, 50%)))",
    );
    // The expanded panel is declared together with the covering one, so the
    // cascade lookup is the one that reads a grouped selector.
    // The panel covers its own container, which the container already pins to
    // the viewport — it is no longer pinned to the viewport itself.
    expect(winningDeclaration(".webui-workspace-panel.is-expanded", "position")).toBe("absolute");
    expect(winningDeclaration(".webui-workspace-panel.is-expanded", "inset")).toBe("0");
    expect(declaration(winning(".webui-workspace-panel-body").body, "display")).toBe("flex");
    expect(declaration(winning(".webui-workspace-file-tree-panel").body, "border-left")).toBe("1px solid var(--border_default)");
  });

  it("indents expanded workspace file-tree children", () => {
    const children = winning(".webui-file-tree-children");
    expect(declaration(children.body, "padding-left")).toBe("var(--spacing_12)");
  });

  it("keeps the markdown and code surfaces scrollable where they were", () => {
    expect(
      declaration(winning(".webui-markdown").body, "overflow-wrap"),
    ).toBe("anywhere");
    expect(declaration(winning(".webui-code-block").body, "overflow")).toBe(
      "hidden",
    );
    expect(declaration(winning(".webui-table-shell").body, "overflow-x")).toBe(
      "auto",
    );
  });

  it("keeps the base toggle switch's 40x20 track, and leaves the picker out of it", () => {
    // The base rule sizes the track with `flex: 0 0 40px`, which is the width
    // in a row container. The model picker's settings column needed a
    // column-scoped override to keep the 20px track from stretching into a
    // 40px circle — and that column is gone: the panel owns the thinking level
    // now, and it owns it with a slider rather than a switch. The base rule
    // stays untouched for the settings switches.
    const base = winning(".webui-toggle-switch");
    expect(declaration(base.body, "width")).toBe("40px");
    expect(declaration(base.body, "height")).toBe("20px");
    expect(declaration(base.body, "flex")).toBe("0 0 40px");

    expect(
      shellRules.filter((rule) => rule.selector.includes(".webui-model-detail-row")),
    ).toHaveLength(0);
  });

  it("keeps the model catalogue and its source chooser scrollable with shared hover feedback", () => {
    // The new picker has separate scrolling surfaces for models and sources.
    const catalogue = winning(".webui-model-catalog-scroll").body;
    expect(declaration(catalogue, "overflow-y")).toBe("auto");
    expect(declaration(catalogue, "scrollbar-width")).toBe("thin");
    expect(declaration(catalogue, "overscroll-behavior")).toBe("contain");
    expect(winningDeclaration(".webui-model-source-chooser", "overflow-y")).toBe("auto");
    for (const row of [".webui-model-catalog-row", ".webui-model-source-row"]) {
      const hover = winning(row + ":hover:not(:disabled)").body;
      expect(declaration(hover, "background")).toBe("var(--bg_interaction_tertiary_hover)");
      expect(declaration(hover, "color")).toBe("var(--text_label_tertiary_hover)");
    }
  });

  it("keeps the composer flyout inside the root menu's band", () => {
    // The flyout is pinned with `top: 0`. A `max-height` instead of a second
    // offset let a long skill list grow past the stack and off the viewport,
    // so the trailing rows were unreachable. `top`+`bottom: 0` pins both ends
    // to the stack, whose height is the root menu's.
    const flyout = winning(
      '.webui-composer-menu-stack > .webui-composer-menu[data-webui-composer-submenu]',
    );
    expect(declaration(flyout.body, "position")).toBe("absolute");
    expect(declaration(flyout.body, "top")).toBe("0");
    expect(declaration(flyout.body, "bottom")).toBe("0");
    expect(declaration(flyout.body, "overflow-y")).toBe("auto");
    // The root menu keeps its own placement: nothing in the flyout rule may
    // move it, and it must not be given a max-height shorter than the flyout.
    const root = winning(
      '.webui-composer-menu-stack > .webui-composer-menu[data-webui-composer-menu="root"]',
    );
    expect(declaration(root.body, "position")).toBe("relative");
    expect(declaration(root.body, "inset")).toBe("auto");
  });

  it("rounds both composer menus instead of squaring the touching corners", () => {
    // Squaring the seam made the flyout a right-angle panel. Both menus keep a
    // radius, so the seam rules must stay gone.
    const squaring = shellRules.filter((rule) =>
      rule.selector.includes("[data-webui-open-submenu]"),
    );
    expect(squaring).toEqual([]);

    // The radius is the shared dropdown surface's now — the composer menus are
    // dropdowns, so they declare no radius of their own.
    const menu = winning(".webui-composer-menu, .webui-composer-mention-menu");
    expect(declaration(menu.body, "border-radius")).toBeUndefined();
    const surface = winning(".webui-dropdown-popup");
    expect(declaration(surface.body, "border-radius")).toBe("12px");
  });
});

describe("W0 · at-rules and animations W5/W6 must not remove", () => {
  it("keeps every reduced-motion override and its animation-disabling body", () => {
    // An animation explicitly gated on no-preference never runs in reduced mode.
    const reducedMotion = shellRules.filter((rule) =>
      rule.context.some((entry) => /prefers-reduced-motion\s*:\s*reduce\b/u.test(entry)),
    );
    const spark = shellRules.find((rule) => rule.body.includes("animation: webui-range-shine"));
    expect(spark?.context.some((entry) => /prefers-reduced-motion\s*:\s*no-preference/u.test(entry))).toBe(true);

    // Six rules across the stylesheets the shell imports. Deleting one of
    // these is the failure mode this assertion exists for: the base rule would
    // keep animating for a user who asked for reduced motion. The exact list
    // is the point -- adding an animated rule without registering its override
    // here is the same defect, in the other direction.
    //
    // The list is short because the policy is shared: the motion foundations
    // collapse their own duration tokens, so every surface that reads a
    // duration token stops moving at once. The rules below are the ones that
    // do not read a token.
    expect(reducedMotion).toHaveLength(6);
    for (const rule of reducedMotion) {
      // Three ways to stop a motion, and all of them are the point. A rule
      // that names the property disables it outright; the motion foundations
      // instead collapse the duration tokens, which every surface that reads
      // a token inherits; and a spinner that runs on a timer stops its
      // iteration, which is the only way to stop an animation that must keep
      // being drawn. A surface that hard-codes a duration escapes the token
      // route, and the inventory gate is what covers it.
      const disables =
        /(?:animation|transition):\s*none/u.test(rule.body) ||
        /--webui-motion-duration-[a-z-]+:\s*0\.01ms/u.test(rule.body) ||
        /animation-iteration-count:\s*1/u.test(rule.body);
      expect(disables, rule.selector).toBe(true);
    }

    const selectors = reducedMotion.map((rule) => rule.selector).sort();
    expect(selectors).toEqual([
      // The account menu's daily check-in fly-out: it collapses and the
      // claimed day pulses, so both are named as one group.
      ".signin-card-collapsing, .signin-day-claimed-animation",
      // The shared dropdown surface: it enters and leaves with an animation, so
      // a reader who asked for reduced motion would otherwise watch every
      // popup in the client slide. The fly-out surface is the same sheet: it
      // carries the same motion, so it carries the same override.
      ".webui-dropdown-popup, .webui-dropdown-popup.is-leaving, .webui-flyout-surface",
      // The shared motion foundation stops its loading pulse after one pass.
      ".webui-motion-loading",
      // The TurnNavigator jump: the destination message flashes once, so
      // reduced motion replaces the flash with a steady highlight.
      ".webui-turn-jump-flash",
      // The motion foundations' own tokens: a reader who asked for less motion
      // gets durations near zero, which every surface that reads a duration
      // token inherits.
      ":root",
      // Disable both the staggered glow and the standalone block entrance.
      "[data-webui-reply-run][data-webui-reply-reveal], .webui-markdown-block-enter",
    ]);
  });

  it("keeps the shared surface's motion off the content", () => {
    // The shared surface used to enter with `translateY(-4px) scale(.98)`, and
    // that is what a reader saw as the TEXT moving: every label inside the
    // popup was drawn at 98% for the length of the animation and then drawn at
    // 100% again, so the words squashed and straightened themselves. The
    // motion slides, and a slide never changes the content's size.
    const steps = shellRules.filter((rule) =>
      rule.context.some((entry) => entry.startsWith("@keyframes webui-dropdown-")),
    );
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.body).not.toMatch(/scale\(/u);
    }
  });

  it("lets no popup class claim a position of its own", () => {
    // The shared layer owns the placement: the popup is `position: fixed` and
    // the placement writes its `top`/`left`. A popup class that declares a
    // position wins the cascade over that rule, and the popup stops being
    // placed at all — it falls back into the page flow, a viewport below the
    // reader, with the placement's coordinates added to it as an offset. The
    // panel was on screen the whole time, off screen.
    //
    // A class that styles a CHILD of the popup (a submenu, a row) may place
    // that child; the rule checked here is the one that styles the popup
    // element itself.
    const popupClasses = dropdownPopupClasses();
    expect(popupClasses.length).toBeGreaterThan(0);
    for (const className of popupClasses) {
      const own = shellRules.filter((rule) =>
        rule.selector.split(",").map((part) => part.trim()).includes(`.${className}`),
      );
      for (const rule of own) {
        for (const property of ["position", "top", "left", "right", "bottom", "z-index"]) {
          expect(
            declaration(rule.body, property),
            `${className} declares ${property} in "${rule.selector}"`,
          ).toBeUndefined();
        }
      }
    }
  });

  it("keeps every keyframe animation the shell references", () => {
    const names = [
      ...shellCss.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/gu),
    ].map((match) => match[1]);
    const transcriptNames = [
      ...transcriptCss.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/gu),
    ].map((match) => match[1]);

    // NOTE: this enumerates *declared* @keyframes, not the ones actually
    // referenced by an `animation` shorthand. `webui-popover-enter` is declared
    // but currently referenced nowhere — recorded as dead CSS rather than
    // deleted here, since removing it is a visual-affecting cleanup that
    // belongs in its own change.
    expect(names.sort()).toEqual([
      "signin-day-claimed",
      "webui-dropdown-in",
      // The shared surface's slide, and the slide for a popup that opened on
      // the other side: one slide cannot be right for a panel that comes down
      // from above its trigger and a panel that comes up from below it.
      "webui-dropdown-in-reverse",
      "webui-dropdown-out",
      "webui-dropdown-out-reverse",
      // The shared feedback family's spinner: the busy state turns while it
      // waits, so it is a declared animation of its own.
      "webui-feedback-spin",
      // Standalone blocks fade in. Only appended text carries the halo.
      "webui-markdown-reveal-fade",
      "webui-markdown-reveal-glow",
      // The shared motion foundations' own four: the panel enters, expands and
      // collapses, and the surface enters and leaves.
      "webui-motion-panel-collapse",
      "webui-motion-panel-exit",
      "webui-motion-panel-expand",
      "webui-motion-surface-enter",
      "webui-motion-surface-exit",
      "webui-range-shine",
      // The shared skeleton's pulse: the placeholder says "loading" by
      // breathing.
      "webui-skeleton-pulse",
      // The TurnNavigator jump flash: the message a tick jumped to flashes
      // once so the destination is findable without following the scroll.
      "webui-turn-jump-flash",
    ]);
    // The widgets sheet declares no animation of its own any more: the
    // shimmer it used to carry is the shared skeleton's pulse.
    expect(transcriptNames).toEqual([]);
  });

  it("keeps the !important declarations in place", () => {
    const important = shellRules.filter((rule) =>
      rule.body.includes("!important"),
    );
    // Seven: the shared skeleton's own surface (it has to beat the surface it
    // stands in for), its node treatment and its non-surface transparency, the
    // button's dark hover and its dimmed state, and the two xterm viewports.
    expect(important).toHaveLength(7);
    expect(
      important.some((rule) =>
        rule.selector.includes(".webui-xterm-host .xterm-viewport"),
      ),
    ).toBe(true);
  });
});

describe("W0 · stacking order", () => {
  // The notice host is the ceiling. Every surface below it is portalled into
  // the same root stacking context — the shared dialog mask (100), its surface
  // (111), the dropdown (120) and the menu submenu (121) — and ADR 0030 puts
  // the notice above all of them, including a modal, so 160 is the top of the
  // band. A value above it paints over a notice nobody can then read, and the
  // defect is invisible in review, so it is asserted on its own rather than
  // left to the registry below happening to be complete.
  const TOP_OVERLAY = 160;

  it("keeps the overlay stacking values declared by the shell", () => {
    const values = [
      ...shellCss.matchAll(/z-index:\s*(-?[0-9]+)/gu),
    ].map((match) => Number(match[1]));
    const unique = [...new Set(values)].sort((left, right) => left - right);

    // The exact set below already rejects an out-of-band value, but only as a
    // set diff. This names the actual defect when it happens.
    expect(unique.filter((value) => value > TOP_OVERLAY)).toEqual([]);

    expect(unique).toEqual([
      // 1 is used by the project/session row action controls.
      // 3 is `.webui-browser-notice`, the bubble the browser panel draws over
      // its own corner — the family is absent, the target changed, the page
      // dropped frames. It is rendered before the panel's stage, and the stage
      // and the input surface over it are `position: relative`/`absolute` with
      // `z-index: auto` and an opaque background, so a value of its own is
      // what keeps the bubble visible. It stays in the low band with the
      // pinned headers (1 and 2) because the browser panel is an in-flow
      // region of the shell rather than an overlay: nothing it draws may
      // cover the goal overlay at 20 or the workspace drawer at 40.
      // 5 is `.webui-workspace-panel-resize-handle`, the eight-pixel strip on
      // the panel's left edge that drags its width. It is the panel's own
      // child, so it needs a layer of its own to sit above the panel's
      // content. Its value is local to the panel's stacking context. It is an
      // edge affordance rather than an
      // overlay — eight pixels wide, transparent, and on the panel's border.
      // 40 is the narrow workspace overlay. 61 puts the resizable panel above
      // the composer's 60 band when it covers the conversation.
      // 60 is the composer's own overlay and the band the hover bubbles sit
      // in (`.webui-context-usage-label`, `.webui-thinking-label`,
      // `.webui-settings-info-hint-bubble`): they have to clear the transcript
      // and the workspace panel controls (50), and they stay under the menus
      // (70) and the dialog bands (100+). The context-usage POPOVER is not
      // among them any more — it is a dropdown, portalled to the document root
      // and layered by the shared surface at 120.
      // 80 is the rail drawer's scrim: below the compact width the rail
      // floats over the surface, and the scrim dims and blocks the whole
      // shell behind it. It has to clear every shell surface — the composer's
      // own overlay (60) and the expanded workspace panel (70) among them —
      // and stay under the portalled menus (120) and dialogs (100+).
      // 90 is the rail drawer itself: above its own scrim (80), and under the
      // portalled menus and dialogs, so a dropdown opened from inside the
      // drawer is still above the drawer that opened it.
      // 121 is the band just above the 120 dialog scrim: the context menu's
      // submenu.
      // 130 is `.webui-account-usage-cell-tip`, the account page's calendar
      // tooltip. It is rendered through a portal so it is not clipped by the
      // calendar's scroll container, which means it is compared against
      // everything else at the root of the document: it has to clear the
      // settings dialog's own 120 scrim — the account page draws the calendar
      // inside that dialog — while staying far below the portal-rendered
      // 1400, which is the shell's ceiling.
      // 0 is the segmented control's own indicator: it is the selected tile's
      // fill, positioned inside the control, so it only has to sit under the
      // labels that share that box.
      // 140 is `.webui-miniapp-window-frame`, the Mini App drawn as a floating
      // window: above the workspace panel's expanded tier (70), because a
      // floating page is a window over the whole app rather than a layer inside
      // the panel that holds its tab.
      // 155 is the shared loading overlay: above the surfaces whose actions
      // it reports on, below the toast host, and transparent to pointer input.
      // 160 is `.webui-toast-host` (ADR 0030): the notice crosses a modal, so
      // it is the one layer declared above the dialog band.
      // 4 is gone: it was the workspace panel's add-menu anchor, and the add
      // menu became the launcher's tiles. The launcher is a tab's content
      // rather than an overlay, so it needs no layer of its own.
      //
      // The band above 100 is the shared dialog shell's. Every `WebuiDialog`
      // registers at the shell's 100 mask and 111 surface instead of declaring
      // a layer of its own.
      // 6 is `.webui-design-crop-overlay`, the crop tool's scrim over the
      // canvas it is cropping. It is the design panel's own child, so its
      // value is local to that panel's stacking context and it sits above the
      // panel's content — the same local band the resize handle's 5 uses.
      0, 1, 2, 3, 5, 6, 20, 40, 45, 50, 60, 61, 70, 80, 90, 100, 111, 120, 121, 130,
      140, 155, 160,
    ]);
  });
});

/**
 * Specificity as a sortable triple. Only the selector forms this file's
 * rules use are counted: ids, class/attribute/pseudo-class, and
 * type/pseudo-element. `winning()` above answers "which of the *same*
 * selector wins by order"; this answers the other half, "which of two
 * *different* selectors that both match wins at all" — the question a
 * dedup pass cannot see.
 */
function specificity(selector: string): [number, number, number] {
  const scope = selector.replace(/:(hover|active|focus|before|after|not)\b/gu, "");
  const ids = scope.match(/#[-\w]+/gu)?.length ?? 0;
  const classes =
    scope.match(/\.[-\w]+|\[[^\]]*\]|::?[-\w]+/gu)?.length ?? 0;
  const types = scope.match(/(?:^|[\s>+~,])([a-z][-\w]*)/giu)?.length ?? 0;
  return [ids, classes, types];
}

/** The cascade order for two selectors: positive when `a` outranks `b`. */
function compareSpecificity(
  a: readonly number[],
  b: readonly number[],
): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

describe("W0 · C-2 code gutter outranks the markdown list rules", () => {
  // The gutter is an `<ol class="webui-code-gutter">` rendered inside the
  // transcript, so `.webui-markdown ol` (`list-style-type: decimal`,
  // `margin: 0 0 0 1.8em`) matches it too. Both live in `@layer components`,
  // so the winner is decided by specificity, not by order. When the gutter's
  // own rule was the less specific of the two it lost, and a real browser
  // rendered every fence as `1. 1` / `2. 2` with the gutter pushed 1.8em
  // right. The C-2 markup tests cannot see this: they assert the rendered
  // HTML, never the cascade.
  let gutter: CssRule;
  let items: CssRule;
  let orderedList: CssRule;

  beforeAll(() => {
    gutter = winning(".webui-markdown .webui-code-gutter");
    items = winning(".webui-markdown .webui-code-gutter li");
    orderedList = winning(".webui-markdown ol");
  });

  it("binds the gutter rule tighter than the markdown ordered-list rule", () => {
    expect(specificity(gutter.selector)).toEqual([0, 2, 0]);
    expect(
      compareSpecificity(
        specificity(gutter.selector),
        specificity(orderedList.selector),
      ),
    ).toBeGreaterThan(0);
  });

  it("keeps the gutter marker-free and flush to the block's own padding", () => {
    expect(declaration(gutter.body, "list-style")).toBe("none");
    expect(declaration(gutter.body, "margin")).toBe("0");
  });

  it("gives the gutter items their own spacing without the list indent", () => {
    expect(specificity(items.selector)).toEqual([0, 2, 1]);
    expect(declaration(items.body, "margin")).toBeUndefined();
    expect(declaration(items.body, "padding")).toBeDefined();
  });
});

describe("the surfaces that own their own appearance", () => {
  // The SSH terminal window is a shared `WebuiDialog`, and the dialog owns
  // the frame: the surface, the header, the heading, the close control and the
  // body's padding. The settings stylesheet used to restate all of them
  // against the SSH surface's own marker — a window in a business's colours,
  // wearing another contract's class names. The terminal's own appearance
  // lives with the SSH business instead, and what is left there is the
  // terminal.
  const settingsCss = readFileSync(
    path.join(clientDir, "features/settings/ui/settings.css"),
    "utf8",
  );
  const sshCss = readFileSync(
    path.join(clientDir, "features/ssh/ui/ssh.css"),
    "utf8",
  );

  it("leaves the dialog's frame to the dialog", () => {
    // The selectors are what reach into the shell; a comment that explains
    // the move is not a rule that makes one.
    const settingsRules = parseRules(settingsCss);
    const sshRules = parseRules(sshCss);
    for (const internal of [
      "webui-dialog-surface",
      "webui-dialog-header",
      "webui-dialog-heading",
      "webui-dialog-close",
      "webui-dialog-body",
    ]) {
      expect(
        settingsRules.some((rule) => rule.selector.includes(internal)),
        internal,
      ).toBe(false);
      expect(
        sshRules.some((rule) => rule.selector.includes(internal)),
        internal,
      ).toBe(false);
    }
    // The marker the SSH view publishes stays — it names the surface for the
    // tests and for the business — but nothing dresses it any more.
    expect(
      settingsRules.some((rule) => rule.selector.includes("data-webui-ssh-terminal-surface")),
    ).toBe(false);
    expect(
      sshRules.some((rule) => rule.selector.includes("data-webui-ssh-terminal-surface")),
    ).toBe(false);
  });

  it("keeps the terminal viewport's geometry", () => {
    // The viewport is the exception the surface asks for: a dark box for a
    // dark terminal. Its inset from the dialog's edge, its padding, its
    // radius and its ink are the terminal's own and are unchanged.
    const viewport = winning(".webui-ssh-terminal-body > .webui-ssh-xterm-host");
    expect(declaration(viewport.body, "width")).toBe("calc(100% - 40px)");
    expect(declaration(viewport.body, "margin")).toBe("18px 20px 20px");
    expect(declaration(viewport.body, "padding")).toBe("18px");
    expect(declaration(viewport.body, "border-radius")).toBe("12px");
    expect(declaration(viewport.body, "background")).toBe("#030609");
    expect(declaration(viewport.body, "flex")).toBe("1 1 0%");
    // And the body it sits in carries no padding of its own, so the
    // viewport's margins are the inset the terminal has always had.
    const body = winning(".webui-ssh-terminal-body");
    expect(declaration(body.body, "padding")).toBe("0");
    expect(declaration(body.body, "overflow")).toBe("hidden");
  });

  it("asks the shared shell for the room the terminal needs", () => {
    // The window's capacity is the shell's named size, not a rule of the
    // business's own. The terminal fits a fixed grid, and the ordinary wide
    // dialog is a fifth narrower than it needs: the window used to be widened
    // by rules that reached into the dialog's internals, and when those went
    // the terminal quietly lost a quarter of its columns.
    const dialogCss = readFileSync(path.join(stylesDir, "dialog.css"), "utf8");
    const expanded = winning(".webui-dialog-surface--expanded", parseRules(dialogCss));
    expect(declaration(expanded.body, "width")).toBe("min(1040px, calc(100vw - 48px))");
    expect(declaration(expanded.body, "max-height")).toBe("min(860px, calc(100vh - 48px))");

    // The terminal asks for that size by name.
    const terminalView = readFileSync(
      path.join(clientDir, "features/ssh/ui/ssh-terminal-view.tsx"),
      "utf8",
    );
    expect(terminalView).toContain('width="expanded"');

    // And the build keeps the rule: the shell composes the class from a
    // template, so the stylesheet's component layer drops it unless the
    // safelist names it.
    const tailwindConfig = readFileSync(
      path.resolve(clientDir, "../../tailwind.config.cjs"),
      "utf8",
    );
    expect(tailwindConfig).toContain('"webui-dialog-surface--expanded"');
  });

  it("draws the window's chrome with the theme's tokens", () => {
    // The chrome in the header sits on the shared frame, so it is drawn with
    // the theme's tokens. The colours it used to carry were chosen for a
    // dark frame of its own and read at 2.3:1 on the shared frame in the
    // light theme.
    const rules = parseRules(sshCss);
    const status = winning(".webui-ssh-terminal-status", rules);
    expect(declaration(status.body, "color")).toBe("var(--text_default_primary)");
    expect(declaration(status.body, "border")).toBe("1px solid var(--border_default)");
    expect(
      declaration(winning(".webui-ssh-terminal-status.is-connected", rules).body, "background"),
    ).toBe("var(--bg_status_positive)");
    expect(
      declaration(winning(".webui-ssh-terminal-status.is-error", rules).body, "background"),
    ).toBe("var(--bg_status_error)");
    const mark = winning(".webui-ssh-terminal-title-icon", rules);
    expect(declaration(mark.body, "background")).toBe("var(--bg_grouped_tertiary)");
    expect(declaration(mark.body, "color")).toBe("var(--icon_default_secondary)");
    // No hardcoded ink is left in the chrome. The terminal's own surfaces
    // keep theirs, and they are the ones that are dark on purpose.
    for (const selector of [
      ".webui-ssh-terminal-status",
      ".webui-ssh-terminal-status.is-connected",
      ".webui-ssh-terminal-status.is-error",
      ".webui-ssh-terminal-title-icon",
    ]) {
      expect(declarationsForTargeting(selector, rules), selector).not.toMatch(
        /#[0-9a-f]{3,8}\b/iu,
      );
    }
  });

  it("gives the row the keyboard is on a marker that can be seen", () => {
    // Four percent of black on a white popup is 1.09:1 — a difference you
    // can measure and not one you can see, and the keyboard is the only way
    // into the list. The cursor carries the client's own focused-row marker.
    const active = winning(".webui-select-menu-option.is-active");
    expect(declaration(active.body, "background")).toBe("var(--bg_grouped_tertiary)");
    expect(declaration(active.body, "box-shadow")).toBe(
      "inset 0 0 0 2px var(--border_accent)",
    );
  });

  it("gives the diff rows the theme's text colour, not a hardcoded ink", () => {
    // The rows used to carry a hardcoded dark ink, which was readable on the
    // light theme's pale green and pale red and invisible on the dark
    // theme's deep green and deep red.
    for (const selector of [
      ".webui-review-line--addition",
      ".webui-review-line--deletion",
      ".webui-turn-review-line--addition",
      ".webui-turn-review-line--deletion",
      ".webui-turn-review-split-side.is-addition",
      ".webui-turn-review-split-side.is-deletion",
    ]) {
      expect(winningDeclaration(selector, "color"), selector).toBe(
        "var(--text_default_primary)",
      );
    }
    expect(winningDeclaration(".webui-turn-review-line--addition", "background")).toBe(
      "var(--bg_status_positive)",
    );
    expect(winningDeclaration(".webui-turn-review-line--deletion", "background")).toBe(
      "var(--bg_status_error)",
    );
    // One rule per polarity in the workspace: the split view's sides and the
    // single view's lines are the same recipe.
    const additionRules = shellRules.filter(
      (rule) =>
        isCascading(rule) &&
        targets(rule, ".webui-turn-review-line--addition"),
    );
    expect(additionRules).toHaveLength(1);
    expect(targets(additionRules[0]!, ".webui-turn-review-split-side.is-addition")).toBe(true);
  });
});

describe("UI23 · the waterfall tile keeps its name and the actions follow the interaction mode", () => {
  const spaceCss = readFileSync(
    path.join(clientDir, "features/space/ui/space.css"),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//gu, "");
  const spaceRules = parseRules(spaceCss);
  const isHoverFine = (rule: CssRule): boolean =>
    rule.context.some((entry) => entry.includes("(hover: hover) and (pointer: fine)"));

  it("keeps the waterfall name visible over a fixed dark scrim", () => {
    const nameSelector = '[data-webui-space-layout="flow"] .webui-space-name-block';
    const nameRules = spaceRules.filter((rule) => targets(rule, nameSelector));
    expect(nameRules.length).toBeGreaterThan(0);
    for (const rule of nameRules) {
      expect(declaration(rule.body, "opacity"), rule.selector).not.toBe("0");
    }
    const base = winning(nameSelector, spaceRules);
    expect(declaration(base.body, "background")).toContain("linear-gradient");
    expect(declaration(base.body, "color")).toBe("#fff");
    // The narrow layout drops only the secondary line; the name stays.
    const narrowName = spaceRules.filter(
      (rule) =>
        rule.context.some((entry) => entry.includes("@container files (width < 600px)")) &&
        targets(rule, nameSelector),
    );
    expect(declaration(narrowName.at(-1)?.body ?? "", "display")).not.toBe("none");
    const narrowSubline = spaceRules.find(
      (rule) =>
        rule.context.some((entry) => entry.includes("@container files (width < 600px)")) &&
        targets(rule, '[data-webui-space-layout="flow"] .webui-space-subline'),
    );
    expect(declaration(narrowSubline?.body ?? "", "display")).toBe("none");
  });

  it("hides the row actions only for hover-capable pointers and reveals them on hover or focus", () => {
    const hidden = spaceRules.filter(
      (rule) =>
        targets(rule, ".webui-space-row-actions") &&
        declaration(rule.body, "opacity") === "0",
    );
    expect(hidden).toHaveLength(1);
    expect(isHoverFine(hidden[0]!)).toBe(true);
    expect(declaration(hidden[0]!.body, "pointer-events")).toBe("none");
    const revealed = spaceRules.find((rule) =>
      rule.selector.includes(
        ".webui-space-tile:is(:hover, :focus-within) .webui-space-row-actions",
      ),
    );
    expect(revealed).toBeDefined();
    expect(declaration(revealed!.body, "opacity")).toBe("1");
    const usable = spaceRules.find(
      (rule) =>
        isHoverFine(rule) &&
        rule.selector.includes(
          '.webui-space-tile:is(:hover, :focus-within) .webui-space-row-actions[data-webui-space-actions-ready="true"]',
        ),
    );
    expect(usable).toBeDefined();
    expect(declaration(usable!.body, "pointer-events")).toBe("auto");
  });

  it("styles the space search input through its shared control class", () => {
    expect(spaceCss).not.toContain(".webui-space-search input");
    const rule = winning(".webui-space-search .webui-search-field-control", spaceRules);
    expect(declaration(rule.body, "padding-right")).toBe("30px");
  });
});

describe("message action visibility", () => {
  it("hides actions only on precise hover devices and restores them for focus", () => {
    const hoverContext = "@media (hover: hover) and (pointer: fine)";
    const mediaRules = shellRules.filter((rule) =>
      rule.context.includes(hoverContext),
    );
    const hidden = mediaRules.find(
      (rule) => rule.selector === ".webui-message-actions",
    );
    expect(hidden).toBeDefined();
    expect(declaration(hidden!.body, "opacity")).toBe("0");
    expect(declaration(hidden!.body, "pointer-events")).toBe("none");

    const shown = mediaRules.find(
      (rule) =>
        targets(rule, ".webui-message:hover .webui-message-actions") &&
        targets(rule, ".webui-message-actions:focus-within"),
    );
    expect(shown).toBeDefined();
    expect(declaration(shown!.body, "opacity")).toBe("1");
    expect(declaration(shown!.body, "pointer-events")).toBe("auto");

    // The base row is visible for touch devices and can wrap its timestamp
    // rather than squeezing the fixed-size buttons.
    const base = winning(".webui-message-actions");
    expect(declaration(base.body, "opacity")).toBeUndefined();
    expect(declaration(base.body, "pointer-events")).toBeUndefined();
    expect(declaration(base.body, "flex-wrap")).toBe("wrap");

    const timestamp = winning(".webui-message-timestamp");
    expect(declaration(timestamp.body, "min-width")).toBe("0");
    expect(declaration(timestamp.body, "overflow")).toBe("hidden");
    expect(declaration(timestamp.body, "text-overflow")).toBe("ellipsis");
  });
});
