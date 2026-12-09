# Steering and queued messages

Both commands act on a session that is already busy, and neither is a new prompt.

## `/steer` — change the running Turn

`/steer <message>` delivers your message into the **running** Turn without
interrupting it. The Agent sees it as part of the current work; the message is
recorded as a steered user message in the transcript.

- Available while a Turn is live.
- If the Turn ends before consuming a steered message, the runtime commits it with
  the turn's teardown rather than dropping it; a transcript rewind removes both the
  Turn and that message.
- It is not `/stop`: the Turn keeps running, and it is not a queued send either.

## `/queue` — messages after the current response

`/queue` manages messages that should run **after** the current response:

- Sending while a Turn is live queues the message instead of interrupting.
- The command is available when a response is running or messages are waiting;
  removing or sending a queued item is done from the queue panel.
- A queued item becomes its own Turn when the current one settles, unless the
  session is rewound first. A queued item that a rewind drops never runs and is
  reported as no longer pending.

## Which one to use

| You want | Use |
| --- | --- |
| Add context to the work happening now | `/steer <message>` |
| Run something afterwards, in order | send it while the Turn is live, or `/queue` |
| Stop the current work | `/stop` |

Semantics live in the turn/queue application, not in the terminal view: see
`docs/product/tui-capabilities.md` for the command surface and the WebUI's
transcript behavior for the same events. The runtime paths are covered by the
capability suite; the WebUI queue panel is covered by the webui suite
(`packages/webui/test/unit/queue-panel.test.ts`).
