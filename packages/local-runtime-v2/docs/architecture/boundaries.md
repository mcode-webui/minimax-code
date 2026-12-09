# Boundaries and gates

One facet of the architecture design: [`design.md`](design.md) is the whole. This document states who
may depend on whom inside `packages/local-runtime-v2`, which edges are violations, and which artifacts
a change must not break.

## Dependency rules

The package is one host with four internal levels. Read a table row as "this caller, these targets,
plus the same level". An edge is judged by the role of the target, not by whether it compiles.

| Caller | May depend on | Boundary |
| --- | --- | --- |
| `local/` (product entry) | `application/`, `service/`, `infra/`, `compat/`, and the V1 package | Exposes an in-process API. It holds no storage and decides no business rule. |
| `application/` | `service/` through a published `index.ts` or `contracts.ts`, `infra/`, and the packages declared in `packages/local-runtime-v2/package.json` | Sequences service calls for one use case. It opens no database client and runs no SQL. The declared dependency set is a ceiling, not a target and not a description of the tree: a new edge needs a use-case reason, and the current imports are recorded below rather than treated as the permission list. |
| `service/<system>/` | `infra/`, its own subtree, and another system's published `index.ts` or `contracts.ts` | Owns one capability and its tables. It does not import `application/`, `local/` or `runtime.ts`. |
| `infra/` | `@mavis/shared`, `@mavis/protocol`, Node built-ins, its own subtree | Mechanical support: database, files, git, bus, scheduler, logging. It imports no service. |
| `compat/v1/` | the V1 package and `infra/` | Reached from `runtime.ts`, `services.ts` and the application modules that carry its V1 type contracts. No V2 service may depend on its implementation. |
| `runtime.ts` and `services.ts` | everything above | The only place that composes levels. |

Two directions are worth stating because they are easy to invert:

- **V2 depends on V1, never the reverse.** `@mavis/local-runtime` does not list
  `@mavis/local-runtime-v2` in its dependencies, and it must not: V1 is the shared host facility
  package, V2 is one host built on it. A facility that exists only for V2 belongs in V2's `infra/`.
- **Clients depend on V2, never the reverse.** `packages/tui` and `packages/webui` import this
  package; nothing here imports either of them, or the loopback/HTTP layer a client owns.

### Known deviations in the current tree

The rows above are the rule. These existing edges do not satisfy it today. They are recorded here so
a reader can tell current fact from target rule; fixing them is an architecture change of its own, and
this note does not authorize one or bless the imports.

- `src/application/session/process-local-host-contract.ts:23` has a type-only import of `@mavis/cron`,
  which `packages/local-runtime-v2/package.json` does not declare.
- Several `application/` modules import a service path that is not a published `index.ts` or
  `contracts.ts`: `service/miniapp/tool-approvals.js`, `service/miniapp/tool-sessions.js`,
  `service/session-system/projects/service.js`, `service/session-system/files/library/service.js`,
  `service/session-system/messages/history/mutation/canonical-history-scanner.js` and
  `service/workspace/operations/workspace-path.js`.

## Cross-system access

A service owns its tables. Another system reads them through the owner's exported repository or
contract, not by importing `<system>/repo/` or a drizzle schema module directly. The practical test:
if the owning system changed its table shape, would this file break? If yes, the edge was wrong.

`service/session-system/` and `service/turn-system/` are the two widest owners, and the two places a
shortcut is most tempting. Both publish repositories through their `index.ts`; use them.

## Enforcement, stated honestly

There is no import-direction gate for this package today. `packages/webui` has
`check:webui-dependency`; this package does not. What exists:

| Gate | What it proves | What it does not prove |
| --- | --- | --- |
| `pnpm typecheck` | The composed graph type-checks across the workspace. | That an edge points in the allowed direction. |
| `pnpm check:standalone` | The standalone bundle's input graph excludes retired sources and private entry points. | Layer direction inside the package. |
| `pnpm check:source` | Retired paths are absent and the file inventory is current. | Anything about imports. |
| `pnpm check:module-map` | Every source directory is named by `module-map.md`, and every row exists. | That a row's prose is still true. |

The rules above are therefore review rules. When a change adds an edge between levels, say in the pull
request why it is the right direction; a reviewer has nothing else to check it against.

## What must not break

- **Retired paths stay retired.** `scripts/lib/retired-sources.mjs` lists `src/http/`,
  `src/service/workspace/indexing.ts`, `src/application/conversation/workspace-snapshot-gate.ts` and
  `src/service/session-handoff/`; `pnpm check:source` fails if one returns. They were removed for a
  reason recorded in that file, not because nobody got to them.
- **The published surface is the `exports` map.** `.`, `./process-local`, `./cli-service`,
  `./logging`, `./canonical-history`, `./session-system`, `./turn-system` and `./agent` are the
  package's contract with its clients. A new subpath is a public-interface change: run
  `pnpm gen:tsconfig` and commit the result, and expect `pnpm check:tsconfig` to notice a missing
  mapping.
- **The V2 data layout is owned here.** `ensureCurrentLocalRuntimeDataMigratedToV2OrThrow` runs before
  the host serves anything, and `infra/legacy-db/` reads the V1 database without writing it. A code
  path that reads V1 tables at request time is a migration bug waiting to happen.
- **Migrations are append-only.** A shipped migration under `infra/db/migrations/` has already run in
  someone's data directory; editing it changes history instead of advancing it.
- **One writer per turn.** `service/turn-system/` starts the model call. If a second system needs to
  influence a turn, it contributes a policy or an extension through the agent host's assembly, not a
  second call path.
