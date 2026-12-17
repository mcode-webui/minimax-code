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

- On a host that actually provides `mavis im`, use that CLI for route rules.
  Check that the command is present before relying on it; if it is absent,
  report that route management is unavailable in this host. The WebUI
  distribution provides connection and message-filter controls, not a route
  rules editor; those controls are not a substitute for route management.
  Do not assume `mcode` has an `im` subcommand or change routing another way.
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
