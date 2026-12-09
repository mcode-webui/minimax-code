# local-runtime-v2 development guide

`packages/local-runtime-v2` is the harness host: sessions, turns, agents, models, tools and scheduled
tasks over one data directory, exposed as an in-process API. [`docs/architecture/design.md`](docs/architecture/design.md)
is what the system is; this file is how to change it. Read the design's three facets before a
structural change: [`module-map.md`](docs/architecture/module-map.md) (where code lives),
[`boundaries.md`](docs/architecture/boundaries.md) (which edges are legal), and
[`docs/adr/`](docs/adr/) (why the shape is what it is). The repository glossary is
[`CONTEXT.md`](../../CONTEXT.md) at the repository root; it is the place to check a term before
inventing one.

## Read before you change

| If you are about to touch | Read first |
| --- | --- |
| Start order, service assembly, close order | `design.md` §6, `src/runtime.ts`, `src/services.ts` |
| A turn's local binding and preparation | `design.md` §4, `src/service/turn-system/agent-host/` |
| A turn stage (assembly, execution, events, tools, history, compaction) | [`../harness/docs/architecture/design.md`](../harness/docs/architecture/design.md) §The Turn and [`../harness/AGENTS.md`](../harness/AGENTS.md) |
| Session records, messages, queue, projects | `design.md` §5, `src/service/session-system/` |
| A client-facing DTO or the host contract | `src/local/host-contract.ts`, `boundaries.md` ("The published surface") |
| A database table or a migration | `src/infra/db/schema/`, `src/infra/db/migrations/`, `boundaries.md` ("What must not break") |
| A plugin, Mini App or MCP connection | `src/service/plugin-system/`, `src/service/miniapp/`, `src/service/mcp/` |
| Anything a client calls on the V1 side | `src/compat/v1/` and ADR 0001 |

## Where a change goes

| Change | Directory |
| --- | --- |
| A new use case across services | `application/<family>/` |
| A new capability with its own tables | `service/<system>/` with its own `index.ts` |
| A table, index or migration | `infra/db/schema/`, `infra/db/migrations/<family>/` |
| A process-wide client (bus, scheduler, worktree) | `background-runtime.ts` |
| A new DTO the clients see | `local/host-contract.ts` (and the client's own contract) |
| A V1 facility V2 still depends on | leave it in `@mavis/local-runtime`; do not copy it here |
| A client's transport or UI concern | not this package |

The directory decides the level, and the level decides the imports. `boundaries.md` has the table.

## Common changes

**Adding a service.** Create `service/<system>/` with `contracts.ts`, `initialize.ts` and an
`index.ts` that exports them; register the initializer in `services.ts`; add the close to the
lifecycle; add the row to `docs/architecture/module-map.md`. A service that opens its own database
client is wrong: it receives one. `pnpm check:module-map` fails until the map names the directory.

**Adding a table or a migration.** Declare the table in `infra/db/schema/`, add the migration under
`infra/db/migrations/<family>/`, and never edit a migration that has shipped. If the change touches
the V1 layout, the path is `infra/legacy-db/` (read-only) plus the V2 migration, not a new reader at
request time.

**Adding an export subpath.** Add it to `package.json` `exports`, then run `pnpm gen:tsconfig` and
commit the result. `pnpm check:tsconfig` fails on a missing mapping. Treat the addition as a public
interface change: a client will import it.

**Changing a turn stage.** The stages are `@mavis/harness` directories under
`packages/harness/src/agent-host/`: `preparation/`, `assembly/`, `execution/`, `runner/`, `events/`,
`tools/`, `history/`, `compaction/`. This package keeps only the local binding: it prepares the turn,
binds the ports and translates a product's clients. A stage that needs new state adds it to that
stage's contracts in the harness; it does not reach into a neighbouring stage's files. Policies that
steer a turn are composed in the harness's `assembly/`, which is also where the turn's capabilities
are gathered. Read the harness guides before editing a stage.

**Changing a client-facing DTO.** Change `local/host-contract.ts`, then follow the consumer: the TUI
through `src/runtime/port.ts` in `packages/tui`, the WebUI through its runtime adapter. A DTO change
that only one client needs is a client concern, not a host concern.

**Moving, adding or deleting a file.** Run `node scripts/source-inventory.mjs --write`, then
`pnpm check:source`. Review the added, removed and renamed paths before regenerating: recording a file
does not make it publishable.

## Verification

Run the smallest set that covers the change. Do not run the aggregate `pnpm verify` unless the user
asks for it.

| Change | Run |
| --- | --- |
| Any TypeScript here | `pnpm typecheck` |
| A new or changed export, entry point, or bundle input | `pnpm check:standalone` |
| A file added, moved or deleted | `node scripts/source-inventory.mjs --write`, then `pnpm check:source` |
| A directory added, moved or renamed | `pnpm check:module-map` |
| A document touched | `pnpm check:doc-links` |
| Behaviour in one suite | `pnpm exec vitest run --config vitest.oss.config.mjs <test-file>` |
| Behaviour in a declared group | `pnpm test:capabilities`, `pnpm test:artifact`, `pnpm test:status-contract` |
| A retired path, internal host or credential concern | `pnpm check:source` |

There is no ESLint gate for this package (`pnpm lint` covers `packages/tui`), so `pnpm typecheck`
carries what a linter would otherwise catch. Tests are Vitest files registered in
`test/vitest-suites.json`; a file that is not registered never runs. Unit tests live under
`test/unit/`, integration tests under `test/integration/`, and a small number of owner-internal tests
sit beside the source as `*.test.ts` — all of them must be declared in a group.

Assert the observable outcome, not the shape of the implementation: a test that a method was called
survives every semantic change to that method.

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

- **Retired paths stay retired.** `scripts/lib/retired-sources.mjs` names `src/http/`,
  `src/service/workspace/indexing.ts`, `src/application/conversation/workspace-snapshot-gate.ts` and
  `src/service/session-handoff/`. Do not restore one to make a check pass.
- **No second writer.** Not for a table, not for a turn, not for a queue. `boundaries.md` says why.
- **No internal host, generated IDL, credential or private service.** `pnpm check:source` catches known
  patterns and does not replace publication review.
- **Do not commit account data, sessions, logs or real user content.** Use a temporary data directory
  and synthetic inputs.
- **`release/public-source.json` is generated.** Regenerate it, never hand-edit it.
