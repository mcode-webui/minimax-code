# local-runtime development guide

`packages/local-runtime` is the local harness host — the layer the products reach *through*
`@mavis/local-runtime-v2`. It is a library: one `createLocalRuntimeHost` call returns an in-process
object with conversations, sessions, agents, tools, permissions, skills, channels, schedules and the
asset store on it. [`docs/architecture/design.md`](docs/architecture/design.md) is what the system is;
this file is how to change it. Read the design's two facets before a structural change:
[`docs/architecture/module-map.md`](docs/architecture/module-map.md) (where code lives) and
[`docs/architecture/boundaries.md`](docs/architecture/boundaries.md) (which edges are legal). The
repository glossary is [`CONTEXT.md`](../../CONTEXT.md); it is the place to check a term before
inventing one.

## Read before you change

| If you are about to touch | Read first |
| --- | --- |
| Start order, the host object, close order | `src/runtime/host-factory.ts`, `src/api/host.ts` (`close`, `beginShutdown`, `closeResources`), `docs/architecture/design.md` § Process lifecycle |
| A session record, a list view or a search | `src/sessions/controller.ts`, `src/sessions/writer/`, `docs/architecture/boundaries.md` § The rules (5) |
| A database table, a migration or a path under the data directory | `src/persistence/db.ts`, `src/persistence/layout/`, `src/persistence/migration/`, `src/persistence/sqlite-table-roles.ts` |
| A tool, or anything that runs one | `src/api/host-turn-tools.ts`, `src/permissions/ask-gate.ts` |
| A turn's prompt, model or token budget | `src/runtime/` (the model resolver family, `dynamic-max-tokens.ts`, `model-stream-composition.ts`) |
| An IM platform | `src/channels/adapter.ts`, `src/channels/adapter-registry.ts`, `src/channels/access-control-policy.ts`, `src/channels/adapters/` |
| Context-window accounting | `src/context/context-usage.ts` and its companions |
| A background command | `src/background-task/`, `src/background-task/lifecycle.ts` |
| A question the agent asks | `src/questionnaire/`, `src/questionnaire/service.ts` |
| Safety or redaction | `src/content-safety/`, `src/observability/redaction.ts` |

## Where a change goes

| Change | Directory |
| --- | --- |
| A new callable surface on the host | `src/api/` — the route module plus the `host-*` state it needs |
| A new domain capability | `src/<domain>/` with its own service and store, composed in `src/api/host.ts` |
| A new table or migration | `src/persistence/`, with the table role declared in `sqlite-table-roles.ts` |
| A new tool | the tool adapter in `src/runtime/` or `src/api/host-turn-tools.ts`; the permission goes through the gate |
| A new IM platform | `src/channels/adapters/<platform>/` behind the existing adapter contract |
| A new outside service | its own directory (`src/web-search/`, `src/matrix/`, …), never inside a domain service |
| Anything product-facing — a DTO, a UI concern, a client contract | not this package: `packages/local-runtime-v2` |

## Common changes

**Adding a host surface.** Add the handler in `src/api/` next to the domain it belongs to, take the
state it needs from a `host-*` module rather than adding a field to `host.ts`, and expose it through
the host object. This package binds no socket, so there is no route table to register in: the consumer
calls the method.

**Adding a table or a migration.** Declare the table, add the migration under
`src/persistence/migration/`, set its role in `sqlite-table-roles.ts` — record or rebuildable
projection — and never edit a migration that has shipped. A correction is a new step; the
agent-name-conflict repair is the example.

**Changing session state.** The ledger is the record. Append the event, let
`src/sessions/writer/live-session-writer.ts` keep the snapshot and the projection in step, and read a
list view from the projection. A new field that must survive belongs on the event, not only in
SQLite.

**Adding a tool.** Build the tool where the other tools are built, give it a permission rule, and
make sure it goes through `src/permissions/ask-gate.ts`. A tool that writes outside the workspace
resolves its path through `src/files/path-utils.ts`.

**Adding an IM adapter.** Implement the adapter contract, register it in `adapter-registry.ts`, and
put its platform-specific shapes inside its own directory. The access-control policy and the
permission bridge stay shared; an adapter does not get its own.

**Moving, adding or deleting a file.** Run `node scripts/source-inventory.mjs --write`, then
`pnpm check:source`. Review the added, removed and renamed paths before regenerating: recording a file
does not make it publishable.

## Verification

Run the smallest set that covers the change. Do not run the aggregate `pnpm verify` unless the user
asks for it.

| Change | Run |
| --- | --- |
| Any TypeScript here | `pnpm typecheck` |
| A change to what `src/index.ts` exports, or to a bundle input | `pnpm check:standalone` |
| A file added, moved or deleted | `node scripts/source-inventory.mjs --write`, then `pnpm check:source` |
| A directory added, moved or renamed | `pnpm check:module-map` |
| A document touched | `pnpm check:doc-links` |
| Behaviour in one suite | `pnpm exec vitest run --config vitest.oss.config.mjs <test-file>` |
| Behaviour in a declared group | `pnpm test:capabilities`, `pnpm test:sandbox`, `pnpm test:policy` |
| A retired path, internal host or credential concern | `pnpm check:source` |

There is no ESLint gate for this package (`pnpm lint` covers `packages/tui`), so `pnpm typecheck`
carries what a linter would otherwise catch. Tests are Vitest files registered in
`test/vitest-suites.json`; a file that is not registered never runs. Assert the observable outcome —
what was recorded, what the host returned — not that a method was called.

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

- **Nothing here imports `@mavis/local-runtime-v2`.** V2 wraps this package; the reverse import is a
  cycle. A facility both need belongs in a workspace package below both.
- **Nothing here knows a product.** No import of `packages/tui`, `packages/webui` or the desktop app,
  and no branch on a product name.
- **One host, one data directory, one database handle.** A store receives them; it does not open its
  own.
- **The ledger is the record.** A projection may be rebuilt; it may not become the record.
- **Every tool call passes the permission gate, and safety fails closed.** No plugin, hook, channel or
  internal caller is exempt.
- **Retired paths stay retired.** `scripts/lib/retired-sources.mjs` names `src/http/` and
  `src/services/cu/native.ts`. Do not restore one to make a check pass.
- **No internal host, generated IDL, credential or private service.** `pnpm check:source` catches known
  patterns and does not replace publication review.
- **Do not commit account data, sessions, logs or real user content.** Use a temporary data directory
  and synthetic inputs.
- **`release/public-source.json` is generated.** Regenerate it, never hand-edit it.
