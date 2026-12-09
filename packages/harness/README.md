# `@mavis/harness`

The agent-host kernel: everything that runs one Turn, independent of any product or host.

`LocalAgentHost` owns a Turn from the accepted input to the committed events: capability
preparation, assembly of the request (tool catalog, prompt blocks, plugin hooks), execution
against a model, the turn-commit pipeline, durable canonical history, automatic and segment
compaction, turn-yield limits, and the compute tools (`rg`, managed bash, path resolution) that
the kernel exposes to itself.

A **host** supplies what the kernel must not own: session and message storage, model resolution,
permissions, the data directory, plugin and MCP connections, and the product's DTOs. In this
repository that host is [`packages/local-runtime-v2`](../local-runtime-v2); the TUI, `exec`, ACP
and the WebUI all reach the kernel through it. The host-neutral seam is a set of ports and
registries, not an import of the host.

## Published subpaths

| Subpath | For |
| --- | --- |
| `.` (`src/index.ts`) | Hosts: the kernel, its contracts, capability assembly and compute helpers |
| `./compaction` | The compaction algorithm and execution types a host exposes outside the turn |
| `./testing` | Host-side test fixtures only. Production host code imports `@mavis/harness` |

## Where to go next

- [`AGENTS.md`](AGENTS.md): how to change this package, and what to read before a structural change.
- [`docs/architecture/design.md`](docs/architecture/design.md): what the kernel is and how a Turn runs.
- [`docs/architecture/module-map.md`](docs/architecture/module-map.md): where code lives.
- [`docs/architecture/boundaries.md`](docs/architecture/boundaries.md): which imports and seams are legal.

## Verification

```bash
pnpm typecheck
pnpm exec vitest run --config vitest.oss.config.mjs packages/harness/src/agent-host/assembly/turn-capability-lifecycle.test.ts
pnpm check:module-map
pnpm check:standalone
```

The package's Vitest files are registered in [`test/vitest-suites.json`](../../test/vitest-suites.json)
and run through `pnpm test:capabilities`; a direct run selects one file while iterating. There is no
package-local `build` script: the workspace build covers the package.
