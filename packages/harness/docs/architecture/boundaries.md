# Boundaries

Which imports and seams are legal for `packages/harness`, and what the package promises to a host.

## What it may import

The package declares these workspace dependencies in `package.json`, and no product:

- `@mavis/agent-core`, `@mavis/agent-runtime`, `@mavis/agent-extension`, `@mavis/agent-tools` — the
  agent platform the kernel sits on;
- `@mavis/{context-manager,conversation-contract,plugin-hooks,system-reminder}` — the narrow
  capabilities the Turn consults;
- `@mavis/{config,protocol,shared}` — cross-cutting primitives;
- `@earendil-works/pi-*` — the vendored agent and model infrastructure;
- `@sinclair/typebox`, `quickjs-emscripten` — schema and the PTC sandbox.

It must **not** import `@mavis/local-runtime`, `@mavis/local-runtime-v2`, `@mavis/webui` or the TUI
package. The host depends on the kernel; an import back is a cycle that `pnpm check:standalone` and
`pnpm typecheck` reject. A facility the kernel needs from a host arrives as a port, not as an import.

The kernel does not open a data directory, a database or an account. Durable storage, model
resolution, permissions and credentials are host ports; `src/engine/reference/hosts` shows the shape
a host satisfies.

## The host seam

| Seam | Where | Direction |
| --- | --- | --- |
| Capability provider (skills, MCP tools, plugin agents) | `agent-host/assembly/turn-capability-lifecycle.ts` | The host supplies a provider; the kernel takes one lease per Turn |
| Host-capability registry (browser use, Design, …) | `agent-host/assembly/host-capability/` | The host registers adapters; the kernel resolves a target |
| History store | `agent-host/history/`, `engine/history/` | The host supplies durability; the kernel decides order |
| Model execution | `@mavis/agent-runtime` per-turn SPI | The host resolves a model and an account; the kernel drives the turn |
| Permission | the host gate, before a tool runs | The kernel asks; it does not decide a product's permission policy |
| Compute tools | `src/compute/` | The kernel provides them; a host may add its own tools beside them |

A host binding (for example `packages/local-runtime-v2/src/service/turn-system/agent-host/`) may
adapt these ports. It must not copy a stage's ordering: if the host needs different behaviour, the
seam changes here first.

## Published surface

`package.json` publishes three subpaths:

| Subpath | Promise |
| --- | --- |
| `.` | The kernel and the seams above; the only entry production host code imports |
| `./compaction` | The compaction algorithm and its execution types |
| `./testing` | Host-side tests only. Not a production entry; importing it from a host's runtime code is a defect |

Changing an export is a public-interface change: run `pnpm gen:tsconfig` and commit the generated
mapping. `pnpm check:tsconfig` fails on drift.

## What must not break

- **Turn ordering.** The commit pipeline and the capability lease are the concurrency contract; a
  change that re-orders durable events or weakens a lease needs a test that fails on the old order.
- **Host-neutrality.** No product DTO, account, data directory or filesystem root enters the kernel.
- **The published subpaths.** A host imports `.`; adding a wide internal surface is not a reason to
  publish it.
- **The compaction commit.** A compaction that cannot be associated with its Turn fails closed.
