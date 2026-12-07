# Repository map

Where the code is, what each part is for, and which way the dependencies run. One page for the whole
repository. [`../AGENTS.md`](../AGENTS.md) links here, [the documentation index](README.md) is the
other entry point for a reader who knows the question but not the page, and every package that has its
own guide links back to this page from that guide.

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

## Where to start

| You want to | Read |
| --- | --- |
| Understand the system in one page | this file, then [Source boundaries](contribute/source-boundaries.md) for the source boundaries in prose |
| Know which document owns a question | *How the documents are layered* and *Three flows through the same repository*, below |
| Change the CLI or the terminal UI | [`../packages/tui/AGENTS.md`](../packages/tui/AGENTS.md) |
| Change the browser client | [`../packages/webui/AGENTS.md`](../packages/webui/AGENTS.md) |
| Change the harness the products call | [`../packages/local-runtime-v2/AGENTS.md`](../packages/local-runtime-v2/AGENTS.md) |
| Change host facilities below the harness | [`../packages/local-runtime/AGENTS.md`](../packages/local-runtime/AGENTS.md) |
| Check what a term means before inventing one | [`../CONTEXT.md`](../CONTEXT.md) — the repository glossary |
| Know what may be published, and how source sync works | [Source synchronization](release/source-sync.md), [`../CONTRIBUTING.md`](../CONTRIBUTING.md) |

## The packages

Size is source files / lines of TypeScript and JavaScript, excluding `node_modules`, `dist*` and bundled
`assets/`; the measurement command is at the end of this page.

| Package | Directory | What it is | Size |
| --- | --- | --- | --- |
| `@minimax/code` | [`packages/tui`](../packages/tui) | The `mcode` executable: interactive terminal client, `exec`, and the ACP server, over the harness it builds in process. | 527 / 177,894 |
| `@mavis/webui` | [`packages/webui`](../packages/webui) | The browser client and the loopback service it talks to. | 1,122 / 304,319 |
| `@mavis/local-runtime-v2` | [`packages/local-runtime-v2`](../packages/local-runtime-v2) | The harness host the products call: the service set, the client contract, the V2 data layout, and the compatibility layer over V1. | 1,039 / 276,132 |
| `@mavis/local-runtime` | [`packages/local-runtime`](../packages/local-runtime) | The V1 host V2 wraps: sessions and their stores, turns, tools, permissions, skills, channels, schedules, storage. | 648 / 161,580 |
| `@mavis/agent-core` | [`packages/agent-core`](../packages/agent-core) | Agent runtime contracts and the `PiTurnRunner` assembly layer. | 51 / 14,320 |
| `@mavis/agent-runtime` | [`packages/agent-runtime`](../packages/agent-runtime) | The per-turn extension SPI, its registry, and the `assembleTurn` assembler on top of `agent-core`. | 9 / 1,417 |
| `@mavis/agent-extension` | [`packages/agent-extension`](../packages/agent-extension) | The built-in adapters that connect the agent modules to that SPI. | 18 / 5,665 |
| `@mavis/agent-tools` | [`packages/agent-tools`](../packages/agent-tools) | The platform-owned runtime tool definitions and their helpers. | 108 / 23,967 |
| `@mavis/agent-modules/*` | [`packages/agent-modules`](../packages/agent-modules) | Twelve independent capabilities, each depending on `agent-core` primitives at most: `background-task`, `context-manager`, `conversation-contract`, `cron`, `goal`, `mcp`, `permission`, `plugin-hooks`, `runaway-guard`, `session-report`, `skills`, `system-reminder`. | 152 / 43,907 |
| `@mavis/browser-core` | [`packages/browser-core`](../packages/browser-core) | The provider-neutral browser transport shared by the desktop app, the WebUI and the extension bridge. | 31 / 12,682 |
| `@mavis/browser-extension` | [`packages/browser-extension`](../packages/browser-extension) | The Edge/Chrome extension that bridges a person's own browser to the local WebUI. | 22 / 5,594 |
| `@mavis/config` | [`packages/config`](../packages/config) | Region, build environment and data-directory resolution. | 41 / 8,267 |
| `@mavis/protocol` | [`packages/protocol`](../packages/protocol) | The CLI data structures and the agent configuration and event types. | 3 / 2,191 |
| `@mavis/shared` | [`packages/shared`](../packages/shared) | Shared primitives: logging, metrics, global events, data-directory helpers. | 83 / 15,007 |
| `@mavis/oauth-core` | [`packages/oauth-core`](../packages/oauth-core) | OAuth state, the credential store and cross-process coordination. | 16 / 2,118 |
| `@mavis/oauth-lease-protocol` | [`packages/oauth-lease-protocol`](../packages/oauth-lease-protocol) | The credential-minimal access-token lease protocol. | 6 / 896 |
| `@mavis/mcode-tools-host` | [`packages/mcode-tools-host`](../packages/mcode-tools-host) | The lease broker that gives a tool subprocess a short-lived token. | 9 / 1,182 |
| `@minimax-ai/code-acp` | [`packages/code-acp`](../packages/code-acp) | A standalone launcher that runs `mcode acp`. It is **not** a workspace package: it is absent from `pnpm-workspace.yaml` and from `release/extraction.json`, so it is not built, type-checked or bundled here. | 1 / 47 |

## Which way the dependencies run

A workspace package is a **peer, not a layer**. Several of them are leaves that know nothing about the
others, and the products are peers of each other too. What is a layer is the direction of a given edge:

```
@mavis/shared  @mavis/protocol  @mavis/config  @mavis/browser-core  @mavis/oauth-*  …   (leaves)
        ▲                ▲             ▲
        └────────────┬───┴─────────────┘
                     │
        @mavis/local-runtime            (the V1 host)
                     ▲
                     │
        @mavis/local-runtime-v2         (the harness the products call)
                ▲         ▲
                │         │
      @minimax/code    @mavis/webui     (the two in-repository products)
```

Read the arrows as *depends on the package below it*, and hold three rules:

1. **V2 wraps V1, and V1 does not know V2.** `@mavis/local-runtime-v2` depends on
   `@mavis/local-runtime` and re-exports part of its surface; V1 never imports V2. A facility both need
   belongs in a workspace package below both of them.
2. **A product depends on the harness, not on the harness's host.** `@minimax/code` and `@mavis/webui`
   each depend on `@mavis/local-runtime-v2`; neither declares `@mavis/local-runtime`.
3. **The products do not depend on each other.** Shared behaviour goes down into a workspace package,
   never sideways between `packages/tui` and `packages/webui`.

The agent platform sits beside the host rather than under the products: `agent-core` holds the
contracts, `agent-runtime` the per-turn SPI, `agent-extension` the built-in adapters, and
`agent-tools` the tools. The twelve `agent-modules/*` packages are deliberately narrow — most depend on
nothing, the rest on `agent-core` primitives — so a capability can be adopted without adopting a host.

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

## Where the documentation is

| Document | Covers |
| --- | --- |
| [`../AGENTS.md`](../AGENTS.md) | The rules for changing this repository: layout, branches, generated files, gates, boundaries |
| [`../CONTEXT.md`](../CONTEXT.md) | The repository glossary — the one place a term is defined |
| [`README.md`](README.md) | The documentation index for users and contributors |
| [Source boundaries](contribute/source-boundaries.md) | The source boundaries in prose: what each layer may reach |
| [Source synchronization](release/source-sync.md) | How upstream changes reach this projection |
| `packages/*/AGENTS.md` | The rules for changing that package |
| `packages/{local-runtime,local-runtime-v2,tui}/docs/architecture/` | `design.md` (what it is), `module-map.md` (where code lives), `boundaries.md` (which edges are legal) |
| `packages/webui/docs/` | The largest documentation set in the repository: architecture, client, runtime, ADRs |
| `packages/*/docs/adr/` | Decisions with a date and a reason, per package |

A package without an `AGENTS.md` is documented by its `README`, its source and this page. It does not
have a module map, and `pnpm check:module-map` does not claim one.

## How the documents are layered

A document sits at one altitude, and a higher altitude constrains every altitude below it. The rule
that keeps six levels from becoming six copies of the same paragraph: **a document points at the level
above it and does not restate it**, and a higher level does not explain the level below. The test for a
new document is therefore not *is this useful* — it usually is — but *which level now has two owners*.

**What counts as a restatement.** A sentence that names a rule another page owns is not a restatement
when it points at that page: a warning has to be readable where it applies. A second full statement of
the rule, or a restatement with no link, is what this refuses. Content decides it, so review decides
it — no script tells a reminder from a copy.

| Altitude | Answers | Where it lives here |
| --- | --- | --- |
| Principles | What this repository refuses to do, whatever the pressure | No standalone file. The refusals sit in [`../AGENTS.md`](../AGENTS.md) under *Boundaries*. Each one either names the script or gate that enforces it, or says *Review* where no gate can — the same answer the enforcement table on this page gives for its own prose. A `PRINCIPLES.md` here would be a second copy of that list with no enforcer of its own. |
| Decisions | Why a thing is the way it is: the date the record was written, the alternative that lost, and the date a superseded part stopped applying | `packages/*/docs/adr/`, numbered per package. `packages/webui/docs/adr/` is the long series; the other three were written alongside the package maps in this pass. |
| Behaviour | What the product does, seen from outside | [TUI capability coverage](product/tui-capabilities.md) and [Telemetry](product/telemetry.md) for the CLI; `packages/webui/docs/client/` and [`../packages/webui/docs/verification/coverage-review.md`](../packages/webui/docs/verification/coverage-review.md) for the browser client. Partial — see the gap below. |
| Structure | Where the code is, and which edges between parts are legal | This page; [Source boundaries](contribute/source-boundaries.md); `packages/{local-runtime,local-runtime-v2,tui}/docs/architecture/` (`design.md`, `module-map.md`, `boundaries.md`); `packages/webui/docs/architecture/` |
| Convention | How a change here is made | [`../AGENTS.md`](../AGENTS.md), `packages/*/AGENTS.md`, `.agents/skills/` |
| Code | Everything else | — |

Two consequences are worth stating, because they are the reason the list exists:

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

## Three flows through the same repository

Every question about this repository belongs to one of three flows, and each flow has a written entry
point rather than a person to ask:

| Flow | The question it answers | Entry point |
| --- | --- | --- |
| Behaviour | What does the product do, for whom, and where does it stop? | [TUI capability coverage](product/tui-capabilities.md); `packages/webui/docs/README.md` and `packages/webui/docs/verification/` |
| Decision | Why is it this way, and what was rejected? | `packages/<package>/docs/adr/` |
| Structure | Where is the code, and what may it reach? | This page, then that package under `docs/architecture/` |

Not every question lands cleanly in one flow — "why is the terminal engine a fork" is both a decision
and a structural statement — and that is fine. The flows are useful because a reader who has only a
question knows which document to open first, instead of grepping the repository for a directory name.

| You are asking | Ask it of |
| --- | --- |
| Why does V2 wrap V1 instead of replacing it? | [`../packages/local-runtime-v2/docs/adr/0001-v2-wraps-the-v1-host-and-owns-the-v2-data-layout.md`](../packages/local-runtime-v2/docs/adr/0001-v2-wraps-the-v1-host-and-owns-the-v2-data-layout.md) |
| Why is the terminal engine a retained fork rather than the upstream package? | [`../packages/tui/docs/adr/0001-the-terminal-engine-is-a-retained-pi-fork.md`](../packages/tui/docs/adr/0001-the-terminal-engine-is-a-retained-pi-fork.md) |
| Where does session state live, and what survives a crash? | [`../packages/local-runtime/docs/adr/0001-session-state-is-a-ledger-plus-a-sqlite-projection.md`](../packages/local-runtime/docs/adr/0001-session-state-is-a-ledger-plus-a-sqlite-projection.md) |
| I am adding a capability: which package owns it, and what may it import? | *Which way the dependencies run* above, then `boundaries.md` in the owning package |
| Will this break an ACP client, a CLI flag or an export subpath? | [`../packages/tui/docs/architecture/boundaries.md`](../packages/tui/docs/architecture/boundaries.md), then that package under `docs/architecture/` |
| Why is this panel laid out and animated this way? | `packages/webui/docs/adr/`, then `packages/webui/docs/client/` |
| What does this command do when the account is signed out? | [TUI capability coverage](product/tui-capabilities.md) |
| Was this path ever exercised against a real service? | [Verification records](history/verification.md) for the historical record, `packages/webui/docs/verification/` for the current gates |

The behaviour flow is the only one whose entry point is a set of documents rather than a single one.
*How the documents are layered* above says where that gap is, and why it was not papered over.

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
| A relative link in a document resolves | `pnpm check:doc-links` |
| The published file list matches the tree | `node scripts/source-inventory.mjs --write`, then `pnpm check:source` |
| The dependency direction above | `pnpm check:standalone` and `pnpm typecheck` — an import of an undeclared package fails |
| The prose on this page | Review. A package map has a trigger: `pnpm check:module-map` fails when it stops matching the tree. This page and `docs/contribute/source-boundaries.md` have none, so a structural change that only adds a directory can leave them behind. |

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
