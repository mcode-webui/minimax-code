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
  and withdrawable.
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
  `withdraw` refuses them.
- **Turn signals**: when a turn settles, the runtime projects committed session message records
  into `tool.call` / `tool.result` events (deduplicated by tool call id) and a `session.measure`
  event when the context figure changes. These signals arrive at settlement, not live mid-turn.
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
  timers, live mid-turn `tool.call`/`tool.result` streaming (currently delivered when the turn
  settles from committed messages), a live WebUI composer binding for `ctx.prompt.*` (`fill`/
  `suggest` answer `no-composer`, `read` raises `PROMPT_READ_UNAVAILABLE`), runtime-backed
  `ctx.agent.list`/`spawn` handlers, plugin-package bundled MCP server binding and `ctx.query`,
  a real-provider `model.complete` call (unit-tested with a stub resolver only), generated editor
  types and the Desktop authoring trace UI. `ctx.mcp.call` is permission-checked through the
  runtime permission service with the MCP rule subject and approval card; its approval wait and
  deny path are unit-tested at the bridge boundary but not yet exercised end-to-end in the real
  host. These are not claimed as Desktop parity.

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
