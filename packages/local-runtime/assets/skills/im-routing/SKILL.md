---
name: im-routing
description: >-
  Handle inbound Feishu and Telegram routing requests: determine whether this
  host can inspect or edit IM route rules, distinguish account binding from
  route rules, and close out route-rule requests directly because the Desktop
  and WebUI distributions provide no CLI or agent tool for it. Use when
  messages land on the wrong Agent or conversation, or when the user asks to
  change how a chat is routed.
descriptions:
  zh-Hans: 处理飞书和 Telegram 入站路由请求：判断本宿主能否查看或编辑 IM 路由规则，区分账号绑定与路由规则；Desktop 与 WebUI 发行版不提供路由规则编辑能力，遇到此类请求直接说明不可用并停止。
---

# IM routing

- The Desktop and WebUI distributions do not ship a `mavis` CLI, provide no `im` subcommand, and expose no agent tool for route rules. Do not probe `mavis`, `mavis im`, or `mcode im` with bash, and do not search PATH, npm global bins, or installation directories. By default this host cannot edit route rules: report that IM route rule editing is unavailable and stop.
- The native `mavis` tool groups are `agent`, `session`, `mcp`, and `cron`; it has no `im` group.
- A route rules request is handled in one pass without probing: give one capability judgment, state that this host does not provide IM route rule editing, note that the only related capability is binding an IM account to an Agent (account binding, not route rules, with no chat/sender/priority conditions), do not hand-edit `channel-routes.yaml`, and end the turn. Do not propose installing a CLI or using another host unless the user explicitly confirms that next step.
- Route rules are conditional routing: they select the target Agent and session strategy by platform, chat, sender, priority, and the other rule fields. Account binding is different from route rules: connect, disconnect, unbind, reconnect, or rebind of an IM account or channel to another Agent on any host or interface (Desktop and WebUI included) only changes which Agent that account is bound to. It may change which Agent receives that account's messages, but it cannot route conditionally by chat, sender, or priority; it is account binding, not route rules, and it is not a route rules editor.
- Never present binding operations — connect, disconnect, unbind, reconnect, or rebind an IM account or channel to another Agent — as an alternative to editing route rules, a recommended path, a built-in path, or a workaround for solving a route-rules request. Never claim binding or rebinding rewrites route rule files such as `channel-routes.yaml` or changes route-rule ownership. Only when the user explicitly asks to change which Agent an IM account is bound to may you give account-binding steps, and say plainly that this is account binding rather than route rules and what it affects.
- Do not hand-edit `channel-routes.yaml` or change routing another way.
- Strategies, when explaining route rules: `root` is one shared root conversation; `per-sender` is one per sender; `per-chat` is one per chat or channel; `shared-task` is a shared task conversation with a title template. Lower priority numbers win. Defaults apply only when no rule matches.
- Write everything shown to the user in the language the user is using.
