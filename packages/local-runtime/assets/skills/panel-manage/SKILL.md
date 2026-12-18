---
name: panel-manage
description: >-
  Show something in the app's right-hand panel: a workspace file, optionally
  at a line, or the review view of the workspace changes. Use when the user asks to
  see, open, show or review a file or a diff.
descriptions:
  zh-Hans: 在桌面应用右侧面板里展示内容：打开工作区文件（可定位到行）、打开改动审查视图。用户要求查看文件或 diff 时使用。
---

# The right-hand panel

The panel is the surface the user reads files and diffs in. These tools change what
is on screen and nothing else: no file is written, no data changes, and repeating a
call is harmless.

Loading this Skill unlocked this group's tools for this conversation. Their
definitions are appended below the Skill text; read them there rather than searching
again.

## These tools only open a view

The panel tools open a file or the review view; there is no agent tool to close
the panel or its tab. Closing the panel is a user action in the app UI. If the
user asks you to close it, tell them to close it in the panel; never try to
close it by driving the UI, browser tabs, or the desktop app, and never inspect
the app bundle or source to look for a way.

## Open only when the user asked to look

Open the panel when the user asks to see, open, show, review or check something.
Do not open it for every file you deliver: finishing a task by writing three files
is not a request to display them, and taking over the user's panel mid-task is
disruptive. When you have just finished work and think a file is worth a look, say
so in words and let the user ask.

Pass the path the user means. A file opens in the Files tab, scrolled to `line` when
you give one; a directory opens the file tree at that folder instead. For the
workspace changes use the review tool, optionally focused on one changed file.

The review view needs Coding mode and a project folder that is a Git repository.
When it is unavailable, the review tool fails and names the missing condition.
Tell the user what is missing, and do not open a file or another view instead.

## The panel belongs to the window, not to you

The panel is shared by the whole window and shows whatever conversation is on
screen. When the conversation you are running in is not the one the user is looking
at, these tools refuse with `SESSION_NOT_ACTIVE` rather than switching the user
somewhere else.

When that happens, stop immediately and end the turn after one short message
to the user. Tell the user which conversation you are in (its session id), what
you wanted to show, and that the panel was left untouched, then let them decide
(for example, ask them to switch back to this conversation's tab and ask
again). Do not retry these tools, do not try to open or switch the conversation,
and do not investigate why the window refused: do not search logs, processes,
browser tabs, source code, or the desktop app bundle/asar, and do not use UI
automation or another tool to force the panel open. Switching the user's current
conversation is never the right way to satisfy a request to look at a file.

## When the app window cannot answer

With no window open these tools fail with `UI_UNAVAILABLE`. Tell the user the app
window needs to be open and stop; do not retry in a loop or investigate the app
bundle or source.

Write every message to the user in the language the user is writing in.
