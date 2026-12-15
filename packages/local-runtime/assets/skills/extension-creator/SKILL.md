---
name: extension-creator
description: |
  Create, preview, inspect, test and withdraw a plugin extension in the WebUI: a status band above
  the message box (short status, progress, buttons) and side panes that open as workspace panel
  tabs (interactive forms, switches, selects, links and SVG). Supports TSX/JSX or h(), package-
  relative modules and the extension SDK. Use when the user asks for a band, status strip, side
  pane, form or button contributed by an extension. Use the `extension` tool; this Host exposes it
  only in interactive WebUI conversations.
---

WHERE TO WRITE IT. Call `extension` with
`{ "action": "init", "pluginId": "<id>", "title": "<Title>" }` (`pluginId` is a plugin name such as
`sprint-board`). Write only under the returned `packagePath`; init does not overwrite files you
already edited. Init writes:

- `.minimax-plugin/plugin.json`: `name = pluginId`, `"hooks": ["hooks/hooks.json"]`
- `hooks/hooks.json`: `{ "modules": ["./register.tsx"] }`, exactly that one entry
- `hooks/register.tsx`: a working TSX example using the SDK
- `hooks/register.test.tsx`: a working example test

MODULES AND COMPILATION. Packages are compiled by the host with esbuild (automatic JSX runtime);
you do not add `package.json` or install dependencies. The entry module is the one path in
`hooks/hooks.json`; it must stay under `hooks/`. It may import other package files with relative
paths (`./components/board`, `../ui/counter`). The only other imports allowed are the extension
SDK specifiers:

- `@minimax/mcode-plugin-extension` — `defineState`, `ELEMENT_NAMES`, `TREE_LIMITS`
- `@minimax/mcode-plugin-extension/ui` — `Box`, `Text`, `Markdown`, `Code`, `Tag`, `Button`,
  `Input`, `Select`, `Switch`, `Spinner`, `Progress`, `Link`, `Svg`
- `@minimax/mcode-plugin-extension/jsx-runtime` — injected by the automatic JSX transform

Type-only imports (`import type`) may use the SDK too. Bare imports of Node builtins or npm
packages, dynamic `import()`, `@jsx`/`@jsxImportSource` pragmas, symlinks and paths outside the
package are rejected with `EXTENSION_IMPORT_FORBIDDEN` or `EXTENSION_PACKAGE_INVALID`.

TWO AUTHORING STYLES. Prefer JSX:

```tsx
import { defineState } from "@minimax/mcode-plugin-extension";
import { Box, Button, Input, Tag, Text } from "@minimax/mcode-plugin-extension/ui";

export const state = defineState({ count: { default: 0 }, name: { default: "" } });

export const register = (on: any) => {
  on("ui.render", { site: "above-prompt" }, (ctx: any) => (
    <Box direction="row" gap="s" align="center">
      <Tag label="sprint" tone="accent" />
      <Text>Count {ctx.state.get("count")}</Text>
      <Button
        label="Open board"
        onPress={async () => {
          await ctx.ui.open({ id: "board", title: "Board" });
        }}
      />
    </Box>
  ));
  on("ui.render", { site: "pane", id: "board" }, (ctx: any) => (
    <Box direction="column" gap="s">
      <Input
        label="Name"
        value={ctx.state.get("name")}
        onInput={(value: string) => ctx.state.set("name", value)}
      />
    </Box>
  ));
};
```

`h(type, props?, children?)` is also supported for code without JSX; it builds the same tree.
`export const register` (or `export function register`) is required. `on()` calls must run during
`register`; register at most one `ui.render` hook per site (one `above-prompt`, one per pane id).

WHAT IT CAN DRAW.

- Band site (`above-prompt`): `Box`, `Text`, `Button`, `Tag`, `Spinner`, `Progress`, `Link`, `Svg`.
- Pane site (`pane`): all band elements plus `Markdown`, `Code`, `Input`, `Select`, `Switch`.
- Interactive props: `Button.onPress`, `Input.onInput` / `onSubmit` (string value), `Select.onSelect`
  (selected option value), `Switch.onChange` (boolean checked). Callbacks receive that value; a
  button press passes no value. `Link.href` only follows `http(s)` URLs; other values render text.
- `Svg.source` must start with `<svg>` and is limited to 131,072 characters, 4,096 px width/height,
  and no active markup (`<script>`, `<foreignObject>`, event handler attributes, `javascript:`,
  external `<link>`/`<object>`). It is drawn as an `<img>` data URL, never inline HTML.
- Layout props on `Box`: `padding`, `paddingX`, `paddingY`, `gap` (`none|xs|s|m|l|xl` or px),
  `direction`, `align`, `justify`, `wrap`, `grow`, `shrink`, `border`, `radius`, `background`,
  `width`, `scrollX`. Text props: `text`/children, `size`, `weight`, `tone`, `background`,
  `truncate`, `mono`, `tabular`. Button props: `label`/children, `tone`, `size`, `disabled`,
  `variant`, `role` (`dismiss` draws a close control). Tree limits: 1,000 nodes, depth 24,
  200 KiB, 10,000 characters per text value.

SITES AND WORKSPACE PANES. `on("ui.render", { site: "above-prompt" }, async (ctx) => tree)` draws a
row above the message box; return `undefined`/`null` to hide it. `on("ui.render", { site: "pane",
id: "board" }, async (ctx) => tree)` renders a pane opened with
`await ctx.ui.open({ id: "board", title: "Board" })`. Open panes appear as tabs in the workspace
panel (the same right-side panel as files/terminal); `ctx.ui.close(id)` or closing the workspace
tab removes the pane. `ctx.ui.toast(text)` records a toast entry and `ctx.ui.invalidate()` asks for
a redraw.

CONTEXT AND STATE. `ctx.state.get(key)` / `ctx.state.set(key, value)` keep in-memory state for
the active preview; `state = defineState({ key: { default: value } })` declares initial values.
`ctx.session.id` and `ctx.config.pluginId` identify the conversation and package. Values stored in
state must be plain JSON data. Console output is captured (bounded) and shown by `inspect`.

PREVIEW, INSPECT, TEST, WITHDRAW.

- `preview` validates, compiles and activates the package for the conversation. The active preview
  is persisted for the session (including open panes) and restored when the runtime restarts;
  a new `preview` replaces it, and an invalid reload keeps the previous valid activation.
  Preview requires user approval per the `extension` permission rule.
- `inspect` returns `source` diagnostics/entries and digest, `preview` metadata (`stale` when
  source changed since activation, open panes) and `runtime` diagnostics, captured console and the
  isolation description. Use it after edits.
- `test` compiles and runs every `hooks/**/*.test.tsx` (also `.test.ts`, `.test.jsx`, `.test.js`)
  in an isolated worker. Import the test SDK from `@minimax/mcode-plugin-extension/testing`:

  ```tsx
  import { expect, find, mount, press, test } from "@minimax/mcode-plugin-extension/testing";
  import { register } from "./register";

  test("counts presses", async () => {
    const site = await mount({ register, site: "above-prompt" });
    expect(find(site, { text: "Count 0" })).toBeDefined();
    await press(site, { label: "Count 0" }); // Button label
    expect(find(site, { label: "Count 1" })).toBeDefined();
  });
  ```

  `mount({ register, site: "pane", id: "board" })` returns a site with `tree()`, `state()`,
  `effects`, `diagnostics` and `advance()`. `find`/`findAll` match `{ type, label, text, key }`;
  `press(site, queryOrResult, value?)` dispatches Button/Switch/Select/Input gestures and re-renders.
  `expect(value)` supports `toBe`, `toEqual`, `toBeTruthy`, `toBeDefined`, `toContain`, `toMatch`
  and `.not`. Each test has a deadline; a hung test fails and later tests still run. The report has
  `passed`, `failed`, per-file tests and errors; a failing test makes the tool call an error.
  Testing a package via `sourcePath` outside the conversation's dev directory asks approval.
- `withdraw` removes the active preview and its persisted record. Deleting the session removes the
  dev package directory.

SECURITY BOUNDARY (HONEST). Extension code runs in a separate Node child process started with the
Node permission model (`--permission`: no filesystem read/write, no `child_process`, no
`worker_threads`), a minimal environment, a memory cap and a supervisor that kills it on timeout
or crash. Inside that process it runs in a `vm` context with string/wasm code generation disabled
and no host functions or host objects injected. This replaces the old in-process `node:vm` call
and is much narrower, but it is **not** a complete security sandbox; do not describe `vm` as one
and do not treat untrusted third-party code as OS-isolated. Sessions and packages still need
normal review.

WHAT THIS HOST DOES NOT DO YET. No bundled MCP servers, no `/` commands, no `session.start` or
turn-end hooks, no `above-prompt-list`, backdrop or appearance/theme sites (appearance extensions
are out of this round), no installed tier, no full Desktop SDK services (model/prompt/agent
requests, commands, persistent store services, theme tokens), no generated editor types, and no
full Desktop authoring trace UI. A preview reload after source changes is explicit (`preview`
again); `inspect` reports `stale`. Read diagnostics and apply their `fix`.

CHECKLIST. 1. `init` created the package; edit only under `packagePath`. 2. One entry module with
`register`; relative imports stay inside the package; no bare imports or dynamic imports.
3. `test` passes `hooks/*.test.tsx`. 4. `preview` returns `activated`; the band appears; pressing a
button updates state; opening a pane shows a workspace tab with working controls. 5. `withdraw`
removes the band and panes.
