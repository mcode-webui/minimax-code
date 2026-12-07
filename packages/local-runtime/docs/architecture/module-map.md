# Module map

One facet of the architecture design: [`design.md`](design.md) is the whole. This document is only
where code lives: a directory, the role it owns, and the rule a change there has to respect. It is not
a symbol index — a function's signature comes from the source or the language server.

Paths are relative to `packages/local-runtime/src/`. Every source directory is either a row here or a
child of one of the aggregate directories declared in `scripts/lib/module-map-scopes.mjs`, and
`pnpm check:module-map` proves both directions: a row that names a directory the tree no longer has
fails, and so does a source directory on disk that no row names.

This is the V1 host. `packages/local-runtime-v2` wraps it and adds the V2 data layout, the service set
and the client contract; see [`../../../local-runtime-v2/docs/architecture/design.md`](../../../local-runtime-v2/docs/architecture/design.md).

## Entry

| Directory | Role | Rule of use |
| --- | --- | --- |
| `index.ts` | The whole published surface. `package.json` declares one export, `.`, so this file is the only thing another package can import: the host factory and its option types, the runtime-owner policy, the session and turn stores, the questionnaire service, the workspace file helpers, the transport host, the V2 layout migration entry, the content-safety check, and the shared config getters. | Treat an addition here as a public interface change. Remove a name only after its consumers are gone; a deep import into this package is impossible, so nothing else can carry the load. |

## API host

| Directory | Role | Rule of use |
| --- | --- | --- |
| `api/` | `LocalRuntimeApiHost` and the composition behind it: `host.ts`, `host-channels*`, `host-cron-runtime.ts`, `host-memory.ts`, `host-session-state.ts`, `host-turn-service-factories.ts`, `host-turn-tools.ts`, `host-permission-rules.ts`, `host-questionnaire-delivery.ts`, `host-route-contexts.ts`, `host-helpers.ts`, the hosted-agent capability set (`hosted-agent-*`), the local task and turn tool wiring (`local-task-*`, `local-native-tool*`, `local-desktop-tool-modes.ts`), the channel bridge surface and `routes/` (`agents`, `compaction`, `permissions` and the permission helpers). | These are handler-shaped methods returning JSON-shaped results. This package binds no socket: the transport belongs to the consumer. A route that needs a new piece of host state adds it to a `host-*` module, not to `host.ts`. |

## Runtime composition

| Directory | Role | Rule of use |
| --- | --- | --- |
| `runtime/` | `host-factory.ts` (`createLocalRuntimeHost`) and everything the host is made of: the model resolver family (`model-resolver.ts` and its `-byok`, `-compat`, `-contract`, `-helpers` parts, `model-catalog.ts`, `model-stream-composition.ts`), the safety paths (`input-safety-review.ts`, `output-safety-*.ts`, `safety-replacement.ts`), `runtime-owner-policy.ts`, `pi-turn-observability.ts`, `context-usage-runtime.ts`, `dynamic-max-tokens.ts`, `desktop-turn-capabilities.ts`, `turn-outcome.ts`, `waiting-for-user.ts`, `abort-signals.ts`, the tool and cron adapters (`mavis-tool-adapters.ts`, `mavis-cron-adapter.ts`, `mcp-capability.ts`), and the modes (`mode.ts`, `app-mode.ts`, `startup-execution-policy.ts`). | The only construction site of the host, and the only place that decides start order. It receives a config and a data directory; it never reads `process.env` for either. |
| `transport/` | The utility-process data plane: `runtime-transport-host.ts`, `runtime-transport-routing.ts`, `runtime-transport-stream-coordinator.ts`. | One owner per stream. A second coordinator over one stream duplicates every event. |

## Sessions and their stores

| Directory | Role | Rule of use |
| --- | --- | --- |
| `sessions/` | The session record and its services: `controller.ts`, `router.ts`, `lock-store.ts`, `list-options.ts`, `record-list-options.ts`, `serialization.ts`, `archived-session-title.ts` — over the four stores in the aggregate subdirectories: `ledger/` (the append-only event log and its recovery), `snapshot/` (the periodic whole-record snapshot), `projection/` (the SQLite read model and its replay), `writer/` (the live writer that keeps the three in step). | The ledger is the record; the projection is a read model that can be rebuilt from it; the snapshot bounds replay. Never write the projection as if it were the record, and never read the ledger for a list view. |
| `session-assets/` | Registered local assets and the session-scoped file service: `session-asset-index.ts`, `session-asset-store.ts`, `session-files-service.ts`, `schema.ts`. | Assets are addressed by id. A path in a message is not an asset reference. |
| `session-navigation/` | Navigation over the session tree the drive holds: `service.ts`, `store.ts`, `text.ts`. | Read-only over records another module owns. |
| `turns/` | What a turn produced: `diff-api.ts`, `diff-capability.ts`, `diff-rewind.ts`, `diff-rewind-files.ts`, `file-changes.ts`, `event-reporter.ts`, `todo-event.ts`, `active-turn-timing.ts`. | The turn diff is derived from files, not from tool output. A writer adds a file to the change set; it does not compute a diff. |
| `messages/` | The conversation's inbound material: `input.ts`, `queue.ts`, `queue-source.ts`, `user-media.ts`, `native-image-mime.ts`. | Ordered delivery in, ordered dispatch out. A new source of a queued message adds a `queue-source.ts` case rather than a second queue. |
| `context/` | Context-window accounting: `context-usage.ts` with its calibration, diagnostics, turn tracker, validation and types; `count-tokens-body.ts`, `messages-count-tokens-messages.ts`, `image-detection.ts`, `hosted-agent-context-usage-capabilities.ts`, and the `token-counter-adapters/` aggregate. | A count is an estimate with a stated source. Never present a computed count as the provider's number, and never let two counters disagree silently. |

## Persistence

| Directory | Role | Rule of use |
| --- | --- | --- |
| `persistence/` | The database layer: `db.ts` (open, migrate, close), `sqlite-persistence.ts` (the SQLite-backed stores), `sqlite-table-roles.ts` (which table is a record and which is a projection), `better-sqlite3-loader.ts`, `ports.ts`, `feature-migrations.ts`, `pi-history-sanitizer.ts`, plus the `layout/` (on-disk paths) and `migration/` (the V2 data-layout migration and the agent-name-conflict repair) aggregates. | One opener per data directory. A migration is append-only once it has shipped; the layout module is the only place that knows a path. |

## Turn orchestration

| Directory | Role | Rule of use |
| --- | --- | --- |
| `thread-goal/` | The thread goal: admission and its queue and budget, `blockers.ts`, `breaker.ts`, `continuation.ts` with its re-arm, `binding-stale.ts`, `composition.ts`, `contract.ts`, `history.ts` and the rest of the family. | One goal owns a thread at a time. A continuation is re-armed from the goal's own state, not from a timer. |
| `questionnaire/` | The agent's questions to the user: `ask-delivery.ts`, `auto-reply-scheduler.ts`, `generic-reply-lifecycle.ts`, `owned-action-lifecycle.ts`, `goal-questionnaire-service.ts`, `fork.ts`, `normalize.ts`, `contracts.ts`, `errors.ts`, `store.ts` and the rest. | A question is admitted through one service and answered once. An auto-reply is a policy with a stated reason, never a silent default. |
| `background-task/` | Background bash and its delivery: `bash-runner.ts` with its lifecycle, limits and settlement, `child-bash-lifecycle.ts`, `bash-output-writer.ts`, `bash-executor.ts`, `checkpoint-snapshot.ts`, `conversation-delivery.ts`, `delivery-batch.ts`, `lifecycle.ts`. | A task is stopped through the one cascade. Output is written by the writer, not by the process. |
| `cron/` | Scheduled tasks: `api.ts`, `contract.ts`, `schema.ts`, `delivery.ts`, `history-message.ts`, `legacy-import-store.ts`, `legacy-md-migration.ts`, `once-time.ts`, `purpose-session-history-backfill.ts`. | A schedule is data. A migration of an old schedule file is a one-way import, not a second reader. |
| `team/` | `api.ts` — the team surface: members, roles and the plan a team runs under. | Team membership is state, not a conversation. A member's capability comes from the agent record. |
| `agent/` | The agent record and its runtime port: `contract.ts` (name rules), `db.ts`, `port.ts`, `runtime-port.ts`, `feature-owned-skills.ts`, `resource-instance.ts`, `subagent-telemetry.ts`. | The port is the only way to run an agent. A caller that constructs an agent runtime directly bypasses the fail-closed default. |

## Tools, permissions and review

| Directory | Role | Rule of use |
| --- | --- | --- |
| `permissions/` | The permission system: `ask-gate.ts` (the single chokepoint for an always-allow decision), `checkers.ts`, `rules.ts` with `rule-codec.ts`, `facade.ts`, `reply.ts`, `service.ts`, the plugin-hook permission set, `host-trash-runtime.ts`. | Every tool call passes the gate. A new checker is added to the pass list, not called around it. |
| `files/` | Workspace files and git: `api.ts`, `save.ts`, `thumbnail.ts`, `path-utils.ts`, `path-error.ts`, `git-process.ts`, `worktrees.ts`, `managed-worktrees.ts`, `workspace-git-changes-coordinator.ts`. | Every path resolves through `path-utils.ts`, which is what keeps a write inside the workspace. A git command is run through `git-process.ts`. |
| `skills/` | Skill discovery, registry and lifecycle: `api.ts`, `builtin.ts`, `catalog.ts`, `evolve-api.ts`, `hub-api.ts`, `hub-install.ts`, `hub-errors.ts`, `registry-family.ts`, `registry-handle.ts`, `skill-service.ts` and the `remote/` hub aggregate. | A skill is read at load time and substituted once. An install path is validated before it is written to. |
| `hooks/` | The hook surface: `api.ts` plus the `engine/` aggregate (the hook engine and its builtins). | A hook returns a decision; it does not perform the action it is gating. |
| `review/` | The local review pass: candidate extraction and XML (`candidate-extraction.ts`, `candidate-xml.ts`, `candidates.ts`), anchors (`change-anchor.ts`, `annotation-target.ts`), admission and measurement (`context-admission.ts`, `context-token-measurer.ts`), the model hooks (`after-llm-hook.ts`, `before-llm-hook.ts` where present), and `activity-events.ts`. | Review output is a candidate set with anchors into real files. A candidate without an anchor is dropped, not shown. |
| `review-link/` | `hook.ts`, `parse.ts`, `store.ts` — the built-in hook that records the PR or MR a tool call created or opened. | Record the link the tool actually printed. Never synthesise one from a branch name. |
| `cu/` | Computer Use in the host: `gate.ts`, `cu-screenshot-pruner.ts`, plus the `services/cu` singleton. | The gate decides whether CU may run; the pruner only removes screenshots from context. |

## Channels

| Directory | Role | Rule of use |
| --- | --- | --- |
| `channels/` | The IM bridge: `adapter.ts`, `adapter-registry.ts`, `runner.ts`, `infra.ts`, `access.ts`, `access-control-*` (policy, routes, store), `agent-channel-config.ts`, `owner-store.ts`, `permission-bridge.ts`, `route-api.ts`, `attachment-retry.ts`, delivery and dedupe helpers, and the `adapters/` aggregate — one directory per platform (feishu, telegram, wechat). | One adapter per platform behind one registry. Platform-specific shapes stay in the adapter; the runner sees one message. |

## Models, configuration and safety

| Directory | Role | Rule of use |
| --- | --- | --- |
| `model-provider/` | Provider-facing model work: `minimax-api.ts`, `list-models.ts`, `model-cache.ts`, `model-selection.ts`, `official-model-config-sync.ts`, `provider-request.ts`, `thinking.ts`, `config-fingerprint.ts`. | A provider's quirk is absorbed here. Nothing downstream branches on a provider name. |
| `config/` | `types.ts` (the runtime config), `model-key.ts` (the `providerId/modelId` key and the source it encodes), `update.ts`. | Parsing and updating the config file. A default belongs to `@mavis/config`, not here. |
| `content-safety/` | The safety check: `api.ts`, `api-v2.ts`, `api-base.ts`, `config-fields.ts`, `diagnostics.ts`, `turn-api.ts`. | Fails closed. A check that cannot reach its service reports that it could not run; it does not report safe. |

## External services

| Directory | Role | Rule of use |
| --- | --- | --- |
| `web-fetch/`, `web-search/` | The managed clients: `local-web-fetch-client.ts`, `local-web-search-client.ts`. | Through the managed gateway only. A direct third-party URL is a credential and a policy leak. |
| `website-deploy/`, `website-management/` | Publishing and managing a deployed site: `local-website-deploy-client.ts` with `archive-upload.ts`, `cover-materializer.ts`, `deploy-failure.ts`, `projector.ts`, `projection-writer.ts`, `turn-state.ts`; and `deployed-website-source.ts` with `local-website-management-client.ts`. | The archive is built from the workspace after path validation; the projector records what was actually published. |
| `matrix/` | `local-matrix-client.ts`, `matrix-env.ts` — the account backend client and the environment it needs. | Reads the auth context. It does not store a credential. |
| `browser/` | `api.ts` — the browser broker the host hands to the tool layer. | One broker per host. A tool that opens its own connection is a second browser. |
| `ide/` | `catalog.ts`, `launcher.ts` — the known editors and how one is launched. | A launch is a user action. Never start an editor on the host's own initiative. |
| `legacy-opencode/` | The migration of an OpenCode history into this one: reader, conversions, parts, compaction filter, provider adapter, migration records, store, PI seed. | Append-only import with the records it wrote. Never edit the imported history in place. |
| `memory/` | The memory surfaces: `local-memory-facade.ts`, `local-memory-store-fs.ts`, `local-memory-store-utils.ts`, `local-memory-main-file.ts`, `local-memory-orchestration.ts`, `local-memory-tool.ts`, `local-data-agent-profile.ts`, `local-data-collector.ts`, `cli-sunset-notice.ts`. | Memory is files under the data directory, written through the store. A tool writes through the facade so the index stays consistent. |

## Observability

| Directory | Role | Rule of use |
| --- | --- | --- |
| `observability/` | `types.ts`, `event-sink.ts`, `jsonl-file-sink.ts`, `adapters.ts`, `redaction.ts`, `tool-logger.ts`, `diagnostic-bundle.ts`, `diagnostics-provider.ts`. | Everything is redacted on the way out. A new field is a disclosure decision; `redaction.ts` is the list. |
| `error-reporting/` | `reporter.ts`, `batcher.ts`, `crypto.ts`, `error-snapshot.ts`, `llm-integration.ts`, `matrix-api-client.ts`, `types.ts`. | A report is batched and redacted before it leaves. Never include a prompt, a file body or a token. |
| `eval/` | `host-hooks.ts`, `payload.ts`, `reporter.ts`, `runtime-event-buffer.ts`, `snapshot.ts`, `transport.ts`, `types.ts`. | Off unless configured. An eval payload is metadata, not conversation content. |
| `events/` | `global-events.ts`, `sink.ts` — the process-wide event emission the products subscribe to. | One sink, appended in order. A subscriber that needs history reads the session, not the sink. |

## Support

| Directory | Role | Rule of use |
| --- | --- | --- |
| `common/` | `logger.ts`, `metrics.ts`, `im-logger.ts` — re-exports that preserve one logger and one metrics identity during the runtime migration. | Import the logger from here, not from a submodule, so a migration keeps one identity. |
| `utils/` | `data-dir-variables.ts` (`{{DATA_DIR}}` substitution), `locale.ts`, `model-image-preprocess.ts`. | Small, dependency-free helpers. A helper that needs the host does not belong here. |
| `infra/` | Process environment integration: `ensure-bin-in-path.ts`, `ensure-path-integration.ts`, `ensure-rm-shim.ts`, `ensure-trash-script.ts`, `trash-script.ts`, `trash-script-win.ts`. | Writes into the data directory's `bin`, never into a system location. |
| `assets/` | `store.ts`, `remote-source.ts` — local asset storage and the remote source an asset may come from. | An asset is content-addressed and immutable; a replacement is a new asset. |
| `pin/`, `project/`, `worktrees/`, `types/`, `usage/` | `pin/legacy-preferences.ts` (the pinning preference an older client wrote), `project/canonical-workspace.ts` and `project/instructions.ts` (workspace identity and instruction files), `worktrees/branch.ts` (worktree branch naming), `types/bmp-js.d.ts` (ambient types for a dependency without its own), `usage/api.ts` (token usage grouping). | Each is one narrow concern. If it grows a second one, it becomes a directory. |

## See also

- [`boundaries.md`](boundaries.md) — which of these edges a change may cross.
- [`design.md`](design.md) — the process model, the data layout and the invariants.
- [ADR 0001](../adr/0001-session-state-is-a-ledger-plus-a-sqlite-projection.md) — why session state is stored twice.
