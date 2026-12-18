# IM

Use this doc for the IM routing boundary. The Desktop and WebUI distributions do not ship a `mavis` CLI, provide no `im` subcommand, and expose no agent tool for route rules. Do not probe `mavis`, `mavis im`, or `mcode im` with bash, and do not search PATH, npm global bins, or installation directories. By default this host cannot edit route rules: report that IM route rule editing is unavailable and stop. The native `mavis` tool groups are `agent`, `session`, `mcp`, and `cron`; it has no `im` group. A route rules request is handled in one pass without probing: give one capability judgment, state that this host does not provide IM route rule editing, note that the only related capability is binding an IM account to an Agent (account binding, not route rules, with no chat/sender/priority conditions), do not hand-edit `channel-routes.yaml`, and end the turn. Do not propose installing a CLI or using another host unless the user explicitly confirms that next step.
Route rules are conditional routing: they select the target Agent and session strategy by platform, chat, sender, priority, and the other rule fields. Account binding is different from route rules: connect, disconnect, unbind, reconnect, or rebind of an IM account or channel to another Agent on any host or interface (Desktop and WebUI included) only changes which Agent that account is bound to. It may change which Agent receives that account's messages, but it cannot route conditionally by chat, sender, or priority; it is account binding, not route rules, and it is not a route rules editor.
Never present binding operations — connect, disconnect, unbind, reconnect, or rebind an IM account or channel to another Agent — as an alternative to editing route rules, a recommended path, a built-in path, or a workaround for solving a route-rules request. Never claim binding or rebinding rewrites route rule files such as `channel-routes.yaml` or changes route-rule ownership. Only when the user explicitly asks to change which Agent an IM account is bound to may you give account-binding steps, and say plainly that this is account binding rather than route rules and what it affects.
Do not hand-edit `channel-routes.yaml` or change routing another way.

The `mavis im` command line applies only to other hosts that actually provide that CLI; the Desktop and WebUI distributions do not provide it. No executable `mavis im` examples are documented here for this host, and agents must not run them to discover whether they exist.

## Semantics (explanatory only)

Route rules are conditional routing rules. A rule has an id, a platform and a target Agent; selectors narrow it to a chat type, a chat, or a sender; behaviour options choose the conversation strategy, a title template, a priority, and whether a mention is required. Lower priority numbers win, and defaults apply only when no rule matches.

Session strategies:

- `root`: one shared root session (legacy `main` is normalized to `root` on intake)
- `per-sender`: one session per sender
- `per-chat`: one session per chat/channel
- `shared-task`: shared task session with a title template

## Use This Doc When

- inbound IM traffic is landing on the wrong agent
- you need to answer a route-rule request in this host (report unavailable and stop)
- you need to confirm that account binding is not route rules
