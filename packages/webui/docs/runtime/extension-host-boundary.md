# Plugin extension host boundary

This document records what the WebUI plugin extension host does with untrusted package code and
what it does **not** guarantee. The earlier slice executed `hooks/register.tsx` directly in the
runtime process with `module.stripTypeScriptTypes` and `node:vm`; that was not an acceptable
boundary for Agent-written or third-party code.

## What runs where

- **Host process** (`packages/local-runtime-v2/src/service/plugin-extension`): snapshots the
  package (bounded files/size, symlink refusal), compiles it with esbuild under an import guard
  (package-relative imports only, SDK specifiers external, dynamic imports and JSX pragmas
  refused, unused bare imports refused by a pre-scan), persists preview records and validates
  render trees. It never evaluates package code.
- **Worker process**: one supervised Node child per activation/test run, spawned with
  `--permission --max-old-space-size=128 -e <source>` and an empty environment. In the `vm`
  context `codeGeneration: { strings: false, wasm: false }` is set, no host objects or host
  functions are injected, and all requests/results cross as JSON strings. The worker exposes only
  the extension SDK (`@minimax/mcode-plugin-extension`, `/ui`, `/jsx-runtime`, and `/testing` for
  test files), `h()`, a captured console and the `ctx` facade. SDK host services (`command.register`,
  `store.*`, `session.usage`, `prompt.*`, `model.complete`, `mcp.call`, `agent.*`) cross as
  JSON host-call messages answered by the supervisor; the worker never receives a host function.
- **Supervisor (host)**: serializes requests, enforces synchronous and async deadlines, kills the
  child on timeout/crash, and reports `EXTENSION_TIMEOUT`/`EXTENSION_HANDLER_FAILED` diagnostics
  instead of hanging the runtime. A killed activation is retired; preview remains inspectable
  and withdrawable. While a host call is in flight (an MCP permission card or a composer query),
  both the worker invocation and the supervisor request deadline are extended (`+30 s` after
  each host-call message, capped at `90 s` from the request start); retiring the worker aborts
  every in-flight host call, and that abort signal cancels the pending permission card or UI
  query.
- **Lifecycle**: the runtime global event stream drives `session.deleted` (reclaim previews,
  dev directories, preview records, store overlays and commands), terminal turn events
  (`session.finish`/`session.error`/`session.abort` dispatch `turn.complete` and reload changed
  sources) and `session.start` with a turn id (`turn.start`). Lifecycle work is serialized per
  session with a generation guard so a queued reload cannot resurrect a deleted session; `dispose`
  unsubscribes and kills every worker. `session.start` observe hooks fire once per activation,
  including restored previews.
- **Installed tier**: the plugin system publishes installed packages that declare an extension
  module (`PluginServiceFacade.extensionPackages()` / `subscribeExtensionPackages`). The runtime
  activates them per session and reconciles revision changes; a session preview of the same
  plugin overrides the installed activation until withdrawn, and deleting a session removes its
  installed and preview workers. Installed activations are not persisted as preview records and
  `withdraw` refuses them. Local packages under `<dataDir>/plugins/<directory>` are picked up by
  the plugin system; a package update is a new content digest, `disablePlugin`/`enablePlugin`
  retire/restore the installed activation, and `uninstallPlugin` removes it. MiniMax-local and
  compatible (`.claude-plugin`/`.codex-plugin`) manifests are read through the validating
  extension-package path; a `hooks/hooks.json` `modules` entry is resolved relative to the hooks
  document for both readers (compatible-format extension modules are a host choice and may be
  ignored by Desktop's compatibility reader).
  Installed reconciliation is serialized and coalesced per session, so a UI read racing a
  snapshot publication cannot activate the same package twice or retire a worker mid-press.
- **Live tool events and measurement**: an `AgentEventBestEffortObserver` on the real runtime
  event stream parses `stream_resp` tool-call lifecycle frames into `tool.call` (on start, with
  `startedAt` and parsed `input`) and `tool.result` (on finish/fail, with `status`
  `ok`/`error`/`denied`, `durationMs` and parsed `output`; MCP names expose the `server` segment).
  The extension service also projects committed session messages at turn settlement as a
  fallback; both paths share idempotency keys (`<toolCallId>:call`, `<toolCallId>:result:<status>`)
  so a live event is never delivered twice. `session.measure` runs only after a main-session turn
  settles, coalesces concurrent requests, delivers the first and then only changed context
  figures (`window`/`tokens`/`percent`), not on every settle.
- **Composer port**: `ctx.prompt.fill/suggest/read` call `composer.fill`/`composer.suggest`/
  `composer.read` on the runtime host's UI-request adapter, which publishes a `ui.request` global
  event and waits up to 2 s for the mounted shell to answer via `replyUiRequest`. The WebUI
  composer port refuses requests for a session that is not on screen (`SESSION_NOT_ACTIVE`),
  refuses replace-fill when the draft is non-empty or a dialog is open, appends with a newline,
  and answers suggestion queries with Desktop reasons (`no-turn`, `turn-running`, `dismissed`,
  `draft-not-empty`). Unanswered/timed-out queries map to `no-composer` for fill/suggest and
  `PROMPT_READ_UNAVAILABLE` for read. The WebUI shell renders an accepted suggestion above the
  composer with use/dismiss actions. There is no separate `ctx.query` SDK method; composer
  queries ride the `ui.request` channel.
- **Child agents**: `ctx.agent.list/spawn` are backed by real runtime sessions. `spawn` validates
  the Desktop request shape, serializes spawns per `(session, plugin)`, enforces
  `subagent.maxConcurrentPerSession`, resolves the agent type through the runtime agent service,
  creates a hidden task child session with purpose `plugin-extension:<pluginId>`, passes the
  optional `provider/model`, sends the prompt with `clientIntent: "extension-spawn"`, and scrubs
  the prompt text from failure messages. The receipt returns `{agentId, model}`. `list` walks
  descendants (bounded to 200), maps session state to `running`/`waiting`/`idle`/`failed`/
  `killed`, derives `parentId` for nested descendants and `spawnedBy`, and never returns prompt,
  result, model or token fields. When a child turn settles, the completion routes to the root
  session's activations with `agentId`; only the spawning plugin additionally receives `answer`
  (read from the child's final message, up to 10 s, truncated to 32 KiB with
  `answerTruncated: true`) and `reason` (`answer`/`aborted`/`error`). An ordinary (non-extension)
  child completion carries `agentId` without an answer.
- **MCP identity and permission**: `ctx.mcp.call(server, tool, args)` resolves bundled servers
  through the plugin MCP runtime by plugin identity: the calling package's own declared server
  first, then `<plugin>/<server>`, then a configured runtime MCP server; ambiguity is
  `MCP_SERVER_AMBIGUOUS` and a missing target is `MCP_SERVER_NOT_FOUND`. Calls execute on the
  plugin MCP runtime when resolved to a package server and fall back to the runtime's configured
  MCP service otherwise. Permission checks use the runtime permission service with the MCP rule
  subject `(plugin, server, tool)`; installed activations inherit stored plugin/server/tool
  allow rules, while preview activations set `inheritAllow: false` and only inherit an allow
  granted in their own session (otherwise they ask with reason `mcpAllowNotInherited`). The host
  core policy allows unknown MCP tools by default when no rule matches, so the extension bridge
  turns that default-allow into a real ask card in default mode; bypass mode still allows
  without a card. Cards only offer allow-once/deny (no always-allow rule is persisted), and the
  pending card is aborted when the worker retires or its session is deleted.
- **Manifest `calls` declarations**: manifests may declare `calls` (strings
  `"domain.method"`, `"domain.method:server"`, `"domain.method:server/tool"` or objects
  `{domain, method, server?, tool?}`). When present, the extension service rejects undeclared
  host calls with `CALL_NOT_DECLARED` (`calls: []` denies all); packages without `calls` remain
  unrestricted. Invalid entries fail validation with `EXTENSION_CALLS_INVALID`.
- **Commands and renders**: preview activations register `/` commands through `ctx.command.register`
  (validated against reserved names, other plugins and session/activation quotas); `command.run`
  answers a text shown as a toast, and the composer `/` palette lists the session's commands.
  Each rendered row/pane carries a `renderSeq` that stays stable while the drawing is unchanged;
  a press from an outdated drawing is refused with `EXTENSION_HANDLE_UNKNOWN`. Box `hover`/`scope`,
  Markdown without HTML/images, syntax-highlighted Code and safe `https`/`localhost` links are
  rendered client-side.

## Permission model and approval

- `preview` asks for approval unless a rule decides it (`extension(preview)` or a whole-tool rule).
- `test` asks only when `sourcePath` is outside the conversation's dev directory
  `<dataDir>/v2/plugin-dev/extensions/<sessionId>/<pluginId>/`; the comparison uses real paths so
  a symlink cannot alias another directory in.
- `init`, `inspect` and `withdraw` run no package code and are allowed.
- The checker lives in `packages/agent-modules/permission/src/tools/extension-checker.ts` and is
  registered by `registerDefaultCheckers`.
- Extension MCP calls use the normal permission rules with the MCP rule subject and are limited
  to the MCP tools exposed by a package's own server or a configured server; a preview cannot
  inherit an installed package's stored allow rule.
  The V1 permission facade used by the runtime route context forwards the MCP rule subject and
  the non-turn marker to the permission engine, so identity-keyed rules (`mcp-plugin:<plugin>/
  <server>[/<tool>]`) and `mcpAllowNotInherited` behave the same on both facades.

## What is tested (falsifiable)

- Synchronous loops in registration, render hooks and button handlers are stopped by the worker's
  `vm` timeout and reported as `EXTENSION_TIMEOUT`.
- Async microtask loops starve the worker; the supervisor's process timeout kills it and reports
  `EXTENSION_TIMEOUT` within a bounded wall-clock time. Tests assert both the diagnostic and the
  duration, and that a timed-out test file still runs later tests in a fresh worker.
- Escape attempts (`process`, `fetch`, `eval`, `Function`, `h.constructor.constructor`,
  runtime `require("node:fs")`) are denied and tested:
  `extension.service.test.ts` asserts `process=returned:undefined`, `fetch=returned:undefined`
  and `blocked:` for eval/Function/constructor/require.
- Bare builtin imports (including unused ones), escaping relative imports, dynamic imports,
  packages importing `/testing`, JSX pragmas and symlinks are refused with diagnostics.
- `extension test` runs `hooks/*.test.tsx` in a separate worker and reports pass/fail/timeout.
- Lifecycle/reclamation (`extension.service.test.ts`, `real-host-extension-flow.test.ts`): a
  source edit is reloaded by a real turn-end event without calling `preview`; session deletion
  removes the dev package, preview record and store and a late terminal event does not resurrect
  it; restored previews receive `session.start`; `dispose` unsubscribes.
- Observe events and commands (`extension.service.test.ts`, `extension-host.spec.mjs`): turn
  start/complete observations, `ctx.command.register`/`command.run` with reserved/duplicate/unknown
  errors, persisted `ctx.store`, `above-prompt-list` row reordering, and the real `/` command entry
  through the composer palette; `real-host-extension-flow.test.ts` also proves the default-mode
  permission prompt asks for extension `preview` and activates after `allowOnce`, and that a
  denied preview leaves no activation or rendered band in the session.
- Installed tier (`extension.service.test.ts`): automatic activation of an installed extension
  package, preview override and return to the installed copy after withdraw, installed revision
  replacement when the snapshot publishes a new content digest, removal after uninstall, and no
  resurrection after session deletion. Turn signals are tested with falsifiable deduplication
  (same tool call and same measurement are delivered once; a changed context measurement arrives)
  and in `extension-runtime-bridge.test.ts` for message-view projection plus runtime-backed
  `session.usage`, `model.complete` (stub stream), `mcp.call`, and explicit composer answers.
- Real-host capabilities (`packages/webui/test/integration/real-host-extension-capabilities.test.ts`,
  isolated data directory and a local stub model/MCP process): a real local installed package is
  activated, updated, disabled, re-enabled and uninstalled; a bundled stdio MCP server is called
  through real permission deny/allowOnce cards and a session delete clears a held card; live
  `tool.call`/`tool.result` arrives before turn settlement and the settlement fallback and
  repeated settles do not duplicate events or measurements; a mounted-window reply channel
  answers `composer.read`/`composer.fill`, an unanswered suggestion times out to `no-composer`;
  an installed global MCP allow rule allows the installed package without a card while a preview
  of the same plugin hits a real `mcpAllowNotInherited` card; bundled, cross-plugin
  `<plugin>/<server>`, ambiguous, missing and configured `mcp.json` MCP routes are exercised
  through real calls and error codes;
  a real hidden child agent is spawned, listed without prompt/result/model/tokens, and its
  completion answer reaches the spawner's `turn.complete`.
- Agent runtime (`extension-agent-runtime.test.ts`): list statuses/fields, spawn validation,
  concurrency limit, unknown agent, prompt scrubbing from failures, root routing and 32 KiB
  answer truncation.
- Manifest calls enforcement and compatibility-format hooks modules are covered in
  `extension.service.test.ts` and `plugin-system/plugin/package/local-plugin-apps.test.ts`;
  `calls: []` rejects every host call. Host-call deadline renewal and the cap are tested with
  shortened configurable timers in `extension.service.test.ts` (a pending call survives past
  both the invocation budget and one extension; a call past the cap retires the worker and
  aborts its signal).
- Preview MCP rule non-inheritance is unit-tested against the permission core in the real-host
  capabilities test file (`mcpAllowNotInherited`), and preview-vs-installed behavior is exercised
  through real host permission cards.
- WebUI browser (`packages/webui/test/browser/extension-host.spec.mjs`): the mounted shell's
  suggestion bar is driven by real `ui.request` events — Use suggestion fills the composer draft,
  Dismiss suggestion hides it and makes the session answer `dismissed`, a request for another
  session is refused with `SESSION_NOT_ACTIVE`, and switching sessions clears the bar.
- SDK host-call bridge and renderer (`extension.service.test.ts`, `extension-render.test.tsx`):
  injected `session.usage`/`prompt.fill`/`model.complete`/`mcp.call`/`agent.*` handlers, explicit
  unavailability otherwise; renderSeq stability and stale-gesture refusal; hover scope, icons,
  tone colors, `maxLines`, highlighted Code, image-free Markdown and SVG external-reference refusal.

## Residual risks (not a complete sandbox)

- Node's permission model and `vm` are defense-in-depth, not an OS security boundary; a Node or
  V8 escape, kernel bug, permission-model gap (e.g. no network permission), or resource-exhaustion
  path could still affect the worker process, and the worker shares the host user account.
- The worker has no filesystem/child_process/worker_threads capability through Node's permission
  model; it does not use OS namespaces/seccomp. A future hardening step is a separate OS sandbox
  or seccomp profile around the worker.
- The supervisor bounds wall-clock time and heap (`--max-old-space-size`), not CPU affinity or
  process count; one worker per activation/test file is intentional and capped by the number of
  previews/tests.
- Not implemented or not yet verified in this round: appearance/theme/backdrop sites, `ctx.clock`
  timers, a real-provider `model.complete` call (unit-tested with a stub resolver only),
  generated editor types, the Desktop authoring trace UI, and long wall-clock approval waits
  beyond the supervisor cap (the cap itself is tested with shortened timers, not a 90 s wait).
  The extension MCP approval wait is capped by the worker supervisor (`+30 s` renewals up to
  `90 s`), unlike Desktop's open-ended approval wait; a user who waits longer than the cap sees
  the worker retired and the card cancelled. Live tool delivery is best-effort: a missed stream
  frame still settles through the committed-message fallback. These are not claimed as Desktop
  parity.

## Related

- `packages/local-runtime-v2/src/service/plugin-extension/extension-worker.ts` — worker source
  and realm prelude.
- `packages/local-runtime-v2/src/service/plugin-extension/extension-worker-client.ts` —
  supervisor.
- `packages/local-runtime-v2/src/service/plugin-extension/compile.ts` — esbuild guard.
- `packages/local-runtime-v2/src/service/plugin-extension/extension.service.test.ts` — timeout,
  escape and lifecycle coverage.
- `packages/webui/test/integration/real-host-extension-flow.test.ts` — isolated agent ->
  preview -> WebUI operation flow with a local stub model.
- `packages/webui/test/integration/real-host-extension-capabilities.test.ts` — installed package
  lifecycle, bundled MCP permission cards, live signals, composer port wire and child-agent
  completion with local stubs.
