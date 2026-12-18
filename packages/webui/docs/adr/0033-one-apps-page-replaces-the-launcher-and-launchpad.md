# One apps page replaces the launcher and the standalone Launchpad

**Status:** Accepted and implemented.
**Date:** 2026-12-18.

The primary rail had two entries for the same Mini App catalogue: the 应用
popover launcher and a Launchpad row. Creation and ideas lived on a separate
`/launchpad` document, while installed apps and their lifecycle actions lived in
the plugin catalogue's Mini App management area. A person had to know which of
the three entries owned which action, and the same catalogue read was rendered
by more than one business surface.

The 应用 row in the primary rail is now the only entry. It opens one unified
apps page owned by the Mini App business. The page has two presentations of the
same catalogue and the same commands:

- **Stack** (the default): a five-card fan with the selected app's cover,
  name, description, open action and a dock for switching between apps. The
  selected card is local display state; side-card click, the previous/next
  controls, the dock and the arrow keys change it.
- **Grid**: a creation hero with a direct composer, ideas from recent
  conversations, creation records, publish, search and a three-column card
  grid. Each card carries the app's real state, enable switch, open action and
  overflow menu (open, standalone view, stop, restart, update, permissions,
  enable/disable and uninstall).

Switching presents the same selected app in the other presentation; neither
mode keeps a second catalogue or a second set of commands. Both read the Mini
App owner (`miniapp-workflows.ts`) and the Launchpad commands
(`use-miniapp-launchpad.ts`). Opening an app still starts it through the Mini
App owner and frames it in the selected session's workspace panel, or opens
the standalone document when the home page has no session. Another client's
ownership still blocks opening while leaving the stop action reachable.

The old rail popover launcher, the `/launchpad` document and route, the plugin
catalogue's Mini App management area, and their unused bindings and styles are
removed with no alias or redirect. The conversation workspace's Mini App picker
stays: choosing an app for the current tab is a conversation-scoped action and
keeps its own tab surface. The creation records remain a projection of the Launchpad
service; the service does not gain a second client-side owner.

This decision amends ADR 0020 only in the clauses that placed an apps area
inside the plugin catalogue and gave the Launchpad document its own page; the
hosting, bridge, presentation-lease and one-owner-per-app decisions in that
record still stand.
