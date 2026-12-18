# The model picker has two independent entries and popups

**Status:** Accepted; amended 2026-12-18.
**Date:** 2026-10-20.

**Amendment (2026-12-18).** The clauses that made the composer's model picker one popup with two
states — "Nothing opens a second popup", the dropped composer effort trigger, search box and
provider folders — stopped applying to the composer's model picker. They are replaced by the two
independent model/effort entries and the catalogue/source/folder/effort views described below,
which keep the original constraints against nested popups, hover-driven surfaces and duplicate
writes. The original decision and its cascade reasoning remain in the History section.

The composer exposes two independent model entries. The **model trigger** names the model in use
and opens the model catalogue. The **effort trigger** names the current thinking level and opens
the effort panel for that model. Neither trigger opens a second popup inside another popup: each
is its own managed `WebuiDropdown` layer, and only one of the two can be open at a time.

The model trigger keeps the model name and its provider/account caption on one row, with the
provider mark or account avatar. In a multi-account directory the MiniMax group names whether the
source follows the active account or is pinned to a specific account; a single-account setup keeps
the simplified static source label and has no follow/pin chooser. Shared providers are folders
(`N 个模型`) that open a scrollable sub-list with its own search. The root search searches all
models or providers and groups the hits by source, including providers that share a model name.
Choosing a MiniMax source in the composer's picker applies the same provider, model and variant
immediately through the existing selection write when the target source offers a selectable row,
preserving the composer input and the model's thinking and context settings. When no such row
exists the target source only filters the rows, the source trigger stays pending (`选择 · …`) and
the catalogue prompts for an explicit model choice instead of presenting the filter as pinned.
Shared model selectors, such as the scheduling editor's, keep source choice as a pure filter until
an explicit row is chosen.
The context window remains in the catalogue footer as a row of options with the `较高用量` hint.
The catalogue keeps the candidate note stating that official listings follow login state rather
than confirming plan entitlement.

The effort panel owns the model's own scale. The stops come from the runtime's real
`effortOptions`; a two-state thinking model uses a two-stop binary rail and a model with no
thinking control shows the effort entry disabled rather than a control that vanishes. The panel
names the level above the model name, adds a reset action, and draws the rail as a blue track with
a white thumb and stop dots. If and only if the real top depth stop is selected on a non-binary
scale, the panel enters its Ultra presentation: purple title, `使用额度消耗更快` warning, gradient
fill and star field. Changing the level is one `selectModel` write, previewed during the drag and
committed on release; keyboard and touch input use the same control. Ultra is a presentation of a
real stop, never a fabricated wire value. The single sublevel line shows either the model name or
the Ultra warning and switches its text directly under the shared feedback contract, so the two
strings never overlap during a level change.

## History: the one-popup, two-state decision

The previous decision (2026-10-20) opened one popup with two states: a panel showing the model in
use and its thinking scale, and a catalogue grouped by provider. The model name in the panel
opened the list, and the back arrow returned to the panel. That shape replaced an earlier
two-column cascade, whose hover fly-out was dismissed by the shared dropdown listener and whose
remounting moved the surface under the pointer. The old "What was dropped" list — the composer's
effort trigger, the search box and provider folders — was part of that earlier layout.

The 2026-12-18 amendment keeps the cascade's hard-won properties (no nested popup, no hover-driven
surface, one controlled layer per entry, one write per level change) but restores two explicit
composer entries as the final product design: model selection and thinking depth are distinct
questions, and the model catalogue needs the source chooser, provider folders and grouped search
to choose safely across accounts and providers.

## Constraints this decision puts on later work

- A surface that needs its own popup gets its own managed popup. It does not nest a second popup
  inside the picker's popup and it does not use a hover-driven surface.
- The model trigger opens only the catalogue; the effort trigger opens only the effort panel.
  They share the composer's selector wrapper and open state so both cannot be open at once.
- The Escape ladder walks back one catalogue state first (source chooser, then provider folder,
  then close); it never closes an enclosing dialog underneath the picker.
- The thinking level is set in the effort panel through the same `selectModel` write. The model
  trigger names the model and its source, never a duplicate level label.
- The catalogue's order is the runtime's order on the root view. Search and folder views are
  explicit filters the user asked for, not hover-driven reorderings.
- Provider groups, rows and source choices are keyed by the real provider id/account ref, not by a
  display label, so two providers may share a name without merging.
- The candidate note and unavailable/damaged row states remain visible wherever the catalogue can
  choose an official source; a disabled row is never silently repaired into another source.
