# Design

The architecture as a whole. [`module-map.md`](module-map.md) is where the code for each part lives and
[`boundaries.md`](boundaries.md) is which edge a change may cross; this document is what the package
is, how one run moves through it, and what must stay true.

## What this package is

`packages/tui` is the `mcode` executable — `@minimax/code`. It is one Node process with three front
ends over one harness host:

| Front end | Entered by | What it is |
| --- | --- | --- |
| Interactive TUI | `mcode` (no subcommand) | A full-screen terminal client: `tui/` renders, `tui/controller/` drives, `runtime/` talks to the host. |
| Headless exec | `mcode exec`, `mcode exec review` | One prompt in, one result out, no terminal. `headless/` owns it. |
| Agent Client Protocol | `mcode acp` | The same harness exposed as an ACP server on stdio, for an editor. `acp/` owns it. |

The remaining subcommands are configuration and identity surfaces over the same process: `init`,
`login`, `logout`, `update`, `telemetry`, `provider` (list, add, remove, test, use, set-minimax-key),
`plugin` (list, install, and the rest of the plugin surfaces).

The harness itself is not here. Sessions, turns, agents, models, tools, MCP connections and scheduled
tasks live in `@mavis/local-runtime-v2`, which this package builds **in process** and calls through one
adapter. That choice is why there is no local socket, no HTTP port and no second data directory in the
CLI: the client and the host are two layers of one process.

## Constraints

| Constraint | Consequence for the design |
| --- | --- |
| One process, no server | The host is constructed in `runtime/embedded-host.ts` and called in-process. Nothing in this package listens on a socket. |
| A terminal is the only render target | All output goes through `tui/renderer/` and the engine. Nothing writes escape sequences directly to `process.stdout`, except the engine and the ACP transport, which owns stdout for its protocol. |
| The terminal belongs to the user | The process restores it on the way out and on a crash: `tui/platform/process-guards.ts` and `tui/launcher.ts`. An interactive launch without a TTY on both ends is refused there rather than rendered into a pipe. |
| Node version range is narrow | `build-info.ts` decides; `cli/main.ts` refuses to start outside it. A syntax or API from outside the range fails on a user's machine, not in CI. |
| Region and build environment are inputs, not constants | `@mavis/config` resolves them at startup; `tui/product-features.ts` gates features on them. A URL or an endpoint is never hard-coded. |
| The rendering foundation is a retained fork | `tui/engine/` is MCode-owned source imported from Pi 0.84.2 (ADR 0001). Product behaviour adapts around it. |

## The layers

Six layers, each with one job; [`module-map.md`](module-map.md) names every directory in them.

| Layer | Job | Does not |
| --- | --- | --- |
| Entry and CLI (`index.ts`, `cli/`) | Parse, validate, pick a front end, hand over | Decide product behaviour |
| Application policy (`application/`) | Turn, permission, session and login decisions | Render, or open a connection |
| Controllers (`tui/controller/`) | Turn an intent into a port call, and an event into state | Render |
| State and views (`tui/state/`, `tui/shell/`, `tui/transcript/`, `tui/features/`, `tui/widgets/`) | Hold view state; render it | Call the runtime |
| Rendering foundation (`tui/rendering/`, `tui/renderer/`, `tui/engine/`, `tui/theme/`, `tui/platform/`) | Turn state into terminal output; own the terminal | Know about a session |
| Runtime bridge (`runtime/`) | Build the host, implement the host's client contract, shape its events | Render |

## One interactive turn

At directory level, one message from the user:

1. `tui/launcher.ts` has the terminal in raw mode and `tui/renderer/interactive-renderer.ts` owns the
   frame loop.
2. `tui/shell/composer.ts` collects the text; `tui/commands/input-intent.ts` classifies it — a slash
   command, a shell escape, a side session, or conversation.
3. `tui/controller/chat-controller.ts` builds the request through `application/` (attachments,
   model effort, permission mode, `application/run-coordinator.ts` for the one-run-at-a-time rule).
4. `runtime/adapter.ts` forwards it to the host's `CliService`; `runtime/adapters/conversation-access.ts`
   is the call the controller actually holds.
5. The host streams events back. `runtime/event-normalizer.ts` and `runtime/stream-events.ts` turn them
   into this package's event shapes; `runtime/adapters/event-access.ts` delivers them.
6. `tui/controller/run/` and `tui/controller/projection/` fold them into the store through
   `tui/state/reducer.ts`; `tui/transcript/store.ts` keeps the conversation record.
7. `tui/shell/` lays out a frame from selectors, `tui/transcript/presentation/` turns cells into lines,
   and `tui/renderer/` diffs it onto the terminal through the engine.
8. A permission or a questionnaire stops at `tui/interaction/` and travels back the same way.

The same message in the headless path skips 1, 7 and 8: `headless/runner.ts` drives the port, and
`tui/automation/` writes the result.

## State ownership

| State | Owner | Lifetime |
| --- | --- | --- |
| View state — panels, selection, scroll, pending prompts | `tui/state/` (one store, one reducer) | The process |
| The conversation as rendered — cells, capacity, delivered assets | `tui/transcript/store.ts` | The session's view lifetime |
| Durable session, turn, agent, model and task state | The harness host | Beyond the process |
| Settings — theme, keybindings, status line | `host/tui-settings.ts` on disk | The user's data directory |
| Credentials | `auth/storage.ts` on disk, through the owner's OAuth core | Until logout |
| Terminal ownership | `tui/launcher.ts` → `tui/renderer/` | The process |

The rule that follows: the CLI renders state it was given and never keeps a second copy of a durable
fact. When a view needs a durable fact, it reads the projection the runtime already produced
(`runtime/projections/context-snapshot.ts`) instead of deriving it again.

## Process lifecycle

1. `index.ts` resolves the package name and the startup build environment, then sets the runtime
   environment from `cli/environment.ts`.
2. It runs the prefix update (`update/prefix-update.ts`) so a self-updated install is on disk before
   the CLI is imported.
3. `cli/main.ts` checks the Node range and the region, builds the commander program
   (`cli/program.ts`) and picks a front end.
4. For the interactive path, `tui/launcher.ts` takes the terminal, `runtime/lifecycle.ts` builds the
   host once, and `tui/app.ts` composes the app.
5. On the way out — a normal exit, `Ctrl-C`, or a handled failure — the app disposes its components,
   the lifecycle closes the host, the launcher restores the terminal, and `index.ts` removes the
   prefix process it started.

A failure that reaches the top becomes a `TuiFailure` and one user-facing message
(`user-facing-failure.ts`). A dead terminal is detected by `tui/platform/observed-terminal.ts` and
treated as a stop cause rather than an exception, because writing the exception to a dead terminal
is what turns a bad exit into a hang.

## Invariants

1. **One terminal owner.** `tui/launcher.ts` acquires, `tui/renderer/` draws, `tui/platform/` queries
   capabilities. Nothing else writes to the terminal, and the exit path always restores it.
2. **One store, one direction.** View state changes through `tui/state/reducer.ts` and nothing else;
   a component that needs a new field adds an action.
3. **One host, one adapter.** Exactly one host and one `CliService` adapter per process.
4. **The render loop is not a request path.** A frame draws the state it has; a harness call is
   started by a controller and its result arrives as an event.
5. **A durable fact has one owner, and it is not the CLI.** The CLI may cache a projection for a frame,
   never for a decision that outlives the process.
6. **The engine fork is not product code.** A product change adapts around `tui/engine/`; a genuine
   engine fix is a recorded local delta, not a silent edit.

## Where to go next

- [`module-map.md`](module-map.md) — the directory you are about to change.
- [`boundaries.md`](boundaries.md) — the import that change may use.
- [`../adr/0001-the-terminal-engine-is-a-retained-pi-fork.md`](../adr/0001-the-terminal-engine-is-a-retained-pi-fork.md)
  — the one structural decision with a date and a reason.
