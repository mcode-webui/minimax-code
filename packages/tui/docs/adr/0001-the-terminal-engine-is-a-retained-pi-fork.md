# The terminal engine is a retained Pi fork

Recorded 2026-12-04. The decision predates this record; the date says which account is older,
not when the decision was made.

`packages/tui/src/tui/engine/` is MCode-owned source, imported from Pi at commit
`836aee6d38f60428ab6bd2679f93dce43a55dab3` (`packages/tui/src`, package version `0.84.2`). The
import rewrote relative `.ts` import suffixes to `.js` for this package's NodeNext build and added no
product behaviour. `BASELINE.json` keeps the exact upstream and adapted hash of every file,
`LOCAL_CHANGES.md` keeps the fork delta by id, and `UPSTREAM.md` keeps the provenance and the sync
procedure.

The alternative was to consume the published upstream package unchanged and keep every local change
as a patch applied at build time. That was rejected because the terminal layer is where this product's
input, rendering and terminal-capability behaviour is defined, and a build-time patch has no place to
record an id per change or a hash per file: the delta would be invisible in review and would fail
silently on the next upstream release.

The engine is compiled by this package and is the only terminal, input and rendering foundation on the
product startup path. Product code imports `public.ts` and nothing else inside the directory.

## Consequences

An upstream improvement arrives as a reviewed delta with a recorded hash, not as a version bump, so
taking one is deliberate work. The direction is one-way: the engine must not import product code, or
the baseline digest stops meaning anything, which is why `tui/launcher.ts`, `tui/renderer/` and
`tui/platform/` adapt around it instead of reaching in. A future sync is a diff against the recorded
commit plus a review of the Pi TUI commits in between.

## See also

- [`../../src/tui/engine/UPSTREAM.md`](../../src/tui/engine/UPSTREAM.md) — provenance and sync steps.
- [`../architecture/boundaries.md`](../architecture/boundaries.md) — the `public.ts` rule as a boundary.
