# Addendum 3 — P6 item evidence, real-browser boundary checks and transcript fix

**Date:** 2026-12-15
**Baseline (unchanged):** `miniapp-host-permission-environment-2026-12-15.md`
(SHA256 `c5693a9f5d1be42f693b5633c60feeefe54d2c1fe2fa8985ddb657e744dce9d5`),
`miniapp-host-permission-environment-2026-12-15-addendum-1.md`
(SHA256 `2bb584d7621c6d90c406fc1a60708d2f87fd3028b9026401920bf05315a2eb94`)
and `miniapp-host-permission-environment-2026-12-15-addendum-2.md`. This note
records the P6 round; it does not overwrite any fixed document.

## 1. P6-1 — 14-item fixture and capability matrix

`packages/webui/test/fixtures/desktop-miniapps.json` fixes the 14 local
Desktop Mini Apps: 12 official cached packages and 2 local packages
(`example-hello`, `calculator`), 13 adaptable and 1 platform-limited
(`minimax-pet`). `minimax-stocks` is explicitly excluded because only its
`plugin-data/liveboards` directory exists and it has no package manifest.

`packages/webui/test/integration/desktop-miniapps.test.ts` materialises every
recorded manifest in a temporary package and runs the product's own
`readOptionalMiniAppContribution` and `declaredMiniAppPermissions` over it. It
asserts surface/window fields, legacy agent access, connector and MCP
declarations, expanded permission ids, the pet limitation and the exclusion
reason. The fixture states that a passing fixture check is **not** real-entry
or external-service acceptance.

### self-drive version conflict (resolved from package manifests)

The cached `self-drive-route-planner` package is internally inconsistent:

- `miniapp/miniapp.json` has no `version` field;
- `.minimax-plugin/plugin.json` says `0.8.4` (matching the runtime install
  state `0.8.4` and the original e712 inventory `0.8.4`);
- `package.json` says `0.8.2`.

The fixture records the plugin-manifest version `0.8.4` and keeps
`packageJsonVersion: "0.8.2"` plus a `versionConflict` record for review. The
earlier handoff figure `0.8.2` came from `package.json`, not the plugin
manifest.

## 2. P6-2/P6-3 — real host + real Chromium paths completed locally

`packages/webui/test/integration/miniapp-p6-browser.test.ts` boots the
production WebUI host and built client, installs local fixture packages and
drives Chromium. It proves these user paths:

- **Permissions display and revocation:** a package declaring grouped
  `permissions` shows the public ids (`agent:run`, `session:read`, `tool:call`,
  `device:microphone`, `device:camera`, `host:navigation.read`) in two browser
  clients' permission panels; toggling one in one browser pushes the new state
  to the other browser through the real watch stream; re-enabling pushes back;
  an undeclared write (`device:notifications`) returns the runtime's
  `MINIAPP_PERMISSION_UNKNOWN` refusal; the standalone frame starts with
  `allow="microphone; camera"` and is replaced with `allow="camera"` when
  another browser revokes `device:microphone`.
- **Pet degradation:** the `minimax-pet` manifest (including
  `frame:false/transparent/alwaysOnTop/skipTaskbar/clickThrough`) opens in an
  ordinary browser presentation, the page's floating-window request is answered
  with `clickThrough:false` and a browser-internal fixed box within the
  viewport, and the app can be stopped and uninstalled without a crash.
  Desktop pet semantics (native frameless/transparent/always-on-top/skip-taskbar
  window and click-through) are not preserved.
- **Shared-port boundary in Chromium:** localStorage, `document.cookie`,
  CacheStorage, IndexedDB, BroadcastChannel and Service Worker refusal behave
  as the shim intends across two real pages on the shared origin; same-origin
  fetch routes to the page's own app; a page-supplied route header cannot
  redirect it; a cross-prefix wrapped request is refused by the proxy.

These are **local fixture packages**, not the 14 real Desktop packages. The
following remain unverified and are not claimed as passing:

- opening/installing the 14 real cached packages individually in Chromium;
- real connector accounts (`matrix`, `email_workbench_credentials`) and OAuth
  credentials;
- real Amap key/network (`self-drive-route-planner`), WeChat DevTools
  (`wechat-miniprogram-preview`), local rendering/ffmpeg and external services
  (`minimax-video`), real model turns and external MCP/tool endpoints;
- real microphone/camera/ASR hardware, real notification permission, and
  browser-native window/tray semantics;
- OS native opening: the P3 branch `feat/desktop-plugin-lifecycle-p3`
  (`9212183b9`) is not integrated in this workspace, so the P4-H8 OS-open seam
  remains unwired; it must be wired after integration without writing across
  workspaces.

## 3. P4-H7 — real-browser same-origin checks and safe fixes

Real Chromium confirmed the residual same-origin risks and motivated two
defence-in-depth fixes that do not change the shared-port architecture:

1. **Route header override (`route-shim.ts`):** the page fetch wrapper now
   always overwrites `x-mcode-miniapp-route` with its own plugin id (a page
   could previously keep a forged header to route to another app) and preserves
   a `Request` object's headers when `init.headers` is absent. Unit test:
   `miniapp-bridge.test.ts`.
2. **Route conflict refusal (`proxy.ts`):** a request whose path prefix names
   one Mini App while its stamped header/query hint names another (or whose
   header and query hint disagree) is answered with HTTP 403 and never
   forwarded upstream, including on the WebSocket upgrade path. Unit test:
   `miniapp-proxy.test.ts`.

These fix concrete bypasses through the wrapped request APIs, but the shim is
still **not a security boundary**. The real-browser test records two residual
bypasses that remain true on the shared origin:

- `Document.prototype`'s raw cookie getter sees both Mini Apps' namespaced
  cookies;
- a same-origin iframe loaded from one Mini App lets that page read the other
  Mini App's document DOM.

Workers/blob pages without the shim, `__Host-`/`__Secure-` cookies, and the
Node child having the current user's OS privileges remain as recorded in
`miniapp-isolation-boundary-2026-12-15.md`. Per-app independent loopback origins
would require the deployment architecture change not made in this branch.

## 4. `agent-transcript` baseline timeout — root cause and fix

The pre-existing `agent-transcript.test.ts` failure ("real agent rendering and
recovery: transcript") was reproduced. After a turn settled, the runtime issued
its autonomous next-message-suggestion model call; the test's model stub
matched the conversation text and replied with the same assistant response, so
the composer displayed a prompt suggestion. That clears the composer
placeholder by design and duplicated the response text, causing the test's
placeholder locator to time out and its strict text locator to find two nodes.

The test now answers the suggestion request with an abstention (`无`) and uses
the composer's stable `[data-webui-composer-input]` hook instead of its
placeholder. Assertions and timeouts were not relaxed; the recorded failure was
a test-fixture collision, not a product regression.
