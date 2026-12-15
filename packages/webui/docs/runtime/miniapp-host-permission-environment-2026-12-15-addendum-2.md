# Addendum 2 — P4 H6–H9 implementation and baseline correction

**Date:** 2026-12-15
**Baseline (unchanged):** `miniapp-host-permission-environment-2026-12-15.md`
(SHA256 `c5693a9f5d1be42f693b5633c60feeefe54d2c1fe2fa8985ddb657e744dce9d5`)
and `miniapp-host-permission-environment-2026-12-15-addendum-1.md` (SHA256
`2bb584d7621c6d90c406fc1a60708d2f87fd3028b9026401920bf05315a2eb94`).
This addendum records a correction and the work done in the follow-up round; it
does not overwrite the original text.

## 1. Correction: `navigation.open` does not require `host:navigation.read`

The baseline H2 acceptance text says open "仅在用户手势且 `host:navigation.read`
开时". Desktop's source is narrower:

- `app/dist/main/modules/browser/miniapp-host.js` lines 147–160: `open` validates
  the request and target, checks `value.userActivated`, resolves the page/owner,
  and dispatches the open. It never calls `authorizeNavigation`.
- `miniapp-host.js` lines 97 and 123 call `authorizeNavigation` only for
  `getState` and `subscribe` on `module === 'navigation'`; lines 28–40 end those
  subscriptions on revocation of `host:navigation.read`.
- `app/dist/main/modules/browser/miniapp-host-preload.js` lines 175–190:
  `navigation.open` captures `isUserActivated()` synchronously, rejects
  `not_permitted` when it is false, validates the target, and invokes `OPEN`; it
  has no permission read.

The WebUI implementation follows Desktop: `host.navigation.getState/subscribe`
require `host:navigation.read`; `host.navigation.open` requires a user gesture
and an allowed target and returns `host_unavailable`/`not_permitted` otherwise,
without requiring the read switch. The baseline's "且 `host:navigation.read` 开"
phrase for `open` is superseded by this note. Evidence:
`packages/webui/test/unit/miniapp-host-bridge.test.ts` and
`packages/webui/test/unit/miniapp-page-shell.test.ts`.

## 2. P4-H6 — permission revocation and cross-client convergence

### Gaps found and fixed

1. **The permission operations were not registered on the live wire.**
   `listMiniAppPermissions` and `setMiniAppPermission` had handlers and client
   transport methods but no `registerOperation` entry in
   `packages/webui/src/server/operation/operations.ts`, so a real client got
   `unknown_operation`. The same review found `restartMiniApp` and
   `updateMiniApp` had the same missing registration. All four now register at
   the operation entry points.
2. **The client Mini App port slice omitted permissions.** `MINIAPP_KEYS` in
   `client/application/port-slices.ts` did not include
   `listMiniAppPermissions`/`setMiniAppPermission`, so the runtime slice dropped
   them and the permission panel could not work in a built client. Both and
   `watchMiniAppPermissions` are now in the key list; `miniapp-port-slices.test.ts`
   asserts them.
3. **Cross-client revocation now pushes.** Added the stream operation
   `watchMiniAppPermissions` end-to-end:
   runtime `MiniAppPluginControl.watchMiniAppPermissionChanges` (subscribes to
   the same `MiniAppPermissionSwitches.publish` used by gateways) →
   `ProcessLocalMiniAppApplication.watchPermissions` → local `CliService` →
   WebUI runtime port/harness → server handler/operation → wire
   `watchMiniAppPermissions` → client workflows, which patch the permission
   slice as frames arrive and stop the watch on dispose. A first frame is the
   current list; a no-op stored write publishes nothing, matching the gateways'
   view.
4. **In-flight semantics confirmed against Desktop.** `tool:call` and
   `connector:<provider>` read the switches at admission; a call already
   dispatched is not aborted by switching off, and the next call/list is
   refused. Tests added in `tool-gateway.test.ts` and `host-connector.test.ts`.
   Agent `run`/observe revocation and speech next-call refusal were already
   implemented; next-utterance speech refusal test added in
   `miniapp-speech.test.ts`.
5. **Host navigation revocation** was implemented in P4-H2 and remains covered
   by `miniapp-host-bridge.test.ts`; device grant remount on switch change is
   covered by `miniapp-surfaces.test.tsx`.

### Evidence

- Real host, two independent WebSocket clients: `miniapp-real-flow.test.ts` —
  "pushes a permission revoked by one client to another client's watch":
  enables a package declaring `host:["navigation.read"]`, `device:["microphone"]`;
  watcher receives initial list; writer calls `setMiniAppPermission(..., false)`;
  watcher receives the revoked list; a fresh read agrees; re-enable pushes the
  restored list.
- Runtime unit tests: `miniapp-permission-watch.test.ts` (initial list, filtered
  change, unsubscribe, failure); `cli-service-miniapp.test.ts`.
- Client: `miniapp-client-state.test.ts` (pushed list applies, dispose releases
  watch); `miniapp-port-slices.test.ts`.
- Real browser two-window UI acceptance is still **not done** (P6).

## 3. P4-H7 — shared-port isolation boundary

Implemented shim hardening (`route-shim.ts`): `document.cookie` + `cookieStore`,
`sessionStorage`, `caches`, `BroadcastChannel`, Service Worker registration
refusal, and `indexedDB.databases()` filtering, on top of the existing
fetch/XHR/WebSocket/EventSource/beacon/storage routes. The full boundary
assessment, residual same-origin risks (raw DOM, same-origin frames, workers,
`__Host-`/`__Secure-` cookies, no OS sandbox for the Node child), deployment
reason for keeping one shared port, host dependency inventory and test mapping
are in `miniapp-isolation-boundary-2026-12-15.md`. The bypass assertion in
`miniapp-bridge.test.ts` records that raw shared state is not claimed isolated.
Per-app independent loopback origins remain a deployment/architecture change
not made in this branch; real Chromium adversarial tests are unverified (P6).

## 4. P4-H8 — file preview/download and OS open fallback

- Existing workspace preview/download paths are retained (`WorkspaceFilePreview`,
  `WorkspaceMediaPreview`, `WorkspaceHtmlPreview`, `/workspace-file`,
  `browser-dom.downloadBlob`, etc.).
- H3's Mini App files/fileHandlers path is wired through the host-internal open
  broker; native OS opening is **not** implemented in this branch and depends on
  the P3/P5d external-open seam (allowlist, user gesture, audit).
- Added `WorkspaceFileFallbackAction.tsx` in the file preview toolbar: with a
  workspace file URL it renders a same-origin download link
  (`download=<basename>`); without one it renders a button that reports the
  browser limitation and tells the person to copy the path. Copy in
  `WEBUI_WORKSPACE_FILE_FALLBACK_COPY` states that the browser cannot call a
  system application. Tests: `workspace-file-fallback.test.tsx` (decision,
  download markup, unavailable markup/copy). Real OS external open is unverified
  and listed as a platform/real-environment gap.

## 5. P4-H9 — attention/title and lifecycle evidence

- Surface attention reporting (`reportMiniAppSurfaces` → runtime memory
  coordinator) was already implemented in P4-H1/H2; Desktop's
  `miniapp-attention.js` coalesces visible/hidden tab snapshots and is the
  counterpart of that stream (WebUI reports visible/hidden tabs with a client id;
  see `miniapp-client-state.test.ts`).
- Title propagation added: the injected route shim observes `document.title`
  (`MutationObserver` where available, otherwise initial/DOMContentLoaded read)
  and posts `mcode:miniapp:title` with a bounded title; the host validates
  sender/origin and `webuiMiniAppTitleEvent`, resets on plugin/presentation
  change, updates the iframe's accessible title, and on the standalone page sets
  `document.title`. Tests: `miniapp-bridge.test.ts` (title event emitted and
  bounded), plus existing sender-origin tests.
- Platform degradation: native `Notification` is not available to Mini App pages
  on this surface (`device:notifications` is not an accepted grant and the
  iframe carries no `notifications` allow entry; see
  `miniapp-surfaces.test.tsx`). The in-app title/tab attention is the remaining
  cue; there is no OS-native notification/tray/title effect. Real browser tab
  title/notification behavior is **not verified** (P6).
- Existing owner lease/port, supervisor/update/restart, memory/sleep, presentation
  lease and stop-elsewhere tests remain the evidence for lifecycle; this round
  did not introduce OS-level isolation claims.

## 6. Full-suite result and retained failure facts

- Full `pnpm test:webui` after this round's changes:
  **4930 passed / 3 skipped / 1 failed** (339 passed files, 1 failed file, 2
  skipped files; log `/tmp/p4-full-webui-final.log`). The single failure is the
  pre-existing `packages/webui/test/integration/agent-transcript.test.ts`
  "real agent rendering and recovery: transcript" timeout at line 904 waiting
  for the composer placeholder. A clean baseline (`2fec784d` scratch build)
  reproduced the same timeout (1 failed / 3 passed, log
  `/tmp/p4base-transcript.log`), so this branch did not cause it and does not
  claim a fix.
- The parent round's two failures are accounted for: the frozen path metadata
  fixture (`packages/webui/test/gates/fixtures/path-metadata-f00.json`) was
  completed for the branch's source additions and this round's
  `WorkspaceFileFallbackAction.tsx`; `webui-dependency-check.test.ts` and the
  focused dependency gate now pass. The remaining failure is the baseline
  transcript timeout above.
- Real Chromium/account/OS-open/accepted-hardware checks listed in baseline
  §5.2 remain **not verified**.
