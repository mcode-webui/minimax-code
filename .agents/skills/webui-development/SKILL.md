---
name: webui-development
description: Develop and change code across the MiniMax Code repository — WebUI, TUI/CLI/ACP, local runtime V1/V2, packages/agent-modules/*, shared packages, release contracts, scripts/ tooling, test/ suites, plugin schemas and docs/ — through the real owners and existing seams, with focused verification. Use for implementation, structural refactoring, package scope or export changes, new gates, tests and documentation in this repository; use the dedicated audit, docs-sync and testing skills (webui-gate-audit, webui-docs-sync, testing-workflow) for gate-only audits, documentation-only synchronization and verification selection.
---

# MiniMax Code repository development

This repository is the reviewed public source projection of an internal monorepo, not an ordinary
workspace: every published file is listed in `release/public-source.json`, and upstream changes arrive
through a three-way merge (`docs/release/source-sync.md`), so moving or renaming a file is a cost at the
next synchronization. This skill is a map, not a specification — the repository documents below are the
authority, and its scope is the whole repository. The directory keeps the historical name
`webui-development` so the inventory and tree do not move; the description above, not the directory,
defines what it covers.

Locate the repository from the working directory; paths are repository-relative, except a short
`src/...` in a table row or bullet that has just named its package. Inspect HEAD and dirty files before
editing — other sessions edit this checkout at the same time. For a reported symptom, diagnose read-only
first (greps, probes, decoded bundles) and state findings before patching; read
[working discipline](references/source-evidence.md) before touching a hot file. For any change, identify
its state owner, command or entry point, binding, rendered surface where it has one, and verification
seam, then trace one real caller before choosing a home: a directory name and a green dependency gate do
not prove ownership.

## Read the repository document, not a copy

| Question | Document |
| --- | --- |
| What this repository refuses to do; the principle boundaries | root `AGENTS.md` (`## Boundaries`) |
| Whether a term already has a definition | `CONTEXT.md` |
| Where code lives, which edges are legal, which module owns a directory | `docs/repository-map.md`, then `docs/repository-map-detail.md`, then `packages/<package>/docs/architecture/{design,module-map,boundaries}.md` |
| How a page is written, placed, linked and registered | `docs/contribute/documentation-maintenance.md` |
| What may be published, and how upstream changes arrive | `docs/release/publication-authorization.md`, `docs/release/source-sync.md`, `CONTRIBUTING.md` |
| WebUI ownership, loopback service and architecture | `packages/webui/AGENTS.md`, `packages/webui/docs/README.md` |
| TUI, headless exec and ACP | `packages/tui/AGENTS.md` |
| The V2 harness host and the in-process product entry | `packages/local-runtime-v2/AGENTS.md` |
| V1 host facilities below the harness | `packages/local-runtime/AGENTS.md` |

## Which package owns the change, and how to change it

| Area | Where a change goes | Read |
| --- | --- | --- |
| `packages/webui` | Browser client and loopback service: `src/client/` (features, ui, projection, application, bindings), `src/server/`, `src/runtime/`, `src/shared/` | `packages/webui/AGENTS.md`, `packages/webui/docs/README.md` |
| `packages/tui` | Terminal, headless exec and ACP: `src/cli/`, `src/tui/`, `src/headless/`, `src/acp/`, `src/runtime/` | `packages/tui/AGENTS.md` |
| `packages/local-runtime` | V1 host facilities — sessions, stores, turns, tools, permissions, skills, channels, schedules: `src/api/`, `src/<domain>/`, `src/persistence/` | `packages/local-runtime/AGENTS.md` |
| `packages/local-runtime-v2` | In-process product entry: `src/local/`, `src/application/`, `src/service/`, `src/infra/` | `packages/local-runtime-v2/AGENTS.md` |
| `packages/agent-modules/*` | background-task, context-manager, conversation-contract, cron, goal, mcp, permission, plugin-hooks, runaway-guard, session-report, skills, system-reminder: `packages/agent-modules/<module>/src/` | root `AGENTS.md` |
| Shared and support packages | `packages/{protocol,config,shared,oauth-core,oauth-lease-protocol,browser-core,browser-extension,mcode-tools-host,agent-core,agent-runtime,agent-tools,agent-extension}/`: change `src/`, and the `exports` too when the package declares them | root `AGENTS.md` |
| `packages/code-acp` | Standalone `npx` launcher (`acp.js`); it is not a workspace package, so it is not built, type-checked or bundled here | `packages/code-acp/README.md`, `docs/repository-map-detail.md` |
| `release/` | Machine-read contracts: `extraction.json` (source baseline and package scope), `public-source.json` (published files), `dependency-licenses.json`; change the declaration, then regenerate what reads it | root `AGENTS.md`, `docs/release/source-sync.md` |
| `schemas/`, `test-vectors/`, `tools/` | Plugin format: JSON Schemas in `schemas/plugins/`, digest and path vectors in `test-vectors/plugins/`, validator in `tools/plugins/validate-plugin.mjs`; change them together | `docs/product/plugins/package-format-v1.md` |
| `examples/` | Runnable example projects, each with its own `README.md` and, where present, tests | that example's `README.md` |
| `scripts/` | Build and verification tooling: `scripts/*.mjs`; shared constants in `scripts/lib/` | root `AGENTS.md` |
| `test/` | Repository-level `node:test` suites and `test/vitest-suites.json` | root `AGENTS.md` |
| `docs/` | Contributor and product documentation: `docs/**/*.md` | `docs/contribute/documentation-maintenance.md` |
| `.agents/skills/` | Contributor workflows: `SKILL.md` and `references/` | `CONTRIBUTING.md` |

Implement through the owner and the seam that already exists. For WebUI, keep business state with its
application owner, treat `.public` modules as visibility rather than authority, and render the shared
presentation contracts in `packages/webui/src/client/ui/`; [Business maintenance](references/business-maintenance.md)
and [Guardrails](references/guardrails.md) state those rules and their escape hatch.

## What you may change, and what you may not

- **Vendored source stays vendored.** `third_party/pi-mono` and `third_party/sandbox-runtime` carry their
  own licenses. Their test suites are not part of this distribution's verification (`pnpm verify` does not
  run them); do not modify them to make a check pass.
- **Generated files are never hand-edited.** `release/public-source.json` (`node scripts/source-inventory.mjs
  --write`, checked by `pnpm check:source`); the `tsconfig.standalone.json` `paths` block (`pnpm
  gen:tsconfig`, checked by `pnpm check:tsconfig`); `packages/webui/docs/verification/coverage-review.md`
  (`pnpm coverage:review`, checked by `pnpm test:release-tools`).
- **Register, do not restate, the single sources of truth.** `release/extraction.json` (package scope),
  `release/public-source.json` (published files), `scripts/lib/retired-sources.mjs` (retired paths),
  `scripts/lib/module-map-scopes.mjs` (module maps), `test/vitest-suites.json` (test grouping) and
  `scripts/lib/package-exports.mjs` (package exports) are enforced by `check:source`, `check:module-map`
  and `check:tsconfig`. Add the entry there instead of writing a second list.
- **Respect the publication boundary.** Do not reference internal hosts, generated IDL or private
  services; do not restore a retired source path; do not commit account data, sessions, logs, credentials
  or real user content. `check:source` catches known patterns only and does not replace publication review.
- **Branches and history.** Do not push to the default branch; use a feature branch and pull request
  (`CONTRIBUTING.md`). Never merge internal Git history or cherry-pick internal commits
  (`docs/release/source-sync.md`).
- **Language.** Documentation and commit messages are English; localized product strings and bundled
  runtime prompts keep the language their behavior requires (`CONTRIBUTING.md`).

## How to change each kind

- **A WebUI feature or surface** — add the role directories under `packages/webui/src/client/features/<business>/` and wire them in the client; a wire operation edits `packages/webui/src/shared/operation-names.ts`, its server descriptor under `packages/webui/src/server/operation/` with the binding in `bind-handlers.ts`, and `packages/webui/src/runtime/port.ts` (`packages/webui/AGENTS.md`).
- **A TUI/CLI/ACP behavior** — a subcommand goes in `packages/tui/src/cli/program.ts` with its options in `packages/tui/src/cli/contract.ts`; a runtime call is a method on `packages/tui/src/runtime/port.ts` implemented in `packages/tui/src/runtime/adapter.ts`.
- **A host facility or session/store change** — add the service in `packages/local-runtime/src/<domain>/`, record durable facts on the session ledger through `packages/local-runtime/src/sessions/writer/`, and put a new table or migration in `packages/local-runtime/src/persistence/` with its role in `sqlite-table-roles.ts`.
- **A V2 local application change** — change the client DTO in `packages/local-runtime-v2/src/local/host-contract.ts`, the use case in `packages/local-runtime-v2/src/application/`, or the service in `packages/local-runtime-v2/src/service/<system>/`, and register it in `packages/local-runtime-v2/src/services.ts`.
- **A new agent module** — add `packages/agent-modules/<module>/` and register it like a new workspace package.
- **A new workspace package** — add it to `pnpm-workspace.yaml` and to `packageRoots` in `release/extraction.json`, then run `pnpm gen:tsconfig` and `node scripts/source-inventory.mjs --write`.
- **A new or changed package export** — edit `package.json` `exports`, then run `pnpm gen:tsconfig` and commit the mapping.
- **A new Vitest file** — add its path to the appropriate group in `test/vitest-suites.json`; never hard-code a Vitest path in `package.json` or the config.
- **A new verification gate** — add a step to `scripts/verify.mjs`, with `platforms` when it cannot run everywhere; do not add steps to the workflow file.
- **A new package architecture map** — declare its root and aggregates in `scripts/lib/module-map-scopes.mjs`, add `docs/architecture/{design,boundaries,module-map}.md` with an `AGENTS.md` beside them, and link the map from that guide.
- **A plugin format change** — update `schemas/plugins/`, `test-vectors/plugins/` and `tools/plugins/validate-plugin.mjs` together; `pnpm check:source` re-validates the published contract, and `node tools/plugins/validate-plugin.mjs <plugin-dir>` checks a manifest against it (`docs/product/plugins/`).
- **An example change** — edit `examples/<name>/`; each example is a standalone walkthrough with its own `README.md` and is not part of the workspace build.
- **A new documentation page** — follow `docs/contribute/documentation-maintenance.md`: place it at its altitude, link relatively, register it in the owning index, then run `pnpm check:doc-links`.
- **A contributor workflow or skill change** — edit `.agents/skills/<name>/SKILL.md`, update the table in `CONTRIBUTING.md`, and change the source of truth it acts on in the same change.

## Run only relevant verification

Select the smallest checks that cover the changed files and behavior. The gate map is
`packages/webui/docs/verification/gates.md` for WebUI and the package `AGENTS.md` *Verification* sections
for the rest; the repository-wide selection and reporting rules are
[testing-workflow](../testing-workflow/SKILL.md), and `pnpm verify --list` prints every profile.
`scripts/ci-changes.mjs` defines the docs-only profile — Markdown under `docs/`, `README.md`,
`README_ZH.md`, `CONTRIBUTING.md`, the PR template, and PNG, JPEG, SVG, GIF or MP4 directly under
`docs/assets/` — and anything outside that list gets the full profile.

Do not default to `pnpm verify` or full suites, do not repeat a passing check for unchanged inputs, and
never weaken or skip a gate. The latest direct user instruction overrides older repository or skill
wording that asks for broader verification; activation never authorizes publication, pushes, production
changes or paid provider calls.

## Verify the flow, not just the unit

For a user-visible flow, build a scenario matrix from the real entry points before writing tests: empty
and populated, valid and invalid, loading and error, cancel/retry/recovery, selection changes,
refresh/resume, concurrent activity. Exercise the actual control for interaction claims — an injected
demo object, direct service call or helper invocation cannot stand in for a click.

Keep every claim at its evidence level: SSR markup proves content, a built-browser spec proves rendering
and interaction, a loopback test proves wire delivery, and none of them proves a real account or another
platform. Name the mocks, skips and untested boundaries in the report. For layout or usability claims, run
the built client and read computed geometry, stacking, focus, scrolling and both themes; a passing build or
a single screenshot is not usability evidence. The WebUI traps and the per-evidence table are in
[Verification](references/verification.md) rather than copied here. For a critical cross-layer path, add a
narrow break-link or mutation control when practical, restore it afterwards, and preserve valid existing
tests — remove one only when behavior is retired or replacement evidence is recorded.

## This skill's own references — the WebUI branch of the guide

| Task | Read |
| --- | --- |
| Changing behavior through the real owner | [Business maintenance](references/business-maintenance.md) |
| What business code may not write, and why | [Guardrails](references/guardrails.md) |
| Split a module, or a cleanup whose bottom line is "behavior does not change" | [Structural refactors](references/module-refactor.md) |
| A display affordance: a glyph per file type, inline media, a link that renders itself | [Rendering surfaces](references/rendering-surfaces.md) |
| Settings tabs and sections, or typed filtering in a list or palette | [Registry-driven lists](references/list-surfaces.md) |
| Which checks to run, and the traps in running them | [Verification](references/verification.md) |
| CSS mechanics, media elements, measured geometry | [Visual implementation](references/visual-design.md) |
| Account quota, membership, credits or daily sign-in | [Account data](references/account-data.md) |
| Refresh this skill, or check what it did not investigate | [Source evidence](references/source-evidence.md) |

Load only the branches the task needs, and open the repository document a reference points at.
