# Source status

The current source target is **TUI 0.8.5**. This page owns the version and evidence baseline below. What the repository contains and which repository this is belongs to one place only, [What this repository is](../repository-map-detail.md#what-this-repository-is); it is not restated here.

## Version and evidence baseline

| Concern | Current value | Source of truth |
| --- | --- | --- |
| TUI capability version | 0.8.5 | `packages/tui/package.json` |
| Root workspace version | 0.8.5, aligned with the TUI | Root `package.json` |
| Published npm observation | `@minimax-ai/code@0.8.5`; npm `latest` was 0.8.5 on 2026-12-09 | Public npm registry |
| TypeScript SDK | 0.1.0, released independently | `packages/code-sdk/package.json` |
| Python SDK | 0.1.1, released independently | `packages/code-sdk-python/pyproject.toml` |
| WebUI npm package | version is chosen manually per release (read the registry, set the manifest; `latest` was 0.1.11 on 2026-12-09; the manifest currently names 0.1.9) | `release/webui-npm/package.json`, `scripts/package-webui-npm.mjs` |
| Shared-source baseline | `9b9885e42a3cf1a3df1cfa52a46e4fdb034cfcee` | `release/extraction.json` |
| Embedded mcode-tools | 0.0.4, extracted from public `@minimax-ai/code@0.3.11` | `scripts/lib/mcode-tools-artifact.mjs` |
| Historical live-service acceptance and demo | TUI 0.3.11, recorded 2026-09-11 | `docs/history/verification.md`, `docs/history/release-audit.md`, `docs/product/demo.md` |

The product, TUI, and root workspace use the same 0.8.5 version. The TypeScript SDK (`@minimax-ai/code-sdk` 0.1.0), the Python SDK (0.1.1) and the WebUI npm package are separate artifacts with their own release identities; the embedded tool has its own version too. Workspace and local-build manifests remain `private: true` to prevent accidental npm publication, except `@minimax-ai/code-sdk`, the TypeScript SDK, and `@minimax-ai/code-acp`, the standalone ACP launcher (outside the workspace). The TypeScript SDK is published separately, only from a tarball checked by `release:check`, and `prepublishOnly` rejects `npm publish` in that package directory (see `packages/code-sdk/RELEASING.md`). Matching version strings do not prove that this source tree reproduces the published npm tarball.

## Source boundary

- MiniMax OAuth and Token Plan, BYOK, accounts, quota views, the official plugin marketplace, managed connectors, search, mcode-tools, updates, feedback, and bounded diagnostic clients are included.
- The in-process runtime, public workspace dependencies, tools, and sandbox are included. Internal generated IDL, the Desktop HTTP front door, and cloud-executor-only implementations are excluded.
- mcode-tools is extracted from a pinned public npm package with archive and file-hash verification. Only the host holds refresh tokens.
- Source checks permit reviewed public service API paths while rejecting internal addresses, generated protocols, and obvious credentials.
- Internal Git history stays outside this repository. Shared-source updates use the reviewed process in [Source synchronization](source-sync.md).

See [TUI capability coverage](../product/tui-capabilities.md) for individual features, [Verification records](../history/verification.md) for evidence, and [Publication scope](publication-authorization.md) for the repository boundary.

## Repository baseline

The initial CLI source snapshot was imported into `MiniMax-AI/minimax-code` on 2026-09-18 at commit `c59cf5377045aa1a3e699c242d089b73b7cdc2ad`. Commit `4e2e7bb5f771e9c42b2edefb1046483819b9032f` restored the Desktop image above the download links. The import preserved the repository's Desktop issue history and support workflow while adding the CLI source without internal Git history.

Open dependency upgrades remain separate changes and require their own review and validation. Current test results and untested service boundaries are recorded in [Verification records](../history/verification.md).
