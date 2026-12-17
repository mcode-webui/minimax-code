---
name: cron-manage
description: >-
  Manage scheduled tasks in this MiniMax Code app: create a recurring or
  one-time task, list tasks, inspect one, update, pause, resume or delete one.
  Use when the user asks for something to happen later or on a schedule, or
  asks about tasks that already run.
descriptions:
  zh-Hans: 管理本机定时任务：新建周期或一次性任务、查看任务、修改、暂停、恢复、删除。
---

# Scheduled task management

- Create a scheduled task only when the user asks for one. Follow-up on the
  work of the current conversation is a self reminder, not a scheduled task.
- Clarify unclear task content or timing with the user before creating
  anything. Do not create a task to find out what the user meant.
- For a task that will archive a project's chats, remove a project, enable or
  disable a plugin or uninstall a plugin, the user must have named both the
  object and the operation. Copy the user's words into the task prompt verbatim.
  When they were vague, ask before creating the task; do not turn a vague
  request into a specific operation on their behalf.
- Choose the conversation a task runs in from the task itself, not from a
  default. Reuse one conversation across runs when a run builds on earlier
  runs; start a new conversation on every run when each run stands alone.
- A dedicated task-owned conversation is created on the first run and reused
  after that. Describe it that way to the user.
- Write the task prompt as instructions for a fresh run: state the intended
  result and when follow-up is complete. A run has no memory of this
  conversation beyond what the prompt and its conversation carry.
- Never repeat a successful creation, and never re-create a task only because
  its response was cut.
- Pausing keeps the task and stops future runs; resuming starts them again.
  Prefer pausing over deleting when the user is unsure.
- Deleting a task stops future runs and keeps the run history and the
  conversations. Say so before deleting, and ask the user first.
- Read the task back after a change and report what it now says. Report every
  failure with the task it belongs to.
- Write everything shown to the user in the language the user is using.
