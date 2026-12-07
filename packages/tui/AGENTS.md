# tui development guide

`packages/tui` is the `mcode` executable — `@minimax/code`. One Node process with three front ends
(interactive TUI, headless exec, ACP server) over the harness it builds in process.
[`docs/architecture/design.md`](docs/architecture/design.md) is what the system is; this file is how
to change it. Read the design's two facets before a structural change:
[`docs/architecture/module-map.md`](docs/architecture/module-map.md) (where code lives) and
[`docs/architecture/boundaries.md`](docs/architecture/boundaries.md) (which edges are legal). The
repository glossary is [`CONTEXT.md`](../../CONTEXT.md); it is the place to check a term before
inventing one.

## Read before you change

| If you are about to touch | Read first |
| --- | --- |
| A subcommand or an option | `src/cli/program.ts`, `src/cli/contract.ts`, `src/cli/main.ts` |
| The app composition, a panel or the layout | `src/tui/app.ts`, `src/tui/app-composition.ts`, `src/tui/shell/`, `docs/architecture/design.md` § The layers |
| View state | `src/tui/state/reducer.ts` and `model.ts` before adding a field |
| A call into the harness | `src/runtime/adapter.ts`, `src/runtime/port.ts`, `src/runtime/adapters/` |
| How an event reaches the screen | `src/runtime/event-normalizer.ts`, `src/runtime/stream-events.ts`, `src/tui/controller/` |
| Turn, permission or session policy | `src/application/` |
| A colour, a theme or the status line | `src/tui/theme/`, [`docs/theme-config.md`](docs/theme-config.md), [`docs/status-line-config.md`](docs/status-line-config.md) |
| Terminal capabilities, the title or process guards | `src/tui/platform/` |
| The rendering foundation | `src/tui/engine/UPSTREAM.md` and ADR [0001](docs/adr/0001-the-terminal-engine-is-a-retained-pi-fork.md) — then do not edit it |
| Anything the exec path prints | `src/tui/automation/`, `src/headless/output.ts`, `src/headless/exit-policy.ts` |

## Where a change goes

| Change | Directory |
| --- | --- |
| A new subcommand | `src/cli/` — the command in `program.ts`, its options in `contract.ts` |
| A new interactive surface | `src/tui/features/<feature>/`, wired in `src/tui/app.ts` |
| A reusable component | `src/tui/widgets/` if generic, `src/tui/shell/` if it is part of the frame |
| New view state | `src/tui/state/` — model, action, reducer, selector, all four |
| A new runtime call | a method on the port, implemented in `src/runtime/adapter.ts`, exposed through `src/runtime/adapters/` |
| A new event the UI reacts to | normalise it in `src/runtime/`, then handle it in a controller |
| A decision about a turn or a session | `src/application/` |
| A file, a clipboard read or a subprocess | `src/host/` |
| Anything durable — sessions, turns, models, tasks | not this package: `@mavis/local-runtime-v2` |

## Common changes

**Adding a subcommand.** Add it to `src/cli/program.ts`, its options and validation to
`src/cli/contract.ts`, and its entry point to `src/cli/`. A command that needs product behaviour calls
`headless/`, `acp/` or `tui/`; it does not implement it. A command that only prints does not build a
host.

**Adding a panel or a feature.** Create `src/tui/features/<feature>/` with its own `index.ts`, add the
state to `src/tui/state/` (model, action, reducer, selector), and construct it in
`src/tui/app-composition.ts`. A feature that reaches into another feature's internals is a
cross-feature behaviour and belongs in the store or a controller.

**Adding a runtime capability.** Declare the type in `src/runtime/port.ts`, implement it in
`src/runtime/adapter.ts` over the host's `CliService`, and expose it through the domain accessor in
`src/runtime/adapters/`. A `src/tui/` file that imports `@mavis/local-runtime-v2` directly is a
boundary break; see `boundaries.md`.

**Changing a durable fact the UI shows.** Change it where it is owned — the harness — and let the
projection carry it here. Do not compute a second copy in the CLI.

**Touching the rendering foundation.** Do not. `src/tui/engine/` is a retained fork with a per-file
baseline digest; a genuine fix is a recorded delta in `LOCAL_CHANGES.md`. Product behaviour adapts
around the engine, in `src/tui/rendering/`, `src/tui/renderer/` or `src/tui/platform/`.

**Moving, adding or deleting a file.** Run `node scripts/source-inventory.mjs --write`, then
`pnpm check:source`. Review the added, removed and renamed paths before regenerating: recording a file
does not make it publishable.

## Verification

Run the smallest set that covers the change. Do not run the aggregate `pnpm verify` unless the user
asks for it.

| Change | Run |
| --- | --- |
| Any TypeScript here | `pnpm typecheck` |
| Anything under `packages/tui/src` or `packages/tui/test` | `pnpm lint:tui` |
| An entry point, an export or a bundle input | `pnpm check:standalone` |
| A file added, moved or deleted | `node scripts/source-inventory.mjs --write`, then `pnpm check:source` |
| A directory added, moved or renamed | `pnpm check:module-map` |
| A document touched | `pnpm check:doc-links` |
| Behaviour in one suite | `pnpm exec vitest run --config vitest.oss.config.mjs <test-file>` |
| Behaviour in a declared group | `pnpm test:capabilities`, `pnpm test:status-contract` |
| A retired path, internal host or credential concern | `pnpm check:source` |

Tests are Vitest files registered in `test/vitest-suites.json`; a file that is not registered never
runs. Unit tests live under `test/unit/`, the engine baseline mirror under `test/pi-084-upstream/`,
and shared doubles under `test/helpers/`. Assert the observable outcome — what the user sees, what the
port received — not that a method was called.

## Documentation

The repository-wide map, and which document owns what across packages, is
[`docs/repository-map.md`](../../docs/repository-map.md). A behaviour change updates the document that
owns it. `docs/architecture/design.md` owns the design and its invariants; `module-map.md` owns
locations; `boundaries.md` owns the edge rules. A decision
someone would otherwise re-litigate becomes an ADR under `docs/adr/` at the next free number, in the
same shape as `packages/webui/docs/adr/`: the decision, the options considered, the consequences. A
decision no longer in force is marked in place, directly under its title: which clause stopped
applying, what it stopped applying to, what still stands, and the decision that replaced it when
there is one. It is not deleted — the reasoning is the part that cannot be reconstructed — and it is
not left unmarked, because a retired record that still reads as current is worse than no record.
Documentation and commit messages are English.

## Guardrails

- **The engine is not product code.** No product change edits `src/tui/engine/`. Product code imports
  `public.ts` and nothing else inside it.
- **One host, one adapter, one renderer, one terminal owner.** A second of any of them is a defect.
- **Restore the terminal.** Every exit path, including a handled failure, restores the terminal and
  removes the prefix process `src/index.ts` started.
- **stdout belongs to two writers only:** the engine, and the ACP transport while `mcode acp` runs.
  Everything else logs through `src/runtime/logging.ts`.
- **No internal host, generated IDL, credential or private service.** `pnpm check:source` catches known
  patterns and does not replace publication review.
- **Do not commit account data, sessions, logs or real user content.** Use a temporary data directory
  and synthetic inputs.
- **`release/public-source.json` is generated.** Regenerate it, never hand-edit it.
