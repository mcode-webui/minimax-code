# Design language

The WebUI's own design language: one token surface, one theme mechanism, one typographic stack, and
the layout conventions the shell follows. `src/client/styles/tokens.css` is the shipped authority for
every value; this document describes the structure around it and what `test/unit/webui-design-tokens.test.ts`
asserts.

## Token architecture

Three layers, all plain custom properties.

**1. Primitive ramps.** Ten-step ramps `--<hue>_25` … `--<hue>_1000` for `blue`, `cyan`, `gray`,
`green`, `orange`, `purple`, `red`, `yellow`, plus a single `--violet_500`, and the opacity ramps
`--opacity_black_1_*` and `--opacity_white_0_*`.

**2. Scale tokens.**

| Group | Tokens |
| --- | --- |
| Radius | `--radius_4` `_8` `_12` `_16` `_20` `_24` `_32` `_full` |
| Spacing | `--spacing_0` `_2` `_4` `_6` `_8` `_12` `_16` `_20` `_24` `_32` `_40` `_48` `_64` `_90` `_128` |
| Type size | `--size_12` `_14` `_16` `_20` `_24` `_32` `_40` `_48` `_64` |
| Line height | `--line_height_16` `_18` `_20` `_22` `_26` `_28` `_36` `_40` |
| Weight | `--weight_regular` `--weight_medium` |
| Elevation | `--elevation_sm` `_md` `_lg` `_glow` |

The elevation tokens are the shadow recipes the surfaces share. They sit in the
scale layer rather than beside the semantic `--shadow_default` because they
are theme-independent: a shadow is a shadow under both themes, so there is
nothing to rebind per theme. The semantic token is the opposite case — it
follows the surface it sits on, so it is bound in `.light` and `.dark` like
every other semantic token.

**3. Semantic tokens.** 212 of them, named `<role>_<group>_<component>_<state>`:

- roles `bg`, `text`, `icon`, `border`, `utility`, `terminal`, `shadow`
- groups `default`, `grouped`, `interaction`, `label`, `status`
- states `default`, `hover`, `press`, `inactive`, `selected`, `focus`, `elevated`

Representative names: `bg_default_primary`, `bg_grouped_secondary`,
`bg_interaction_primary_hover`, `text_default_tertiary`, `text_label_danger_primary_press`,
`icon_interaction_accent_selected`, `border_status_warning`, `utility_popover`, `utility_scrim`,
`terminal_ansi_bright_magenta`, `shadow_default`.

## Theme mechanism

`:root` carries the ramps and the light values. `.light` and `.dark` each rebind the semantic tokens,
and neither block contains anything but custom properties, so either can be lifted whole. The
rebinding is a swap onto the ramps:

| Token | Light | Dark |
| --- | --- | --- |
| `--bg_default_primary` | `var(--gray_0)` | `var(--gray_1000)` |
| `--bg_default_secondary` | `var(--gray_75)` | `var(--gray_900)` |
| `--text_default_primary` | `var(--gray_1000)` | `var(--gray_100)` |
| `--text_default_secondary` | `var(--gray_500)` | `var(--gray_400)` |
| `--border_default` | `var(--opacity_black_1_8)` | `var(--opacity_white_0_8)` |
| `--utility_popover` | `var(--opacity_black_1_90)` | `var(--opacity_white_0_95)` |

Which of the two is applied comes from one derivation
(`client/features/settings/projection/settings-view.ts`); the preference is applied as a class on a
root element.

## Typography

The stack is declared in `tailwind.config.cjs`; no font file is bundled for it, so the browser
resolves system faces:

- **Sans**: `HarmonyOS Sans`, then `Segoe UI` / `SF Pro Display` and the system stack, with
  `HarmonyOS Sans SC` / `PingFang SC` for Chinese.
- **Mono**: `Hack`, then `ui-monospace` / `SFMono-Regular` / `SF Mono` / `Menlo` / `Consolas`.
- `shell.css` carries one local `ui-monospace` fallback chain for the terminal surface.

KaTeX is the only bundled font family (`src/client/assets/fonts/katex/`, 20 ttf + 20 woff + 20 woff2
+ `LICENSE.katex-fonts`), and it is bundled because `katex/dist/katex.min.css` needs it.

## Utility naming

The stylesheet is Tailwind, configured so token names become utility names: `bg-bg_default_primary`,
`text-text_default_primary`, `border-border_default`, `rounded-radius_8`, `size-size_14`,
`leading-line_height_20`, `gap-spacing_4`, `shadow-shadow_default`. Roughly a thousand token-derived
utilities appear in the compiled output alongside the ordinary layout utilities, so a component is
styled with the same names the token file declares.

## Layout

- Two columns: a left rail at roughly 18% of the width on a surface one step darker than the main
  one, and the main surface at the lightest step.
- The conversation surface is a vertical stack: generous space at the top, the centred brand welcome
  as the visual anchor, the composer low on the screen.
- The composer is a large-radius field (16–20px) with a near-invisible 1px border, a leading attach
  button, a trailing model selector, and a solid dark circular send button — the highest-contrast
  element on the screen.
- Below it, a one-step-darker capsule row carries the workspace picker and a local tag; below that, a
  row of outlined suggestion chips.
- The emphasis colour is the bright blue from the ramp, used sparingly: a link, the accent bar on a
  card, small badges.
- The composer has two independent model entries. The model trigger names the model and its
  provider/account caption and opens the catalogue; the effort trigger names the current level and
  opens the effort panel. The catalogue groups shared providers into folders, searches all models or
  providers grouped by source, lets a multi-account MiniMax group follow the active account or stay
  pinned to one account, and keeps the context-window footer and the official-candidate note. The
  effort panel is the only place a thinking level is set: it names the level in accent blue above the
  model name, draws the model's own stops on a blue rail with a white thumb, and shows the purple
  Ultra title, gradient rail and `使用额度消耗更快` warning only when the real top depth stop of a
  non-binary scale is selected. The sublevel line shows the model name or that warning, never both at
  once. A white thumb on a blue rail is the only such control in the client.
- Density is low: menu rows sit around 13–14px with 12–14px gaps, and the composer is surrounded by
  empty space.
- The settings pages share one skeleton: `client/ui/settings-layout.tsx` renders the page column
  (704px, centred), the section title, the grouped-surface card and the row, and every settings
  page — including the code-review page the settings panel shows — renders that frame instead of
  a copy of it. A settings page brings its own content, never its own frame.
- The 用量与模型 page names the account's plan, it does not name a product: the plan name, the
  model-source label and the 限额重置 section all follow the account's own answer
  (`features/settings/projection/usage-plan.public.ts` and `features/settings/ui/UsageResetCards.tsx`).
  A hard-coded plan name is a bug, not a default — the legacy "Token Plan" label belongs to the
  legacy `token_plan` subscription kind alone. The account's tier is shown as the membership answer
  reports it: the M Plan levels (Go / Explore / Build) read as reported, and the pre-upgrade
  identifiers (starter / plus / max / ultra / plus极速版) read as their product display names. Any
  other reported tier name passes through, and only a numeric combo id falls back to the kind's
  generic plan name.
- The settings pages share their controls too, not only their frame: `features/settings/ui/settings-atoms.tsx`
  owns the page's button (`SettingsButton`, with a `compact` size for a row action) and its dialog
  (`SettingsDialog` — a scrim, a surface, a header and a scrolling body). A control that each page
  re-authors is a control that drifts, and the first drift of a border was four cards that read as
  four separate products inside one section.

### Responsive layout

The layout adapts to **the width it has**, not to the width of the window. The decision and its
reasoning are in [ADR 0025](../adr/0025-the-layout-adapts-to-available-width.md); this is the working
contract.

- **The surface's width is a budget.** The conversation column keeps a floor and the tool regions
  give way instead. A region that cannot have the width it wants changes form — a column into an
  overlay, a full label into an icon — and it never reserves layout width it is not using.
- **The stylesheet owns every form; a measurement selects which form applies.** The shell measures
  its main surface and reports the form; the stylesheet holds the rules for what each form looks
  like. JavaScript reports the measurement and clamps the number, and never decides what a form
  looks like — a resize handler that also decides whether a panel is a column or an overlay creates
  a second judge for the same question, and the two drift. Whether a panel is *open* is a
  different question from what it looks like: the progress panel's card is entirely the
  stylesheet's, and the client decides only whether the window has room for it.
- **A shape change is driven by the box the element is in.** A component that changes shape asks
  its own container how wide it is — the composer toolbar asks the composer card, the panel's file
  tree asks the panel, a page that is laid out inside the surface asks the surface. A viewport
  breakpoint measures the window, which is not what these elements spend.
- **An overlay reserves no width it is not using.** A floating panel that *also* takes a gutter out
  of its sibling is claiming space twice: it covers the content and narrows it. A drawer is out of
  the flow, a closed panel is zero wide, and a column takes the width it actually uses. The
  progress panel's card is the one float that keeps a gutter, and that gutter is the card's own
  room — which is why the card closes itself where there is none. Closing the card returns that
  gutter through the shared panel-layout transition, using the surface duration token; reduced
  motion collapses the transition through the shared policy.
- **Two pieces of geometry that describe one relationship are derived from one number.** The rail's
  toggle and the session title were two literals for one gap; they are now two children of one
  row, so they cannot disagree.
- **A viewport-anchored overlay keeps its viewport breakpoints.** The settings modal is a `100vw`
  takeover and the model menu, the composer's menus and the provider form are fixed popups placed
  against the window: the viewport is the box they are placed against, so the viewport is the width
  they have.
- **A container confines the fixed-position descendants inside it.** A page that hosts a
  viewport-covering dialog cannot be a size container, because the dialog's scrim would be clipped
  to the page. Portalling that dialog out is what lets the page follow its own width.
- **The viewport-level breakpoints are the two that belong to the window itself.** Below 640px the
  left rail becomes an overlay drawer instead of a column, and below 1080px the progress panel's
  card closes itself rather than sit on the conversation. Nothing else in the client breaks on a
  viewport width.
- **The thresholds are one contract**, shared by the stylesheet and the resize logic:

  | Name | Width | Decides |
  | --- | --- | --- |
  | `shellCompact` | 640px | the rail's form |
  | `conversationMin` | 320px | the conversation column's floor |
  | `surfaceSplit` | 680px | the workspace panel's form |
  | `panelMin` | 360px | the workspace panel's floor |
  | `panelOverlayMax` | 560px | the workspace panel's overlay width |
  | `composerModelIcon` | 360px | the composer toolbar's model name → icon |
  | `composerPermissionIcon` | 272px | the composer toolbar's permission label → shield |
  | `progressPanelMinWidth` | 1080px | whether the progress panel may be open |

- **A split threshold is a sum, not a preference.** `surfaceSplit` is
  `conversationMin + panelMin`. A derived number cannot drift from the thing it was derived from,
  and a unit test asserts the sum. `progressPanelMinWidth` is the one threshold that is not a sum:
  the conversation could spare the card's gutter further down, but the panel closes itself instead,
  because the conversation is the thing the client is for.
- **A threshold is the smallest width at which the full form applies.** The narrow form's condition
  is therefore written one pixel below it — `360px` is `max-width: 359px` — and the unit test
  derives that complement from the threshold, so the two cannot drift apart.
- **A query condition cannot use `var()`.** The thresholds are literals in the query conditions and
  constants in `client/ui/layout-thresholds.ts`, and a unit test asserts the two agree. A threshold
  that appears only in a stylesheet is invisible to the code that has to clamp against it.
- **A column needs a floor.** `min-width: 0` on a flex child means its content may be clipped to
  nothing. It is legitimate where a parent's floor already guarantees the space, and it is the
  defect this contract removes where the column has no floor of its own.
- **The zones degrade differently.** The conversation region keeps its text readable — it truncates
  and wraps and never loses its floor. The tool regions keep their controls reachable — they
  scroll, collapse into an icon, or become a drawer. One rule for both would produce an
  unreadable reading surface or an unusable tool surface.

## Styling rules

- **One stylesheet.** `src/client/styles/index.css` is the only compiled entry; every other
  stylesheet is `@import`ed into it, including per-business CSS from `features/<business>/ui/`. Do
  not add a second `<link>` in `index.html`.
- **Business-owned styles live with the business**: `features/<business>/ui/<business>.css`. Shared
  shell and token authority stays in `client/styles/`.
- **Two stacked generations keep the *effective* declaration**, not the later block, and rules that
  differ in at-rule context (`@media`, `@container`) are conditional overrides, not duplicates. The
  compiled stylesheet's hash is expected to move when shadowed declarations are dropped.
- **CSS is compiled by `pnpm build:webui`** (or `pnpm --filter @mavis/webui build:styles` alone)
  through Tailwind + `postcss-import`; the dev server consumes the same artifact.
- **Math is rendered from marked tokens, never by scanning the DOM.** `features/transcript/ui/markdown.tsx`
  registers a marked extension that emits `katex.renderToString(...)` for `$…$` and `$$…$$`.
  `katex/contrib/auto-render` must not be introduced, and the KaTeX stylesheet must keep arriving
  through the single compiled entry rather than a second link.

## Shared controls

- **The WebUI has one shared presentation layer** at `src/client/ui/`, and ADR 0016 retained it
  deliberately. [ADR 0028](../adr/0028-the-webui-has-one-shared-presentation-layer.md) decides its
  shape and its coverage of the whole package.
- **The client is covered, not just a few controls.** Every client UI source module is classified
  against eight families — foundations; controls and form composition; navigation and selection;
  overlays; structure; surfaces and content; feedback and recovery; conversation and workspace
  interaction — and each entry carries a disposition: an existing shared contract, a newly
  adopted contract, a documented business exception, or a pending contract decision. A module may
  map to several entries with different dispositions. The machine-readable inventory lives with the
  UI gate; the family contracts live here.
- **A control enters the shared layer by contract, not by list**: two or more business callers with
  compatible semantics and states, business-independent, and one owner for its states.
- **The shared layer owns a control's applicable states; the caller owns its layout.** A difference
  between callers becomes a named variant, stays with the caller as layout, or leaves that caller
  outside the primitive with the reason recorded.
- **Each adopted control publishes its contract here**: what the primitive owns, what a caller
  states, and which differences are named variants.
- **Modal dialogs use the `WebuiDialog` shell.** The MCP reference sets a 640 CSS px
  standard width, 85vh maximum height, 16px surface radius, independently scrolling body, fixed
  title row and footer. The scrim is the `--webui-modal-scrim` token: the Ant theme binds
  `colorBgMask` to its `utility_overlay` token, which the 3.1.3 bundle defines as `#00000040` in the
  light palette and `#0000003d` in the dark one, so the token is black at 25% and 23.9% respectively.
  The frame keeps `100vw - 32px` and `85vh` at every viewport; only the inner padding steps down
  below the narrow breakpoint. Every remaining value below was read from the **running** 3.1.3 app
  (`getComputedStyle` on the live MCP editor, 1528×599 CSS px at DPR 1.25): surface shadow
  `0 6px 16px 0 rgb(0 0 0 / 8%), 0 3px 6px -4px rgb(0 0 0 / 12%), 0 9px 28px 8px rgb(0 0 0 / 5%)`;
  title 20px/28px at weight 600; close control 32×32 at an 18px inset with an 8px radius; footer
  padding 16px 24px 20px; footer actions 37px tall, radius 8px, 24px side padding, 14px on a 21px
  line at weight 500, with no minimum width; modal field labels 14px/21px at weight 500 in the
  secondary text colour; modal controls 36px tall, radius 8px, 12px side padding, 14px on a 21px
  line. Compact and wide widths are named variants. The shell owns portal placement, coordinator
  registration, inert background, focus containment and return, and the common Cancel/primary action
  row; feature callers own form data, validation, business layout and commands. Modal field density
  is scoped to the shell, so a page-level form keeps the field contract's own scale. Popovers and
  menus stay non-modal. The app-wide Settings host keeps its page-like full-viewport layout as a
  documented exception.
  Clicking the backdrop dismisses a dialog by default. A caller that must block dismissal
  passes `dismissOnBackdrop={false}` or gates `onClose` while its command is running.
  Escape dismissal remains opt-in. The settings dialog wrapper inherits the backdrop default.
- **Progress overview sections size to their content.** The environment keeps every action visible;
  short todo lists do not reserve the long-list height. Todo and subagent lists retain bounded
  scrolling. `WebuiDisclosure` owns the animated body height; section shells must not impose a
  competing collapsed height or flex basis.
- **Repeated generic grouping uses `WebuiInline` and `WebuiStack`.** They own direction, alignment,
  main-axis distribution (start/center/end/between), inline formatting and named spacing steps
  (`hairline`, `micro`, `tight`, `compact`, `small`, `medium`, `roomy`, `large`). `compact` maps to the shared 6px spacing token. Alignment also includes `baseline` for text-centered inline groups. Callers keep content-specific width, clipping,
  padding, responsive geometry and semantic elements. `WebuiInline` supports `div`/`label`/`main`/`span`/`ul`;
  `WebuiStack` supports `div`/`li`/`section`/`ul`/`ol`.
  Unique arrangements stay local instead of being forced into a generic wrapper.
- **A control is adopted by rendering its component, never by spelling its classes.** A class name
  carries no variant, no size default, no `type="button"` and no required accessible name, and it lets
  a caller re-derive the recipe the contract owns. `client/ui/` owns the class strings; a caller
  outside it that names one fails a gate. A caller that cannot use the component records why, at the
  call site and in the inventory. A control's base class states structure only — geometry belongs to a
  named size, because a floor in the base becomes a silent hazard the day a caller has to remember it.
- **The pilot starts with three surfaces**: the Models provider form, the Settings usage page and the
  Plugin MCP server form. Each is preceded by a control inventory, and that inventory is a
  deliverable, not an afterthought. Later surfaces are candidates, not authorized replacements, and
  an empty pending list is necessary but not sufficient for completion — the adopted contracts
  need their own verification.
- **Overlays coordinate through one coordinator.** `client/ui/overlay-coordinator.tsx` owns
  registration, lifetime and routing. The pure decision lives in
  `client/projection/common/overlay-order.ts` as `decideOverlayAction(layers, event)`, which selects
  one layer and one route; that layer's registered callback resolves the route into `handle`,
  `request-close`, `block` or `ignore`, without routing the same event to another layer. The
  outside-close truth table in `projection/common/outside-close.ts` and the placement geometry in
  `projection/common/` stay where they are until their callers migrate. The full rules — managed
  membership, the managed host, inertness, focus return by dismissal reason, ordering and the
  migration slice — are stated in ADR 0028; the per-surface inventory lives here.
- **Rendering integrity is checked, not assumed.** Extracting a control must not squeeze,
  deform, truncate or reflow anything, and data-driven content must still render. Each migrated
  surface is compared against its pre-migration state in both themes, over states that include the
  content extremes it can actually show — empty, one item, the maximum, and the longest label —
  because a baseline captured with short content does not prove the layout survives real content.
  Geometry assertions travel with the screenshots and are independent of them. The rules are in ADR
  0028.
- **Accessibility is checked, not asserted.** The browser suite runs `axe-core` over the enumerated
  rendered states of every migrated surface, in both themes, including open overlays and their
  portal host. New unexcepted violations fail; a narrow reviewed exception names the rule, the
  surface and state, the reason, the owner and the removal condition. A clean scan is not a
  finding of accessibility — focus, keyboard reachability, motion and announcement order are
  verified by rendered interaction checks.

## Adopted contracts

`client/ui/` holds the contracts a caller adopts by rendering its component. Each one owns a control's
applicable states and their appearance; the caller owns layout, meaning and lifetime.

### The button contract

`WebuiButton` renders a `<button>`; its optional `contentGap` names the spacing between child content
such as an icon and a label. `WebuiIconButton` renders an icon-only button and takes the
accessible name as its `label`; `WebuiButtonLink` renders an `<a>` that looks like a button, for the
callers that navigate rather than act.

A **variant** is a whole appearance: the fill, the border, the label colour and the states that belong
to that appearance. A **size** is the geometry. They compose, and the size states no width — a
caller's layout decides how wide the control may be.

The shared button also owns its content row: inline-flex rendering, centered cross-axis alignment, a
centered default content position and the standard 8px icon/label gap. `selectable-row` starts its
content at the leading edge; a control with a different internal arrangement must use an explicit,
documented variant rule. Callers may still set the button's outer width, margin and placement, but do
not repeat the shared content-row declarations in feature CSS.

`selectable-row` is the row a list of destinations or of choices is made of, and it carries two rules
of its own. **It is separated from the row below it by 2px.** A row that takes a fill sits directly
against its neighbour otherwise, so a hovered row and the row the reader is at paint one continuous
block: the reader cannot tell two rows from one, and the hover reads as stuck to the row beside it.
The gap belongs to the row, so every list separates the same way. **Only a chosen row takes the
chosen fill.** `aria-current`, `aria-selected` and `aria-pressed` say that a row is the
destination the reader is at, a selected option or a pressed toggle. An expanded row is not one of
them: a folder that is open says so with its own disclosure, and painting it as if it were chosen
made every level of an expanded tree carry a fill — a stack of grey blocks that read as one shape and
that left the reader unable to tell which row they had actually chosen. A pointer over a row still
takes the hover fill. Selectable rows, standard icon buttons and neutral menu items use a
blue tint with matching text and icons on hover. The current destination keeps its selected
fill when the pointer leaves. Destructive actions and disabled controls keep their own states.

Inside a `WebuiDialog` footer, the shared dialog action slot owns action geometry, measured on the
running 3.1.3 app: 37px height, a 14px label on a 21px line at weight 500, an 8px radius,
24px horizontal padding and 8px spacing, with no minimum width — the width follows the label, which
is how `取消` lands on 76px. A caller that needs a shorter action row states its own
padding at the narrow breakpoint rather than re-skinning the control. The screenshot's disabled
primary keeps the shared disabled state; its disabled fill is `rgb(173,173,173)` with a white label
and `cursor: not-allowed` — the running 3.1.3 app's own values, taken from
`--bg_interaction_primary_inactive` — and it does not define the enabled primary color.

| Variant | Appearance |
| --- | --- |
| `secondary` | the filled grey action, one step deeper on hover |
| `surface` | the fill of the surface it sits on, for an action row inside a grouped panel |
| `primary` | the filled call to action: hover lifts in the light theme and dims to 80% in the dark one, and a disabled primary keeps the inactive fill rather than going transparent |
| `muted` | the filled-but-quiet save: a fixed mid grey with a white label |
| `danger` | the destructive filled action |
| `danger-soft` | a destructive label on the neutral secondary fill: for a destructive action that must not outrank the surface's primary, such as removing one entry from a list the reader is editing |
| `plain` | no fill, no ring, no padding: the surface paints it and the contract keeps focus and disabled |
| `accent` | the accent-filled call to action |
| `grouped` | the grouped pill on a grouped surface |
| `send-action` | the round filled send control |
| `segmented` | one segment of a segmented control; the chosen segment takes the tertiary selected fill through `aria-pressed` |
| `selectable-row` | the row a list of destinations or of choices is made of |
| `outline` | a hairline ring with the primary label |
| `outline-secondary` | the same ring with the quieter label |
| `outline-highlight` | the same ring whose quieter label comes forward on hover |
| `quiet-highlight` | no ring, a quiet label that comes forward on hover |
| `quiet-secondary` | no ring, a quiet label that stays quiet on hover |
| `quiet-subtle` | no ring, the quietest label |
| `surface-quiet` | no ring, a quiet label that takes the shared blue tint and foreground on hover |
| `quiet-action` | no ring, an icon-coloured action: hover takes the tertiary hover fill and a pressed state keeps the selected one |
| `accent-toggle` | an accent icon label with no fill that takes a 10% accent tint while hovered or pressed |

A size is the geometry, and the sizes the client publishes are the ones its callers need: `regular` (36px, 80px minimum width), `compact` (30px, 12px label), `header` (30px, 13px label for a surface header), `panel` (44px minimum height, 96px minimum width for a feature's action row), `dialog` (30px inside a dialog footer), `inline`, `inline-dense` and `inline-tiny` (the three ring scales, no stated height), `action` (12px radius, paired with `accent`), `pill` and `pill-compact` (full radius, paired with `grouped`), `rail` (36px inside the left rail), `option` (a 38px chooser row), `row` (44px list row), `content` (no geometry of its own: the surface sizes it), `composer-action` (36×36), `menu-trigger` (48px, full width) and `heatmap-cell` (10×10). A caller that resizes one of these with utilities is re-deriving geometry the contract owns; if no published size fits, the size is the contract's to add.

The two appearances that used to belong to the interactions business — `accent` and `grouped` — are in the table above as shared variants, and the class strings that named them are gone.

The inline sizes state no height: their callers sized the control by its label, its padding and its
border, and a stated height would squeeze the ringed ones by the two pixels their border takes.

**A control owns the pending state of the command it starts.** `WebuiButton`, `WebuiIconButton` and
`ToggleSwitch` take `loading` and `loadingLabel`. A caller either passes `loading` from the state it
already tracks, or hands the control a promise-returning `onClick` / `onChange` and lets the shared
`useFeedbackActionLoading` follow it; the two combine, so a caller's own flag and a tracked action
never disagree. While pending the control sets `disabled`, reports `aria-busy`, and renders the shared
`FeedbackLoadingOverlay`: a portalled viewport cover with a `role="dialog"` surface, a spinner and the
label. This cover stays above interactive panels and popovers, with toasts above it. The treatment
belongs to the control for the same reason its focus ring does — a control that
a caller has to remember to disable, and a business that has to draw its own spinner, is two places
for one state to drift. A caller keeps what only it knows: the label's words, and what happens when
the promise settles.

`WebuiIconButton` publishes the sizes an icon-only control needs: `regular` (26px), `compact`
(24px), `micro` (16px, for a glyph inside a 24px chip or a 32px row), `rail` (30px) and `panel`
(36px). A caller that resizes one of these with `size-4`-style utilities is re-deriving geometry the
contract owns; if no published size fits, the size is the contract's to add.

### The other contracts

- **The segmented control** — `WebuiSegmentedControl` owns the compact shared track, the sliding
  selected segment and its keyboard focus treatment. Callers provide options and controlled
  selection; `mode="pressed"` exposes a labelled button group for view modes, while `mode="radio"`
  keeps radio-group semantics for mutually exclusive destinations. The caller keeps the selected
  value and its business action.
- **The agent avatar** — `WebuiAgentAvatar` owns the shared circular avatar frame, size variants and
  role-to-asset mapping. Agent catalogue cards, transcript delegation and joined-agent rows, project
  child sessions and workspace subagent rows use it; callers supply agent identity and choose a size.
- **The menu row** — `WebuiMenuItem` and `WebuiMenuSeparator` own a `role="menuitem"` row's label, its
  icon slot, its trailing slot and its disabled state.
- **The field** — `WebuiField` owns the label, the description, the validation error and the wiring
  between them: the control is named by `for`, described by `aria-describedby` and marked invalid by
  `aria-invalid`; a required field also exposes `aria-required`, and an invalid control uses the
  shared error border. `useWebuiFormValidation` and `validateWebuiRequiredFields` give forms one
  empty-value check and field-error state, while each form still declares which values are required.
  `WebuiFieldError` is the same inline error presentation for grouped controls without one native
  input. `WebuiTextInput`, `WebuiTextarea`, `WebuiCheckbox`, `WebuiRadio` and
  `WebuiFileInput` own the common native control markup, appearance, focus, hidden-picker geometry
  and disabled states; `WebuiSelectMenu` uses the shared dropdown surface for a WebUI-rendered option
  list. Form layout owns field placement and column spans; fields and their controls fill the space
  allocated to them, including custom dropdown wrappers. Control text and placeholder text use the
  shared 14px size by default. Rich text keeps its own sizing contract.
  `WebuiSearchField` owns the labelled icon/input composition and focus-within treatment shared by
  search surfaces. Form controls use the same blue border on focus, without an outer ring.
  `WebuiFormLayout` and `WebuiFormActions` own the arrangement of a form.
  Feature code keeps submission, validation rules and business state.
- **Multi-line text sizes** — `WebuiTextarea` defaults to a 280px minimum height; `compact` is 120px,
  `large` is 360px, and `document` grows with its content between 220px and 360px. Use these shared
  sizes instead of setting a smaller feature-local minimum height. Textareas hide scrollbar visuals
  while keeping their content scrollable.
- **The feedback family** — `FeedbackEmpty`, `FeedbackError`, `FeedbackSkeleton`, `FeedbackProgress`,
  `FeedbackBusy`, `FeedbackAnnouncement`, `FeedbackLiveRegion` and `FeedbackLoadingOverlay` own the
  announcement, with `useFeedbackActionLoading` as the one way a control tracks a promise it started.
  The family and the toast are the only places in the client that author `role="alert"`,
  `role="status"`, `role="progressbar"`, `role="dialog"`-as-feedback or `aria-live`; a surface whose state *is* the
  thing being announced uses `FeedbackLiveRegion`, a message with no visual form uses
  `FeedbackAnnouncement`, and an action that must be awaited uses `FeedbackLoadingOverlay` through the
  control's `loading` contract rather than a business-drawn spinner. `FeedbackError` provides a named
  inline layout for an error message with a retry action; callers do not add flex utilities to recreate
  it. `FeedbackSkeleton` takes only row and column counts for its layout. Business code must not pass
  visual parameters to a skeleton or author local loading animation. `WebuiSkeleton` is a fixed public
  bar with no style props; `WebuiSkeletonGroup` controls only the stacked row count. All surfaces share
  its height, rounded corners, neutral fill, varied-width sequence, pulse and reduced-motion policy.
- **The toast** — `WebuiToast` owns the card a transient notice is drawn in: the surface's fill, the
  hairline border, the 12px radius, the elevation, and the rail in the tone's colour that says which
  kind of notice this is. The host is drawn against the viewport and takes no room from the page, so
  a notice never moves the content it interrupts; the column of cards is not a click target and only
  the cards are. `useWebuiToastError` and `useWebuiToastSuccess` say a message once, when it appears,
  and leave the layout alone; `useWebuiToast().show` says one with a chosen tone, an action or a
  description. A notice that offers an action waits for the answer. The rules about which two
  notices are the same notice, how long each tone lives and how many may be on screen at once live
  in `client/ui/toast-store.ts` and are described in
  [ADR 0030](../adr/0030-the-client-reports-failures-and-confirmations-as-toasts.md). A field's own
  validation error and a state that stays are not notices and keep their place.
  The notice crosses a modal: the host carries `data-webui-live-surface`, so a modal does not make
  it inert, silence its announcement, or close when the reader answers it.
- **The block surface** — `WebuiCard` owns a block's fill, hairline border, 16px radius and soft shadow;
  a caller states its layout and, where it genuinely differs, its own radius or fill through utilities.

## Page surfaces and loading

[ADR 0029](../adr/0029-page-surfaces-share-layout-skeleton-and-motion-contracts.md) decides this
contract; `client/ui/page.tsx` implements it.

- **`WebuiPage` is a presentation boundary, not a layout.** A route page, a dialog, a drawer or a panel
  uses it when the surface has page properties: `as` names the element, `kind` says which page surface it
  is (`content`, `dialog`, `drawer`, `panel`, `settings`), `loading` and `loadingLabel` state whether its
  data has arrived, `visible` and `present` keep a page-like surface mounted while the shared exit motion
  runs, `motion` names a motion family and state, and `onExitComplete` is the point at which the caller
  may unmount. The caller keeps its DOM structure, content, geometry, business state and lifetime;
  adopting `WebuiPage` never means moving that structure into a shared component.
- **The skeleton is projected through the caller's layout.** While `loading` is true, `WebuiPage`
  replaces textual and leaf content with the same fixed public bar; structural wrappers retain their
  placement, grid and spacing. Business code may own this loading layout, but cannot change bar width,
  height, radius, fill or animation. The projection is decoration: `aria-hidden` on the skeleton and
  one `role="status"` label for the reader.
- **A loading placeholder has one visual contract.** `WebuiSkeleton` renders a fixed rounded bar,
  `WebuiSkeletonGroup` controls a stacked row count, and `FeedbackSkeleton` controls a row and column
  count with the shared accessible label. Their public APIs expose no visual-style or animation
  parameters. The common CSS owns varied bar lengths, dimensions, fill, pulse and reduced-motion policy.

## Motion

The client's motion is one vocabulary with four families, declared in `client/styles/motion.css` and
recorded in `docs/design/motion-inventory.json`. A surface that moves says which family it belongs to
instead of choosing a number.

| Family | When | Tokens |
| --- | --- | --- |
| `feedback` | a control answers hover, focus or press | 120ms, standard easing |
| `surface` | a floating surface enters or leaves | 180ms to enter, 120ms to leave, the enter/exit easings |
| `disclosure` | a region opens, closes or resizes | 160ms, standard easing |
| `loading` | something indicates that work is in progress | 1.2s, linear, looping |

- **The tokens are the only place a duration or an easing is written.** A rule that needs a value the
  families do not carry is a distinct effect, and it is recorded with the reason it is not one of the
  four.
- **A component owns its motion; a caller names the state.** `WebuiMotion` renders a family for a state
  and direction, `WebuiMotionSlot` applies a family to an element the caller already renders without
  adding a wrapper (`feedback`, `feedback-clip`, `feedback-opacity`, `disclosure`,
  `disclosure-transform` with a rotation value, `panel-layout`, `progress`), `WebuiDisclosure` owns
  expand/collapse clipping and hidden-state behaviour, `WebuiTooltip` owns the tooltip's opacity,
  visibility and offset, `WebuiPage` owns a page surface's presence and exit, and `WebuiButton`,
  `WebuiIconButton`, `WebuiMenuItem` and `ToggleSwitch` opt into the feedback family themselves.
  Business code does not name a shared motion class; the motion gate rejects it.
- **Only one component drives an animation engine.** `WebuiLottie` owns Lottie's playback lifecycle and
  the reduced-motion policy; a feature may supply its own asset, and must not import `lottie-web` or
  call the Web Animations API itself.
- **Programmatic scrolling has one policy.** A caller chooses the target and the alignment and uses
  `bindings/browser-effects.ts` (`scrollWebuiTargetIntoView`, `scrollWebuiContainerTo`); whether the
  move animates is the shared reduced-motion decision, not the feature's.
- **Reduced motion is a policy, not a per-rule accident.** The media query collapses every token to the
  shortest duration a browser still runs and stops iteration, so everything reading a token stops at
  once. A rule that hard-codes a duration escapes that block, which is one reason the inventory gate
  exists.
- **Feature-owned motion is the exception and is named.** The approved ones are the account sign-in
  success effect, the transcript's message entrance, turn-jump highlight and rose-loader art, and the
  two feature stylesheets that carry them (`features/account/ui/account.css`,
  `features/transcript/ui/transcript.css`). Static feature rotation, interaction transforms and smooth
  scrolling are not approved anywhere.

The home shell owns a decorative Canvas effect in `shell/HomeOctoCameo.tsx`. Blue-to-purple pixels
grow from the middle of a large `MINIMAX CODE` wordmark along its letter shapes over six seconds.
When the home content is narrower than 960 CSS pixels, the wordmark uses `MCODE` instead. The
letter mask reuses ascii.rest's block font; no pixel character or full-surface field is drawn.
Revealed pixels stay fixed until the complete wordmark has held for two seconds, then disappear
individually in a random order over three seconds. A one-second empty interval separates cycles.
The wordmark shares the centre of the foreground hero group as a low-contrast backdrop, rather
than occupying a separate banner row. Four-pixel gutters separate its squares, reduced to two
pixels when the available width or height requires smaller squares. Its size retains the approved
72-pixel reference group (56 pixels at viewport widths of 480 pixels or less), independently of
the foreground's size. The foreground stacks a 94-pixel avatar above the centred heading
“让灵感自由生长，让创造触手可及”, with a wrap opportunity between clauses. The heading uses the
24-pixel type step, increasing to 32 pixels at viewport widths of 768 pixels or more. The outer
flex spacers centre the complete foreground and composer group, preserving the backdrop's position
when the foreground height changes. The backdrop excludes the sidebar and header.
The effect starts on entry, pauses while the document is hidden, follows the current theme, and
clears when reduced motion is requested or the home surface unmounts. This illustration has its
own spatial timing rather than a control-feedback or loading duration.

`pnpm check:webui-motion` compares the stylesheets and the inventory in both directions — a duration or
`@keyframes` the inventory does not know fails, a recorded entry that has gone fails, and a value that
claims a family while carrying another number fails — and rejects feature-owned timing declarations,
raw motion utilities, `role="button"` on a hand-rolled control, `data-webui-motion` outside the shared
components, native `<details>`, inline SVG animation, a `WebuiDialog` without an explicit `open` state,
and an animation-engine import outside `ui/feedback.tsx`. It proves the vocabulary, not the rendered
result: a passing gate is not evidence that anything animates correctly in a browser.

## The eight families

`pnpm check:webui-presentation` classifies every client UI module against these eight families and
requires at least one per entry. The inventory holds the classification; the contract below is what a
module in each family owes. A module may belong to several families, and its disposition — an existing
shared contract, a newly adopted contract, a documented business exception or a pending contract
decision — is recorded separately from its families.

| Family | Covers | Contract |
| --- | --- | --- |
| foundations | tokens, typography, icons, focus, borders, layering, responsive widths, motion | Carries no business policy and no state. A value it states is stated once, and everything else reads it rather than restating it. |
| controls and form composition | buttons, fields, selection controls, disclosure, toggles, form layout and actions | The control owns its applicable states — default, hover, press, focus, disabled — and their appearance; the caller owns layout, meaning and lifetime. A field is label, description, validation error and control connected by id and ARIA. Native submission, validation, pending and dirty state, and business commands stay with the caller. |
| navigation and selection | rails, lists, rows, tabs, pickers, palettes, menus | States what is selected or where it leads, never what the destination holds. Selection is announced, not only coloured, and every item is keyboard reachable with a visible focus indicator. |
| overlays | popups, menus, dialogs, tooltips | A floating layer above the page — and nothing else; a pinned session is a **pin**, never an overlay. A managed overlay participates in coordinated dismissal, focus or stacking and therefore registers with `client/ui/overlay-coordinator.tsx` instead of running its own Escape listener; a surface that only borrows `role="dialog"` for labelling is not thereby managed. |
| structure | the shell, pages, panels, headers, columns, dividers, split panes, scroll affordances | Owns the frame — header slot, body, explicit scroll boundary — and never the content's lifetime. The panel is a family; the content page is a pattern to assess against two actual pages, and shared visual values alone do not prove it. |
| surfaces and content | the settings pages, catalogues, settings rows, previews, usage views | Owns the surface's own data, its states and its business composition, and names the states it can show. The content extremes — empty, one item, the maximum and the longest label — are part of what it must render. |
| feedback and recovery | banners, notices, empty states, errors, skeletons, busy and progress indicators, status | Says one thing per surface: an empty collection says it is empty; an error is perceivable and associated with the control or operation it belongs to; progress shows real progress where progress exists; a busy indicator is distinguishable from a progress bar; a dynamic message is announced once. |
| conversation and workspace interaction | the transcript, the composer, the workspace panels and the turn controls they render | Keeps its ADR 0022 and ADR 0025 owners and layouts; the package-wide obligations — focus, accessible name, motion, contrast — apply here exactly as they do elsewhere. |

## Assets

- `client/assets/img/` holds the marks and illustrations the shell, the settings pages and the
  account panel use; `client/assets/lottie/` the animated ones; `client/assets/fonts/` the bundled
  font family.
- Assets and styles in this package are authored here and reviewed as part of this repository's
  licence audit (`LICENSE-STATUS.md`, `release/dependency-licenses.json`).
- A new or renamed asset must reach `release/public-source.json` (`node scripts/source-inventory.mjs
  --write`, then `pnpm check:source`), and any new third-party asset needs its licence recorded in
  `release/dependency-licenses.json`. When an asset is added, keep a source→destination filename
  manifest beside it: a count is not a check, since two images can share a byte count.
