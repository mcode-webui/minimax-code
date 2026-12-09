# ACP and the SDKs

Three entry points for driving MiniMax Code from another program: the Agent
Client Protocol, the TypeScript SDK, and the Python SDK. They are separate
artifacts with their own release identities.

## ACP (Agent Client Protocol)

An editor that speaks ACP starts `mcode acp`; the protocol carries sessions and
turns over stdio.

- `mcode acp` starts the server; `mcode acp login` signs in for editor-driven use.
- [`@minimax-ai/code-acp`](../../packages/code-acp/README.md) is a zero-dependency
  launcher for clients that start the CLI through `npx`: it resolves an installed
  compatible `mcode`, or bootstraps `@minimax-ai/code` into an isolated cache and
  hands the session to the real CLI.
- ACP is a client of the same runtime; it does not have its own session store.

## TypeScript SDK

[`@minimax-ai/code-sdk`](../../packages/code-sdk/README.md) drives the CLI from
Node: it starts `mcode exec`, streams events, and rejects a CLI older than its
minimum version. It is published as a checked tarball; see
[`RELEASING.md`](../../packages/code-sdk/RELEASING.md).

## Python SDK

[`minimax-code-sdk`](../../packages/code-sdk-python/README.md) provides the same
shape from Python (3.10+): a synchronous and an async client over the CLI's
headless mode, with typed events and process cleanup. It is maintained outside the
pnpm workspace and released through the Python SDK workflows.

## Version identities

Each artifact has its own release identity and its own source of truth: the CLI
(`@minimax-ai/code`, `mcode`) in `packages/tui/package.json`, the TypeScript SDK
(`@minimax-ai/code-sdk`) in `packages/code-sdk/package.json`, and the Python SDK
(`minimax-code-sdk`) in `packages/code-sdk-python/pyproject.toml`. The current
numbers and the evidence baseline are recorded in
[Source status](../release/open-source-status.md#version-and-evidence-baseline);
this page does not restate them.
