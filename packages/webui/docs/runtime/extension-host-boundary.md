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
  test files), `h()`, a captured console and the `ctx` facade.
- **Supervisor (host)**: serializes requests, enforces synchronous and async deadlines, kills the
  child on timeout/crash, and reports `EXTENSION_TIMEOUT`/`EXTENSION_HANDLER_FAILED` diagnostics
  instead of hanging the runtime. A killed activation is retired; preview remains inspectable
  and withdrawable.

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
- Trusted SDK host services beyond the minimal extension surface (MCP servers, commands,
  appearance/theme sites, model/prompt requests, persistent store) are not implemented in this
  round and are out of scope.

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
