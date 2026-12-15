# Addendum 4 — per-app origin isolation, real-package sweep and full-suite status

**Date:** 2026-12-15
**Baseline (unchanged):** the fixed
`miniapp-host-permission-environment-2026-12-15.md` and addenda 1–3. This note
records the follow-up round; it does not overwrite earlier fixed documents.

## 1. Shared-origin risk and the chosen browser boundary

The earlier P6 browser evidence proved that the shared `127.0.0.1:<port>` layout
could be bypassed through raw browser APIs (the unwrapped `Document.prototype`
cookie getter saw every app's cookie and a same-origin iframe could read another
Mini App's DOM). Addendum 3 hardened the injected JS shim, but a JS shim in the
page is not a browser security boundary.

Options compared:

| Option | Browser boundary | Compatibility / blockers | Decision |
| --- | --- | --- | --- |
| One port per Mini App | Yes: distinct port is part of the origin | Breaks the single published-port architecture (ADR 0020): each app needs another firewall rule/port forward, port allocation can collide with the runtime's own Mini App port range, and all deployment docs point clients at one `WEBUI_MINIAPP_PORT` | Rejected for this branch |
| Per-app hostname on the one listener (`<name>.localhost:<port>`) | Yes: scheme + host + port is a distinct browser origin; SOP, cookie jar, localStorage/IndexedDB/CacheStorage, BroadcastChannel and Service Worker are enforced by the browser | Loopback only: browsers resolve `*.localhost` (RFC 6761) to loopback. Verified in Chromium and Node; Firefox/Safari are not verified here. A published bind (`0.0.0.0`/LAN) cannot use `.localhost` because a remote browser would resolve it to its own machine; that needs wildcard DNS + TLS for a deployment domain | **Chosen for loopback binds** |
| Sandboxed iframe without `allow-same-origin` | Opaque origin | Breaks storage, cookies, Service Worker, same-origin fetch and `postMessage` origin validation; would require a new Mini App API/runtime model | Rejected |
| Published-bind per-app hostname (`*.miniapp.example`) | Yes | Needs a wildcard DNS record for the deployment domain, a wildcard TLS certificate (HTTPS) and a reverse proxy/forwarding rule that preserves Host; none exist in this repository/deployment | Blocked; published binds keep the shared-path fallback with documented residual risk |

### Implementation

- `packages/webui/src/server/miniapp/proxy.ts`
  - `originMode: 'path' | 'host'` (default `path` for direct callers) and
    `miniAppOriginHostname(pluginId)` = `<sanitized slug>-<sha256(pluginId):12>.localhost`.
  - A host-mode listener routes only by the request `Host` header; the old
    shared `127.0.0.1:<port>/<plugin>/...` path returns 404 and there is no
    header/query/referer route fallback to cross apps.
  - Host-mode view URLs are `http://<app-host>:<port><surfacePath>` on the same
    listener port. Cookies are passed through with native names (no prefix
    rename/filtering), redirects and document URLs are not path-prefixed, and
    the per-app bridge script is served without the shared-origin route/storage
    shim.
- `packages/webui/src/server/miniapp/route-shim.ts`: `miniAppRouteShim(pluginId,
  { perAppOrigin: true })` only sets the page identity and reports the title;
  it does not wrap storage, cookies, fetch, sockets, caches, IndexedDB,
  BroadcastChannel or Service Worker.
- `packages/webui/src/server/miniapp/bridge.ts`: `miniAppPageBridge` carries both
  the shared-path script and `perAppOriginScript`; the proxy picks the latter in
  host mode.
- `packages/webui/src/server/miniapp/proxy-registry.ts`: `auto` isolation selects
  per-app hostnames on a loopback bind and the shared path layout on a published
  bind; `per-app`/`shared` can be forced. `WEBUI_MINIAPP_ORIGIN_ISOLATION` is
  accepted by both server launchers (`scripts/run-webui-server.mjs` and
  `release/webui-npm/bin/mcode-webui.mjs`) as a compatibility fallback.

### Evidence

- Unit: `packages/webui/test/unit/miniapp-proxy.test.ts` (per-app host routing,
  same port/different origins, 404 on shared path, forged route header ignored,
  native cookie names, root-relative URLs, per-app bridge selection);
  `miniapp-bridge.test.ts` (per-app shim leaves native APIs untouched and still
  reports title); `miniapp-surfaces.test.tsx` (registry shared fallback).
- Real Chromium + real host: `packages/webui/test/integration/miniapp-p6-browser.test.ts`
  now proves two Mini Apps have the same port but different `.localhost`
  origins; native localStorage keys are unprefixed; raw cookie getter on one app
  does not see the other app's cookie; CacheStorage/IndexedDB/BroadcastChannel
  are not shared; cross-origin iframe DOM access is blocked; cross-origin fetch
  is rejected; the old shared `127.0.0.1` path returns 404.
- Shared-path fallback remains available for published binds or browsers that do
  not resolve `*.localhost`; its residual same-origin risks remain exactly as
  recorded in `miniapp-isolation-boundary-2026-12-15.md` and are not claimed as
  isolated.

## 2. Real local packages sweep (isolated data directory, no credentials)

Each of the 12 official cached packages and the 2 local packages was copied
individually into a fresh temporary data directory (its own host boot, temporary
config with no providers/credentials, isolated plugin-data) and checked through
the real WebUI host and Mini App runner:

- **Wire sweep (`/tmp/p6-real-package-sweep.json`):** 14/14 enabled through
  `pluginManagement` and appeared in `listMiniApps`; 14/14 `openMiniApp`
  returned a per-app `.localhost` view URL and the real page was fetchable with
  HTTP 200 `text/html`, containing the `/__miniapp/<id>/bridge.js` script; 14/14
  stopped cleanly.
- **Permissions:** 8 packages declare permissions (`ai-node-canvas`:
  `connector:matrix`, `agent:run`; `disk-insight`, `minimax-bot`,
  `minimax-photo`, `minimax-video`, `xinyu-daily`: `agent:run`; `email-workbench`:
  `connector:email_workbench_credentials`; `minimax-pet`: `session:read`); each
  first permission was toggled off and back on with matching response state.
  The other 6 declare none (`cutline`, `repo-xray`, `self-drive-route-planner`,
  `wechat-miniprogram-preview`, `example-hello`, `calculator`). For all 14,
  writing the undeclared `device:notifications` was refused with
  `MINIAPP_PERMISSION_UNKNOWN`.
- **Chromium sweep (`/tmp/p6-real-package-browser-sweep.json`):** all 14 real
  pages rendered in Chromium from their per-app `.localhost` origins with HTTP
  200, `window.miniapp` and legacy `window.mcode.miniapp` present, no
  `pageerror`, and no external network requests (external requests were
  intercepted and aborted; all 14 reported an empty blocked-external list).
  Local-only UI states were observed where external dependencies are absent:
  `email-workbench` shows connector not synced, `self-drive-route-planner`
  shows 高德未连接, `wechat-miniprogram-preview` waits for a preview project,
  `minimax-video` waits for its video component download, `minimax-pet` loaded
  outside the WebUI frame reports `result_unknown` for window state,
  `minimax-photo`/`minimax-bot` show their local UI without any model turn.

Not exercised by this sweep: real connector accounts/OAuth, external keys and
tools (Amap, WeChat DevTools, video component download/ffmpeg), model turns,
speech/microphone/camera, and host-mediated window/agent/files interactions
inside the WebUI shell for each real package. The sweep did not read
credentials or trigger a model request.

## 3. Verification and full-suite tracking

Local commit: `6b1e896bb` (previous round) plus this round's local commit on
`feat/desktop-miniapp-p4`; no push, PR or merge.

- Targeted Mini App suites, typecheck, build, boundary/source/dependency/doc
  checks are recorded in the round report.
- Full `pnpm test:webui` on this revision: **4945 passed / 3 skipped / 0 failed**
  (342 passed files, 2 skipped files). The previous round's full-suite single
  failure (`browser-core-agent-actions.test.ts`, which passed alone on rerun) did
  not recur; it was tracked rather than treated as a full-suite pass.
