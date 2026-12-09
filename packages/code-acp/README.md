# @minimax-ai/code-acp

A zero-dependency ACP launcher for the ACP Registry and external clients that
start MiniMax Code through `npx`:

```sh
npx -y @minimax-ai/code-acp@<version> acp
```

`@minimax-ai/code` ships two bins (`mcode` and `mcode-tools`), which `npx` cannot
choose between automatically, and the main package is large with native
dependencies. This package therefore keeps **zero runtime dependencies** and a
single `code-acp` entry point, and resolves a compatible `mcode` in this order:

1. **Isolated cache first.** If
   `~/.minimax-code/acp-releases/@minimax-ai__code@<version>` is ready, start it
   with the current `node`.
2. **Reuse an installation.** Check a sibling
   `node_modules/@minimax-ai/code`, the official installer directory
   (`~/.minimax-code/current`) and a compatible (`>= <version>`) `mcode` on
   `PATH` or in the usual system directories; a hit starts with no download.
3. **Immediate handshake, then bootstrap.** When no compatible `mcode` is
   installed, `code-acp acp` answers the ACP `initialize` request on stdio
   immediately (so a client does not time out while the first download runs),
   then installs `@minimax-ai/code@<version>` atomically from
   `https://registry.npmjs.org/` into the isolated cache while replaying the
   handshake to the real CLI. The install strips inherited `npm_config_*`
   variables, keeps only the `proxy`/`https-proxy`/`noproxy` entries of
   `~/.npmrc`, and falls back from `--prefer-offline` to `--prefer-online` once
   when stale metadata reports `ETARGET`. Use `MCODE_ACP_NPM_REGISTRY` to
   override the registry and `MCODE_ACP_CACHE_DIR` to override the cache
   directory.

## Release identity

The package is not part of the pnpm workspace and is not built or type-checked
here. Each release pipeline run publishes it after the matching
`@minimax-ai/code` version is readable on the public registry, and verifies that
the tarball still has zero dependencies and a single `code-acp` bin. A missed
version is backfilled by dispatching that pipeline with
`MCODE_ACP_BACKFILL_VERSION=<version>`; there is no repository-local publish
script.

After publication, register the package as `@minimax-ai/code-acp@<version>` with
`args: ["acp"]`.
