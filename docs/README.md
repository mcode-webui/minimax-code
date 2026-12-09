# Documentation

[English README](../README.md) · [简体中文 README](../README_ZH.md)

This is the index of every page under `docs/`. It is grouped by the question a reader
arrives with, because that is the only grouping that held up: a page's subject tells you less than
the fact that you came here to *use* the product, to *change* the code, or to *ship* it.

| Directory | Answers | Read by |
| --- | --- | --- |
| [`product/`](product/) | What the product does, and how to use or extend it | someone using or extending MCode |
| [`contribute/`](contribute/) | How to change this code, run its gates, and take part | someone changing code, or joining the project |
| [`release/`](release/) | How an artifact is published, authorized, synchronized and maintained | a release owner or maintainer |
| [`history/`](history/) | What was true at a date, frozen and dated | anyone reconstructing why |

The root holds entry points rather than subject matter: this index, the repository map, and the page
the map expands into. A subject does not get a directory until it has a second document.

## Start here

| Document | What it is for |
| --- | --- |
| [Repository map](repository-map.md) | The entry point for the repository: where to start, the six altitudes a document can sit at, the three flows that answer a question, and where every document sits. Read it before anything else. |
| [The full picture](repository-map-detail.md) | What the map expands into: every package and its measured size, which way the dependencies run, the vendored source, what must not break, and how the numbers were measured. Read it when you need the system rather than the entry point. |
| [Contributing](../CONTRIBUTING.md) | What is accepted, the documentation language rule, local gates, labels |
| [Glossary](../CONTEXT.md) | The one place a term is defined. Add a term here rather than defining it twice |
| [README](../README.md) · [简体中文](../README_ZH.md) | The product front page, in both maintained languages |

## Product

| Document | Covers |
| --- | --- |
| [Installation packages and source builds](product/installation.md) | Prerequisites, build, project usage, updates and removal |
| [Examples](product/examples.md) | Code fixes, model selection, search and image input, as runnable starting points |
| [Turn a prompt into something that works](product/demo.md) | A 20-second replay, a still image, and the steps to reproduce them |
| [TUI capability coverage](product/tui-capabilities.md) | Per-feature coverage: accounts, tools, plugins, sandboxing, network behavior |
| [Technical report (PDF)](assets/MiniMax_Code_Technical_Report.pdf) · [中文版](assets/MiniMax_Code_Technical_Report_ZH.pdf) | How the harness is engineered for whole-system efficiency across the token, attention and leverage layers; [overview figure](assets/technical-report-overview.png) |
| [Tool search and deferred tools](product/tool-search.md) | How the tool table stays small: the deferred catalog, `tool_search`, and the `mcpToolSearch` settings |
| [Steering and queued messages](product/steering-and-queue.md) | `/steer` and `/queue`: changing the running Turn versus running something after it |
| [Bunny mode](product/bunny.md) | The long-horizon coordinator agent: how to opt in and what changes |
| [ACP and the SDKs](product/acp-and-sdks.md) | The editor protocol, the TypeScript SDK and the Python SDK, with their release identities |
| [Hook messages in the TUI](product/hooks.md) | What a hook can display in the terminal, and when |
| [Telemetry](product/telemetry.md) | Opt-in settings, the fields sent, the destinations, and the retention boundary |
| [Writing a plugin](product/plugins/README.md) | From an empty directory to a package that passes the same validation CI runs |
| [Plugin package format V1](product/plugins/package-format-v1.md) | Repository and package boundary, manifest, path contract, safety limits, digest, archive, validator, publisher |
| [Host Binding extension](product/plugins/host-bindings.md) | The optional V1 extension, and how Browser Use and Computer Use reuse host capability |
| [Plugin detail showcases](product/plugins/showcases.md) | Showcase configuration, media rules, packaging and publishing |
| [Status line configuration](../packages/tui/docs/status-line-config.md) | The default status line and the optional machine-readable mode |
| [Theme configuration](../packages/tui/docs/theme-config.md) | Theme files and how they are resolved (Chinese; see the language rule in `CONTRIBUTING.md`) |

## Contribute

| Document | Covers |
| --- | --- |
| [Source boundaries](contribute/source-boundaries.md) | The source boundaries in prose: what each layer may reach |
| [Maintaining the documentation](contribute/documentation-maintenance.md) | The loop for these pages rather than for the code: when a change needs a page, a new page or the one that owns the fact, which directory holds it, what is registered after it exists, and how it retires. Read it when the change you are making is to a page |
| [WebUI-only GitHub CI](contribute/webui-ci.md) | Which workflows are active, which are archived, and what a green run proves. The authority on CI status |
| [Performance CI](contribute/performance-ci.md) | The benchmark contract and its review rule. The workflow itself is archived |
| [Community groups](contribute/community/groups.md) | The three community layers, what each is for, and how to move between them |
| [Community on-call and issue SLA](contribute/community/oncall.md) | Who watches which channel, what counts as a response, and the weekly replay |

## Release

| Document | Covers |
| --- | --- |
| [Maintainers and contribution workflow](release/maintainers.md) | Responsibility, where reports go, triage, labels, review and merge, release handoff |
| [Source status](release/open-source-status.md) | The version and evidence baseline. The only page that states it |
| [Publication scope](release/publication-authorization.md) | What may be published, and the two machine-read files that decide it |
| [Releasing](release/releasing.md) | Each release channel, which of them still runs, and what is left to do by hand |
| [Source synchronization](release/source-sync.md) | How upstream changes reach this projection, and why history is never merged |

## History

These pages describe a moment, not the current state. Each opens with a date and a sentence saying
what it was and when it stopped applying. They are kept because the evidence and the reasoning cannot
be reconstructed from the code, not because they are still instructions.

| Document | Record |
| --- | --- |
| [Verification records](history/verification.md) | Dated runs and the evidence each produced |
| [Private release audit](history/release-audit.md) | The audit of the 0.3.11 baseline, performed while the repository was private |
| [Reviewed source update for 0.5.5](history/source-sync-0.5.5.md) | One reviewed source update, as it was reviewed |
| [TUI follow-tail design](history/2026-09-23-tui-follow-tail-design.md) | The design record for follow-tail preservation |
| [TUI follow-tail implementation plan](history/2026-09-23-tui-follow-tail-plan.md) | The plan that carried that design into the tree |

## Outside this directory

A document lives next to the code it constrains when the code has its own maintainers. The package is
its primary index, and this section names each package's entry point; a package page is also
cross-linked from the tables above when a reader arrives here already looking for it.

### Package documentation

| Entry point | Covers |
| --- | --- |
| [`AGENTS.md`](../AGENTS.md) | The rules for changing this repository: layout, branches, generated files, gates, boundaries |
| [`packages/webui/docs/README.md`](../packages/webui/docs/README.md) | The largest documentation set here: architecture, client, runtime, verification, ADRs |
| [`packages/webui/AGENTS.md`](../packages/webui/AGENTS.md) | The WebUI layering rules, the gates each kind of change needs, and the fork workflow |
| [`packages/tui/AGENTS.md`](../packages/tui/AGENTS.md) | The CLI and terminal rules, including the retained engine fork |
| [`packages/local-runtime-v2/AGENTS.md`](../packages/local-runtime-v2/AGENTS.md) | The host the products call: service set, client contract, V2 data layout, agent-host binding |
| [`packages/harness/README.md`](../packages/harness/README.md) · [`AGENTS.md`](../packages/harness/AGENTS.md) | The agent-host kernel: one Turn, compaction, the engine, and the host seam it needs |
| [`packages/local-runtime/AGENTS.md`](../packages/local-runtime/AGENTS.md) | The V1 host that V2 wraps |
| `packages/{harness,local-runtime,local-runtime-v2,tui}/docs/architecture/` | `design.md` (what it is), `module-map.md` (where the code lives), `boundaries.md` (which edges are legal) |
| [`packages/code-sdk/README.md`](../packages/code-sdk/README.md) · [`RELEASING.md`](../packages/code-sdk/RELEASING.md) | The published TypeScript SDK and its release checklist |
| [`packages/code-sdk-python/README.md`](../packages/code-sdk-python/README.md) | The published Python SDK; its `pyproject.toml` carries the version and release metadata |
| [`packages/code-acp/README.md`](../packages/code-acp/README.md) | The standalone `mcode acp` launcher packaged as `@minimax-ai/code-acp` |
| `packages/*/docs/adr/` | Decisions with a date and a reason, numbered per package |
| [`packages/webui/docs/verification/coverage-review.md`](../packages/webui/docs/verification/coverage-review.md) | The one generated document in the repository: regenerated with `pnpm coverage:review`, checked by `pnpm test:release-tools`. Never hand-edited |

### Machine-read contracts and reference material

| Path | What it is |
| --- | --- |
| `release/extraction.json` | The source baseline and the `packageRoots` that build, type-check, Vitest aliases and source synchronization read |
| `release/public-source.json` | Every published file. Regenerated with `node scripts/source-inventory.mjs --write`; checked by `pnpm check:source` |
| `release/dependency-licenses.json` | The declared license of every dependency |
| `schemas/plugins/` | The JSON Schemas the plugin format is defined by |
| `test-vectors/plugins/` | The digest and path reference vectors, checked in with their expected output |
| `tools/plugins/validate-plugin.mjs` | The local plugin validator, and the same code `pnpm verify --profile docs` runs |
| `.agents/skills/` | Contributor workflows, listed in [Contributing](../CONTRIBUTING.md#local-validation) |
| `examples/` | Runnable example projects referenced from the product pages |
| [`SECURITY.md`](../SECURITY.md) · [`LICENSE-STATUS.md`](../LICENSE-STATUS.md) · [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) | Vulnerability reporting, the license position, and third-party attribution |

## Conventions that apply to every page here

- Project documentation is written in English. Localized product strings and bundled runtime prompts
  keep the language their behavior requires, and the two known Chinese documents are listed as
  exceptions in [Contributing](../CONTRIBUTING.md#documentation-language) rather than left to be
  discovered.
- A page that describes evidence states its limits. Passing CI is not the same as having exercised a
  live service, and the pages that record live-service work say which parts were not run.
- Nothing here is a second copy of something else. When two pages disagree, the one that owns the
  fact wins and the other points at it; if no page owns it, ownership is what the change has to
  establish first.
