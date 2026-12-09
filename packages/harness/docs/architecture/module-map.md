# Module map

One facet of the architecture design: [`design.md`](design.md) is the whole. This page is only
where code lives: a directory, the role it owns, and the rule a change there has to respect. It is
not a symbol index.

Paths are relative to `packages/harness/src/`. Every source directory is either a row here or a
child of an aggregate declared in `scripts/lib/module-map-scopes.mjs`; `pnpm check:module-map`
proves both directions.

## Facade

| Directory | Role | Rule of use |
| --- | --- | --- |
| `index.ts` | The package facade: the kernel, its contracts, capability assembly, compute helpers and the host seams other packages import. | Import the facade from another package. A deep import exists only where `package.json` publishes the subpath. |

## The Turn

| Directory | Role | Rule of use |
| --- | --- | --- |
| `agent-host/` | `LocalAgentHost` and the Turn lifecycle: admission, leases, the capability lease, the composition of the stages below. | The only place that decides Turn order. A stage is wired here; it does not wire itself. |
| `agent-host/events/` | The commit pipeline and required event delivery: event identity, sequence checks, durable ordering. | The ordering authority. Do not project or re-order elsewhere. |
| `agent-host/history/` | The durable canonical history store the kernel writes through. | Storage shape belongs to the host's history port; this is the durable half. |
| `agent-host/safety/` | Safety hooks consulted before output is released. | A policy that changes what a product displays belongs to the host, not here. |
| `agent-host/tools/` | Turn-scoped tools the kernel itself provides (the user-question tool). | Product tools are the host's. |
| `agent-host/turn-yield/` | Yield limits and the control that keeps a Turn bounded. | Bounds are checked at composition; do not weaken them per caller. |

`agent-host/assembly/`, `agent-host/preparation/`, `agent-host/execution/`, `agent-host/runner/`
and `agent-host/compaction/` each fan out one directory per concern; their rows in
`scripts/lib/module-map-scopes.mjs` name the fan-out and its reason.

## Compaction

| Directory | Role | Rule of use |
| --- | --- | --- |
| `compaction/` | The published `./compaction` entry: plans, the algorithm and the execution types. | The algorithm is applied to history through the kernel's store; it does not write history itself. |

## Kernel composition

| Directory | Role | Rule of use |
| --- | --- | --- |
| `engine/` | `createHarness`, the kernel instance state, in-flight calls, run scopes and the reference hosts. | Composition happens once per root. A run builds from it; it does not create a second kernel. |
| `contracts/` | Session contract types shared by the kernel and its hosts. | Add a protocol fact here, not in a stage. |
| `context-usage/` | Token counting and the provider tokenizer adapters. | Reports an estimate; it does not trim or decide compaction. |
| `compute/` | The kernel's tool substrate: paths, `rg`, managed bash, full-output capture, invocation cache. | Process spawning stays here; callers receive a handle. |
| `testing/` | Kernel internals exposed only to host-side tests. | Production host code must not import `@mavis/harness/testing`. |
