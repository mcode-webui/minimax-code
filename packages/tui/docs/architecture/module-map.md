# Module map

One facet of the architecture design: [`design.md`](design.md) is the whole. This document is only
where code lives: a directory, the role it owns, and the rule a change there has to respect. It is not
a symbol index — a function's signature comes from the source or the language server.

Paths are relative to `packages/tui/src/`. Every source directory is either a row here or inside one of
the aggregate directories declared in `scripts/lib/module-map-scopes.mjs`, and `pnpm check:module-map`
proves both directions: a row that names a directory the tree no longer has fails, and so does a source
directory on disk that no row names. An aggregate covers its whole subtree, so a directory added
inside one is covered without a row.

**Rule of use** is one line of placement advice, so a change lands in the directory that owns it. The
edge rules themselves belong to [`boundaries.md`](boundaries.md); where a row here and that document
differ, the rule in `boundaries.md` stands.

## Entry

| Directory | Role | Rule of use |
| --- | --- | --- |
| `index.ts` | The executable entry. Resolves its own package name, applies the startup build-environment option, sets the runtime environment, runs the prefix update and hands over to `runTuiCli`. | Keep it to that. Anything the CLI can decide belongs in `cli/`, not above it. |
| `build-info.ts` | Version, supported Node ranges and the version predicates the CLI and the updater both read. | The single source of both facts. Do not inline a version or a Node range anywhere else. |
| `product-context.ts` | Product identity constants (the default agent name and its siblings) shared by the CLI and the runtime bridge. | Identity, not configuration. A value a user can change belongs in settings. |
| `failure.ts`, `user-facing-failure.ts` | `TuiFailure` and the one translation from a failure into the text a user reads. | Throw the type, not a bare `Error`, and route the message through the translation so a stack never reaches the terminal. |
| `types/` | The types the rest of the package shares: `invocation.ts` (a raw request), `runtime-events.ts` (what the runtime emits), `runtime-models.ts` (models, permissions, questionnaires), `tui-app.ts`. | Types only. A module that needs behaviour belongs in the directory that owns the behaviour. |

## CLI

| Directory | Role | Rule of use |
| --- | --- | --- |
| `cli/` | The commander program and its contracts: `program.ts` (the command tree), `contract.ts` (option contracts and their validation), `main.ts` (`runTuiCli`, node-version and region checks), `environment.ts` (the runtime environment), and the per-command entry points — `run-exec-command.ts`, `run-acp-command.ts`, `provider-command.ts`, `plugin-command.ts`, `auth-command.ts`, `telemetry-command.ts`, `update.ts` — plus `network-proxy.ts`, `system-prompt-options.ts`, `mcode-tools-entry.ts`, `mcode-tools-environment.ts`. | Parse and dispatch only. A command that needs product behaviour calls `headless/`, `acp/` or `tui/`; it does not implement it. |

## Interactive application

| Directory | Role | Rule of use |
| --- | --- | --- |
| `tui/app.ts` + `tui/app-composition.ts` | `createTuiApp` and the flat list of factories it wires: surface, editor, renderer, widgets, session features and actions, the draft lifecycle, the update check. | The composition root. A new surface part is constructed here and nowhere else; `app-composition.ts` holds factories, not lifecycle. |
| `tui/launcher.ts` + `tui/login-restart-handoff.ts` | The process and terminal bootstrap: terminal mode, process guards, the restart handoff after a login. | Owns the real terminal. Anything that assumes a TTY belongs here, not in `shell/`. |
| `tui/product-features.ts`, `tui/startup-status.ts`, `tui/goal-composition.ts` | What this build exposes (feature gates by environment and region), the startup status line, and the thread-goal composition. | Gates read the build identity; they never read the user's settings to decide whether a feature exists. |
| `tui/state/` | The one unidirectional store: `model.ts`, `actions.ts`, `reducer.ts`, `selectors.ts`, `store.ts`, `run-projection.ts`. | All view state changes through the reducer. A component that mutates state directly is a bug, not a shortcut. |
| `tui/controller/` | The controller families that turn intents into runtime calls and events into state: `chat-controller.ts` and its support files, `session-flow.ts`, `session-fork-flow.ts`, `delegation-flow.ts`, `interaction/`, `product/`, `projection/`, `run/`, `runtime/`. | The only layer that calls the runtime port. Shell and widgets render what a controller produced. |
| `tui/shell/` | The frame around the conversation: `chrome.ts`, `frame.ts`, `chat-layout.ts`, `composer.ts`, `inline-panel.ts`, `inspection-panel.ts`, `follow-up-panel.ts`, `activity-line.ts`, `custom-status-text.ts`, `status-line-items.ts`, `contracts.ts`, and the welcome flow. | Layout and chrome only. It reads state and emits intents; it resolves nothing. |
| `tui/transcript/` | The conversation record as rendered: `store.ts`, `model.ts`, `projection-window.ts`, `capacity-meter.ts`, `context-visualization.ts`, `status-visualization.ts`, `delivered-assets.ts`, `export.ts`, `inspection.ts`, `local-appender.ts`, `shell-block.ts`, and `presentation/` for the render half of each cell kind. | Cells are data; presentation turns a cell into lines. Do not render inside the store. |
| `tui/renderer/` | `interactive-renderer.ts` — the one object that drives the engine terminal for an interactive session. | One renderer per session. It owns the terminal it was given and must not create a second. |
| `tui/rendering/` | Pure text and component primitives: `text.ts` (width, wrap, truncate), `component.ts` (the component contract over the engine), `terminal-text.ts` (sanitising), `duration.ts`, `output-rate.ts`, `url.ts`. | Pure functions. Anything that reads state or the clock belongs to the caller. |
| `tui/widgets/` | Reusable components: `autocomplete.ts`, `input.ts`, `select-list.ts`, `selection-scroll-view.ts`, `panel-frame.ts`, and `editor/`. | Generic across features. A widget that knows about a product feature has moved to `tui/features/`. |
| `tui/theme/` | Colour and appearance: `palettes.ts`, `ansi16.ts`, `detection.ts`, `custom-themes.ts`, `registry.ts`, `contracts.ts`, `runtime.ts` (the bound `tuiColors`), `render-binding.ts`, `syntax.ts`, `controller.ts`, `shell-command.ts`. | Read a colour from the bound theme, never from a palette directly; that is what makes a custom theme apply everywhere. |
| `tui/platform/` | What the terminal can do and how this process stays alive: `terminal-capabilities.ts`, `terminal-title.ts`, `terminal-notifications.ts`, `terminal-clipboard.ts`, `terminal-program-status.ts`, `observed-terminal.ts`, `process-guards.ts`, `process-stop-cause.ts`, `process-stop-observation.ts`. | Capability detection only. A feature asks; it does not probe escape sequences itself. |
| `tui/commands/` | Input as a command language: `input-intent.ts` (the classifier), `catalog.ts` (the reusable command list), `bash-input.ts`, `bash-autocomplete.ts`, `plugin-autocomplete.ts`, `side-session.ts`. | Parse input into an intent. Execution happens in a controller. |
| `tui/features/` | One directory per interactive feature — `auth`, `bunny`, `changelog`, `composer`, `config-issues`, `feedback`, `goal`, `help`, `history`, `inspection`, `interaction`, `mcp`, `model`, `plugin`, `provider`, `queue`, `session`, `session-mutation`, `settings`, `transcript`, `update`. | Each feature owns its panels and its intents; callers import the concrete module, not a feature-wide barrel. Cross-feature behaviour goes through the store or a controller, never by importing a sibling's internals. |
| `tui/agent-team/` | The delegated-agent view: `model.ts`, `panel.ts`, `summary.ts`. | Projection over sessions the runtime already owns. It does not track agents itself. |
| `tui/automation/` | The exec-mode output contract: `turn-result.ts`, `result-writer.ts`, `status-store.ts`. | Shared by the interactive and headless paths. Changing a field here changes a machine-readable output. |
| `tui/background-work/` | The background-task panel. | A view of runtime state; it starts nothing. |
| `tui/interaction/` | The permission and questionnaire surfaces: `permission.ts`, `questionnaire.ts`. | Render a pending request and return the user's answer. It does not decide the policy. |
| `tui/foundation/`, `tui/todo/`, `tui/dev/` | `bordered-table.ts` (the shared table primitive), the todo model, and the tool gallery used to inspect rendering during development. | Primitives and developer tools. Product behaviour does not belong here. |

## Runtime bridge

| Directory | Role | Rule of use |
| --- | --- | --- |
| `runtime/port.ts` | The TUI's own port types: sessions, messages, models, permissions, questionnaires, queue, attachments, usage. | The TUI's vocabulary. It declares no wire DTO; those live in the host's contract. |
| `runtime/adapter.ts` | Implements the host's `CliService` over the port: `@mavis/local-runtime-v2/cli-service` in, TUI events out. | The one place that knows the host's client contract. A change to that contract is absorbed here. |
| `runtime/embedded-host.ts` | Builds the in-process host (`createLocalRuntimeHostV2`, `getDefaultLocalRuntimeConfig`) and the review prompt assets it needs. | The only construction site of the host in this package. Nothing else calls the host factory. |
| `runtime/adapters/` | Per-domain accessors over the port and the host handle: `access-context.ts`, `conversation-access.ts`, `session-access.ts`, `event-access.ts`, `interaction-access.ts`, `goal-access.ts`, `delegation-access.ts`, `plugin-access.ts`, `product-access.ts`, `workspace-access.ts`, `normalizers.ts`. | One file per domain. A new domain gets a new accessor; it does not extend an unrelated one. |
| `runtime/event-normalizer.ts`, `runtime/stream-events.ts`, `runtime/llm-retry-event.ts`, `runtime/session-visibility.ts`, `runtime/tool-preview.ts`, `runtime/delegation.ts` | How host events become what the UI renders: the normaliser, the stream event types, the retry notice, the visibility rule for delegated sessions, the tool preview, the delegated-agent projection. | Shape events here. A view that re-derives an event's meaning has duplicated this layer. |
| `runtime/lifecycle.ts`, `runtime/data-dir.ts`, `runtime/logging.ts`, `runtime/deferred.ts`, `runtime/auth-session.ts`, `runtime/browser-provider.ts`, `runtime/mcode-tools-integration.ts`, `runtime/review-assets.ts`, `runtime/public-gateway.ts` | Process-level wiring: host lifecycle and close, the data directory, file logging, deferred work, the OAuth session, the browser provider, the mcode-tools integration, review prompt assets, and the public gateway origins with the build-identity hash. | Side effects live here, once. A second data directory or a second OAuth session is a defect. |
| `runtime/browser/` | `headless-cdp-connection.ts`, `headless-chrome-provider.ts`, `headless-chrome-transport.ts` — the browser this CLI launches and drives over CDP. | Owns the connection it opened and closes it. It does not adopt a browser it did not start. |
| `runtime/feedback/` | `service.ts`, `diagnostic-summary.ts`, `diagnostic-upload.ts`, `ticket.ts` — the feedback path and what may leave the machine. | Redact before upload. A field added here is a disclosure decision. |
| `runtime/projections/` | `context-snapshot.ts` — the context-window projection the status line reads. | Pure. It formats a snapshot it was given. |

## Application policy

| Directory | Role | Rule of use |
| --- | --- | --- |
| `application/` | Turn and session policy between the port and the UI: `run-coordinator.ts` (one run at a time and its cancellation), `invocation.ts`, `interactive-turn-delivery.ts`, `turn-run-outcome.ts`, `turn-id.ts`, `assistant-content.ts`, `attachment-policy.ts`, `context-window.ts`, `response-usage.ts`, `session-cache-metrics.ts`, `login-gate.ts`, `model-effort.ts`, `permission-mode.ts`, `pending-questionnaire.ts`, `thread-goal-command.ts`, `command-descriptors.ts`, `exec-result.ts`, `video-mime.ts`. | Decisions, not rendering and not transport. The edge rule is [`boundaries.md`](boundaries.md#the-rules), rule 6. |

## Host facilities

| Directory | Role | Rule of use |
| --- | --- | --- |
| `host/` | The operating system as the CLI sees it: `tui-settings.ts`, `tui-keybindings.ts`, `custom-status-command.ts`, `shell-completion.ts`, `external-editor.ts`, `open-external.ts`, `clipboard-text.ts`, `clipboard-image.ts`, `image-preview.ts` with its worker, `transcript-export.ts`, `bash-command.ts`, `wsl-path.ts`, `recent-codex-session.ts`. | Filesystem, subprocess and OS integration only. A network call belongs to `runtime/`. |

## Headless and ACP

| Directory | Role | Rule of use |
| --- | --- | --- |
| `headless/` | The non-interactive exec path: `invocation.ts` (raw options), `config.ts`, `model-selection.ts`, `runner.ts`, `supervisor.ts`, `settlement.ts`, `exit-policy.ts`, `output.ts`, `progress.ts`, `events.ts`, `diagnostics.ts`, `error-presentation.ts`, `contract.ts`. | No terminal rendering and no interactive prompt. A question that needs an answer fails the run instead of waiting. |
| `acp/` | The Agent Client Protocol surface: `stdio.ts` (transport), `agent.ts`, `runtime.ts`, `control-state.ts`, `commands.ts`, `interactions.ts`, `extensions.ts`, `model-selection.ts`, `paths.ts`, `prompt-continuation.ts`, `updates.ts`. | Speaks the protocol on stdio and nothing else. It must not write to stdout outside the protocol stream. |

## Identity, account and product surfaces

| Directory | Role | Rule of use |
| --- | --- | --- |
| `auth/` | Login and logout over OAuth: `application.ts`, `factory.ts`, `authorization-url.ts`, `logout-url.ts`, `environment.ts`, `identity-storage.ts`, `storage.ts`, `region-preference.ts`, `types.ts`. | Credentials are written through `storage.ts` only. Nothing logs a token. |
| `account/` | `matrix-account-client.ts` — the account client for the usage and quota surfaces, keyed by region and build environment. | Reads the auth context; it never refreshes or stores a credential itself. |
| `checkin/` | The daily check-in: `application.ts`, `http-gateway.ts`, `presentation.ts`. | State the outcome of a claim. It does not retry a claim on the user's behalf. |
| `provider/`, `plugin/` | The `provider` and `plugin` subcommands as `application.ts` + `contract.ts` pairs; `provider/contract.ts` also lists the API formats a custom provider may use. | A command edits configuration and reports. It does not start a session. |
| `contributions/` | `registry.ts` — the ordered registry of CLI contributions, with the id pattern that makes an id addressable. | Registration only. A contribution that needs a lifecycle gets one in `tui/app.ts`. |
| `review/` | `projection.ts`, `result.ts` — the review command's result shape and its rendering. | A projection of a run that already happened. It runs nothing. |
| `analytics/` | `business-telemetry.ts`, `tui-business-event-tracker.ts` — the business event vocabulary and the tracker. | A new field is a privacy decision: check it against `boundaries.md` before adding it. |
| `observability/` | `local-observability.ts`, `incident-reporter.ts` — local logs and the incident report. | Local first. What leaves the machine is an explicit, redacted payload. |
| `update/` | Self-update: `install-source.ts`, `release.ts`, `service.ts`, `application.ts`, `prefix-update.ts`, `versioned-prefix.ts`, `startup-notice.ts`, `progress.ts`, `messages.ts`. | Writes outside the package directory only through `prefix-update.ts`, and only when the run asked for it. |

## See also

- [`boundaries.md`](boundaries.md) — which of these edges a change may cross.
- [`design.md`](design.md) — the process model, the store, and the invariants.
- [`docs/theme-config.md`](../theme-config.md) and [`docs/status-line-config.md`](../status-line-config.md) — the two user-facing configuration surfaces.
