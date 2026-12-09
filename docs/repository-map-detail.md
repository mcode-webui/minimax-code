# Repository map: the full picture

This is the part of the map you read once: what each package is and how large it is, which way the
dependencies run, the vendored source, the rules that must not break, and how the claims on these
pages are kept true. The entry point — where to start, the six altitudes, the three flows, and where
every document sits — is [the repository map](repository-map.md).

## What this repository is

This section exists because four pages used to answer that question four different ways, and none of
them could settle it for a reader who did not already know.

This is **`mcode-webui/minimax-code`**, the WebUI fork of MiniMax Code. It carries the browser client
and the loopback service it talks to (`packages/webui`), and it retains the TUI, headless CLI, ACP
implementation and the shared runtime those products call. The upstream repository is
`MiniMax-AI/minimax-code` — a different repository, the right place for upstream CLI and desktop
product issues, and not where a defect in this fork is reported.
[Maintainers](release/maintainers.md#issue-triage) is the page that decides where a report goes.

It is also the reviewed public projection of an internal monorepo, and that is the part a newcomer
gets wrong: what is here is a reviewed subset, not a mirror, and upstream changes arrive through the
three-way merge in [Source synchronization](release/source-sync.md) rather than through merging
internal history. Two machine-read files define the subset — `release/extraction.json` declares the
`packageRoots` that the build, the type-check paths, the Vitest aliases and source synchronization
read, and `release/public-source.json` lists every published file. A directory inside a declared root
is not automatically public, and a package outside `packageRoots` sits in the tree without being
built. [Publication scope](release/publication-authorization.md) owns that boundary and states its
rules once; this section does not repeat them.

That arrangement has one practical consequence for any change here: **prefer changing content over
changing layout.** A moved file costs a conflict or an unreviewed file at the next synchronization.

## The packages

Size is source files / lines of TypeScript and JavaScript (the Python SDK is measured in `.py` files),
excluding `node_modules`, `dist*` and bundled `assets/`; the measurement command is at the end of this page.

| Package | Directory | What it is | Size |
| --- | --- | --- | --- |
| `@minimax/code` | [`packages/tui`](../packages/tui) | The `mcode` executable: interactive terminal client, `exec`, and the ACP server, over the harness it builds in process. | 581 / 205,515 |
| `@mavis/webui` | [`packages/webui`](../packages/webui) | The browser client and the loopback service it talks to. | 1,122 / 304,489 |
| `@mavis/local-runtime-v2` | [`packages/local-runtime-v2`](../packages/local-runtime-v2) | The host the products call: the service set, the client contract, the V2 data layout, the agent-host binding and the compatibility layer over V1. | 1,551 / 380,727 |
| `@mavis/harness` | [`packages/harness`](../packages/harness) | The agent-host kernel the V2 host binds: one Turn from preparation through execution and commit, compaction, the engine, context usage and the kernel's compute tools. | 379 / 107,502 |
| `@mavis/local-runtime` | [`packages/local-runtime`](../packages/local-runtime) | The V1 host V2 wraps: sessions and their stores, turns, tools, permissions, skills, channels, schedules, storage. | 659 / 167,137 |
| `@mavis/agent-core` | [`packages/agent-core`](../packages/agent-core) | Agent runtime contracts and the `PiTurnRunner` assembly layer. | 77 / 31,220 |
| `@mavis/agent-runtime` | [`packages/agent-runtime`](../packages/agent-runtime) | The per-turn extension SPI, its registry, and the `assembleTurn` assembler on top of `agent-core`. | 11 / 1,533 |
| `@mavis/agent-extension` | [`packages/agent-extension`](../packages/agent-extension) | The built-in adapters that connect the agent modules to that SPI. | 21 / 6,742 |
| `@mavis/agent-tools` | [`packages/agent-tools`](../packages/agent-tools) | The platform-owned runtime tool definitions and their helpers. | 214 / 53,302 |
| `@mavis/agent-modules/*` | [`packages/agent-modules`](../packages/agent-modules) | Twelve independent capabilities, each depending on `agent-core` primitives at most: `background-task`, `context-manager`, `conversation-contract`, `cron`, `goal`, `mcp`, `permission`, `plugin-hooks`, `runaway-guard`, `session-report`, `skills`, `system-reminder`. | 190 / 53,736 |
| `@mavis/browser-core` | [`packages/browser-core`](../packages/browser-core) | The provider-neutral browser transport shared by the desktop app, the WebUI and the extension bridge. | 64 / 29,615 |
| `@mavis/browser-extension` | [`packages/browser-extension`](../packages/browser-extension) | The Edge/Chrome extension that bridges a person's own browser to the local WebUI. | 26 / 8,928 |
| `@mavis/config` | [`packages/config`](../packages/config) | Region, build environment and data-directory resolution. | 85 / 15,094 |
| `@mavis/protocol` | [`packages/protocol`](../packages/protocol) | The CLI data structures and the agent configuration and event types. | 3 / 2,344 |
| `@mavis/shared` | [`packages/shared`](../packages/shared) | Shared primitives: logging, metrics, global events, data-directory helpers. | 134 / 23,547 |
| `@mavis/oauth-core` | [`packages/oauth-core`](../packages/oauth-core) | OAuth state, the credential store and cross-process coordination. | 23 / 3,852 |
| `@mavis/oauth-lease-protocol` | [`packages/oauth-lease-protocol`](../packages/oauth-lease-protocol) | The credential-minimal access-token lease protocol. | 6 / 900 |
| `@mavis/mcode-tools-host` | [`packages/mcode-tools-host`](../packages/mcode-tools-host) | The lease broker that gives a tool subprocess a short-lived token. | 16 / 2,858 |
| `@minimax-ai/code-sdk` | [`packages/code-sdk`](../packages/code-sdk) | The published TypeScript SDK for driving the CLI from Node; it is a workspace member and has its own release checklist. | 24 / 4,207 |
| `minimax-code-sdk` (Python) | [`packages/code-sdk-python`](../packages/code-sdk-python) | The published Python SDK; first-party, but outside the pnpm workspace and `release/extraction.json` `packageRoots`, so it is not built or type-checked here. | 19 `.py` / 2,632 |
| `@minimax-ai/code-acp` | [`packages/code-acp`](../packages/code-acp) | A standalone launcher that runs `mcode acp`. It is **not** a workspace package: it is absent from `pnpm-workspace.yaml` and from `release/extraction.json`, so it is not built, type-checked or bundled here. | 1 / 1,222 |

## Which way the dependencies run

A workspace package is a **peer, not a layer**. Several of them are leaves that know nothing about the
others, and the products are peers of each other too. What is a layer is the direction of a given edge:

```
      @minimax/code    @mavis/webui            (the two in-repository products)
             │               │
             └───────┬───────┘
                     ▼
        @mavis/local-runtime-v2                (the host the products call)
             │                       │
             ▼                       ▼
 @mavis/local-runtime      @mavis/harness      (the V1 host / the agent-host kernel)
             │                       │
             └──────────┬────────────┘
                        ▼
   @mavis/shared  @mavis/protocol  @mavis/config  @mavis/browser-core  @mavis/oauth-*  …  (leaves)
```

The kernel is a sibling of the V1 host, not a layer under it: `@mavis/local-runtime-v2` depends on
both, the kernel depends on neither host, and the products reach the kernel only through V2.

Read the arrows as *depends on the package below it*, and hold three rules:

1. **V2 wraps V1 and binds the kernel; neither below it knows V2.** `@mavis/local-runtime-v2`
   depends on `@mavis/local-runtime` and `@mavis/harness`, and re-exports part of the V1 surface;
   V1 and the kernel never import V2 or each other. A facility both hosts need belongs in a
   workspace package below both of them.
2. **A product depends on the V2 host, not on the kernel or V1.** `@minimax/code` and `@mavis/webui`
   each depend on `@mavis/local-runtime-v2`; neither declares `@mavis/local-runtime` or
   `@mavis/harness`. The "harness host" is `local-runtime-v2`; the "harness kernel" is the package
   `@mavis/harness`.
3. **The products do not depend on each other.** Shared behaviour goes down into a workspace package,
   never sideways between `packages/tui` and `packages/webui`.

The agent platform sits beside the hosts rather than under the products: `agent-core` holds the
contracts, `agent-runtime` the per-turn SPI, `agent-extension` the built-in adapters, and
`agent-tools` the tools. The kernel consumes that platform (`@mavis/harness` depends on
`agent-core`, `agent-runtime`, `agent-extension`, `agent-tools` and seven of the agent modules) and
a host binds the result. The twelve `agent-modules/*` packages are deliberately narrow — most depend
on nothing, the rest on `agent-core` primitives — so a capability can be adopted without adopting a host.

## Vendored source

| Directory | Package | What it is |
| --- | --- | --- |
| `third_party/pi-mono` | `@earendil-works/pi-agent-core`, `pi-ai`, `pi-coding-agent`, `pi-tui` | The agent, model-protocol and terminal infrastructure the harness and the CLI are built on. |
| `third_party/sandbox-runtime` | `@minimax/mcode-sandbox-runtime` | The vendored sandbox runtime, its native helpers and their source. |

`third_party/` is vendored upstream with its own licenses. Their test suites are not part of this
distribution's verification, and their layout is not ours to shape: a change there is a change to a
vendored dependency, which does not belong in a product change.

One further vendored copy is not a package at all: `packages/tui/src/tui/engine/` is a retained fork of
Pi's terminal layer with a per-file baseline digest. See
[`../packages/tui/docs/adr/0001-the-terminal-engine-is-a-retained-pi-fork.md`](../packages/tui/docs/adr/0001-the-terminal-engine-is-a-retained-pi-fork.md).

## Notes on the layering

The six altitudes are set out, with when to read each one, in [the map](repository-map.md). Two
consequences follow from them, and they are the reason the six levels exist:

- A structure document that starts explaining *why* a boundary exists has moved up into the decision
  level, where the next reader will look for it. Link the record instead of retelling it.
- A decision record that restates the module map goes stale the first time a directory moves. The map is
  held to the tree by `pnpm check:module-map`; the record is not, and should not be.

**Two gaps, stated rather than filled.** The principles level has no file of its own, and the behaviour
level has no single owner: the CLI has [TUI capability coverage](product/tui-capabilities.md), while the browser
client is described across its `client/` documents, its ADRs and its verification records. Neither gap
gets a placeholder. An empty `PRINCIPLES.md`, or a `specs/` directory with nothing in it, reads as
coverage to someone scanning a tree and as nothing at all to the next author, who still has to decide
what belongs there. Naming the gap costs one paragraph; filling it wrongly costs the next reader a
search that ends in an empty file.

## What must not break

- **Retired paths stay retired.** `scripts/lib/retired-sources.mjs` lists them; `pnpm check:source`
  fails on one that comes back, and `pnpm check:standalone` fails on one that gets bundled.
- **The published surface of a package is its `exports`.** A subpath published is a promise; a change
  to it is a change every consumer sees.
- **The data layout on disk outlives the process.** `@mavis/local-runtime` owns it and
  `@mavis/local-runtime-v2` runs the migration forward; a path change is a migration, never a rename.
- **The source inventory is generated.** `release/public-source.json` is written by
  `node scripts/source-inventory.mjs --write`, and recording a file does not make it publishable.
- **A module map matches the tree.** `pnpm check:module-map` proves it in both directions, for every
  map declared in `scripts/lib/module-map-scopes.mjs`.

## How this map stays true

| Claim | Kept true by |
| --- | --- |
| A package map's paths exist, and every source directory is named | `pnpm check:module-map` |
| A relative link in a document resolves, and its `#fragment` names a heading there | `pnpm check:doc-links` |
| The published file list matches the tree | `node scripts/source-inventory.mjs --write`, then `pnpm check:source` |
| The dependency direction above | `pnpm check:standalone` and `pnpm typecheck` — an import of an undeclared package fails |
| The prose on these two pages | Review. A package map has a trigger: `pnpm check:module-map` fails when it stops matching the tree. These pages and `docs/contribute/source-boundaries.md` have none, so a structural change that only adds a directory can leave them behind. |

## How the numbers were measured

From the repository root, per package:

```bash
find packages/<package> \( -path '*/node_modules' -o -path '*/dist' -o -name 'assets' -o -name 'dist-webui*' \) -prune -o \
  -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.mjs' -o -name '*.js' \) -print > /tmp/size-files.txt
wc -l < /tmp/size-files.txt                  # source files
xargs cat < /tmp/size-files.txt | wc -l      # lines
```

Re-measure rather than trusting the table after a structural change: these were taken on this tree,
and the `packages/tui` row already includes `packages/tui/scripts/verify-tui-engine-baseline.mjs`,
which is the only file here that no pinned source revision contains. The file count excludes tests'
fixtures only where they sit under `node_modules`; the line count includes comments and blank lines.
Treat both as an order of magnitude for scale, not as a budget.
