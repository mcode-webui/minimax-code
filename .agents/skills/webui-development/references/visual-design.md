# Visual implementation and verification

Tokens, scales, per-control contracts and the hierarchy rules are
`packages/webui/docs/design/design-language.md`; read the section for the surface you are touching, plus
the component and CSS actually in the tree. This file holds only the compiler, cascade and measurement
traps that document does not cover. Existing code carries older aliases beside newer semantic tokens — do
not promote an incidental legacy declaration into a new rule.

## Reuse the shared component

The presentation layer at `packages/webui/src/client/ui/` is the contract; do not re-derive a control
from a screenshot, a mock or an existing feature's styling. Find the scenario below, render the shared
component, and read its contract section in
`packages/webui/docs/design/design-language.md` before choosing variants or sizes. Paths below are
relative to `packages/webui/src/`.

| When the change needs | Reuse | Authority |
| --- | --- | --- |
| An action or a navigation control | `WebuiButton`, `WebuiIconButton`, `WebuiButtonLink` (`client/ui/button.tsx`) | `design-language.md` — the button contract |
| A modal dialog, its footer, or the scrim and focus behaviour | `WebuiDialog`, `WebuiDialogActions` (`client/ui/dialog.tsx`) | Shared controls, ADR 0028 |
| A menu, dropdown, popover or any floating layer | `WebuiDropdown` (`client/ui/Dropdown.tsx`), `WebuiMenuItem`/`WebuiMenuSeparator` (`client/ui/menu-item.tsx`), registered through `client/ui/overlay-coordinator.tsx`; record the layer in `scripts/lib/webui-overlay-inventory.json` | Shared controls, ADR 0028 |
| A right-click menu | `WebuiContextMenu` (`client/ui/ContextMenu.tsx`) | Shared controls |
| A labelled form field, validation error, or native input | `WebuiField`, `WebuiFieldError`, `WebuiTextInput`, `WebuiTextarea`, `WebuiCheckbox`, `WebuiRadio`, `WebuiFileInput`, `WebuiSearchField`, `WebuiSelectMenu`, `WebuiFormLayout`, `WebuiFormGrid`, `WebuiFormActions`, `useWebuiFormValidation` (`client/ui/field.tsx`) | The other contracts |
| A grouped or stacked layout, without a second spacing system | `WebuiInline`, `WebuiStack` (`client/ui/layout-primitives.tsx`) | Shared controls |
| A page-like surface, route page, panel or drawer | `WebuiPage` (`client/ui/page.tsx`) for the page boundary; `PanelFrame`/`ContentPage` (`client/ui/content-page.tsx`) for the title + actions + scrolling column | Page surfaces and loading, ADR 0029; the content frame is a shared contract under ADR 0028 |
| A loading state | `WebuiPage`'s `loading` and `loadingLabel`, or the projection helpers `WebuiSkeleton`/`WebuiSkeletonGroup` (`client/ui/page.tsx`) when the caller owns the loading layout | Page surfaces and loading |
| A disclosure or an animated show/hide | `WebuiDisclosure`, `WebuiMotion`, `WebuiMotionSlot` (`client/ui/page.tsx`) | Motion, ADR 0029 |
| A tooltip | `WebuiTooltip` (`client/ui/page.tsx`) | Shared controls |
| Empty, error, progress, busy or announcement copy | `FeedbackEmpty`, `FeedbackError`, `FeedbackSkeleton`, `FeedbackProgress`, `FeedbackBusy`, `FeedbackAnnouncement`, `FeedbackLiveRegion`, `FeedbackLoadingOverlay`, `useFeedbackActionLoading` (`client/ui/feedback.tsx`) | The other contracts |
| A transient success, error or action notice | `WebuiToast`, `useWebuiToast`, `useWebuiToastSuccess`, `useWebuiToastError` (`client/ui/toast.tsx`, `toast-store.ts`) | The other contracts, ADR 0030 |
| A settings page, section, row or divider | `SettingsPage`, `SettingsSection`, `SettingsRow`, `SettingsDivider`, `SettingsCard` (`client/ui/settings-layout.tsx`) | [Registry-driven lists](list-surfaces.md) |
| A segmented control for view modes or exclusive destinations | `WebuiSegmentedControl` (`client/ui/segmented-control.tsx`) | The other contracts |
| A block or card surface | `WebuiCard` (`client/ui/card.tsx`) | The other contracts |
| An agent identity avatar | `WebuiAgentAvatar` (`client/ui/agent-avatar.tsx`) | The other contracts |
| An interface glyph | A Tabler glyph through the `WebuiIcon*` wrappers in `client/shell/icons.tsx`; for a file-type glyph use `WebuiIconFileForName({ fileName })` from the same module | [Guardrails](guardrails.md) |
| A switch between two states | `ToggleSwitch` (`client/ui/ToggleSwitch.tsx`) | Shared controls |

The rules that keep this table from becoming a second copy:

- **A control enters `client/ui/` by contract, not by list**: two or more business callers with
  compatible semantics and states, business-independent, and one owner for its states.
- **The shared layer owns the control, its states and its class strings; the caller owns its layout.**
  A second appearance is a named variant added there, not a feature-local copy; a genuine one-off is
  recorded in `scripts/lib/webui-presentation-inventory.json` with its reason.
- **Render the component, never spell its classes.** A caller outside `client/ui/` that names a shared
  class string fails `pnpm check:webui-presentation`.
- **The contract text wins over an existing screen.** If the tree and `design-language.md` disagree,
  read the section, then the component; do not copy a screenshot or a neighbouring feature as the rule.

## CSS mechanics that matter

- **Tailwind scans source literals.** Runtime-built classes need full-name maps or a safelist entry, and a
  class present in TSX or CSS input may still have been purged. Arbitrary-value utilities can rewrite
  underscores inside custom-property names, so named component CSS is safer for token-based shadows.
  `test/unit/webui-design-tokens.test.ts` checks token closure and named compiled classes.
- **A cascade change is a resolved-declaration change.** Compare effective declarations including
  specificity, ordering, media/container context and utilities: a later block is not automatically the
  winner. Keep feature imports in `styles/index.css` in their intended order.
- **Global scrollbars and gutters live in `styles/index.css`.** Do not reserve gutters on every element —
  inline SVG's overflow can collapse its paint area — and preserve the horizontal-only opt-outs. Long
  content is handled with `min-w-0`/`min-h-0` and real scroll ownership, not global overflow hiding. A
  request to hide a page's scrollbar extends the grouped rule the stylesheet already has (the settings
  surfaces that draw none are one rule plus its `::-webkit-scrollbar` twin) instead of adding a second
  hand-written rule; verify with `getComputedStyle(el).scrollbarWidth`,
  `getComputedStyle(el, "::-webkit-scrollbar").display` and `offsetWidth - clientWidth`, then set
  `scrollTop` past the fold and read it back — "no bar" and "nothing to scroll" look identical in a
  screenshot.
- **Reduced motion goes through the shared tokens**, not per-rule media queries: the families in
  `styles/motion.css` collapse together. A new effect needs a family or a recorded distinct reason. For a
  floating surface start from the existing positioning helpers in `projection/common/` and the
  `client/ui/overlay-coordinator.tsx` registration rather than another window listener.
- **Markdown is a pipeline, not a DOM scan.** `marked` tokens render through React/KaTeX with registered
  highlight.js languages; do not add KaTeX auto-render or a second stylesheet. Read the escaping,
  link and file-reference contracts before touching raw content handling.

## Media elements and measured geometry

A media element that has not loaded has no intrinsic size, which turns two ordinary choices into silent
failures. Load eagerly with `decoding="async"` — `loading="lazy"` on an `<img>` with no bytes lays out at
zero height, the viewport check never fires, and the picture waits for a size it can only get by loading.
Never let one failed load be the last word either: a reply names its file before the write lands, so the
first request legitimately 404s, and the bounded retry that covers it is the transcript contract in
[rendering-surfaces.md](rendering-surfaces.md) — not a local flag. Assert on the element
(`naturalWidth`, `complete`, box), never on the wrapper.

Sizes come from the scale, and whether a change is right is a measurement rather than a screenshot
judgement: twelve versus fourteen pixels does not settle by eye. Read computed values with a throwaway
spec — `packages/webui/test/browser/__tmp-<name>.spec.mjs`, `configureFixture(page, () => undefined)`,
`openApp(page)`, then `page.evaluate` reading `getComputedStyle(el)` for `fontSize`, `lineHeight`,
`fontWeight`, box height and the child `svg` size. Change the source, rebuild, read again, then delete the
file: a leftover `__tmp-` spec joins every later run.

## Visual acceptance

Build first, then exercise the requested states and inspect both themes, a constrained viewport, long
content, scrolling, open overlays, focus and keyboard paths, disabled/busy/error states and reduced motion
where they apply. Choose a matrix that fits the change rather than re-shooting every unrelated screen. DOM
and SSR assertions prove content; computed styles and rendered interaction prove layout and appearance.

This skill stores no product screenshots: a stored capture goes stale silently and invites copying a
screen instead of the component. When a comparison genuinely needs an image, capture it into a directory
outside the repository, compare, and do not commit it. Prove behaviour with the guarded browser suite and
read geometry with a throwaway spec (see [Media elements and measured geometry](#media-elements-and-measured-geometry));
a screenshot is an observation about one build, not a gate.

New assets need a provenance and license review plus the source inventory; prefer marks already in
`src/client/assets/`, inspect the original before adapting it, and keep a source→destination filename
manifest for anything added.
