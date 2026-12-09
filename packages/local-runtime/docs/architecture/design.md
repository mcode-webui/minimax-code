# Design

The architecture as a whole. [`module-map.md`](module-map.md) is where the code for each part lives and
[`boundaries.md`](boundaries.md) is which edge a change may cross; this document is what the package
is, how one turn moves through it, who owns which piece of state, and what must stay true.

## What this package is

`@mavis/local-runtime` is the local harness host. One function builds it from a runtime config and a
data directory; what it returns is an in-process object with the host's surfaces on it — conversations
and turns, sessions and their stores, agents, models, tools and permissions, skills and hooks, MCP
connections, IM channels, scheduled tasks, questionnaires, background bash, memory, and the asset
store.

Two facts define its place in the repository:

- **It is a library, not a process.** Nothing here listens on a socket. `LocalRuntimeApiHost` is a
  callable surface whose methods are handler-shaped; the HTTP or WebSocket transport that reaches it
  belongs to the consumer. `src/http/` is retired and stays retired.
- **It is the layer below the products, and it knows nothing about them.** The TUI, the WebUI and the
  desktop app reach it through `@mavis/local-runtime-v2`, which imports this package, wraps it and
  re-exports part of its surface. This package never imports V2, and never imports a product.

## Constraints

| Constraint | Consequence for the design |
| --- | --- |
| One host per process, one data directory | The factory takes the directory as an argument. A second host over one directory is two writers over one ledger; the API host is the single place that owns the stores. |
| The record is append-only | A session event is appended to a ledger; the SQLite projection is a read model rebuilt from it, and the snapshot bounds the replay. |
| The on-disk layout outlives the process | `persistence/layout/` is the only path vocabulary, and the layout is migrated forward in one place (`persistence/migration/`). A reader added at request time to bridge two layouts is the failure this design avoids. |
| The agent engine is Pi | Turn execution runs on `@earendil-works/pi-agent-core` and its coding agent. This package adapts to it (`runtime/mavis-tool-adapters.ts`, `runtime/mavis-cron-adapter.ts`, `runtime/model-stream-composition.ts`); it does not fork the engine. |
| Safety fails closed | A check that cannot reach its service reports that it could not run. It never reports safe. |
| Permissions are a chokepoint | Every tool call passes `permissions/ask-gate.ts`, including calls made by a plugin, a hook or a channel. |
| Channels are untrusted input | An inbound IM message arrives as data through one adapter and one access-control policy; it does not get a private path into the turn pipeline. |

## The layers

| Layer | Job | Does not |
| --- | --- | --- |
| Entry (`index.ts`) | Publish the surface | Contain behaviour |
| Host composition (`runtime/`, `api/`, `transport/`) | Build the host, decide start order, expose the callable surface, own the process-wide clients | Implement a domain rule |
| Domain services | One concern each: sessions, turns, goals, questionnaires, background tasks, cron, teams, agents, permissions, skills, hooks, review, channels, memory, files | Open a database, or know a product |
| Storage (`persistence/`, `session-assets/`, `session-navigation/`) | Open, migrate, read and write | Decide what a record means |
| Clients (`web-fetch/`, `web-search/`, `website-*`, `matrix/`, `browser/`, `ide/`, `legacy-opencode/`) | Talk to one outside system, or import one outside format | Be called from a domain rule directly when a service boundary exists |
| Support (`common/`, `utils/`, `infra/`, `types/`) | Logging, metrics, helpers, process environment | Depend on the host |

## One turn

At directory level, one message into one turn:

1. `api/host.ts` receives the request on the host object it composed and resolves the session, the agent
   and the model through its composed services (`runtime/model-resolver-contract.ts` is the resolver
   contract); `api/host-route-contexts.ts` builds the per-route plumbing contexts.
2. `messages/queue.ts` admits the input in order; `messages/input.ts` builds the user message with its
   attachments from `messages/user-media.ts`.
3. `api/host.ts` starts the turn (`beginHostedTurn`), with the lifecycle input types declared in
   `api/hosted-agent-turn-lifecycle.ts`; `agent/runtime-port.ts` is the port the turn
   runs an agent through, and `api/local-task-*` is how a delegated task starts a second one.
4. The tool surface is assembled in `api/host-turn-tools.ts` from `local-native-tools.ts`,
   `skills/`, `hooks/` and the MCP capability in `runtime/mcp-capability.ts`. Every call is checked in
   `permissions/` before it runs and reviewed in `runtime/input-safety-review.ts`,
   `runtime/output-safety-*.ts` and `content-safety/` around it.
5. Turn execution itself is Pi's, composed in `runtime/` — the model resolver family, the stream
   composition, the dynamic max tokens, the retry and abort paths (`runtime/abort-signals.ts`).
6. What the turn produced is recorded: `sessions/writer/live-session-writer.ts` appends to the ledger
   and refreshes the snapshot, `sessions/projection/` follows it into SQLite, `turns/` records the
   diffs and the file changes, `context/` updates the window accounting, and `events/sink.ts` emits the
   process-wide event the products subscribe to.
7. A question the agent asked stops in `questionnaire/`; a background command continues in
   `background-task/`; a scheduled continuation belongs to `cron/`; a long-running objective belongs to
   `thread-goal/`.

The same path serves every entry: a channel message, a scheduled run and a product request all reach
step 1, because there is one turn pipeline and no second one for a privileged caller.

## State ownership

| State | Owner | Survives |
| --- | --- | --- |
| Session events | `sessions/ledger/` — the append-only record | The process, and it is the source of truth |
| Session snapshots | `sessions/snapshot/` — periodic whole-record snapshots | The process; they bound replay, they are not the record |
| Session read model | `sessions/projection/` in SQLite — rebuildable | The process; it can be discarded and replayed |
| Turn diffs and file changes | `turns/` and the SQLite diff store | The process |
| Registered assets | `assets/` and `session-assets/`, content-addressed | The process |
| Thread goals, questionnaires, schedules, team membership | Their own service stores | The process |
| Memory | `memory/` — files under the data directory | The process |
| Process-wide events | `events/sink.ts` | The process only; history is read from a session |

The rule that follows: a fact is written once, by the module that owns it, and everything else reads
a projection of it. Two writers over one fact is the defect this table exists to prevent.

## Process lifecycle

1. `createLocalRuntimeHost` (`runtime/host-factory.ts`) reads the config and the data directory it was
   given and opens the database through `persistence/db.ts`.
2. Migrations run before anything reads: the layout steps in `persistence/migration/`, the
   feature migrations, and the V2 layout migration this package exposes so V2 can run it before V2
   touches data.
3. The stores are built in one order — the message store, the ledger, the projection, the snapshot,
   then the live writer that holds all four — and the session store is the writer-backed
   `LedgerBackedLocalSessionStore`, so nothing can reach a store that is not keeping up.
4. The services and the API host are composed, the channels and the scheduler are attached, and the
   host is returned.
5. `LocalRuntimeApiHost.close()` runs once and in a fixed order: shutdown begins (background-task
   delivery closes, then `beginBackgroundTaskShutdown`), then the questionnaire auto-reply scheduler
   closes, the global-event sink closes, background tasks drain, the error reporter flushes, and the
   database handle closes last. The last position is deliberate: the V1 stores share one cached
   connection per data directory, and closing it before the tasks that write through it have drained
   both loses a write and, on Windows, leaves the data directory undeletable. A close that reorders
   this list is a bug, not a cleanup.

## Invariants

1. **One host, one data directory, one database handle.** Every store receives it; none opens its own.
2. **The ledger is the record.** The projection can be rebuilt, the snapshot bounds replay, and neither
   is ever written as if it were the record.
3. **One turn pipeline.** A channel message, a scheduled task and a product request enter the same
   path; a caller with more privilege does not get a shorter one.
4. **Every tool call passes the gate.** No plugin, hook, channel or internal caller runs a tool around
   `permissions/ask-gate.ts`.
5. **Safety fails closed.** A check that could not run is reported as not run.
6. **The layout moves forward only.** A migration that shipped is not edited; a path is changed by a
   new step, never by a rename a reader has to compensate for.
7. **Nothing here knows a product.** A product difference is a config value, a runtime-owner kind or a
   capability list.

## Where to go next

- [`module-map.md`](module-map.md) — the directory you are about to change.
- [`boundaries.md`](boundaries.md) — the import that change may use.
- [ADR 0001](../adr/0001-session-state-is-a-ledger-plus-a-sqlite-projection.md) — why session state is
  stored twice.
- [`../../../local-runtime-v2/docs/architecture/design.md`](../../../local-runtime-v2/docs/architecture/design.md)
  — the layer above this one.
