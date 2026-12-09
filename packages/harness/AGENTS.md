# harness development guide

`packages/harness` is the agent-host kernel: one Turn from accepted input to committed events, with
no product or host inside it. [`docs/architecture/design.md`](docs/architecture/design.md) is what the
kernel is; this file is how to change it. Read the design's other two facets before a structural
change: [`module-map.md`](docs/architecture/module-map.md) (where code lives) and
[`boundaries.md`](docs/architecture/boundaries.md) (which imports and seams are legal). The repository
glossary is [`CONTEXT.md`](../../CONTEXT.md), and the repository map that places this package among the
others is [`docs/repository-map.md`](../../docs/repository-map.md).

## Read before you change

| If you are about to touch | Read first |
| --- | --- |
| The Turn lifecycle, leases, commit order | `docs/architecture/design.md` §Turn, `src/agent-host/local-agent-host.ts`, `src/agent-host/events/` |
| Capability preparation, the turn's capability lease | `src/agent-host/assembly/turn-capability-lifecycle.ts`, `src/agent-host/preparation/` |
| The tool catalog, prompt blocks, plugin hooks | `src/agent-host/assembly/`, `src/agent-host/runner/policy/` |
| Model execution, PTC (`run_code`), tool hooks | `src/agent-host/execution/`, `src/agent-host/runner/` |
| Compaction, automatic or segment | `src/agent-host/compaction/`, `src/compaction/` |
| The engine composition and its kernel | `src/engine/`, `docs/architecture/design.md` §Engine |
| Token counting, context usage | `src/context-usage/` |
| Compute tools (`rg`, bash, full output) | `src/compute/` |
| A host-facing port, registry or binding | `docs/architecture/boundaries.md` §Host seam, `src/agent-host/assembly/host-capability/` |
| Anything a host imports by subpath | `package.json` `exports`, `docs/architecture/boundaries.md` §Published surface |

## Where a change goes

| Change | Directory |
| --- | --- |
| A new stage of one Turn | `src/agent-host/<stage>/`, wired from `local-agent-host.ts` and the kernel |
| A new host capability the kernel consults | `src/agent-host/assembly/` + a port in the host's binding |
| A new provider-specific tool or transport | **not this package** — the host owns it |
| A new compaction policy | `src/agent-host/compaction/` (turn-time) or `src/compaction/` (the published algorithm) |
| A canonical-history rule | `src/engine/history/` and `src/agent-host/history/` together |
| A change to a published subpath | `package.json` `exports`, then `pnpm gen:tsconfig`; treat it as a public interface change |
| A test-only kernel internal | `src/testing/`; production host code must not import it |

## Common changes

**Adding a stage directory.** Add the directory, a row in
[`docs/architecture/module-map.md`](docs/architecture/module-map.md), and the wiring in
`local-agent-host.ts`; `pnpm check:module-map` fails until the map names the directory. If the
directory fans out (one subdirectory per variant), declare an aggregate in
`scripts/lib/module-map-scopes.mjs` next to its reason instead of one row per child.

**Adding an export subpath.** Add it to `package.json` `exports`, run `pnpm gen:tsconfig`, and commit
the generated mapping. `pnpm check:tsconfig` fails on drift.

**Adding a host seam.** Define a port or registry in `assembly/`, keep the default implementation
host-agnostic, and let the host bind it. Do not import a host package to reach a facility: that edge
fails `pnpm check:standalone` and couples the kernel to one product.

**Changing Turn semantics.** The commit pipeline owns the order events become durable; a change that
reorders or re-derives it belongs in `agent-host/events/` and needs a test that fails on the old
order. Leases (`AgentHostTurnLeaseError`, `AgentHostCompactionLeaseError`) are the concurrency
contract; do not weaken them to make one caller pass.

**Adding a model- or provider-specific behaviour.** The kernel may know a protocol; it must not know
an account, a data directory or a product DTO. Those arrive through the host's ports.

## Verification

- Focused: run the owning Vitest file directly, e.g.
  `pnpm exec vitest run --config vitest.oss.config.mjs packages/harness/src/agent-host/execution/executor.test.ts`.
- Package and repository: `pnpm typecheck`; `pnpm check:module-map` after a directory change;
  `pnpm check:standalone` after an import change; `pnpm test:capabilities` for the registered suite.
- Do not describe a unit test as host or product acceptance. A host binding is verified by the host's
  own tests (see `packages/local-runtime-v2/AGENTS.md`).
