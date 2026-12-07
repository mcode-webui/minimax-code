# Boundaries

What a change is allowed to cross. The module map says where code lives; this document says which
edge between two directories a module may use, and which it may not. Every rule here is written so a
reviewer can check one diff against it.

## Where this package sits

`@mavis/local-runtime` is the bottom of the product stack. It builds the host; it does not know who
called it. Two arrows matter:

```
@mavis/local-runtime-v2  ──uses──▶  @mavis/local-runtime      (one direction only)
tui, webui, desktop      ──use───▶  @mavis/local-runtime-v2   (never V1 directly)
```

V2 wraps V1: it imports `createLocalRuntimeHost` and re-exports part of the V1 surface
(`collectEvalMetaInfo`, `createRuntimeTransportHost`, `createRuntimeTransportStreamCoordinator`, the
config getters, `resolveLocalRuntimeMode`). The reverse import would be a cycle, so there is none.

## The layers

| Layer | Directories | May import |
| --- | --- | --- |
| Entry | `index.ts` | anything in this package |
| Host composition | `runtime/`, `transport/`, `api/` | everything below, plus `@mavis/agent-core`, `@mavis/agent-tools`, `@mavis/cron`, `@mavis/goal`, `@mavis/mcp`, `@mavis/permission`, `@mavis/skills`, `@mavis/context-manager`, `@mavis/system-reminder`, `@mavis/conversation-contract` |
| Domain services | `sessions/`, `turns/`, `messages/`, `thread-goal/`, `questionnaire/`, `background-task/`, `cron/`, `team/`, `agent/`, `permissions/`, `skills/`, `hooks/`, `review/`, `review-link/`, `channels/`, `memory/`, `files/` | `persistence/`, `context/`, `model-provider/`, `config/`, `content-safety/`, `common/`, `utils/`, `assets/`, `events/`, `observability/` |
| Storage | `persistence/`, `session-assets/`, `session-navigation/` | `@mavis/shared`, `@mavis/protocol`, `better-sqlite3`, `common/`, `utils/` |
| Clients | `web-fetch/`, `web-search/`, `website-deploy/`, `website-management/`, `matrix/`, `browser/`, `ide/`, `legacy-opencode/`, `eval/`, `error-reporting/` | Node built-ins, `@mavis/shared`, `@mavis/config`, `common/`, `utils/` |
| Support | `common/`, `utils/`, `infra/`, `types/`, `pin/`, `project/`, `worktrees/`, `usage/` | Node built-ins and `@mavis/shared` only |

## The rules

1. **One direction to V2: none.** This package never imports `@mavis/local-runtime-v2`. V2 is the
   wrapper; a dependency the other way is a cycle, and a facility that both need belongs in a
   workspace package below both of them.

2. **Nothing here knows a product.** No import of `packages/tui`, `packages/webui`, the desktop app or
   `packages/browser-extension`, and no branch on a product name. A product difference arrives as a
   config value, a runtime-owner kind or a capability list.

3. **`index.ts` is the surface, and it is the only one.** `package.json` declares one export, `.`.
   A change to what it exports is a public interface change for every consumer. A new internal module
   does not get a subpath.

4. **Storage is reached through its own module.** A service asks a store; it does not open the
   database. `persistence/db.ts` is the one opener, `persistence/layout/` the one path vocabulary, and
   `persistence/sqlite-table-roles.ts` the one statement of which table is a record and which is a
   projection.

5. **The record is the ledger.** A list or a search reads the projection; a decision about what
   happened reads the ledger. Writing the projection directly, or treating a snapshot as the record,
   breaks the one property that makes the store recoverable.

6. **The permission gate is a chokepoint, not a convenience.** Every tool call passes `ask-gate.ts`.
   A new checker joins the pass list; nothing calls around it, including a plugin, a hook or a channel.

7. **Safety fails closed.** `content-safety/` reports a reachable verdict or reports that it could not
   check. It never returns safe because it could not reach the service.

8. **Support modules stay dependency-free.** `common/`, `utils/`, `infra/`, `types/` import Node
   built-ins and `@mavis/shared`. A helper that needs the host is not a helper.

## Across the process boundary

- **One host per process, one data directory.** `createLocalRuntimeHost` is the only construction
  site. The data directory is an argument; nothing here reads it from the environment.
- **No socket.** `api/` is a callable surface with handler-shaped methods. This package binds no port;
  the transport is the consumer's. The old `src/http/` is retired and must stay retired.
- **The data layout is V1's to define and V2's to migrate to.** `persistence/layout/` and
  `persistence/migration/v2-migration.ts` are where a path and a migration step are decided. A reader
  added at request time to bridge two layouts is the failure this design exists to avoid.

## What this package does not enforce

| Boundary | Enforced by |
| --- | --- |
| Package-level dependency direction | `pnpm check:standalone` and `pnpm typecheck` — an import of an undeclared package fails |
| No V2 import | Review; a cycle would also fail `pnpm typecheck` in the workspace build |
| Storage reached through its own module | Review only |
| The permission chokepoint | Review only |

There is no import-direction gate for `packages/local-runtime`, and no ESLint gate (`pnpm lint` covers
`packages/tui`). That is a fact about the repository, not a licence: the rules above are what a
reviewer should hold a change to until a gate exists.

## What must not break

- **The on-disk data layout.** Session records, the ledger log, the snapshot, the SQLite projection
  and the asset store are read by V2's migration and by the installed products. A path change is a
  migration, never a rename.
- **Table roles.** `sqlite-table-roles.ts` states which table is a record and which is a rebuildable
  projection. A projection that starts holding a fact cannot be rebuilt after a bug.
- **Migrations are append-only.** A migration that has shipped is not edited. A correction is a new
  step, including the agent-name-conflict repair.
- **The permission and safety properties.** Every tool call through the gate; safety fails closed.
- **The guardrails are not optional.** `infra/` is what makes the agent's shell find the tools this
  product ships. Removing a shim changes behaviour on a user's machine, not in a test.
- **Retired paths stay retired.** `scripts/lib/retired-sources.mjs` names `src/http/` and
  `src/services/cu/native.ts`. Do not restore one to make a check pass.

## See also

- [`module-map.md`](module-map.md) — every directory and its role.
- [`design.md`](design.md) — the process model, the data layout and the invariants.
- [ADR 0001](../adr/0001-session-state-is-a-ledger-plus-a-sqlite-projection.md) — the one structural
  decision with a date and a reason.
- [`../../../local-runtime-v2/docs/architecture/boundaries.md`](../../../local-runtime-v2/docs/architecture/boundaries.md)
  — the wrapper's side of the same edge.
