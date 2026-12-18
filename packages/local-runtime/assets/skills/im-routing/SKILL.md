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

- Route rules are managed only through `mavis im` on a host that actually
  provides that command. Check that the command is present before relying on
  it; if it is absent, report that route management is unavailable in this
  host.
- The WebUI distribution provides only IM connection binding (IM 接入),
  message-filter controls, and per-channel Agent binding or rebinding; it has
  no route rules editor. Those controls are not a route rules editor and are
  not a substitute for route management. When `mavis im` is absent, do not
  present WebUI IM connection binding or rebinding a channel to another Agent
  as an alternative way to edit route rules, and never claim that rebinding a
  channel rewrites route rule files such as `channel-routes.yaml` or changes
  route-rule ownership for a clientName.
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
