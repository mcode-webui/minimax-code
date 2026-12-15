# Addendum 5 — published per-app origins, real-shell package sweep and browser environment

**Date:** 2026-12-15
**Baseline (unchanged):** the fixed
`miniapp-host-permission-environment-2026-12-15.md` plus addenda 1–4. This
note records the follow-up round; it does not overwrite earlier fixed documents.
Where this note conflicts with addendum 4's “published binds keep the shared
path fallback”, this note supersedes it.

## 1. Published binds now require per-app origins or an explicit shared opt-in

The one-port architecture stays (ADR 0020): every Mini App is still served on
`WEBUI_MINIAPP_PORT`. The browser origin boundary is now configurable for a
published listener instead of silently falling back to the shared path layout.

### Configuration and deployment prerequisites

Environment variables (also documented in `packages/webui/README.md`):

- `WEBUI_MINIAPP_ORIGIN_ISOLATION`: `auto` (default), `per-app` or `shared`.
- `WEBUI_MINIAPP_ORIGIN_DOMAIN`: wildcard base DNS domain, for example
  `miniapps.example.com`. Each Mini App gets
  `<slug>-<sha256(pluginId):12>.<domain>` as its hostname.
- `WEBUI_MINIAPP_ORIGIN_SCHEME`: `https` (default when a domain is set) or
  `http`.
- `WEBUI_MINIAPP_ORIGIN_PORT`: browser-facing port when it is not the scheme
  default (`443`/`80`).

Resolution:

- Loopback bind with no domain → per-app `<app>.localhost:<port>` origins (as
  in addendum 4).
- Any bind with `WEBUI_MINIAPP_ORIGIN_DOMAIN` → per-app origins on that domain;
  the default scheme is `https`.
- Published bind with no domain:
  - `auto` (default) and `per-app` fail at startup with an actionable error
    naming `WEBUI_MINIAPP_ORIGIN_DOMAIN` and the explicit
    `WEBUI_MINIAPP_ORIGIN_ISOLATION=shared` alternative;
  - `shared` is accepted only as an explicit choice, emits a warning that the
    shared layout is **not a browser security boundary**, and ignores a
    configured domain with a warning.
- Domain values are validated before startup: scheme, port, path, wildcard,
  whitespace, IP literal, single-label and `localhost`/`.localhost` values are
  rejected with the variable name.
- Domain with `http` produces a TLS warning at startup.

Deployment prerequisites recorded in `packages/webui/README.md`: wildcard DNS
for the base domain, a wildcard TLS certificate terminated by a reverse proxy,
a reverse-proxy rule that preserves the `Host` header when forwarding to the
Mini App listener, `WEBUI_MINIAPP_ORIGIN_PORT` when the public port is not
443, and an `https://` WebUI page so the iframe is not mixed content. None of
those network/TLS prerequisites can be created or verified by this process;
startup checks only the configuration.

### Runtime behavior

- `originMode: 'host'` with a configured domain routes exclusively by the
  request `Host` header against the registered per-app hostnames. Unknown
  hosts (including the old `127.0.0.1` host), forged `X-Forwarded-Host` and
  route headers cannot select another app. The shared path prefix is not a
  cross-app route on a host origin.
- In host mode, any request with an `Origin` header must match that app's
  configured public origin (`scheme://hostname[:port]`); `POST`/preflight/
  WebSocket mismatches return `403 Forbidden Origin`. The proxy adds no CORS
  response headers and never turns on `Access-Control-Allow-Origin`.
- Published host mode, and any configured per-app domain (including a
  loopback bind behind a reverse proxy), still requires the WebUI per-start
  credential on HTTP and WebSocket upgrades unless `fullAccess`. The query
  credential redirects to a URL without it and sets a host-only cookie
  (`Path=/; SameSite=Strict; HttpOnly`, plus `Secure` when the origin scheme is
  `https`); the WebUI credential cookie and query are stripped before
  forwarding upstream on both HTTP and WebSocket upgrades.
- Browser `Sec-Fetch-*` request headers are dropped before forwarding in both
  path and host modes, matching Desktop's proxy header filter. This was found
  by the real-shell sweep: `email-workbench` rejects requests whose
  `Sec-Fetch-Site` is `cross-site`, so its first WebUI iframe load returned
  `403 FORBIDDEN` until the proxy stopped forwarding the WebUI-shell
  relationship as a Mini-App-origin relationship.

### Evidence and falsifiable tests

- `packages/webui/test/unit/miniapp-proxy.test.ts`:
  - environment parsing/validation and publication resolution (loopback,
    published fail-closed, domain, scheme/TLS warning, explicit shared
    warnings, invalid domains, invalid origin options);
  - published host-mode credential gate, redirect, host-only `Secure` cookie,
    per-app `viewUrl`, TLS default port and custom public port, and the same
    credential gate for a loopback bind with a configured domain;
  - Host-only routing (unknown host, loopback host, `X-Forwarded-Host`,
    cross-app path not routed away), no path fallback;
  - same-origin `Origin` enforcement on HTTP and WebSocket upgrades, forged
    `Origin` refusal, preflight refusal and absence of CORS headers;
  - `Sec-Fetch-*` stripping.
- `packages/webui/test/integration/miniapp-p6-browser.test.ts` still passes
  against the built client and real host.
- Not verified: an actual remote deployment with wildcard DNS, wildcard TLS
  certificate, reverse proxy preserving `Host`, and a remote browser. No
  deployment infrastructure was changed or exercised in this round.

## 2. Real local packages through the built WebUI shell (isolated data dirs)

Evidence: `/tmp/p6-real-shell-sweep.json` (SHA256
`83503838adc1d32faa3195ef95167a18953f71b5f2f522efee3b0748a4b2d7a6`,
14 records). Each of the 14 real packages (12 official cached packages copied
as local plugins into a fresh temporary data directory, 2 local packages from
the Desktop session workspaces) was booted with the production host and built
client in Chromium, driven through the actual shell: plugin management → 应用
row → 权限 panel → 打开 → 查看 standalone tab → Mini App iframe, then 停止.
No credentials/accounts were read, no model call was made, and all external
browser requests were intercepted; only `minimax-bot` attempted an external
request (`https://cdn.hailuoai.com`, blocked) and it still rendered.

Results (all 14):

- Catalogue row appeared, 打开 reached `running`, 查看 loaded the Mini App in
  the standalone shell on its per-app `.localhost` origin, and 停止 reached
  `stopped`. `email-workbench` initially returned `403 FORBIDDEN` in the
  iframe until the `Sec-Fetch-*` fix above; after the fix all 14 rendered.
- Both `window.miniapp` and `window.mcode.miniapp` were present; page titles
  reported through the host (for example `节点画布`, `邮箱工作台`,
  `MiniMax Pet`).
- **Window path:** `window.miniapp.window.getState()` resolved
  `{mode: 'inline'}` in the standalone shell for all 14; `host.ui.getState()`
  resolved `{theme: 'light', language: 'en'}` for all 14. None of the 14
  declares `hostAccess`, and `host.navigation.getState()` returned
  `NOT_PERMITTED` for all 14 (default-deny as expected).
- **Permission path:** 8 packages declare permissions and their real panel
  rows matched the runtime list (`ai-node-canvas`: `connector:matrix`,
  `agent:run`; `disk-insight`, `minimax-bot`, `minimax-photo`,
  `minimax-video`, `xinyu-daily`: `agent:run`; `email-workbench`:
  `connector:email_workbench_credentials`; `minimax-pet`: `session:read`).
  For each, toggling the first switch off in the shell wrote `enabled:false`
  through the wire, and toggling it back on restored `true`. The other 6
  packages declared none and rendered no switches. All 14 use legacy manifest
  fields and continue to expand correctly.
- **Agent path:** `agent.list()` was allowed for the packages declaring
  `agent:run` and returned the local agent catalogue; it returned
  `NOT_PERMITTED` for packages without agent access. `session.list()` returned
  `{sessions: []}` for `minimax-pet` (declares `session:read`) and
  `NOT_PERMITTED` for packages that declare `agent:run` without `session:read`;
  packages with no agent capability returned `RUNTIME_UNAVAILABLE`.
  `agent.models()` failed with `INVALID_ARGUMENTS` for `agent:run` packages in
  this provider-less isolated data directory (logs point at
  `stage: list-models`), and `NOT_PERMITTED` where agent access is absent; it
  was not treated as a working model catalogue. No `agent.run`/turn/paid model
  was triggered.
- **Files path:** `files.subscribe(listener, {onError})` succeeded and its
  `dispose()` completed for all 14; no `fileHandlers` are declared by these
  packages and no host file-open event was triggered. Real file-open delivery
  remains covered only by the existing fixture/unit tests.
- **External/account dependencies:** `tools.list()` answered
  `{ok:false, code:'AUTH_REQUIRED'}` for all 14 because the isolated data
  directory has no mcode-tools/account credentials; connector accounts,
  provider/model credentials, ASR hardware, WeChat DevTools, Amap key and
  local renderers remain unverified external dependencies. Initial page
  rendering did not exercise them.
- No page errors occurred; console warnings were limited to the WebSocket
  close warning when the tab was closed, one cross-origin autofocus warning
  in `email-workbench`, and legacy deprecation warnings from `minimax-pet`.

Official cached packages were installed by copying the cached package
directory into the temporary local plugin root and enabling it as a local
plugin. The cloud/official marketplace install mutation path
(`InstalledPluginSource.OFFICIAL` requiring login/cloud transport) was not
exercised.

## 3. Firefox / Safari environment check

- **Firefox: unavailable.** The system `/usr/bin/firefox` is a snap wrapper
  whose snap is not installed (`Please install it with: snap install firefox`),
  and Playwright's Firefox binary is not present in `~/.cache/ms-playwright`
  (no `firefox-*` directory, although `firefox.executablePath()` names a
  missing path). Firefox was not verified; `*.localhost` resolution and the
  WebSocket/bridge behavior there remain unverified.
- **Safari: unavailable.** Safari does not exist on this Linux host.
  Playwright's WebKit engine binary `webkit-2359` is present, but launching it
  fails because the host lacks system dependencies (`libevent-2.1-7t64`,
  `libavif16`, `libmanette-0.2-0` according to Playwright); no WebKit/Safari
  check was run.
- **Chromium: verified** with the installed Playwright Chromium builds; all
  real-shell and boundary evidence in this addendum is Chromium only.

## 4. Standalone build and gates

`release/webui-npm/bin/mcode-webui.mjs` and `scripts/run-webui-server.mjs`
both parse the new origin environment through the exported
`parseMiniAppOriginOptions` / `resolveMiniAppOrigin` functions, print the
resolved warnings, and pass the resolved mode/domain/scheme/port to the
registry. The standalone npm package is validated by the existing
standalone build gates:

- `pnpm build` — passed; `pnpm check:standalone` —
  `Standalone build dependency boundary passed.`
- `pnpm build:webui` — passed (`server inputs: 424; client inputs: 8962;
  total: 9363`); `pnpm check:webui-boundary` and
  `pnpm check:webui-dependency` passed.
- `pnpm typecheck:webui` (server, client and test programs) passed.
- `pnpm check:source` (7725 files), `pnpm check:doc-links` and
  `pnpm check:module-map` passed.
- Targeted Vitest run on the final tree passed: 8 files / 249 tests
  (`miniapp-proxy`, `miniapp-surfaces`, `miniapp-bridge`, `webui-service`,
  `miniapp-p6-browser`, `miniapp-real-flow`, `miniapp-ui-flow`,
  `miniapp-standalone-route`).

Unverified after this round: real remote deployment/TLS/DNS/reverse proxy,
Firefox/WebKit/Safari, real connector/model/ASR/accounts, native OS open
(P3 seam is not integrated in this workspace), and file-open event delivery
inside the real shell.
