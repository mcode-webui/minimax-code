# Agent guide

This repository is the reviewed public projection of an internal monorepo, not an ordinary workspace. Every published file is listed in `release/public-source.json`. Two sources feed it: the internal monorepo, through the reviewed three-way process in `docs/release/source-sync.md`, and the public upstream (`MiniMax-AI/minimax-code`), which this fork merges directly (see the same page). Moving or renaming files therefore has a cost that a normal repository does not have: it shows up as a conflict or an unreviewed new file at the next synchronization. Prefer changing content over changing layout.

Documents load in layers, smallest first. Read the row you need and follow it; nothing here asks you to
read `docs/` before a change. Two entries cut across the six: [`docs/README.md`](docs/README.md) when you
know the question and not the page, and [`CONTEXT.md`](CONTEXT.md) before you name a concept that may
already have a definition.

For any development change, open [`.agents/skills/webui-development/SKILL.md`](.agents/skills/webui-development/SKILL.md)
first: it routes to the owning package guide and the document that owns the question.

## How to load the documentation

| Altitude | Entry point | Read it when |
| --- | --- | --- |
| Principles | [`AGENTS.md`](AGENTS.md) — *Boundaries* | a change could publish, log, remove, or route around something this distribution supports |
| Decisions | `packages/<package>/docs/adr/`, and [`docs/history/`](docs/history/) for retired reasoning | the question starts with *why*, or you are about to re-litigate a settled choice |
| Behaviour | [`docs/product/`](docs/product/), [`packages/webui/docs/README.md`](packages/webui/docs/README.md) | the question is what a product does, for whom, and where it stops — not where the code is |
| Structure | [`docs/repository-map.md`](docs/repository-map.md), then `packages/<package>/docs/architecture/{design,module-map,boundaries}.md` | you need where code lives, or which import and which edge are legal |
| Convention | this file, `packages/*/AGENTS.md`, [`docs/contribute/`](docs/contribute/), [`docs/release/`](docs/release/), `.agents/skills/` — and [`docs/contribute/documentation-maintenance.md`](docs/contribute/documentation-maintenance.md) when the change is to a page rather than to code | before your first commit here, and before changing generated files, gates, package scope, or the release boundary |
| Code | the source itself | a document and the tree disagree — then the document is what gets fixed |

A new document goes into one of those levels rather than beside them; [`docs/repository-map.md`](docs/repository-map.md)
says which level owns a question.

## Layout

- `packages/` — first-party packages. Most are workspace members declared in `pnpm-workspace.yaml`; `packages/code-acp` and `packages/code-sdk-python` are published first-party packages outside the workspace (not built or type-checked here). `packages/agent-modules/*` is a second level of packages, not a package itself.
- `third_party/` — vendored upstream packages (`pi-mono`, `sandbox-runtime`) with their own licenses. Their test suites are not part of this distribution's verification.
- `release/` — machine-read release contracts. `extraction.json` pins the source baseline and package scope, `public-source.json` is the file inventory, `dependency-licenses.json` records declared dependency licenses. Build, type-check, test resolution, and source checks all read from here.
- `docs/` — human-readable documentation and supporting media.
- `scripts/` — build and verification tooling. Shared constants live in `scripts/lib/`; import them instead of repeating literal paths or lists.
- `test/` — repository-level tests and `vitest-suites.json`, the declaration of every Vitest file this distribution runs.

## Generated files

Do not edit these by hand; regenerate them and commit the result.

| File | Regenerate with | Checked by |
| --- | --- | --- |
| `release/public-source.json` | `node scripts/source-inventory.mjs --write` | `pnpm check:source` |
| `tsconfig.standalone.json` (the `paths` block) | `pnpm gen:tsconfig` | `pnpm check:tsconfig` |
| `packages/webui/docs/verification/coverage-review.md` | `pnpm coverage:review` | `pnpm test:release-tools` (`scripts/coverage-review.mjs --check`) |

Review added, removed, and renamed files before regenerating the inventory: recording a file does not make it suitable for publication. Content-only edits to existing files do not require inventory regeneration. Keep private review material, verification reports, and temporary artifacts outside the repository; the inventory scans the working tree, including untracked files outside its explicit exclusions.

## Branches and source synchronization

Use a feature branch and submit a pull request; do not push directly to the default branch. See `CONTRIBUTING.md` for contribution and review requirements.

Name new branches by the purpose of the change: `feat/<short-description>` for features, `fix/<short-description>` for bug fixes, and corresponding prefixes such as `docs/`, `refactor/`, `test/`, or `chore/` for other work. Use concise English descriptions in lowercase kebab-case, for example `feat/provider-limits` or `fix/session-restore`. Do not use agent or tool names as branch prefixes, including `codex/`. Follow an explicitly requested branch name when one is provided.

Never merge internal Git history or cherry-pick internal commits into this repository. Follow `docs/release/source-sync.md`, keep unreviewed candidates outside the repository, and apply reviewed files individually. Advance `release/extraction.json`'s `sourceRevision` only after reviewing all differences for the selected source revision.

## Single sources of truth

| Concern | Declared in | Consumed by |
| --- | --- | --- |
| Package scope | `release/extraction.json` (`packageRoots`) | build, type-check paths, Vitest aliases, source check, source sync |
| Package export → source file | each package's `exports` via `scripts/lib/package-exports.mjs` | `tsconfig.standalone.json`, `vitest.oss.config.mjs` |
| Vitest files per gate | `test/vitest-suites.json` | `vitest.oss.config.mjs`, `scripts/run-vitest-suite.mjs` |
| Retired source paths | `scripts/lib/retired-sources.mjs` | `check:source` (must not exist), `check:standalone` (must not be bundled) |
| Documentation-only classification | `scripts/ci-changes.mjs` | source verification, release audit |
| Source archive validation/extraction | `scripts/lib/source-archive.mjs` | source export, candidate validation |
| Module map roots and per-map aggregates | `scripts/lib/module-map-scopes.mjs` | `check:module-map` — every source directory under a declared root must be named by its map or covered by a declared aggregate |

## Common changes

Adding a workspace package: add it to `pnpm-workspace.yaml` and to `packageRoots` in `release/extraction.json`, then run `pnpm gen:tsconfig` and `node scripts/source-inventory.mjs --write`.

Changing package exports: run `pnpm gen:tsconfig` after adding or changing an export subpath.

Adding a Vitest file: add its path to the appropriate group in `test/vitest-suites.json`. Do not hard-code Vitest file paths in `package.json` scripts or the Vitest config. Repository-level `node:test` suites remain in their existing gates; add workflow safety and release-tool regressions to `test/source-sync.test.mjs`.

Adding a verification gate: add a step to `scripts/verify.mjs`, with `platforms` when it cannot run everywhere. Do not add steps to the workflow file.

Adding a package architecture map: declare its root and its aggregates in `scripts/lib/module-map-scopes.mjs`, add `docs/architecture/{design,boundaries,module-map}.md` with an `AGENTS.md` beside them, and link the map from that `AGENTS.md`. `pnpm check:module-map` then holds the map to the tree in both directions. The layering these documents follow is described in `docs/repository-map.md`.

Adding a published non-workspace package (the shape of `packages/code-acp` and `packages/code-sdk-python`): add the directory with its own `package.json`/manifest and `README.md`, do **not** add it to `pnpm-workspace.yaml` or to `release/extraction.json` `packageRoots` (that would build and type-check it), declare its publication boundary in `docs/release/publication-authorization.md` if it is distributed, and record its files with `node scripts/source-inventory.mjs --write`. A package inside `packageRoots` follows the workspace steps instead.

## Boundaries

Do not reference internal hosts, generated IDL, or private services; `check:source` catches known patterns but does not replace publication review. Do not restore paths listed in `scripts/lib/retired-sources.mjs` or remove supported capabilities to make standalone checks pass. Do not commit account data, sessions, logs, credentials, or real user content; use temporary data directories and synthetic test inputs. Documentation and commit messages are written in English; preserve the required languages of localized product strings and bundled runtime prompts. See `CONTRIBUTING.md`.

## Reuse before wiring

- Before wiring a capability, find out whether this repository already implements it. If it does, reuse that implementation and point the caller back at it. A second live path for one capability is a defect, not a hedge.
- Search the canonical layer before writing anything: the same contract reachable through another package or runtime, a newer protocol version sitting beside the one in use, a structured field the runtime already writes, or an existing adapter. Name the implementation you reused in your conclusion.
- When the layer you are working in cannot reach the canonical implementation, say so, state what reaching it would take, and agree the scope before building anything parallel. A bridge that exists only for one change needs its reason, its owner, and its removal condition written next to it.
- Do not leave parallel wiring behind. When an existing implementation turns out to cover the case, delete the one that was added and let the caller go back to the existing path.

## WebUI

### 本项目的后续维护入口

开始维护或收到“继续维护”时，默认按“官方桌面版功能对齐 → Bug 排查、测试与修复 → PR / Issue 维护”推进，以 WebUI 为主体；先确认代码基线，再选择具体任务。遵守当次授权，默认不推送。源码与实际验证优先于旧快照。

`packages/webui` is a browser client with its own operating guide. Before changing anything under it,
read `packages/webui/AGENTS.md` — the layering rules, the gates each kind of change needs, the test
conventions and the fork's branch and issue workflow — and `packages/webui/docs/README.md` for the
architecture, module map and decision log. Its issue tracker conventions and triage labels are
`packages/webui/docs/agents/`.

Repository-wide contributor workflows live in `.agents/skills/` and are listed in `CONTRIBUTING.md`.
