# Addendum 6 — cross-runtime revocation, real-shell files/host state and notification degradation

**Date:** 2026-12-15
**Baseline (unchanged):** the fixed
`miniapp-host-permission-environment-2026-12-15.md` and addenda 1–5. This note
records the follow-up round; it does not overwrite earlier fixed documents.

## 1. Cross-runtime permission revocation converges active run, observe and navigation

Two runtimes can share one data directory and account. A permission written by
one runtime used to reach the other runtime only on its next gateway call: the
other runtime's in-process `publish` never heard a write made in another
process, so an active `agent.run`, an open `session.observe` and a live
`host.navigation.subscribe` stayed alive until their own next call or teardown.

Implementation:

- `packages/local-runtime-v2/src/service/plugin-system/plugin/runtime/repository.ts`
  exposes `listMiniAppPermissionDenials()`, every stored `enabled = 0` row
  across packages and sources, translated to current public ids.
- `PluginMiniAppPublicationController` records its initial denial set and polls
  the shared SQLite rows every 250 ms (unref'd timer, cleared on `close()`).
  A changed set publishes one `MiniAppPermissionChange` per permission that
  actually moved; a local `setPermission` updates the same baseline before
  publishing so it is never published twice. Failures reading the store leave
  the previous baseline in place.
- The existing switch subscribers do the rest without a second code path:
  revoking `agent:run` aborts in-flight runs, revoking `session:read` cancels
  all observations, revoking `host:navigation.read` reaches the WebUI
  `watchMiniAppPermissions` stream, which ends the frame's navigation
  subscription with `permission_denied` and remounts device grants.

The 250 ms interval schedules polling; it is not a convergence deadline. Scheduling
and failed reads can delay convergence until a later successful read. A runtime
that is not running cannot be notified; its next call still reads the stored denial
from SQLite.

Evidence: `packages/webui/test/integration/miniapp-p6-browser.test.ts` —
"P6 cross-runtime permission revocation in two real runtimes and Chromium".
Two production WebUI hosts share one isolated temporary data directory (and
one local plugin fixture declaring `agent:run`, `session:read` and
`host:navigation.read`). The second host frames the Mini App in Chromium; its
page starts a real `agent.run` against a local hanging stub model (content
review answered locally, no paid model or credential), opens
`session.observe({all:true})` and subscribes to `host.navigation`. The first
runtime revokes all three permissions over its real WebSocket operation:

- the active run settles as `aborted`;
- the observe promise resolves cleanly (see §2);
- the navigation subscription ends with `permission_denied`, and a later
  `host.navigation.getState()` refuses with `permission_denied`;
- `listMiniAppPermissions` on the second runtime reports all three disabled.

## 2. Observe stream end is observable and resolves

The runtime already resolved an observation when it was cancelled by
`session:read` revocation, but the WebUI stream dispatch never closed the
one-request socket after the source ended, and the page bridge turned the
resulting transport close into a rejection with no code. The page promise
therefore stayed pending after the watch actually ended.

Implementation:

- `WebuiOperation.closesStreamOnEnd` opts a stream into closing its socket when
  its source ends normally. `watchMiniAppAgentObservations` sets it; ordinary
  `sendMessage` and other streams keep their existing socket lifecycle
  (measured by the existing `webui-service` multi-request test).
- `miniapp-agent-bridge.ts` treats `stream_closed` as a normal end
  (`finish(true)`) and other failures as rejections, matching Desktop's
  observe contract: resolve when the watch ended because it was cancelled, the
  session ended, the Mini App stopped or `session:read` was revoked; reject
  only when it could not start or failed.

Evidence: `packages/webui/test/unit/miniapp-agent-bridge.test.ts` ("settles an
observe cleanly when the runtime closes its stream") and the cross-runtime
browser case in §1 (observe resolves after another runtime revokes
`session:read`).

## 3. `device:notifications` is explained honestly in the permission panel

> **Historical record (2026-12-15).** This section records the copy and channel
> state at that date. The 2026-12-18 Mini App permission/notification batch
> superseded it: `device:notifications` now delegates through the WebUI host's
> browser-notification channel, and both the Mini App panel and the plugin detail
> read the current wording from
> `WEBUI_MINIAPP_NOTIFICATIONS_PERMISSION_NOTE` in
> `shared/contracts/miniapp-notifications.ts`. The quoted string below is the
> copy as of 2026-12-15.

`device:notifications` remains a declared, switchable permission, and the
iframe still carries no `notifications` allow entry because a cross-origin
Mini App cannot obtain the browser's Notification permission there and WebUI
has no host notification channel yet. The permission panel now says that
instead of implying the switch produces OS/browser notifications:

- `webuiMiniAppPermissionNote("device:notifications")` in
  `client/features/miniapp/projection/miniapp-view.ts` returns:
  `浏览器 WebUI 当前无法为 Mini App 提供系统原生通知；此开关仅保留声明状态，不会触发系统通知。`
- `MiniAppAppsList` renders it beneath the switch with
  `data-testid="miniapp-permission-note-device:notifications"`; other
  permissions carry no note.

No host notification channel was added. Delivering real native notifications
still needs a host channel (and, if desired, a bridge API), which is not
claimed here.

Evidence: `packages/webui/test/unit/miniapp-surfaces.test.tsx` (helper copy)
and the real-shell browser case in §4 (the permission panel shows the note,
the iframe has no `notifications` allow entry).

## 4. Real-shell workspace file → `fileHandlers` → `files` delivery and lifecycle

`packages/webui/test/integration/miniapp-p6-browser.test.ts` — "P6 workspace
file opening through fileHandlers in a real host and Chromium" — boots the
production host and built client, installs an isolated local fixture declaring
`fileHandlers: [{ id: "mesh", path: "/viewer", extensions: [".stl"] }]`, and
uses a real session workspace with `model.stl` and `part.stl`. It drives the
person's path: workspace panel → 查看文件 → file tree → file preview →
`在 P6 Files 中打开`. It proves:

- the Mini App opens at the handler route `/viewer` and receives the
  `files.subscribe` event `{handlerId: "mesh", files: [{path: <absolute
  workspace path>, name: "model.stl", extension: ".stl"}]}`;
- refreshing the view replaces the document; the new document re-subscribes
  and starts with an empty queue;
- switching back to the file tree and opening `part.stl` queues and replays
  the second event into the remounted presentation;
- stopping the Mini App removes the frame and leaves no stale delivery.

No real package used in the 14-package sweep declares `fileHandlers`; this
fixture case remains the real host+Chromium evidence for that path.

## 5. No-account real-shell host state operations and permission failure/revocation

`packages/webui/test/integration/miniapp-p6-browser.test.ts` — "P6 host
UI/navigation state operations and permission failure in the real shell" —
opens a local fixture declaring `host:["navigation.read"]` and
`device:["notifications"]` inline in the workspace panel (the surface that
carries shell host state). It proves with no account, credential or external
service:

- `host.ui.getState()` and `host.navigation.getState()` return the real shell
  state (`{theme, language}` and `{key, view, overlay}`); subscription updates
  flow from the shell.
- A real click in the framed page on `host.navigation.open({id: "settings"})`
  opens the shell's settings dialog (`{status: "opened"}`); the navigation
  subscription observes `overlay: {type: "settings"}` and then `null` after
  closing settings.
- Selecting 深色模式 in that dialog updates the shell document and pushes
  `{theme: "dark"}` to `host.ui.subscribe`.
- A second browser client reads the permission panel: the notification switch
  carries the honest browser-limitation note from §3, and the iframe's `allow`
  carries no `notifications`.
- Revoking `host:navigation.read` in the second client ends the live
  navigation subscription with `permission_denied`; subsequent
  `host.navigation.getState()` refuses with `permission_denied`, while
  `host.ui.getState()` still answers; re-enabling allows a new subscription to
  receive state again.

The no-gesture refusal for `navigation.open` cannot be falsified in Playwright's
headless Chromium because it reports `navigator.userActivation.isActive ===
true` on fresh pages; that refusal remains pinned by
`packages/webui/test/unit/miniapp-host-bridge.test.ts`. The real-shell case
exercises the positive user-gesture path.

## 6. Shared-origin risk and remaining integration items

Nothing in this round hides or changes the origin boundary recorded in
addendum 4/5 and `miniapp-isolation-boundary-2026-12-15.md`: loopback binds use
per-app `.localhost` origins; a published bind requires a configured per-app
domain (fail-closed) or an explicit `WEBUI_MINIAPP_ORIGIN_ISOLATION=shared`
opt-in that warns it is not a security boundary. Residual shared-origin risks
remain for the explicit `shared` path.

Still outside this worktree and to be wired after isolated integration: the
P3/P5d OS external-open seam (this branch keeps the browser download/copy
fallback only), the P2 connector/OAuth account entry, and official cloud
marketplace install paths. Real accounts, connectors, ASR/microphone/camera,
paid model turns, external tools/keys and remote published DNS/TLS/reverse
proxy remain unverified and are not claimed as passing here.

## 7. Verification on the current tree

Targeted automated evidence:

- `pnpm exec vitest run --config vitest.oss.config.mjs` on
  `miniapp-permission-repository.integration.test.ts`,
  `miniapp-permissions.test.ts`, `miniapp-update.test.ts`,
  `miniapp-agent-bridge.test.ts`, `miniapp-surfaces.test.tsx` — 5 files /
  95 tests passed.
- `pnpm exec vitest run --config vitest.oss.config.mjs
  packages/webui/test/integration/miniapp-agent-loopback.test.ts
  packages/webui/test/integration/miniapp-p6-browser.test.ts` — 2 files /
  10 tests passed (all six P6 browser cases including the three added here).
- `pnpm exec vitest run --config vitest.oss.config.mjs
  packages/webui/test/unit/webui-service.test.ts
  packages/webui/test/integration/miniapp-p6-browser.test.ts` — 2 files /
  112 tests passed; `webui-service` pins that non-opted streams still allow
  further requests on one socket.
- `pnpm typecheck:webui` passed (server/client/test programs).
- `pnpm build:webui` passed; presentation inventory accepted the changed
  `MiniAppAppsList.public.tsx` vocabulary via
  `pnpm check:webui-presentation --accept-review`.

No push, PR or merge to main was performed. Observed on the local tree (base
`24a4b01ad5cffb2028d868ca3474a8d07223398b` plus this round's local commit):

- `pnpm test:webui` — 342 passed files / 2 skipped files; 4963 passed tests /
  3 skipped tests.
- `pnpm exec vitest run --config vitest.oss.config.mjs` on
  `packages/local-runtime-v2/test/unit/miniapp`,
  `miniapp-manifest.test.ts`, `miniapp-permissions.test.ts`,
  `miniapp-permission-repository.integration.test.ts`,
  `miniapp-creation-workflow.integration.test.ts` and
  `webui-owner-host.integration.test.ts` — 52 files / 675 tests passed.
- `pnpm typecheck:webui` and `pnpm typecheck` passed.
- `pnpm build`, `pnpm check:standalone`, `pnpm build:webui`,
  `pnpm check:webui-boundary`, `pnpm check:webui-dependency`,
  `pnpm check:webui-presentation`, `pnpm check:webui-motion`,
  `pnpm check:webui-overlays`, `pnpm check:webui-feedback`,
  `pnpm check:source`, `pnpm check:doc-links`, `pnpm check:module-map`,
  `pnpm check:tsconfig` and `git diff --check` passed.
- `pnpm test:webui-package` passed after the smoke test's synthetic published
  bind (`WEBUI_HOST=0.0.0.0`, used only to exercise LAN credential admission)
  explicitly selected `WEBUI_MINIAPP_ORIGIN_ISOLATION=shared`; this keeps
  addendum 5's fail-closed published-bind behavior while making the package
  gate match the current contract. It is not a claim that the shared layout is
  a browser security boundary.

Unverified after this round: real remote published deployment/TLS/DNS/reverse
proxy, Firefox/WebKit/Safari, real accounts/connectors/OAuth, real model turns
and paid providers, real microphone/camera/ASR hardware, real OS notification
delivery, OS external open (P3 seam not integrated), and the other
external-service entries listed in the fixed baseline §5.2 and addendum 5.
