# Bunny mode

Bunny is MiniMax Code's long-horizon coordinator agent ("AI Chief"). Instead of
scattering context across separate chats, it keeps one continuous main
conversation and organizes delegated work around it.

## Opt in

- `mcode --bunny` opens Bunny mode in the interactive terminal.
- `MCODE_TUI_DEFAULT_AGENT=bunny` makes Bunny the default agent for new sessions.
- Bunny is not in the ordinary agent roster (`showInAgentList: false`); it is a
  mode you choose, not a fourth built-in alongside the default agents.

## What changes

- The main conversation is long-lived: Bunny keeps it as the coordination record
  and uses its own library and spaces views for the work it manages.
- Delegated work is tracked as sessions and background tasks under that
  conversation; the transcript stays one story rather than one per delegate.
- It is an Agent persona, not a client: the TUI, the WebUI and `exec` still own
  their own surfaces.

## Boundaries

- Leaving Bunny mode does not delete the conversation; it remains a normal session
  in the rail.
- Bunny does not change model, permission or sandbox policy by itself; those stay
  the session's own settings.
- The coordinator's memory, spaces and library live in the runtime's Bunny
  service; the terminal panels are views over them.

## Where it lives

- Terminal surfaces: `packages/tui/src/tui/features/bunny/`.
- Runtime service: `packages/local-runtime-v2/src/service/bunny/`.
- CLI switch: `--bunny` in `packages/tui/src/cli/contract.ts`; the default-agent
  environment switch is read in `packages/tui/src/product-context.ts`.
