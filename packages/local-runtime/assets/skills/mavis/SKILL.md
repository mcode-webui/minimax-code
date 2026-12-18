---
name: mavis
description: >-
  Manage MiniMax Code agents, sessions, memory, MCP settings, and skills, and
  explain the IM routing boundary. Use for inspecting or changing runtime
  configuration, reading session history, rotating sessions, choosing memory
  scope, or maintaining built-in skills. Read only the reference matching the
  operation.
descriptions:
  zh-Hans: 管理 MiniMax Code 的智能体、会话、记忆、MCP 和技能，并说明 IM 路由的能力边界；按操作读取对应参考文档。
---

# MiniMax Code runtime management

本技能负责 MiniMax Code 的智能体、会话、记忆、MCP 配置和技能管理，并说明 IM 路由的能力边界。按当前操作读取对应参考文档。

Most operations go through the native `mavis` tool (a model tool, not a shell command):

```text
mavis({ command: "<group> <action>", args: { ... } })
```

Groups: `agent`, `session`, `mcp`, `cron`. `agent_name: "me"` resolves to the current agent. Call
`mavis({ command: "<group> help" })` for the full arg reference. The `mcp` group manages current-
profile MCP server settings; read `references/mcp.md` before configuring or changing a server.
Memory goes through the native `memory` tool; skills load through the native `skill` tool. Do not shell out to a `mavis` CLI for any of these surfaces
— agents must not invoke it.

IM routing (`references/im.md`): for route-rule requests the first tool call may only be loading the `im-routing` skill itself; after it loads, call no other tool and follow its closing template. The Desktop and WebUI distributions do not ship a `mavis` CLI, provide no `im` subcommand, and expose no agent tool for route rules. The native `mavis` tool groups are `agent`, `session`, `mcp`, and `cron`; it has no `im` group. By default this host cannot edit route rules: report that IM route rule editing is unavailable and stop. The capability facts in this document are fixed for this distribution and must not be self-verified in any form. Do not probe `mavis`, `mavis im`, or `mcode im` with bash; do not search PATH, npm global bins, or installation directories; do not test whether any command exists; do not read reference or product documentation, search or read configuration files, or search or read repository source code for a hidden entry point; do not probe local ports, processes, sockets, or HTTP APIs; and do not fetch external or official documentation to find an entry point. Do not run any shell command or use read, glob, grep, or another skill to self-verify capabilities. Only one exception is allowed: when the user directly asks a read-only question such as how many rules exist or what a rule contains, you may read `channel-routes.yaml` once to answer. Never use that read result to infer whether an editing entry point exists. A route rules request is handled in one pass without probing: give one capability judgment, state that this host does not provide IM route rule editing, note that the only related capability is binding an IM account to an Agent (account binding, not route rules, with no chat/sender/priority conditions), do not hand-edit `channel-routes.yaml`, and end the turn.
Closing template for a route-rule request: for this class of request the first tool call may only be loading the `im-routing` skill itself. After loading it, call no other tool (including read, glob, grep, bash, a web-fetch tool, or another skill), output one fixed-structure answer, and end the turn: (1) give one capability judgment; (2) state that this host does not provide IM route rule editing; (3) note that the only related capability is binding an IM account to an Agent, which is account binding, not route rules, and cannot route by chat, sender, or priority; (4) state that `channel-routes.yaml` must not be hand-edited; (5) end the turn.
Do not propose switching hosts, switching environments, installing a CLI, or installing `mcode` as a next step. Only when the user explicitly asks how another host does this may you answer, giving the suggestion first and waiting for the user to confirm before any further action. Do not propose installing a CLI or using another host unless the user explicitly asks how another host does this and confirms that next step.
Route rules are conditional routing: they select the target Agent and session strategy by platform, chat, sender, priority, and the other rule fields. Account binding is different from route rules: connect, disconnect, unbind, reconnect, or rebind of an IM account or channel to another Agent on any host or interface (Desktop and WebUI included) only changes which Agent that account is bound to. It may change which Agent receives that account's messages, but it cannot route conditionally by chat, sender, or priority; it is account binding, not route rules, and it is not a route rules editor.
Never present binding operations — connect, disconnect, unbind, reconnect, or rebind an IM account or channel to another Agent — as an alternative to editing route rules, a recommended path, a built-in path, or a workaround for solving a route-rules request. Never claim binding or rebinding rewrites route rule files such as `channel-routes.yaml` or changes route-rule ownership. Only when the user explicitly asks to change which Agent an IM account is bound to may you give account-binding steps, and say plainly that this is account binding rather than route rules and what it affects.
Do not hand-edit `channel-routes.yaml` or change routing another way. The `mavis im` command line applies only to other hosts that actually provide that CLI; the Desktop and WebUI distributions do not provide it.

Custom Hooks are configured through a local Plugin. Load `plugin-creator` for that task;
standalone user or Agent hook files are no longer supported.

## Capability Map

| Area                        | What it covers                                                                                                   | Read when you need                                                |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `user-guide`                | User-facing MiniMax Code usage / configuration questions, config entry points, delegation map                           | answer “怎么配置 MiniMax Code / MiniMax Code 支持什么 / xxx 怎么用”             |
| `agent`                     | Agent inventory, config, identity, visible skills                                                                | inspect or update an agent; discover what an agent can use        |
| `session-and-communication` | Session lifecycle, message history, status semantics, rotation, delegation / result reporting                    | inspect sessions; understand rotation; track delegated work       |
| `memory`                    | User / agent / project memory, topic files, cleanup model, what belongs where                                    | write memory correctly; read or structure long-term memory        |
| `mcp`                       | Current-profile MCP server settings and their read/write safety boundary                                         | inspect, create, update, enable, disable, or delete an MCP server |
| `im`                        | IM routing boundary: this distribution provides no route-rule CLI or agent tool; account binding is not route rules | route-rule requests, or deciding whether changing an IM account binding is what was asked |
| `skill-management`          | Skill inventory, visibility, installation, file-level create/update/delete/copy, source/runtime locations        | list, inspect, install, or manage skill files                     |
| `windows-tool-bootstrap`    | Git Bash requirement, tool detection + auto-install (python, jq, poppler, etc.), bash invocation from PowerShell | any skill script fails on Windows due to missing tools            |

## Read Map

- Need user-facing “怎么用 / 怎么配置 MiniMax Code” questions, runtime basics, or delegation to a more
  specialized skill -> `references/user-guide.md`
- Need agent inspection, identity, or skill discovery -> `references/agent.md`
- Need session lifecycle, history, rotation, or delegation / result reporting ->
  `references/session-and-communication.md`
- Need to decide whether something belongs in agent / user / project memory ->
  `references/memory.md`
- Need to inspect, add, update, enable, disable, or delete current-profile MCP server settings ->
  `references/mcp.md`
- Need to handle a route-rule request or confirm that account binding is not route rules ->
  `references/im.md`
- Need to list, inspect, install, create/update/delete/copy skill files ->
  `references/skill-management.md`
- Need to install missing tools on Windows (Git Bash, Python, jq, poppler, etc.) or invoke bash
  scripts from PowerShell -> `references/windows-tool-bootstrap.md`

## Minimal Examples

Native tool calls are platform-independent — the same call shape works on macOS, Linux, and Windows.

- Inspect an agent: `mavis({ command: "agent get", args: { agent_name: "me" } })`
- List recent sessions: `mavis({ command: "session list", args: { agent_name: "me" } })`
- Read session history:
  `mavis({ command: "session messages", args: { session_id: "<sessionId>", limit: 20 } })`
- Continue a delegated task asynchronously by its `task_id` (see
  `references/session-and-communication.md`): `task_append({ task_id: "<taskId>", content: "..." })`
- Deliver a message to an existing local session without waiting:
  `mavis({ command: "session send", args: { session_id: "<sessionId>", content: "Continue with the follow-up requirement." } })`
- Ask and wait in one call — decide up front, because a second send is a new message, not a wait:
  `mavis({ command: "session send", args: { session_id: "<sessionId>", content: "What did you conclude?", sync: true } })`
- List current-profile MCP servers: `mavis({ command: "mcp list", args: {} })`
- Inspect an MCP server: `mavis({ command: "mcp get", args: { name: "docs" } })`
- Create an MCP server after the user explicitly requests or approves it:
  `mavis({ command: "mcp create", args: { name: "docs", transport: "streamable-http", url: "https://example.com/mcp", enabled: true } })`
- Append agent memory:
  `memory(target=main, operation=append, content="### <topic> (<date>)\nType: feedback\n<lesson>")`
  (see `references/memory.md`)

## Rule

涉及本技能列出的智能体、会话、记忆、MCP 配置、IM 路由或技能管理时，读取对应参考文档。
维护这些能力的使用说明时更新现有参考文档，保持同一操作只有一个说明来源。
