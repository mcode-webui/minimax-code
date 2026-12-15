---
name: sidebar-view
description: >-
  Read the sidebar as the user sees it — the recent chats across Agents and the
  pinned area — pin or unpin one chat, project or Agent, reorder the pinned area, change
  how one Agent's chats are laid out, and mark a chat read or unread. Use when the user
  asks what is in their sidebar, or wants something pinned or ordered.
descriptions:
  zh-Hans: 按用户看到的样子读桌面侧栏（各 Agent 的最近对话和置顶区），置顶或取消置顶对话、项目或 Agent，调整置顶区顺序、改某个 Agent 的侧栏布局、标记已读未读。
---

# The sidebar view

This Skill is about the sidebar as a whole: the recent chats across Agents, and the
pinned area at the top. A project and its own chats belong to another Skill; load
that one when the user is talking about a project.

Loading this Skill unlocked this group's tools for this conversation; the unlock
lasts until the conversation's context is replaced. Their definitions are appended
below the Skill text; read them there rather than searching again.

## Reading the sidebar

Read before you answer. The sidebar is the user's own view of their work, so quote what
it actually shows — real titles, real Agents — instead of recalling earlier messages.
Long sidebars come back one page at a time; keep reading while there is more before you
claim you have seen everything.

## Pinning and unpinning

Pinning moves something into the pinned area at the top of the sidebar, which changes
what the user sees every time they open the app. Chats, projects and Agents all sit in
that one area together, and it has no limit on how many items it holds.

1. Read the sidebar first and take the real id of the chat or project the user means.
   For an Agent, pass its name: the id `sidebar_read` reports for a pinned Agent, or a
   name from `agent_list`.
2. If the user's wording matches more than one item, ask which one, naming each
   candidate as the sidebar shows it.
3. Pin or unpin to the state the user asked for. Repeating the same request changes
   nothing, so there is no need to check whether it is already in that state.
4. Confirm in one sentence what changed.

Pinning is reversible and cheap, so it does not need a confirmation prompt. Unpinning
something the user did not name does: ask first.

## Reordering the pinned area

The pinned order is a whole list, not a single move. Read the sidebar first and pass
every pinned item in the order the user asked for. Anything you leave out loses its
place, so an incomplete list drops items the user never mentioned out of the pinned
area's own ordering. When the user's request only names some items, say which order
you applied.

## Read state and layout

Marking a chat read clears the unread dot; marking it unread puts the dot back. Both
take the target state. Changing an Agent's sidebar layout switches that Agent between
chats grouped by project and a flat most-recent-first list — it changes what the user
sees every time they open the sidebar, so name the Agent and the layout you applied.
The WebUI does not expose a per-session read/unread marker or per-Agent layout
switching; there both calls fail with `UI_REQUEST_FAILED`. Tell the user those
controls are not available in this client instead of retrying.

## When the app window cannot answer

The read state and the layout live in the app window. With no window open they
fail with `UI_UNAVAILABLE`: tell the user the app window needs to be open, and do not
retry in a loop.

## What the user sees

The sidebar refreshes itself after a successful write. Do not tell the user to reload,
do not navigate them anywhere, and do not switch their current conversation.

Write every message to the user in the language the user is writing in.
