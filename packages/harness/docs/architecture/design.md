# Harness design

One Turn, from an accepted input to committed events, with no product or host inside it.

`packages/harness` exists because the Turn machinery is shared by every product — the TUI, `exec`,
ACP and the WebUI — while the stores, models, permissions and data directory are not. The merge
that extracted this package moved the `agent-host` kernel here; `packages/local-runtime-v2` keeps
the host binding: it prepares the local turn, binds the ports, and decides what a session may do.

Read the other two facets beside this one: [`module-map.md`](module-map.md) (where code lives) and
[`boundaries.md`](boundaries.md) (which imports and seams are legal).

## The Turn

`LocalAgentHost` (`src/agent-host/local-agent-host.ts`) is the entry point. A Turn is admitted under a
lease; a host may run one Turn and one compaction at a time per session. The stages below are
directories under `src/agent-host/`, and each owns its own contracts:

| Stage | Owns |
| --- | --- |
| `preparation/` | Reading the input: config, prompts, inline media, system-prompt assembly |
| `assembly/` | What the model will be offered: capability preparation and the turn capability lifecycle, the tool catalog, payload transforms, plugin hooks, PTC catalog, host-capability registry |
| `execution/` | Driving the model: the executor, model hooks, PTC (`run_code`) execution and its session store, the turn-state layer, plugin-hook tool lifecycle, prompt rendering |
| `runner/` | Per-turn policy around execution: policy gates (tool-call gate, Mini App, output), gateway, reminder, prompt suggestion, observability |
| `events/` | Turning runtime events into durable ones: the commit pipeline, required event delivery, identity and sequence checks |
| `history/` | Durable canonical history and its background projection |
| `safety/` | The safety hooks a Turn consults before it releases output |
| `tools/` | Turn-scoped tools the kernel itself provides (user question) |
| `turn-yield/` | The yield limits and control that keep a Turn bounded |

A stage adds state to its own contracts; it does not reach into a neighbouring stage's files. The
commit pipeline is the ordering authority: an event becomes durable once, in the order the pipeline
records it, and a conflict fails the Turn with the typed lease or identity error rather than
silently re-ordering. Capability preparation is the other authority: a Turn's capability lease is
taken once and released once, whether the Turn settles, aborts or yields.

## Compaction

Two related halves:

- `src/agent-host/compaction/` is the turn-time path: the automatic context-compaction hook, segment
  compaction turns, and the diagnostics and model calls the Turn makes while compacting.
- `src/compaction/` is the published algorithm and execution entry (`./compaction`): how a summary is
  produced and how a compaction plan is applied to history.

Compaction is committed, not best-effort: a compaction that cannot be associated with its Turn or
that loses the history race fails with `AgentCompaction*Error` instead of leaving a half-applied
summary.

## Engine

`src/engine/` composes the kernel once per root: `createHarness` builds instance state, the in-flight
call registry, the run/compaction scopes and the history planners, and checks the yield limits at
composition time. A run or compaction builds its kernel from the dependencies and its own scope; the
reference hosts under `engine/reference/hosts` show the contract a host satisfies.

## Context usage and compute

- `src/context-usage/` counts tokens for the request the kernel is about to make, with adapters for
  the providers whose tokenizers differ. It reports; it does not trim.
- `src/compute/` is the kernel's own tool substrate: path resolution, `rg`, managed bash, full-output
  capture and the invocation filesystem cache. Product tools stay in the host.

## The host seam

The kernel asks the host for everything it must not own, through ports and registries rather than
imports:

- a session/message history port (durable canonical history, reads and writes),
- a capability provider for the Turn (skills, MCP tools, plugin agents, rules),
- a host-capability registry (`src/agent-host/assembly/host-capability/`) for facilities such as
  browser use or Design,
- model execution through `@mavis/agent-runtime`'s per-turn SPI, not a provider client,
- the permission decision, which the host's gate computes before the kernel runs a tool.

A host binding is not a second implementation: if a behaviour can be expressed as a port, the host
binds it; it does not copy the kernel's ordering or re-implement a stage.
