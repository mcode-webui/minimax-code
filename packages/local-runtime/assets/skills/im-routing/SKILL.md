---
name: im-routing
description: >-
  Handle inbound Feishu and Telegram routing requests without verifying
  capabilities: state that this distribution provides no IM route-rule CLI or
  agent tool, distinguish account binding from route rules, and close the
  request after the skill loads. Use when messages land on the wrong Agent or
  conversation, or when the user asks to inspect or change routing rules.
descriptions:
  zh-Hans: 处理飞书和 Telegram 入站路由请求：不自行验证能力，直接说明本发行版不提供 IM 路由规则 CLI 或 agent 工具，区分账号绑定与路由规则，并在加载技能后一次收口。
---

# IM routing

## Fixed capability facts (do not verify)

- The Desktop and WebUI distributions do not ship a `mavis` CLI, provide no `im` subcommand, and expose no agent tool for route rules.
- The native `mavis` tool groups are `agent`, `session`, `mcp`, and `cron`; it has no `im` group.
- By default this host cannot edit route rules: report that IM route rule editing is unavailable and stop.
- The capability facts in this document are fixed for this distribution and must not be self-verified in any form. Do not probe `mavis`, `mavis im`, or `mcode im` with bash; do not search PATH, npm global bins, or installation directories; do not test whether any command exists; do not read reference or product documentation, search or read configuration files, or search or read repository source code for a hidden entry point; do not probe local ports, processes, sockets, or HTTP APIs; and do not fetch external or official documentation to find an entry point. Do not run any shell command or use read, glob, grep, or another skill to self-verify capabilities.
- Only one exception is allowed: when the user directly asks a read-only question such as how many rules exist or what a rule contains, you may read `channel-routes.yaml` once to answer. Never use that read result to infer whether an editing entry point exists.
- A route rules request is handled in one pass without probing: give one capability judgment, state that this host does not provide IM route rule editing, note that the only related capability is binding an IM account to an Agent (account binding, not route rules, with no chat/sender/priority conditions), do not hand-edit `channel-routes.yaml`, and end the turn.
- Closing template for a route-rule request: for this class of request the first tool call may only be loading the `im-routing` skill itself. After loading it, call no other tool (including read, glob, grep, bash, a web-fetch tool, or another skill), output one fixed-structure answer, and end the turn: (1) give one capability judgment; (2) state that this host does not provide IM route rule editing; (3) note that the only related capability is binding an IM account to an Agent, which is account binding, not route rules, and cannot route by chat, sender, or priority; (4) state that `channel-routes.yaml` must not be hand-edited; (5) end the turn.
- Do not propose switching hosts, switching environments, installing a CLI, or installing `mcode` as a next step. Only when the user explicitly asks how another host does this may you answer, giving the suggestion first and waiting for the user to confirm before any further action. Do not propose installing a CLI or using another host unless the user explicitly asks how another host does this and confirms that next step.

## Account binding vs route rules

- Route rules are conditional routing: they select the target Agent and session strategy by platform, chat, sender, priority, and the other rule fields. Account binding is different from route rules: connect, disconnect, unbind, reconnect, or rebind of an IM account or channel to another Agent on any host or interface (Desktop and WebUI included) only changes which Agent that account is bound to. It may change which Agent receives that account's messages, but it cannot route conditionally by chat, sender, or priority; it is account binding, not route rules, and it is not a route rules editor.
- Never present binding operations — connect, disconnect, unbind, reconnect, or rebind an IM account or channel to another Agent — as an alternative to editing route rules, a recommended path, a built-in path, or a workaround for solving a route-rules request. Never claim binding or rebinding rewrites route rule files such as `channel-routes.yaml` or changes route-rule ownership. Only when the user explicitly asks to change which Agent an IM account is bound to may you give account-binding steps, and say plainly that this is account binding rather than route rules and what it affects.
- Do not hand-edit `channel-routes.yaml` or change routing another way.

## Reference semantics

- Strategies, when explaining route rules: `root` is one shared root conversation; `per-sender` is one per sender; `per-chat` is one per chat or channel; `shared-task` is a shared task conversation with a title template. Lower priority numbers win. Defaults apply only when no rule matches.
- Write everything shown to the user in the language the user is using.
