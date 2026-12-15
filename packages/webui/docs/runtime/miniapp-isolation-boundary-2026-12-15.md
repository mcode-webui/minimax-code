# Mini App shared-port isolation boundary (WebUI)

**Date:** 2026-12-15
**Scope:** P4-H7 of the fixed baseline
`miniapp-host-permission-environment-2026-12-15.md` (SHA256
`c5693a9f5d1be42f693b5633c60feeefe54d2c1fe2fa8985ddb657e744dce9d5`), written
without changing that baseline or `addendum-1`.

This note records what the WebUI's single shared loopback listener does and does
not isolate across Mini Apps. It does not claim parity with Desktop's per-app
origin and Electron permission gate.

## Decision: one shared listener, hardened page views, explicit residual risk

`packages/webui/src/server/miniapp/proxy.ts` publishes every Mini App on one
listener (default port 49152) and routes `/ <segment>/…` paths to each app's
loopback upstream. This is the accepted architecture from ADR 0020 ("The proxy
is one listener for every Mini App") and commit `66ba9feb4`: a fixed single port
means a newly installed Mini App does not ask a deployment for a new firewall
rule or port forward. Replacing it with a port per Mini App (a real origin per
app) would require a deployment change (port range/wildcard loopback hostname)
and is **not** done in this branch.

Because the page's own origin is shared, the page script injected by the proxy
(`packages/webui/src/server/miniapp/route-shim.ts`) namespaces the browser
surfaces it can wrap. This is defence in depth for ordinary Mini App code; it is
not an origin boundary against hostile code. The shim is injected before the
page's own scripts and never fails a page: a browser that refuses one replacement
keeps the previous behaviour.

## Covered by the injected shim

| Surface | Behaviour | Evidence |
| --- | --- | --- |
| `fetch` | same-host requests receive `x-mcode-miniapp-route` | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `XMLHttpRequest` | same-host `open` stamps the route header | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `WebSocket` | same-host URL gains `mcode_route` | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `EventSource` | same-host URL gains `mcode_route` | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `navigator.sendBeacon` | same-host URL gains `mcode_route` | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `localStorage` | keys prefixed `mcode.miniapp.<pluginId>.` | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `sessionStorage` | same namespace, because tabs frame several Mini Apps on one origin | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `IndexedDB` | database names prefixed; `databases()` hides other apps' names | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `document.cookie` | reads only cookies under `mcode.<segment>.` and strips the prefix; writes prefix the cookie name with the same segment the proxy uses | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `cookieStore` | `get`/`getAll`/`set`/`delete` scoped with the same cookie prefix | `route-shim.ts` (best-effort wrapper; no dedicated unit test yet) |
| `caches` (CacheStorage) | cache names prefixed `mcode.miniapp.<pluginId>.cache.`; `keys`/`has`/`match` see only this app's caches | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `BroadcastChannel` | channel names prefixed `mcode.miniapp.<pluginId>.bc.` | `route-shim.ts`; `miniapp-bridge.test.ts` |
| `navigator.serviceWorker` | `register` rejects `service_worker_unavailable`; `getRegistration` answers `undefined`; `getRegistrations` answers `[]` | `route-shim.ts`; `miniapp-bridge.test.ts` |
| Root-absolute document URLs | rewritten under the app's path segment so module siblings stay routed | `proxy.ts`; `miniapp-proxy.test.ts` |
| Cookies on the wire | proxy renames upstream `Set-Cookie` names and forwards only the app's own prefix upstream | `proxy.ts`; `miniapp-proxy.test.ts` |

## Not isolated (residual same-origin risk)

These are properties of sharing one origin; the shim cannot turn them into a
security boundary:

1. **Raw same-origin DOM/storage access.** A page on the shared port can still
   obtain unwrapped APIs (for example the `Document.prototype` cookie getter, an
   unwrapped worker/blob document, or direct same-origin navigation to another
   Mini App's path) and read the shared backing store. The shim's own namespace
   maps are shared; a test in `miniapp-bridge.test.ts` explicitly asserts the
   raw backing store still contains another app's cookie so this is not reported
   as isolation.
2. **Frames and windows.** A Mini App can frame or open another Mini App's
   route on the same origin; same-origin SOP then applies between them. This is
   the strongest reason a per-app origin (or separate hostname) is the only real
   boundary.
3. **Workers and pre-existing registrations.** Service Worker registration is
   refused from the proxied document, and registrations are origin-wide, so a
   worker cannot be confined per app on this port. A Worker/SharedWorker loaded
   from a blob URL does not receive the shim. Any origin-wide registration made
   outside this document (or before this shim) remains shared. `navigator.serviceWorker`
   is also best-effort: a browser that refuses the method replacement keeps the
   original container.
4. **`__Host-` / `__Secure-` cookies.** A browser refuses a renamed cookie with
   one of these prefixes, so the proxy leaves those names unchanged. They remain
   shared on the shared origin. The shim hides unprefixed names from
   `document.cookie`, but the cookie itself is origin-scoped; the proxy's
   upstream forwarding only accepts the app's prefixed names, so such a cookie
   is not sent to any app's upstream unless its name carries that app's prefix.
   This is a known limitation of shared-port cookie isolation.
5. **Other same-origin state.** `window.name`, history/location, HTTP auth
   cache, browser cache entries, and same-origin `SharedWorker` registrations
   are not namespaced by the shim.
6. **Network and process containment.** The Node child is started by
   `node-runtime` with the current user's privileges. It is **not** an OS
   sandbox: it can read/write files the user can access, use the network under
   the user's permissions, and inspect its inherited environment and working
   directory. Desktop also is not a hard OS sandbox, but Desktop additionally has
   its per-app loopback origin and Electron permission gates. The proxy injects
   the loopback credential only server-side; the page never sees it
   (`proxy.ts`, `miniapp-proxy.test.ts`).

## Host dependency inventory

- **Node runtime / runner**: the repo's Node + `tsx` loader and the Mini App's
  own `artifacts.node` entry; owner lease and port registry live in
  `packages/local-runtime-v2/src/service/miniapp/process/`.
- **Plugin package storage/cache**: plugin import staging, local plugin directory,
  installed package cache and `plugin-data`; shared across clients that share a
  data directory (owned per plugin by `owner-lease.ts`).
- **MCP / Connector / Agent gateway**: host MCP servers and connector gateway are
  reached through the runtime's tool/connector gateways, not directly by the
  page; OAuth/accounts are P2/P6 external dependencies.
- **Host tools**: workspace files, speech ASR (`AmadeusAsrClient`), model
  providers, browser bridge and external tools are on-demand host capabilities;
  a host without one answers a capability refusal rather than silently
  succeeding.

## Verification status

- Unit tests: `packages/webui/test/unit/miniapp-bridge.test.ts`,
  `packages/webui/test/unit/miniapp-proxy.test.ts`,
  `packages/webui/test/unit/miniapp-operations.test.ts`.
- Real host proxy/integration evidence: `miniapp-real-flow.test.ts` starts the
  real host and fetches the Mini App's page through the real shared proxy (the
  existing "installs, lists, opens, serves its page and stops" case).
- Real Chromium same-origin attacker tests, a real service-worker registered
  outside the shim, and OS network/filesystem containment are **not verified**
  (P6 real-environment acceptance). Do not read the shim tests as proof of
  parity with Desktop's per-app origin isolation.
