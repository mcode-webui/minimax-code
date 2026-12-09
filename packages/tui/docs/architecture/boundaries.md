# Boundaries

What a change is allowed to cross. The module map says where code lives; this document says which
edge between two directories a module may use, and which it may not. Every rule here is written so a
reviewer can check one diff against it.

## The layers

| Layer | Directories | May import |
| --- | --- | --- |
| Entry | `index.ts` | `cli/` |
| CLI | `cli/` | `headless/`, `acp/`, `tui/`, `update/`, `auth/`, `provider/`, `plugin/`, `contributions/`, `runtime/` (for wiring only), `types/` |
| Interactive UI | `tui/` — app, launcher, `state/`, `shell/`, `transcript/`, `renderer/`, `rendering/`, `widgets/`, `theme/`, `platform/`, `features/`, `interaction/`, `commands/`, `foundation/`, `todo/`, `dev/`, `agent-team/`, `automation/`, `background-work/` | the rest of `tui/`, `runtime/` **types** (`port.ts` and the event shapes), `application/`, `types/`, `host/` |
| Controller | `tui/controller/` | `state/`, `runtime/adapters/`, `runtime/` event shapes, `application/`, `types/` |
| Application policy | `application/` | `runtime/port.ts` types, `types/`, `@mavis/shared`, `@mavis/protocol` |
| Runtime bridge | `runtime/` | `@mavis/local-runtime-v2` (facade and declared subpaths), `@mavis/shared`, `@mavis/protocol`, `@mavis/config`, `@mavis/browser-core`, `@mavis/oauth-core`, `@mavis/oauth-lease-protocol` |
| Host facilities | `host/` | Node built-ins, `tui/engine/public.ts`, `@mavis/config` |
| Headless | `headless/` | `runtime/`, `application/`, `tui/automation/`, `types/` |
| ACP | `acp/` | `runtime/`, `application/`, `types/`, `@agentclientprotocol/sdk` |
| Identity | `auth/`, `account/`, `checkin/` | `@mavis/oauth-core`, `@mavis/oauth-lease-protocol`, `@mavis/shared`, `@mavis/config` |

## The rules

1. **One direction: UI → controller → runtime.** A module under `runtime/` never imports `tui/`,
   `application/` or `host/`. When a runtime module seems to need a view type, the type belongs in
   `types/` or `runtime/port.ts` and both sides import it from there.

2. **Only `runtime/` imports the host.** `runtime/embedded-host.ts` is the single construction site of
   the in-process host, and `runtime/adapter.ts` is the single module that knows the host's
   `cli-service` contract. A second construction site, or a `tui/` file importing
   `@mavis/local-runtime-v2` directly, is a boundary break even when it compiles.

3. **The engine is entered through `tui/engine/public.ts` only.** `packages/tui/src/tui/engine/` is a
   retained fork of Pi's terminal layer; its internal modules are upstream structure, not ours.
   Product code imports `public.ts`; `engine/index.ts` is for the engine's own files. This is
   documented in the fork's `UPSTREAM.md` and is a review rule, not a gate.

4. **No direct V1 import.** `@mavis/local-runtime` is not a dependency of this package. Everything
   this CLI needs from the harness arrives through `@mavis/local-runtime-v2`, which is the layer that
   wraps V1. An import of the V1 package here would be a phantom dependency and would also invert the
   dependency direction the repository is built on.

5. **No sibling product import.** `packages/tui` does not import `packages/webui`,
   `packages/browser-extension` or any other product's source. Shared behaviour goes down into a
   workspace package both may depend on, never sideways between two products.

6. **`application/` is UI-free and socket-free.** It decides what to do with a turn, a permission or a
   session; it does not format a line and does not open a connection. A function there that needs a
   terminal, a socket or a store is in the wrong directory.

7. **Pure directories stay pure.** `tui/rendering/`, `runtime/projections/`, `review/projection.ts` and
   `review/result.ts` compute from their arguments. No filesystem, no clock, no environment read.
   `tui/theme/` is the recorded exception: `runtime.ts` and `controller.ts` read the environment, and
   `custom-themes.ts` watches the custom-theme directory; the rest of `theme/` still computes from its
   arguments.

## Across the process boundary

- **One host per process.** The CLI builds one host, one adapter and one renderer. A second of any of
  them is a defect: two hosts write the same data directory, two renderers fight for one terminal.
- **The data directory is resolved once.** `runtime/data-dir.ts` is the only resolver; everything else
  receives the path. Reading `process.env` for a data directory anywhere else makes a test and a
  product run disagree.
- **Credentials leave through one door.** `auth/storage.ts` writes them. Nothing logs a token, and no
  other module writes the credential file.
- **What leaves the machine is an explicit payload.** `runtime/feedback/` and `observability/` build it
  and redact it; a new field there is a disclosure decision, not a refactor.

## What this package does not enforce

| Boundary | Enforced by |
| --- | --- |
| Package-level dependency direction | `pnpm check:standalone`, the bundle inputs, and `pnpm typecheck` — an import of an undeclared package fails |
| The engine `public.ts` rule | Review only; `UPSTREAM.md` states it |
| UI → controller → runtime direction | Review only |
| `application/` purity | Review only |

There is no import-direction gate for `packages/tui` today. That is a fact about the repository, not a
licence: the rules above are what a reviewer should hold a change to until a gate exists.

## What must not break

- **The exec-mode output contract.** `tui/automation/turn-result.ts`, `headless/output.ts` and
  `headless/exit-policy.ts` produce output that scripts and CI consume. A field rename is a breaking
  change to a machine-readable interface.
- **The two user-editable configuration formats.** [`../theme-config.md`](../theme-config.md) and
  [`../status-line-config.md`](../status-line-config.md) describe files a user wrote by hand. Read them
  tolerantly and never rewrite a file the user did not ask to change.
- **The settings file location and its legacy fallback.** `host/tui-settings.ts` owns
  `tui/tui-settings.json` under the data directory and migrates the older root-level file. Removing the
  fallback silently resets a user's settings.
- **ACP stdout purity.** `acp/stdio.ts` owns stdout for the protocol. A stray `console.log` in the ACP
  path corrupts the stream, so logging goes to the file logger in `runtime/logging.ts`.
- **The engine baseline digest.** `tui/engine/BASELINE.json` is the fork's evidence. A product change
  does not edit a file under `tui/engine/`; it adapts outside it and records the delta in
  `LOCAL_CHANGES.md`.

## See also

- [`module-map.md`](module-map.md) — every directory and its role.
- [`design.md`](design.md) — the process model and the invariants.
- [`../adr/0001-the-terminal-engine-is-a-retained-pi-fork.md`](../adr/0001-the-terminal-engine-is-a-retained-pi-fork.md)
  — why the engine is a fork rather than a dependency.
