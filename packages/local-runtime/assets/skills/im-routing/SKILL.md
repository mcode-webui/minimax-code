---
name: im-routing
description: >-
  Configure how inbound Feishu and Telegram chats reach MiniMax Code: inspect
  the bridge status, list, add, test, update and delete route rules, and set the
  default route. Use when messages land on the wrong Agent or conversation, or
  when the user asks to change how a chat is routed.
descriptions:
  zh-Hans: 配置飞书和 Telegram 入站消息怎么进 MiniMax Code：查看桥接状态、路由规则的增删改查与试跑、默认路由。
---

# IM routing

- Route rules are conditional routing: they select the target Agent and session
  strategy by platform, chat, sender, priority, and the other rule fields below.
  They are managed only through `mavis im` on a host that actually provides
  that command. Check that the command is present before relying on it; if it
  is absent, this host cannot edit route rules. Report that route management is
  unavailable in this host.
- Account binding is different from route rules. Connecting, disconnecting,
  unbinding, reconnecting, or rebinding an IM account or channel to another
  Agent on any host or interface (Desktop and WebUI included) only changes
  which Agent that account is bound to. It may change which Agent receives
  that account's messages, but it cannot route conditionally by chat, sender,
  or priority: it is account binding, not route rules, and it is not a route
  rules editor.
- When `mavis im` is absent, never present binding operations — connect,
  disconnect, unbind, reconnect, or rebind an IM account or channel to another
  Agent — as an alternative to editing route rules, a recommended path, a
  built-in path, or a workaround for solving a route-rules request. Never claim
  binding or rebinding rewrites route rule files such as `channel-routes.yaml`
  or changes route-rule ownership.
- Only when the user explicitly asks to change which Agent an IM account is
  bound to may you give account-binding steps; say plainly that this is account
  binding rather than route rules and explain its effect. Do not package
  binding as a solution to route rules or per-rule routing.
- Do not assume `mcode` has an `im` subcommand, do not manipulate route state
  files directly, and do not change routing another way.
- Inspect before changing: read the bridge status, the current rules and the
  defaults, so you can say what will change.
- A rule needs an id, a platform and a target Agent. Selectors narrow it to a
  chat type, a chat, or a sender. Behaviour options choose the conversation
  strategy, a title template, a priority, and whether a mention is required.
- Strategies: `root` is one shared root conversation; `per-sender` is one per
  sender; `per-chat` is one per chat or channel; `shared-task` is a shared task
  conversation with a title template.
- Lower priority numbers win. Defaults apply only when no rule matches.
- Dry-run a rule against a platform, chat type and sender before relying on it,
  and report whether the event would be routed and by which rule.
- State the rule and its effect, wait for the user when the change is not what
  they asked for explicitly, then apply it and read the rules back.
- Write everything shown to the user in the language the user is using.
