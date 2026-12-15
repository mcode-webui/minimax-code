---
name: session-dispatch
description: >-
  Start, continue or interrupt other conversations of this MiniMax Code app:
  create a new conversation with its first message, deliver a message into an
  existing one, or stop a running turn. Use when the user asks to hand work to
  another conversation, follow up on one, or stop one.
descriptions:
  zh-Hans: 让别的对话开始、继续或停下：新建对话并投递首条消息、给已有对话发消息、打断当前回合。
---

# Dispatching work to conversations

- Find the target conversation by listing first; the read tools this Skill
  brings along are enough.
- Create a new conversation only when the user explicitly asks for a new, fresh
  or separate one. A task you delegate stays a child of this conversation and
  reports back here; it never counts as a new conversation.
- The first message of a new conversation is required. When the result has to
  come back, say so inside that message and name this conversation, so the
  other one sends its result here.
- Without a workspace, a new conversation goes into the Agent's default working
  directory. It never inherits this conversation's directory; to open it in the
  current project, pass the absolute `workspace_dir` (or a project name when
  project listing is available). Creating a worktree requires a Git repository.
- Delivering a message returns as soon as it is admitted: an idle conversation
  starts a turn with it, a busy one reads it in the turn already running. A
  local conversation that answers sends its answer back to you as a
  cross-session message, so do not poll for it.
- `session_interrupt` stops only the target conversation's current turn; queued
  messages still run afterwards. It cannot target the calling conversation.
- Write everything shown to the user in the language the user is using.
