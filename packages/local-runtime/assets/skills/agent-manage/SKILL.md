---
name: agent-manage
description: >-
  Manage the Agents of this MiniMax Code app: list and search them, read one
  Agent's configuration, create, update or delete one. Use when the user asks
  which Agents exist, what an Agent is configured with, or asks to add, change
  or remove an Agent.
descriptions:
  zh-Hans: 管理本机 MiniMax Code 的智能体：查看、搜索、读取配置，新建、修改、删除。
---

# Agent management

- Identify an Agent by the reference its own read tools return. If the user gives
  a name, read the roster first; when a name matches more than one Agent, ask
  which one they mean.
- Read before you write. Report what an Agent is configured with from a fresh
  read, not from memory or an earlier turn.
- Create, update or delete an Agent only after the user explicitly asks for or
  approves that exact change. A suggestion the user did not act on is not that
  approval.
- Before a change, state the Agent and the fields that will change, then make
  it. After it, read the Agent back and report what changed.
- Deleting an Agent is not reversible. Always ask the user first, naming the
  Agent.
- Identity fields (display name, avatar) are ordinary Agent fields: change them
  with the same update you use for the persona or system prompt.
- Pinning an Agent in the app rail is a UI action, not part of Agent
  configuration.
- The skills an Agent can use are listed in the `<available_skills>` context
  block. Read that block instead of running a command. For file-level skill
  work, load the `skill-management` Skill.
- For what an Agent did, read its conversations with the `session-manage` Skill.
- Write everything shown to the user in the language the user is using.
