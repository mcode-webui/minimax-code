# Contributing

This repository is the WebUI fork of MiniMax Code that also retains the TUI, headless CLI, ACP and shared runtime sources. [What this repository is](docs/repository-map-detail.md#what-this-repository-is) is the one description of what belongs here and where the publication boundary falls; [source boundaries](docs/contribute/source-boundaries.md) covers the layers in prose, [capability coverage](docs/product/tui-capabilities.md) what the product does, and the [installation guide](docs/product/installation.md) how to run it.

Thanks for your interest in contributing. For now, we only accept code and documentation contributions from repository collaborators. If you are not a collaborator but have an idea or proposal, open an issue so we can discuss it — [Maintainers](docs/release/maintainers.md#issue-triage) names the repository that receives reports and is the only page that decides it.

Repository collaborators should submit pull requests from feature branches; do not push directly to the default branch. Describe user-visible changes, checks you ran, live-service or platform validation you did not run, and documentation impact. Preserve real author identities and existing copyright notices.

Apply the relevant change-type and product labels using the [pull request label guide](docs/release/maintainers.md#pull-request-labels). Add `perf:full` separately when the [performance rules](#performance-checks) require the full suite.

## Maintainers and review

See [Maintainers](docs/release/maintainers.md) for review ownership, independent approval, security/release routing and the public-to-internal contribution flow. The [PR template](.github/PULL_REQUEST_TEMPLATE.md) records checks, untested boundaries and permission to contribute under the existing applicable licenses. CODEOWNERS routes reviews; required checks and approvals must also be enabled in repository settings.

## Documentation language

English is the primary language for project documentation, examples, issue templates, and contributor guidance. Write new documentation and commit messages in English. Keep `README.md` in English and `README_ZH.md` as its Simplified Chinese translation, with reciprocal language links. Update both when their shared content changes. Additional translations are optional and must be clearly labeled and linked from the English source.

Preserve original third-party license text. Localized product strings, multilingual examples, and bundled runtime prompts / skill resources retain the languages required by their behavior; changing them is a runtime-content change, not a documentation translation.

Known exceptions are the ones this rule has actually met: `packages/tui/docs/theme-config.md` and `packages/local-runtime-v2/docs/project-mcp.md` are written in Chinese because their readers reach them from Chinese product surfaces. They are named here rather than left to be discovered, and a new exception belongs in this paragraph in the same change that adds the file.

## Local validation

Repository development skills are available under [`.agents/skills`](.agents/skills):

| Skill | Use |
| --- | --- |
| [cli-guide](.agents/skills/cli-guide/SKILL.md) | Navigate TUI, exec, ACP and their runtime boundary |
| [changelog-card-publish](.agents/skills/changelog-card-publish/SKILL.md) | Publish a release changelog as a Feishu interactive card with the install command |
| [cross-layer-drift-sweep](.agents/skills/cross-layer-drift-sweep/SKILL.md) | Check renames, defaults and contracts across consumers |
| [webui-docs-sync](.agents/skills/webui-docs-sync/SKILL.md) | Synchronize WebUI documentation with source, tests and decisions |
| [webui-development](.agents/skills/webui-development/SKILL.md) | Entry point for any development change across WebUI, TUI/CLI/ACP, local-runtime V1/V2, agent modules, shared packages and tooling |
| [webui-gate-audit](.agents/skills/webui-gate-audit/SKILL.md) | Review WebUI verification gates against current architecture and source |
| [testing-workflow](.agents/skills/testing-workflow/SKILL.md) | Select focused checks and the required delivery gates |
| [merge-and-baseline](.agents/skills/merge-and-baseline/SKILL.md) | Merge a PR, realign the local checkout and the reported baseline, and read CI results |
| [verify-all-runtime-sinks](.agents/skills/verify-all-runtime-sinks/SKILL.md) | Verify alternate runtime paths, caches and artifacts |
| [retro](.agents/skills/retro/SKILL.md) | Turn demonstrated failures into focused guidance improvements |

These are contributor workflows, separate from bundled product skills. They are
adapted to this distribution's paths and verification contracts; workflow changes
should update the relevant skill alongside its source of truth.

```bash
pnpm install --frozen-lockfile
pnpm verify
```

A commit that already has a green `pnpm verify` report for the same inputs is not
re-verified: reuse the report. Select the profile that covers the change, and
rerun only when the tree changed or the owner explicitly asks. Release
preparation and CI provisioning are the deliberate exceptions; a merge, push or
other process step is not.

`pnpm verify` runs the complete local gate list. It is deliberately *not* a description of automatic CI: the active workflows in this repository are `webui-ci.yml`, `update-visual-baselines.yml`, `python-sdk.yml` and `python-sdk-release.yml`, so a green run there does not establish the runtime, CLI, release or security checks below. [WebUI-only GitHub CI](docs/contribute/webui-ci.md#active-and-archived-workflows) is the authority on which workflows are active and which are archived, and on what the WebUI gates prove.

On Linux and macOS, the verifier can run independent source checks in parallel.
Build and browser preparation finish before the runtime suites begin. On
Linux hosts with at least sixteen available CPU threads, the full profile runs
WebUI Vitest alongside a lane that runs Playwright followed by CLI and runtime
checks. Vitest keeps its single WebUI worker. The verifier runs Playwright
with two workers at eight threads and three at sixteen. To collect timings and failures
beyond the first error, run `pnpm verify --keep-going`. Failed gates still
produce a nonzero exit, and checks whose build or browser setup failed are
reported as `NOT_RUN`.

When those broader checks did run automatically, the matrix was Node.js 24 on Linux and macOS: the Linux job on the full profile and the macOS job on `pnpm verify --profile platform`, which omits only the duplicate TypeScript compiler check. Windows ran the focused `pnpm verify --profile windows` contract on pull requests; that profile is Windows-only and fails closed elsewhere, checking the source inventory, release tooling, build boundaries, artifacts and Windows-specific tests without the full capability suite. Those workflow definitions are archived, and the profiles remain the way to run the same checks locally. Gates that depend on platform behaviour are selected by platform rather than skipped silently; run `pnpm verify --list`, `pnpm verify --profile platform --list`, or `pnpm verify --profile windows --list` to inspect each plan. Individual gates remain available as their own scripts, such as `pnpm typecheck` or `pnpm test:byok`, while you iterate.

`pnpm lint` (or `pnpm lint:tui`) checks TUI source and tests with the source repository's Airbnb, TypeScript, import and Prettier rules. Errors fail verification; formatting, unused variables and explicit `any` remain warnings, matching the source policy. The scripts use `--quiet` to keep existing warning debt out of CI logs; omit it when invoking ESLint directly to inspect warnings. The audited Pi engine retains its narrow style exceptions; its public facade uses the normal rules. Vendored Pi test copies are excluded. Full, platform, archive and Windows verification include this gate; docs and package-installation profiles do not.

CI writes per-gate timing and exit metadata to the Job Summary and a seven-day `verification-<os>-node-<version>-<attempt>` artifact. For a local report, set `MCODE_VERIFY_REPORT_DIR` to a directory outside the repository. Reports distinguish `PASS`, `FAIL`, intentional `SKIP`, and `NOT_RUN` after a failure. JSON is checkpointed before and after each gate; a cancelled run may leave `RUNNING`, which is not a pass. If installation fails before verification starts, no verification report is available. Reports do not collect command output, environment variables, or runtime data; read the corresponding gate's job log for failure details, including the existing bounded BYOK timeout diagnostics. CI jobs have a 15-minute verification limit and a 10-minute release-audit limit.

`scripts/ci-changes.mjs` classifies a change as documentation-only only when every changed path is one of: `README.md`, `README_ZH.md`, `CONTRIBUTING.md`, `.github/PULL_REQUEST_TEMPLATE.md`, a Markdown file at any depth under `docs/`, or a PNG, JPEG, SVG, GIF or MP4 directly under `docs/assets/`. Such a change uses the `docs` profile, which runs the source inventory and generated paths, the two documentation gates (`check:doc-links`, `check:module-map`), the committed-source export and the release-tooling tests. Mixed changes, an unknown path, a missing diff, or any `release/` inventory change get the full profile. The classifier decides this; this paragraph describes it, so change the script first and this text second. Required checks are configured from repository settings; this repository's automation does not change administrative settings. The checked-in `.github/branch-protection.json` still names the `verification` and `source-history-artifact` contexts, which only the archived workflows define; do not apply it as-is. See [Review and merge](docs/release/maintainers.md#review-and-merge) for the current settings.

`Node compatibility` is archived; once deliberately restored it runs weekly and on demand against macOS and Linux with Node 22.19.0, 24.2.0, 25 and 26. Windows remains excluded from this matrix; the PR Windows contract is a focused Node 24 check, not a substitute for the full compatibility matrix. It does not run automatically on PRs. Dispatch it on the selected branch for changes to supported Node versions, native dependencies or compatibility-sensitive verification tooling, and before a source release. This covers the minimum versions of the two supported ranges and the additional supported majors. Deferring those versions from ordinary PR checks can delay regression discovery; a known failure in a supported version still needs resolution before release. Dependabot proposes weekly Actions and npm updates, grouping Actions and development-tool minor/patch updates. External Actions use reviewed full commit SHAs, while local actions and reusable workflows come from the same checked-out revision.

Source candidates are requested through the archived `Source candidate` workflow once it is deliberately restored; ordinary PRs and main pushes do not produce them. Its Linux/macOS archive validation is described in [Releasing](docs/release/releasing.md). The archived `CLI release` workflow builds npm-installable tar.gz packages from version tags and validates the same archive before attaching it to a GitHub Release. Its `package` verification profile tests installation of an existing archive; it does not replace full source verification. npm registry and official installer publication remain separate release processes.

Source export reports separate archive creation, extraction, inventory validation, hashing, and cleanup timings in `export.json`. Windows uses native `tar` after complete archive preflight; other systems use the Node extractor. The preflight rejects traversal, links, duplicate entries and Git metadata before writing files. A machine without native `tar` falls back to Node. Set `MCODE_SOURCE_EXTRACTOR=node` or `native` when comparing extractors locally.

Test files are declared in `test/vitest-suites.json`, grouped by the gate that runs them. Add a test file there instead of adding a path to `package.json` or to the Vitest config. Do not describe protocol fixtures or offline tests as live-model acceptance.

`tsconfig.standalone.json` path mappings are generated from the package scope in `release/extraction.json` and each package's `exports`. After adding a package or an export subpath, run `pnpm gen:tsconfig`; `pnpm check:tsconfig` fails when the committed mapping has drifted.

Review added or removed files before running `node scripts/source-inventory.mjs --write`. Updating the inventory must not bypass checks for private protocols, internal addresses, credentials, or third-party licensing. Before a source release, also scan the complete Git history with Gitleaks; see the [release process](docs/release/releasing.md).

## Performance checks

The performance workflow is archived; when it is deliberately restored, every PR runs the pinned 100-round upstream benchmark. Add the `perf:full` label for the changes below; it selects startup, 100-round and 300-round long-history tests instead. Keep the label until merge so new commits run the full suite too. Until it is restored, the classification below is review policy and no automatic performance check runs.

| Change | Required performance coverage |
| --- | --- |
| Performance optimization, including CPU, memory, startup or throughput fixes | `perf:full` |
| History construction/serialization, token estimation/caching, session storage, streaming or the tool execution loop | `perf:full` |
| Large runtime refactors spanning multiple components, or runtime dependency changes affecting these paths | `perf:full` |
| Other changes, including documentation-only edits and mechanical changes outside runtime paths | Automatic 100-round basic check |

The author adds the label; reviewers verify the classification. File count alone
does not make a change a large runtime refactor. When the workflow is restored, before merging a labeled PR require a successful `performance` check with `Suite: full` for the latest PR head and intended base, and link the run in the PR's Validation section. Failed,
cancelled or inconclusive runs do not satisfy this requirement. If the base
changes after measurement, rerun against the updated base.

Removing `perf:full` restores the basic suite; do not remove it to bypass a
failure. Unrelated label changes do not run benchmarks. This is a review rule;
repository administrators must configure required checks separately. See
[Performance CI](docs/contribute/performance-ci.md) for manual dispatch, runner configuration
and raw evidence.

## Capability boundaries

Preserve MiniMax OAuth, Token Plan, BYOK, mcode-tools, search, plugins, connectors, updates, and feedback. Do not solve standalone-build problems by removing capabilities. Managed services use public clients; internal HTTP services, generated IDL, and cloud executor implementations are outside this repository.

Do not commit account data, logs, sessions, API keys, or real user content. Use temporary data directories and synthetic inputs for tests. Do not attach unredacted diagnostic bundles to issues; follow the [security reporting process](SECURITY.md).

## Synchronizing with the source repository

The internal product repository remains the source of shared implementation. This repository maintains standalone distribution adaptations and a reviewed public projection. Use the [source synchronization process](docs/release/source-sync.md) to generate candidates, review them, validate changes, and submit a PR. Never merge internal Git history. Changes should land through pull requests before maintainers port them back internally; subsequent synchronization must preserve public adaptations.
