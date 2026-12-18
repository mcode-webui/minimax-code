# Module map

One facet of the architecture design: [`design.md`](design.md) is the whole. This document is only
where code lives. Locations, not command ownership. The businesses are the directories under
`client/features/`; a symbol's exact home and signature come from the source or the language server.

## Client — roles

| Directory | Role | Rule of use |
| --- | --- | --- |
| `client/main.tsx` | Build entry | Mounts the shell into `#webui-root` and constructs the transport once at module scope. Import nothing from it; it runs for side effects. |
| `client/contracts/` | The contracts no single business owns: `transport.ts` (joins the per-business ports into `WebuiTransport`; every method optional — `undefined` means "not wired") and `value-readers.ts` (defensive readers for untrusted payload fields) | Import a business's own port or view type from that business's `contracts/`, never from a component or the shell. |
| `client/application/` | Composition root and shared application modules: `create-application.ts`, `session-store.ts`, `state.ts`, `snapshot-store.ts`, `selectors.ts`, `port-slices.ts`, `version-cell.ts`, `identity-epochs.ts`, `task-session-workflows.ts` | The composition root constructs owners, wires capabilities and publishes them; nothing else may. |
| `client/conversation/` | The conversation substrate's mechanisms: `stream-lease.ts`, `stream-loop.ts`, `request-freshness.ts`, `session-scope.ts`, `transcript-history.ts`, `transcript-request-ownership.ts`, `stream-instrumentation.ts` | Called by application owners, not by components. |
| `client/platform/` | Browser IO: `transport.ts`, `event-channel.ts`, `storage.ts`, `wire.ts`, `connection-health.ts`, `browser-dom.ts`, `team-mode.ts`, `no-project.ts`, `session-import.ts`, `session-transfer-{target,download}.ts` | Adapters only; they decide no business rule. |
| `client/bindings/` | React subscriptions and browser effects: `application-context.tsx`, `browser-capabilities.tsx`, `browser-effects.ts`, `composer-store.ts`, `event-channel-adapter.ts`, `navigation.ts`, `port-slices-context.tsx`, `use-connection-health.ts`, `use-query-state.tsx`, `use-session-state.ts` | Components read snapshots and invoke named commands here; they receive neither a store writer nor a sink factory. |
| `client/projection/common/` | Pure derivations no single business owns: `router.ts`, `event-kinds.ts`, `event-parsers.ts`, `context-menu.ts`, `diff-workspace-boundary.ts`, `session-artifacts-boundary.ts`, `flyout-position.ts`, `overlay-geometry.ts`, `outside-close.ts`, `paths.ts`, `goal-message.ts` | No React, no transport, no browser global. Business-owned projections live in `client/features/<business>/projection/`. |
| `client/shell/` | Page composition and the shell frame: `WebuiClientFoundationApp.tsx`, `ArchonPage.tsx`, `ArchonShell.tsx`, `ConversationSurface.tsx`, `ConnectionStatus.tsx`, `StartupFallback.tsx`, `WebuiErrorBoundary.tsx`, `WebuiZoneBoundary.tsx`, `NotFound.tsx`, `icons.tsx`, and the `use-*` shell hooks | Compose and present; create no owners, write no application state. |
| `client/ui/` | Presentation primitives shared across businesses: `ContextMenu.tsx`, `ToggleSwitch.tsx`, `activity-phrase.ts`, `settings-glyphs.tsx`, `settings-layout.tsx` (the settings page skeleton: page, section, card, row, divider), `toast.tsx` and `toast-store.ts` (the one transient notice, ADR 0030) | Reaches no business at all. |
| `client/styles/` | `index.css` (the single compiled entry), `tokens.css`, `shell.css` | See `../design/design-language.md`. |
| `client/assets/` | Fonts, images, Lottie | See `../design/design-language.md`. |

## Client — businesses

Each business is one directory under `client/features/<business>/` holding up to five roles:
`contracts/` (its published surface), `application/` (its owners and workflows), `projection/` (its
pure derivations), `bindings/` (its React subscriptions), `ui/` (its presentation). Not every
business populates every role — a business with no screen has no `ui/`, and empty directories are
not created. `ls packages/webui/src/client/features` is the list.

The current businesses are `account`, `browser`, `channel`, `composer`, `design`, `goal`, `interactions`,
`miniapp`, `models`, `plugins`, `remote`, `remote-control`, `review`, `scheduling`, `sessions`, `settings`,
`shell`, `ssh`, `terminal`, `transcript`, `turn` and `workspace`. What a business is — and what it is not —
is in `../client/ownership.md`.

`remote` is the 远程 page and its two tabs.
`remote-control` is the phone pairing and the live phone link; `channel` is 接入 IM; `ssh` is the SSH
host management, the projects rooted on a host and the remote terminal.

## Runtime

| Module | Role |
| --- | --- |
| `runtime/index.ts` | The runtime's public entry: `createWebuiRuntimeHost`, `createHarnessPortFromHost`, the terminal manager and the runtime's types. |
| `runtime/assembly.ts` | The composition root. Creates and wires the process resources, forwards the runtime-owner options, and enriches the host handle with the credential-backed slots. Creates no OAuth state machine, no close ordering. |
| `runtime/lifecycle.ts` | Resource registration, close ordering and startup-failure recovery. Wraps `apiHost.close` so runtime and capability owners close exactly once. |
| `runtime/port.ts` | `WebuiHarnessPort` — the boundary to the harness: the callable, `AsyncIterable` and cancellation types plus one method per operation. It declares no wire DTO; those live in `shared/contracts/<domain>.ts`. |
| `runtime/harness/` | The per-domain adapters that implement the port by delegating to the host handle: `host-contract.ts` (`WebuiRuntimeHostHandle`, `WebuiRuntimeCliService`), `adapter.ts` (`createHarnessPortFromHost`), `result-conversion.ts` (host result → WebUI DTO), plus `account`, `browser`, `canvas-input`, `cron`, `execution`, `interactions`, `miniapp`, `miniapp-agent`, `models-plugins`, `provider-input`, `requirements`, `sessions`, `settings`, `workspace`. |
| `runtime/auth-session.ts`, `runtime/auth-context.ts`, `runtime/account-directory.ts`, `runtime/account-directory-store.ts` | The active identity projection, account lifecycle, per-slot OAuth cores, versioned registry and slot storage. |
| `runtime/account-login.ts`, `runtime/check-in.ts`, `runtime/usage-quota.ts`, `runtime/usage-quota-projection.ts`, `runtime/reset-card-projection.ts`, `runtime/signing.ts` | Account login, daily check-in, the account-billing client (the quota, the credit fallback and the reset cards) and its two pure projections, request signing. |
| `runtime/terminal.ts` | The terminal process manager. One per WebUI service, not a host-wide singleton. |
| `runtime/native-pty.ts` | Shared native PTY loading for local and SSH terminals. Restores the macOS spawn-helper execute bits missing from node-pty 1.1.0 prebuilds; a missing helper or failed permission change remains an explicit error. |
| `runtime/remote-control/` | The phone pairing link: the vendored bridge, the pairing client and its credential source, the owner, the command router and the global-event source. See [`runtime/remote-control.md`](../runtime/remote-control.md). |
| `runtime/remote-control/bridge/` | The remote-control bridge as vendored: the device identity and the pairing session, the credential source and the permission upstream, the data plane (sockets, command scopes, stream pumps and upstream subscriptions), the frame codec with its event mapper, the command router, the session-history bounds and the audit redaction. `index.ts` is the composition; a browser frame never reaches it directly. |
| `runtime/mcode-tools.ts`, `runtime/mcode-tools-environment.ts`, `runtime/mcode-tools-entry.ts` | The mcode-tools broker, the child-process environment projection and the embedded entry loader. |
| `runtime/workspace-archive/` | Archive listing and extraction: `zip-adapter.ts` and `tar-adapter.ts` over `archive-policy.ts`, `archive-listing.ts`, `archive-filesystem.ts`, `archive-types.ts`. `runtime/workspace-archive.ts` is the entry the harness adapter calls. |
| `runtime/session-transfer.ts`, `runtime/profile-files.ts` | Session import/export and profile file reads. |
| `runtime/commands/` | The six WebUI slash commands: `descriptors.ts` (help, new, compact, status, usage, model) and `runner.ts`. |
| `runtime/runtime-environment.ts` | Reflects the installed client's region/build scope into the process environment before the host is built. |
| `runtime/browser-provider.ts` | The browser (Browser Use) provider and its adoption rule. |
| `runtime/browser/` | The browser runtime: `browser-service.ts` (authorization, providers, the target registry, the per-run frame streams and the web-tab snapshot), `tool-adapter.ts` (the Agent's tool path over the service), `authorization.ts` (the four switches and the restricted-command gate), `target-registry.ts` (the target identity and its generation), `input.ts` (input-command validation), `errors.ts` (the stable browser error codes). |
| `runtime/browser/isolated-chromium/` | The browser this process launches and owns: `provider.ts` (the pages, their generations and their image streams), `cdp-connection.ts` (the DevTools connection), `core-transport.ts` (the Browser Core transport over that connection). |
| `runtime/design/` | The Design document runtime behind the native node graph: `design-service.ts` (the journal, task admission and node execution), `store.mjs` (the on-disk canvas store) and `store.d.mts`, `drafts.ts`, `templates.ts`, `node-patch.ts`, `products.ts`, `events.ts`, `export.ts`, `posters.ts`, `voices.ts`, the three runners (`agent-runner.mjs`, `media-runner.mjs`, `connector-runner.mjs`) and their media plumbing (`media-store.mjs`, `media-tools.mjs`, `media-outcome.mjs`, `ffmpeg.mjs`, `image-size.mjs`, `http-range.mjs`, `provider-upload.mjs`, `provider-audio.mjs`, `understand-media.mjs`, `video-request.mjs`, `prompt.mjs`, `atomic-file.mjs`). Node semantics are `shared/design/`; the client half is [`../client/design.md`](../client/design.md). |
| `runtime/ssh/` | The SSH runtime as one vertical: the saved hosts and their connections (`connection-repository.ts`, `connection-service.ts`), the projects rooted on a host (`project-repository.ts`, `project-service.ts`), host discovery, the remote terminal, the transport, the credential and askpass handling, the validators and the error vocabulary. `runtime/harness/ssh.ts` is its only caller and converts the records into wire DTOs; no SSH credential ever reaches a browser. |

## Server

| Module | Role |
| --- | --- |
| `server/index.ts` | The loopback network entry and the server build entry (`scripts/build-webui.mjs`). Re-exports the service, the registry, credentials, the envelope and the wire DTOs; holds no runtime implementation. |
| `server/service.ts` | `WebuiService` — HTTP/asset serving, the authenticated WebSocket upgrade, connection lifecycle and the call into dispatch. `new WebuiService(options)`, `start()` resolves `WebuiServiceInfo` with `boundUrl`. |
| `server/http-server.ts`, `server/websocket-server.ts`, `server/access-policy.ts`, `server/frame-handler.ts` | Transport, host/origin policy, frame handling. |
| `server/http/` | `router.ts`, `client-assets.ts`, `workspace-file.ts`, `session-transfer.ts`, `responses.ts`. |
| `server/credentials.ts`, `server/envelope.ts` | The loopback credential and runtime envelope validation (`isWebuiFrame`). The frame shape, protocol version and error codes live in `shared/envelope.ts`. |
| `server/projections/` | Server-side projections shared by handlers: `context-snapshot.ts`, `model-provider.ts`, `usage.ts`, `index.ts`. |
| `server/miniapp/` | An installed Mini App as a served surface: `proxy-registry.ts` and `proxy.ts` behind the resolved route, `route-shim.ts`, the presentation lease and presenter, and the agent bridge (`agent-connections.ts`, `agent-panels.ts`, `agent-runs.ts`, `bridge.ts`). |
| `server/file-open.ts` | OS external opening for one workspace regular file: realpath containment, refusal codes, browser fallback and the JSONL audit sink. |

## Server — browser bridge

| Module | Role |
| --- | --- |
| `server/browser-bridge/server.ts` | The bridge itself: the WebSocket server, the per-tab state, the `cdp` command channel and the Browser Core sessions. |
| `server/browser-bridge/core-transport.ts` | The Browser Core transport over the bridge's `cdp` frame, and the capability boundaries the extension's allowlist implies. |
| `server/browser-bridge/admission.ts`, `pairing.ts`, `session.ts`, `registry.ts`, `reconnect.ts`, `credential-store.ts` | The dedicated admission path, the pairing proof, the session and target registry, the reconnect schedule and the OS credential store. |

## Server — operations

| Module | Role |
| --- | --- |
| `server/operation/operation-contract.ts` | `WebuiOperation`, `ValidationFailure` and the validation primitives (`invalidBody`, `requireRecord`, `requireNonEmptyString`). |
| `server/operation/<domain>.ts` | The operation descriptors (name + `validate`) grouped by domain. |
| `server/operation/bind-handlers.ts` | `WEBUI_OPERATION_BINDINGS` — the statically declared operation→capability mapping — plus `createBindingEntries` and `DEDICATED_OPERATION_NAMES`. |
| `server/operation/binding-mechanism.ts` | The binding machinery around `OperationSpec`. |
| `server/operation/handlers/` | The twenty-two operations that keep a hand-written handler: `account`, `browser`, `commands`, `messages`, `miniapp`, `miniapp-agent`, `open-external`, `remote-control`, `ssh`, `stream`, `terminal`, `ui-request`, `workspace`. |
| `server/operation/operation-dispatch.ts` | `dispatchWebuiFrame` — one inbound frame → validate → look up → handle → response, stream or error frame. |
| `server/operation/operations.ts` | `createOperationRegistry`, the single `registerOperation` call site, and the registry order. |

The binding roster and the compiler enforcement that keeps it in step with the port are in
`../runtime/harness-boundary.md`.

## Shared

| Module | Role |
| --- | --- |
| `shared/contracts/<domain>.ts` | The request/result DTOs both sides of the boundary share — account, account-billing (the credit fallback and the reset cards), account-usage, browser, browser-bridge, canvas, commands, cron (a scheduled task, its schedule and its runs), delivery, goal, interactions, messages, miniapp, miniapp-agent, models, observations, personalization, queue, review, session, session-facts, stream, terminal, usage-quota, version, workspace. `host-event-types.generated.ts` is generated by `gen:host-events`. |
| `shared/design/` | The native node graph both sides agree on, as plain `.mjs` with `.d.mts` declarations: `actions.mjs` (apply one action to a document), `capabilities.mjs` (the palette, node sizes, prompt templates, tool lookup), `tools.mjs` (parameter fan-out and the tool prompt), `forms.mjs`, `node-ui.mjs`, `clip-place.mjs`, `run-watch.mjs`, `builtin-templates.mjs`. Pure — it reads no file and holds no state. |
| `shared/envelope.ts` | Frame shape, protocol version, error codes. |
| `shared/operation-names.ts` | Every `*_OPERATION_NAME` constant and the `OperationSpec` map that unary request types are derived from. |
| `shared/plugin-management.ts` | `WebuiPluginManagementAction` and the plugin wire shapes. |
| `shared/session-transfer-format.ts` | The session-transfer file format. |

`@mavis/shared` is a **different** workspace package (`packages/shared`), not `src/shared/`. The
server and the browser import its public subpaths, including `daily-signin`, protocol and runtime
boundary contracts.

`@mavis/browser-core` is a second such package (`packages/browser-core/`). It owns the **semantics**
of a browser action and reaches a browser through a `BrowserTransport`; the WebUI supplies one
adapter per surface. The TUI drives the same package, so the two clients share one definition of
what an action means. See
[`../browser-use/10-browser-core-integration.md`](../browser-use/10-browser-core-integration.md).
