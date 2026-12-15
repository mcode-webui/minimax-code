---
name: plugin-management
description: >-
  Discover official MiniMax Code plugins when the user asks whether a named
  service or Mini App is available, wants to use one, explicitly asks for
  plugin recommendations, or needs an unavailable integration for the current
  task. Search the official marketplace with search_plugins and report the
  plugins' real state. Mere mentions and questions explaining a service do not
  activate this workflow.
descriptions:
  zh-Hans: >-
    用户查询某项服务或 Mini App 是否可用、明确想使用或推荐插件，或当前任务缺少外部能力时使用。
    先复用已有能力；需要时用 search_plugins 查询官方市场，核对插件的实际状态。
    普通内容提及服务不触发此流程。
displayNames:
  zh-Hans: '插件管理'
---

# Plugin management

Find the capability that serves the user's current goal. Finding a related
marketplace item does not by itself make installation useful or timely.

## When to offer a setup card

- Reuse a known built-in tool or connected integration first.
- When a capability is missing, call `search_plugins` with the service name,
  brand or a concise capability phrase. Keep a user-named target in the first
  lookup and search distinct needs separately.
- Use the exact `plugin_name` returned by `search_plugins`. When a result is
  `recommendable: true` and it is not installed and enabled yet, call
  `request_plugin` directly with a short task benefit as `reason`. At most two
  cards per reply, one per distinct need.
- Never ask whether to show a card, install or connect through `ask_user`.
  Never ask the user to paste tokens, passwords or credentials in chat. Point
  to the plugin marketplace or settings in the reply text instead.
- A declined plugin is not offered again in the same conversation unless the
  user explicitly asks for it; then retry `request_plugin` with
  `user_requested: true`. A globally dismissed plugin (chosen through the
  card's "不再推荐" or the recommendation settings) cannot be overridden.
- A pending card already exists: do not create another or remind the user to
  choose it.
- The card offers the matching setup action (install, enable, connect) and its
  own decline choices. Showing the card installs nothing and authorizes
  nothing; the user's click starts setup.

## After the card is answered

- When the card reports the plugin ready, the conversation continues
  automatically. Follow the latest user intent with the plugin's actual tools,
  Skills or Mini App; do not replay a task the user has abandoned.
- A text refusal gets a brief natural reply, not another `request_plugin` call.

## Scope

Official marketplace preparation is available in local conversations. Custom
plugins, arbitrary MCP setup and account permission changes use their existing
management interfaces. Do not promise an operation the current environment does
not expose, and do not emit plugin links or delivered-file markup for
recommendations.
