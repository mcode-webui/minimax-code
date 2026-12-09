# Tool search and deferred tools

A Turn offers the model a tool table. Some of that table is declared up front and
the rest is **deferred**: it is listed in a compact catalog and loaded when the
model searches for it. This keeps the request small without hiding tools the
model can use.

## What is deferred

- **Builtin tools** are namespaced (`cron`, `session`, `self_reminder`, …). The
  ones marked on-demand are reachable through `tool_search` rather than declared
  in every request.
- **Configured MCP tools** are deferred automatically when progressive disclosure
  is enabled. The model sees a catalog entry for the server and searches for the
  tool it needs.
- **Product tools** owned by the host (browser, Design, …) stay host-decided; they
  are not a general deferral pool.

`tool_search` returns the matching tools and their schemas; a deferred tool is
**reachable, not absent**. On non-PTC Turns a deferred tool may also be callable
by its real name when `directCall` is on.

## Defaults

Configured by `mcpToolSearch` in `config.yaml`, or by the
`MAVIS_MCP_TOOL_SEARCH_*` environment variables, which win over the block, which
wins over these defaults:

| Setting | Default | Meaning |
| --- | --- | --- |
| `enabled` | on | Automatic deferral of configured MCP tools |
| `deferBudgetTokens` | 27,500 | Tool-table budget before automatic deferral on non-PTC Turns |
| `thresholdPct` | 0.15 | Cap on that budget as a share of a known context window |
| `catalog` | on | Announce the catalog; only `catalog: false` removes it |
| `catalogBudgetTokens` | 2,000 | Catalog size, in estimated tokens |
| `exactSelect` / `directCall` / `carryAcrossCompaction` | off | `select:` names, direct calls, carry across compaction |
| `modelWhitelist` | none | Models that always auto-defer |

`enabled: false` and `modelWhitelist: []` stop **automatic MCP deferral only**:
explicitly on-demand tools (such as `cron` and `session`) stay deferred and are
still listed. `systemHint: false` drops the generic hint, not the catalog.

## Where it lives

- Resolution and defaults: `packages/agent-tools/src/mcp-disclosure/options.ts`.
- Config block: `packages/config/src/mcp-tool-search-config.ts`.
- Namespaced builtins: `packages/agent-tools/src/shared/builtin-tool-namespaces.ts`.
- The catalog and `tool_search` wiring: the harness's tool-catalog assembly.

Behavior is covered by the disclosure tests in `pnpm test:capabilities`; a
capability-surface test also pins the tool table a real Turn sends to the model.
