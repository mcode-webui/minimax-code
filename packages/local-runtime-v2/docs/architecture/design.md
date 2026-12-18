# Architecture design

The design of `packages/local-runtime-v2`: the harness host. One process owns a data directory's
sessions, turns, agents, models, tools and scheduled tasks, and exposes them as an in-process API.
Every statement here is derived from the source; where a statement and the tree disagree, the tree
wins.

Read this first, then the three facets: [`module-map.md`](module-map.md) (where code lives),
[`boundaries.md`](boundaries.md) (which edges are legal) and the decisions in [`../adr/`](../adr/).
Paths without a leading directory are relative to `packages/local-runtime-v2/`.

## 1. System context

This package is the second generation of the local harness. It is not a service with a network front
door: it is a library that a client hosts in its own process. Its clients are peers of each other:

- `packages/tui` — the interactive terminal, `exec` and ACP entry, which imports
  `@mavis/local-runtime-v2/cli-service` and drives `CliService`.
- `packages/webui` — the browser client, whose runtime adapter (`packages/webui/src/runtime/`) drives
  the same host handle in process.
- A host kind that supplies desktop capabilities; it is the only owner kind that arms the scheduler,
  which is why `infra/scheduler/` is an optional client rather than a service.

The clients do not reach into this package's internals. `package.json` publishes eight subpaths
(`.`, `./process-local`, `./cli-service`, `./logging`, `./canonical-history`,
`./session-system`, `./turn-system`, `./agent`), and those are the contract.

## 2. Constraints that shape everything

| Constraint | What it forces here |
| --- | --- |
| V2 is built on the V1 facility package (ADR 0001) | `runtime.ts` wraps `createLocalRuntimeHost` from `@mavis/local-runtime`, and `compat/v1/` keeps the V1 deferred runtime, telemetry and storage lock alive. V1 never imports V2. |
| One data directory per host | `ensureCurrentLocalRuntimeDataMigratedToV2OrThrow` runs before the host serves anything. `infra/legacy-db/` reads the V1 database and never writes it. |
| In-process only | There is no HTTP front door in this package; `src/http/` is retired. Clients call typed methods, and streams are `AsyncIterable` values, not frames on a socket. |
| SQLite is the durable record | `infra/db/` is the only place that opens a database. Tables are declared in `infra/db/schema/`, migrations live one directory per family under `infra/db/migrations/`, and a shipped migration is never edited. |
| One runtime owner per process | `infra/runtime-owner/` resolves the owner identity once, and owner-derived gates read a cell of the resolved policy instead of comparing the owner kind themselves. |
| Migrations are append-only | A data directory in the field has already run the earlier steps; editing one changes history instead of advancing it. |

## 3. The internal levels

Five levels, each with one job. The table below is the composition chain; `boundaries.md` states why a
change lands where it does.

| Level | Owns | Never |
| --- | --- | --- |
| `index.ts`, `runtime.ts`, `services.ts`, `background-runtime.ts` | Start order, service assembly, process-wide clients, the package facade | Business rules |
| `local/` | The in-process product entry and its DTOs (`CliService`, `host-contract.ts`) | Storage, SQL, a second service graph |
| `application/` | One use case across services: session queries, conversation delivery, agent extensions, the queue | Database access, direct table reads |
| `service/<system>/` | One bounded capability and the tables it owns | Reaching another level's internals, starting a model call outside `turn-system` |
| `infra/` | Mechanical support: database, files, git, event bus, scheduler, logging | Importing a service |

`compat/v1/` sits beside these levels rather than in them: it is reached only from `runtime.ts`, and
no V2 service depends on it.

## 4. How a turn travels

The path through the directories, not a symbol-level trace:

```
client call                       (CliService in local/, driven by tui or webui)
  → application/conversation      delivery, steering and queue-turn collapse
  → service/turn-system           the local turn binding: preparation, then the kernel
    → @mavis/harness              the turn's stages: assembly → execution → commit
  → @mavis/agent-runtime          the agent loop over the model provider
  → service/session-system        the user message, the stream and the durable records
  → infra/db                      the write
```

Compaction is a stage of the turn, not a background job: it runs where the history is about to
exceed the context, through `@mavis/harness` (`agent-host/compaction/` for the turn path and
`compaction/` for the algorithm); this package owns only the hand-off and the persisted state. A scheduled task enters through `service/cron/`, which asks the same turn
path to run a request; it does not have a private execution path.

## 5. Who owns what data

| Data | Owner | Read by |
| --- | --- | --- |
| Session records, queue, messages, projects, files, usage, diffs | `service/session-system/` | `application/`, other systems via its exported repositories |
| Turn lifecycle, turn persistence, compaction state | `service/turn-system/` | `service/session-system/` for message projection |
| Agents, their prompts and storage | `service/agent/` | `service/turn-system/` during assembly |
| Model catalog and resolution | `service/model-system/` | `service/turn-system/` when a turn resolves its model |
| Scheduled-task definitions and runs | `service/cron/` | the scheduler and the session system |
| Plugin and Mini App records | `service/plugin-system/`, `service/miniapp/` | the clients through the host contract |

The rule behind the table: one system owns a table, every other system reads it through that system's
published repository. `module-map.md` names the directories; `boundaries.md` states the edge rule.

### Model selection and execution identity

The Session stores its model and source policy together. A managed model can follow the active
account or pin a local account reference. Provider-owned models use their existing credentials.
The host supplies account resolution through `ManagedAccountsPort`. A pinned selection requires a
host that can verify that reference.

At submission, the model service resolves the source into an execution route. The queue carries
the route and the selected model through dispatch. Preparation opens the bound authorization so
a credential refresh can use a newer token for the same login. A changed authorization requires
a new decision. A scheduled managed job records its account at configuration time and resolves
that account on each run. Queue and session storage contain no OAuth tokens.

## 6. Process lifecycle

1. `createLocalRuntimeHostV2` (the facade) opens the data directory, runs the V2 layout migration and
   records its receipt.
2. The database client and the background runtime are created: event bus, runtime-owner identity, fork
   worktree adapter, transient-storage pruning, and the scheduler when this owner supplies one.
3. `prepareRuntimeServices` builds the services; `createRuntimeServices` finishes the ones that need
   the agent runtime; the agent runtime is composed last because it consumes the others.
4. The host handle is returned to the client. Streaming happens over the handle's `AsyncIterable`
   values.
5. Close runs in reverse dependency order, with `infra/shutdown-diagnostics.ts` tracing each phase so
   a hung close names where it hung.

A partial host is legal in tests: `services.ts` exposes overrides, and `runtime.ts` exports a test seam
that is deliberately absent from the facade. Production code does not construct a partial host.

## 7. Invariants a change must preserve

- **One writer per turn.** Only `service/turn-system/` starts a model call. Another system that needs
  to influence a turn contributes a policy or an extension through the agent host's assembly.
- **One owner per table.** A cross-system read goes through the owner's repository. A second writer is
  a defect even when it compiles.
- **The migration runs first.** Nothing reads session data before
  `ensureCurrentLocalRuntimeDataMigratedToV2OrThrow` has completed.
- **Close is reverse-ordered and traceable.** A new resource registers its close with the lifecycle;
  it does not add a `process.on` handler of its own.
- **The published surface is the `exports` map.** A deep import that is not a published subpath is a
  boundary violation even inside the monorepo.
