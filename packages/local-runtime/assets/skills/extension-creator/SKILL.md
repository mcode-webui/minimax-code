---
name: extension-creator
description: |
  Create, preview, inspect and withdraw a plugin extension in the WebUI: a status band above the
  message box (short status, progress, buttons) and a side-panel view of its own. Use when the user
  asks for a band, status strip, side view or button contributed by an extension. Use the
  `extension` tool; this Host exposes it only in interactive WebUI conversations.
---

WHERE TO WRITE IT. Call `extension` with
`{ "action": "init", "pluginId": "<id>", "title": "<Title>" }` (`pluginId` is a plugin name such as
`sprint-board`). Write only under the returned `packagePath`; init does not overwrite files you
already edited. Init writes:

- `.minimax-plugin/plugin.json`: `name = pluginId`, `"hooks": ["hooks/hooks.json"]`
- `hooks/hooks.json`: `{ "modules": ["./register.tsx"] }`, exactly that one entry
- `hooks/register.tsx`: a working example

An extension package has no `package.json` and no dependencies. In this WebUI host, `register.tsx`
is one TypeScript file with **one** `export const register` (or `export function register`) and no
`import`/`export` other than that declaration. It is executed in a `node:vm` context after built-in
TypeScript type stripping. JSX is **not** available yet: build nodes with the provided `h()` helper:

```ts
type On = (event: string, matcher: Record<string, unknown>, hook: (ctx: any, event: any) => unknown) => void;

export const register: (on: On) => void = (on) => {
  on("ui.render", { site: "above-prompt" }, (ctx) => {
    const count = Number(ctx.state.get("count") ?? 0);
    return h("Box", { direction: "row", gap: "s", align: "center" }, [
      h("Tag", { label: "sprint", tone: "accent" }),
      h("Button", {
        label: "Count " + count,
        onPress: () => { ctx.state.set("count", count + 1); },
      }),
    ]);
  });
};
```

WHAT IT CAN DRAW. `h(type, props?, children?)` builds
`{ type, props, children: [...] }`. Allowed elements: band `Box`, `Text`, `Button`, `Tag`,
`Spinner`, `Progress`, `Link`; side view adds `Markdown`, `Code`, `Svg`, `Input`, `Select`,
`Switch`. Strings are plain text. Nodes accept `key`, `props` and `children`. Callback props
(`onPress`, `onInput`, `onSubmit`, `onSelect`, `onChange`) stay functions inside the hook and are
turned into opaque handles by the host. The renderer currently paints Box/Text/Tag/Button/
Spinner/Progress/Link/Markdown/Code/Svg; Input/Select/Switch render a fallback.

SITES. Register at most one hook per site:

- `on("ui.render", { site: "above-prompt" }, async (ctx) => tree)` draws a row above the message
  box. Return `undefined` to hide it.
- `on("ui.render", { site: "pane", id: "board" }, async (ctx) => tree)` draws a side view when
  opened with `await ctx.ui.open({ id: "board", title: "Board" })`. A button's `onPress` usually
  opens it. `ctx.ui.close(id)` removes it.

CONTEXT. `ctx.state.get(key)` / `ctx.state.set(key, value)` keep in-memory state for the active
preview. `ctx.ui.open({ id, title })`, `ctx.ui.close(id)`, `ctx.ui.invalidate()` and
`ctx.ui.toast(text)` are available. `ctx.session.id` and `ctx.config.pluginId` identify the
conversation and package. Only one `ui.render` per site; the event name is `ui.render`.

PREVIEW AND INSPECT. `{ "action": "preview", "pluginId": "<id>" }` validates and activates the
current package for this conversation; later previews replace the active activation. Edits are
not live until preview is called again. The band and side view redraw when the WebUI reads or a
button is pressed. `inspect` returns `source` diagnostics/entries, `preview` metadata and
`runtime` diagnostics. `withdraw` removes the active band and side views; the files stay.

WHAT THIS HOST DOES NOT DO YET. No JSX/TSX compilation, no package imports, no bundled MCP
servers, no `/` commands, no `session.start`/turn-end hooks, no `above-prompt-list` or backdrop/
theme sites, no installed tier, and `{ "action": "test", "pluginId": "<id>" }` returns the
`EXTENSION_TEST_UNSUPPORTED` diagnostic instead of running `hooks/*.test.tsx`. Call `preview`
after each edit and use `inspect` to read diagnostics. Read diagnostics and apply their `fix`.

CHECKLIST. 1. One module with `register`. 2. Every hook sits at top level of `register`, with a
literal event and matcher. 3. `preview` returns `activated`; band appears; button press updates
state. 4. `withdraw` removes it.
