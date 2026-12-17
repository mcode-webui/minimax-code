# Module map

One facet of the architecture design: [`design.md`](design.md) is the whole. This document is only
where code lives: a directory, the role it owns, and the rule a change there has to respect. It is not
a symbol index — a function's signature comes from the source or the language server.

Paths are relative to `packages/local-runtime-v2/src/`. Every source directory is either a row here or
a child of one of the aggregate directories declared in `scripts/lib/module-map-scopes.mjs`, and
`pnpm check:module-map` proves both directions: a row that names a directory the tree no longer has
fails, and so does a source directory on disk that no row names.

## Facade and composition

| Directory | Role | Rule of use |
| --- | --- | --- |
| `index.ts` | The package facade: `createLocalRuntimeHost`, `createLocalRuntimeHostV2`, `switchRootlessV2Generation`, plus the config and transport helpers re-exported from `@mavis/local-runtime`. | Import the facade from another package. A deep import exists only where `package.json` publishes the subpath. |
| `runtime.ts` | The host factory. Creates the database, the background runtime and the service set, composes the agent runtime, wraps the V1 host, and runs the V2 layout migration before anything else touches data. | The only place that decides start order. A new service is added here **and** in `services.ts`; one without the other leaves an owner that nothing closes. |
| `services.ts` | The service assembly contract (`prepareRuntimeServices`, `createRuntimeServices`) and the test/parity overrides used to build a partial host. | Keeps assembly out of the lifecycle file. Do not read runtime state from it. |
| `background-runtime.ts` | Process-wide clients that outlive a request: the event bus, the scheduler when this host owns one, runtime-owner identity, the fork worktree adapter, transient-storage pruning. | Long-lived clients are created once, here. A service that needs one receives it; it does not build a second. |

## Product entry

| Directory | Role | Rule of use |
| --- | --- | --- |
| `local/` | The in-process product entry: `CliService`, the process-local host contract (`host-contract.ts`) and the app assembly the clients drive. This is the seam the terminal client, the WebUI runtime adapter, `mcode exec` and `mcode acp` all sit on. | Runtime DTOs belong in `host-contract.ts`. Business logic belongs in `application/` or `service/`; a client-shaped workflow here is misplaced. |
| `compat/v1/` | The V1 compatibility layer: the deferred V1 runtime port, its telemetry, the storage lock and the cleanup path for a failed V1 start. | Exists so V2 can be adopted without a flag day. Nothing new belongs here; it shrinks as V1 facilities are replaced. |

## Application

Application workflows sit above the service shelf and below the product entry: they sequence service
calls for one use case and own no storage of their own.

| Directory | Role | Rule of use |
| --- | --- | --- |
| `application/` | The composition point for the four families below, plus the queue application wiring. | No SQL, no drizzle, no direct table access: those are the service layer's. |
| `application/session/` | Session-facing workflows: session queries and paging, pins, fork, archive, media and asset handling. | The largest application family. A new session-facing use case joins it rather than opening a fifth root. |
| `application/conversation/` | The conversation application: message delivery, steering, queue-turn collapse, runtime message delivery. | Delivery and steering semantics live here, once. A client that re-implements them drifts. |
| `application/agent/` | Agent application: prompt snapshot reads, the goal budget guard and summary, native Design control, source references. | Agent extensions are registered here; they do not reach into `service/turn-system/` internals. |
| `application/queue/` | The queued-turn application shared by session and conversation workflows. | One queue authority. Do not add a second in a service. |

## Services

Each `service/<system>/` owns one bounded capability and publishes it through its `index.ts`. The
row names what the system owns and the one rule that keeps it a system.

| Directory | Role | Rule of use |
| --- | --- | --- |
| `service/agent/` | The agent composition gate: prompt snapshots, builtin agents, agent storage, diagnostics, and the runtime agent composition. `public.ts` is the package's `./agent` export. | Other systems reach the agent through this export. The internal `index.ts` is wider than the public one on purpose. |
| `service/agent-turn/` | The agent-facing projection of one session turn: model selection, session frames, session turn state. | Projection only. A rule that changes recorded state belongs in `service/turn-system/`. |
| `service/background-bash/` | The background bash executor and its contracts. | Process spawning stays here; callers receive a handle, not a child process. |
| `service/browser-use/` | The Browser Use service: policy, session state, screenshot pre-processing, reminders, workspace assets. | Decides **whether** a browser action may run. What an action means lives in `@mavis/browser-core`, not here. |
| `service/canvas/` | The canvas service and its contracts. | Owns canvas documents. Do not read canvas rows from another system's repository. |
| `service/channel-system/` | IM channel delivery and the legacy credential migration receipt. | Delivery only; the platform adapters live in `@mavis/local-runtime` so both hosts share them. |
| `service/content-safety/` | Content safety checks and their contracts. | A check returns a verdict; it does not block by writing state. |
| `service/cron/` | Scheduled tasks: definitions, orchestration, platform adapters, runtime delivery and session ports. | A firing is claimed once across hosts. Do not arm a timer outside this system. |
| `service/desktop-agent-tools/` | Adapters behind the namespaced `sidebar.*`, `app` and session-management Agent tools: projects, pins, plugin state, fork/wait and section moves. | Drives only capabilities the Runtime already owns; it adds no product state and renders no UI. |
| `service/host-connector-system/` | The host connector gateway: argument validation, errors, connector contracts, internal contracts. | The connector boundary is validated here; a caller does not pre-validate and skip it. |
| `service/llm-context-inspector/` | Capture and inspection of LLM context: the history store, prefix comparison, provider-response reassembly. | Read-only observation. It must never rewrite a request on its way out. |
| `service/mcp/` | MCP servers: the runtime service and the public tool facade. | Connection lifecycle is owned here. Project `.mcp.json` loading is a runtime capability, not a client feature. |
| `service/miniapp/` | Mini Apps: the supervisor, the process hosts (node runtime, host connector) and the agent bridge. | The process owns the page; this system owns the process. Do not render Mini App content here. |
| `service/miniapp-launchpad/` | The Launchpad's creation records, its store and the recent-conversation idea generator: list, get, start, stop, remove, ideas. | Creation records belong to this owner; the authoring Session's turn system does not write them directly. |
| `service/miniapp-suggestion/` | Mini App suggestion policy, account preference, quality gate, rate-limit store and admission service. | Admission is gated by source review and frequency policy; missing review or unusable history fails closed. |
| `service/model-system/` | The model system: catalog, resolution, management and connectivity. | One resolution path. A caller that picks a provider by hand bypasses the catalog's rules. |
| `service/native-design/` | The agent ports for native Design execution. | Adapter only; the Design service itself is the document owner. |
| `service/pin/` | Pinned items and the imported-session callback. | Pinning is per data directory, not per client. |
| `service/plan/` | Plan mode: entry policy, questionnaire admission, lifecycle reconciliation, tool guard, queue recovery. | Plan state changes go through this system's guard; a tool must not write plan state directly. |
| `service/plugin-system/` | Plugins: package import and validation, the runtime, the Mini App runtime, MCP and skill integration, cloud transport. | One plugin registry. An installation path that skips package validation is a defect, not a shortcut. |
| `service/plugin-extension/` | Plugin extension host: package scaffold/snapshot, TSX/JSX multi-module bundling, SDK realm, subprocess-permission-model worker supervisor, preview persistence/reload, `hooks/*.test.tsx` runner, render-tree views and the agent `extension` tool adapter. | One preview per session and plugin. Package code never runs in the host process: it runs in a supervised child process with the Node permission model, a hardened `vm` context and timeouts, which is not a complete security sandbox (see `packages/webui/docs/runtime/extension-host-boundary.md`). |
| `service/space/` | 资料空间 (Space) service: metadata, folders, quota, upload/read bytes, preview/confirm delete over the drive backend. | Reuses the drive backend and Matrix client; the WebUI only maps errors and never bypasses the service contract. |
| `service/prompt-config/` | Prompt configuration: managed desktop prompts, storage and runtime support. | Prompt files are read through this system so the builtin fallback applies. |
| `service/sandbox/` | The sandbox service: backend, observability, the deferred bash-operations factory. | Sandbox failure stays an explicit error; never silently fall back to unsandboxed execution. |
| `service/session-system/` | Sessions: queue, stream, messages (history, query, rewind), sessions (lifecycle, repository, recovery), projects, files, usage, diffs, fork, mutation and legacy migration. | The single owner of session records. Another system reads through this one's exported repositories. |
| `service/sidebar-sections/` | Sidebar sections (分区): section records, chat/project assignments, collapse state, manual order and pin interaction rules. | One serialized copy per data directory; the sidebar UI and the `sidebar.section` tools share it and never overwrite each other. |
| `service/turn-system/` | Turns: the local turn binding and preparation, turn execution, compaction hand-off, lifecycle and persistence. The turn's stages live in `@mavis/harness` (`packages/harness/src/agent-host/`). | The only system that starts a model call. A new turn stage belongs in the harness, not here; this system binds it to a session and a product. |
| `service/v1-conversation-compat/` | The V1 conversation submission shim and its attachment converter. | Compatibility only. New submission behaviour goes to `application/conversation/`. |
| `service/workspace/` | Workspace: snapshots, git operations, HTML preview. | Workspace reads are snapshots; a mutation goes through the git service so the snapshot invalidates. |
| `service/agent-shell/` | The Agent-Shell service: the trusted executor shell a Session's Bash runs in, its contracts and its probe. | One binding per Session. A tool reads the shell through this service, never from config. |
| `service/assignment/` | Task assignment: dispatched tasks, the closed-task background worker, review checks, verdicts, text review and the assignment permission gate. | Assignment state is written here; a tool call is admitted through this gate. |
| `service/bunny/` | Bunny: the coordinator agent's space, conversation search, memory, reactions, read state, reset and telemetry. | The coordinator's state lives here; other systems read it through this system's exports. |
| `service/bunny-shadow/` | The shadow copy of Bunny's state, used to compare a rebuild without touching the live store. | Read-only for product code; only the rebuild publishes it. |
| `service/computer-use/` | Computer Use: the tool-name set and capability gate shared by the turn catalog and the host. | Capability decisions live here; execution belongs to the desktop adapters. |
| `service/coordinator-text/` | Coordinator text: the emergency rebuild of the coordinator's text blocks and its event facts. | Rebuild only; the live text is owned by the memory and turn paths. |
| `service/hook-config/` | Plugin-hook configuration: the document model, validation and errors for hook declarations. | Configuration only; the runner belongs to `@mavis/plugin-hooks`. |
| `service/memory-system/` | Long-term memory: adapters, contracts, execution, the model-call boundary, orchestration, consolidation and policies. | Memory model calls are admitted here; a caller does not reach a provider directly for them. |
| `service/permission/` | Permission: approval, decision (including Git Bash and Windows), protected roots and rules. | One decision path. A caller that hand-checks a tool bypasses the rules this system owns. |
| `service/questionnaire/` | Questionnaire replies, including the channel-origin lifecycle. | The reply is delivered here; a client does not answer its own questionnaire. |
| `service/session-clio/` | Session recording export (CLIO) for a Session. | Export only: it reads the canonical history and writes no session state. |
| `service/subscription-quota/` | Subscription quota state for the account, and its initialization. | Quota reads are cached per host; a request does not mint a second client. |
| `service/working-state/` | The working-state compactor: entries, contracts and compactor deltas. | Derived from the canonical history; it is never a second history. |
| `service/write-review/` | Write review: the gate that asks for approval before a file mutation is committed. | The gate decides; writing stays with the tool that owns the file. |


## Infrastructure

| Directory | Role | Rule of use |
| --- | --- | --- |
| `infra/shutdown-diagnostics.ts` | Phase tracing for shutdown, so a close that hangs names the phase. | Diagnostics only; it decides no close order. |
| `infra/db/` | The SQLite client, initialization and the migration runner. | The only place that opens the database. A service receives a client. |
| `infra/db/schema/` | Drizzle table declarations. | Table shape is declared once, here. A service does not create a table at runtime. |
| `infra/db/migrations/` | One directory per migration family: `agent`, `background-task`, `canvas`, `cron`, `goal`, `memory`, `miniapp`, `plugin`, `runtime`, `session`, `share`, `skill`. | A migration is append-only. Editing a shipped migration breaks every existing data directory. |
| `infra/runtime-owner/` | Runtime-owner identity and the rootless V2 generation switch. | Identity is resolved once per host. |
| `infra/file/` | File helpers, including the canonical history reader. | Filesystem detail stays here; a service asks for content, not for a path convention. |
| `infra/git/` | Git access, including the fork worktree adapter. | One git invocation path. |
| `infra/sse/` | Server-sent-event plumbing for the local API. | Transport only. |
| `infra/event-bus/` | The in-process event bus. | One bus per host. A service that needs fan-out subscribes; it does not hold a listener registry of its own. |
| `infra/scheduler/` | The scheduler client used by a host that owns scheduled tasks. | The scheduler is an owner capability: absent means the host does not arm anything. |
| `infra/logging/` | The package's logging facade. | Import the facade, never a concrete logger. |
| `infra/legacy-db/` | Read-only access to the V1 database, used only by migration. | Read-only. Nothing writes here; the V2 layout is the live one. |
| `infra/storage-retention/` | Pruning of transient storage (logs, temporary entries). | Deletion is bounded by an entry budget and a retention window, both explicit. |
| `infra/async/` | Async helpers shared by the runtime's callers. | Generic utilities only; no service state. |
| `infra/config/` | Readers for the package's own config slices. | Reading only; writing config goes through `@mavis/config`. |
| `infra/conversation/` | Conversation helpers shared by the session and turn paths. | Pure functions over messages; no storage. |
| `infra/diagnostics/` | Diagnostic record shapes and their writers. | A diagnostic failure must not fail the caller. |
| `infra/events/` | Event projections shared by the turn and session systems. | Projection only; the event bus owns delivery. |
| `infra/observability/` | Metrics and tracing helpers for the runtime. | Best effort; a metrics failure must not change behaviour. |
| `infra/process/` | Process and launcher helpers: spawn, exit, signals. | Process lifecycle stays here; a caller receives a handle. |
| `infra/transport/` | Transport helpers for the local API and loopback channels. | Transport only; no product decisions. |
| `infra/util/` | Small shared utilities. | Generic; do not grow a business rule here. |
