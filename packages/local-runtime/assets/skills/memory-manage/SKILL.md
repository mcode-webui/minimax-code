---
name: memory-manage
description: >-
  Decide where a durable lesson belongs and write it there: project, Agent or
  user memory, plus topic files and cleanup. Use when something worth keeping
  across sessions was learned, when the user asks to remember or forget
  something, or when memory has to be read, corrected or restructured.
descriptions:
  zh-Hans: 判断长期经验该写进哪一层记忆并写进去：项目、智能体、用户记忆，主题文件与清理。
---

# Memory management

## Pick the scope first

Narrowest first, three questions:

1. Only true in this project? Project memory: the project's `AGENTS.md` for a
   rule every task needs, or a topic file it references for a domain rule.
2. Still true on a different project? Agent memory: reusable lessons private to
   this Agent.
3. Would the conclusion change for a different user? User memory: identity,
   preferences, communication style, persistent cross-project facts.

If none fits, keep it task-local. Pick exactly one durable layer; never
duplicate across layers. Appending to user memory requires a one-sentence
justification that holds across every project this user works on.

## What not to keep

Skip the write, or keep it task-local, when it is code structure recoverable
from the repository, git facts, a debugging recipe that belongs in code or
docs, standing policy already in `AGENTS.md`, transient task state, a raw
activity log, or a project-wide constraint that belongs in project memory
rather than in one Agent's private memory.

When the user asks to save a list, extract the durable part: the rule, the
surprise, the constraint, the pointer.

## Writing

- Use the `memory` tool with the matching `target` and `operation`: read/search
  to inspect, append/edit/create/write to change, delete only when the user asks
  for removal. `target=user` append requires a `reason`.
- Entries need a type line under the heading. Use `user` for how this user
  thinks and works, `feedback` for how you should behave next time (rule, why,
  when it applies), `reference` for where to look outside the repository. Save
  validated judgements as well as corrections.
- Appending does not deduplicate. To change or remove an entry, edit it in
  place, or rewrite the file when the change is a restructure.
- Keep topic files few and focused. Do not maintain a manual index of them.
- Write immediately when you learn something, and again before reporting
  completion.

## Reading and cleanup

- Memories are injected at the start of a session when memory is enabled.
  Topics appear as descriptions; read one when its description matches the
  task.
- Recalled memory is a hint, not proof. Verify a path, command, flag or
  endpoint still exists before relying on it, and when memory conflicts with
  what you see now, trust what you see and fix the memory.
- Write everything shown to the user in the language the user is using.
