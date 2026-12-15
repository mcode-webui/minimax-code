import http from 'node:http';
import net from 'node:net';
import { createHash } from 'node:crypto';
import { type Readable } from 'node:stream';

import { isWebuiMiniAppOpenPath } from "../../shared/contracts/miniapp.js";
import { MINIAPP_SPEECH_MAX_AUDIO_BYTES } from "@mavis/shared/miniapp-speech";
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

import { isLoopbackHost } from "../access-policy.js";
import {
  credentialCookie,
  credentialFromCookie,
  credentialMatches,
  type WebuiCredential,
} from "../credentials.js";
import {
  MINIAPP_ROUTE_HEADER as ROUTE_HEADER,
  MINIAPP_ROUTE_PARAM as ROUTE_PARAM,
  miniAppRouteSegment,
} from "./route-shim.js";

/**
 * The Mini App's real origin and the credential its own guard demands.
 *
 * Server-only by construction: it arrives from the runtime port capability and never travels further
 * than this module. The client is given `viewUrl`, which points at this proxy instead.
 */
export interface MiniAppProxyTarget {
  readonly pluginId: string;
  readonly upstreamOrigin: string;
  /** The runtime-selected page the client should frame, including its query. */
  readonly surfacePath: string;
  /**
   * The origin-relative page the Agent named, when it named one.
   *
   * It replaces the declared surface for this presentation, exactly as it does
   * in the shipped runtime: the path is resolved against the Mini App's own
   * origin, and this proxy forwards paths unchanged, so the page the client
   * frames here is the page the Mini App serves there.
   */
  readonly path?: string;
  readonly credential: string;
  /** Request header the upstream guard reads the credential from. */
  readonly credentialHeader: string;
}

export interface MiniAppProxy {
  /** What the client frames. Never the Mini App's own origin. */
  readonly viewUrl: string;
  readonly port: number;
  close(): Promise<void>;
}

/**
 * The page bridge the proxy injects into the Mini App's document.
 *
 * The proxy owns the seam — which document, where the tag goes, what headers survive — while the script
 * itself belongs to the bridge, which knows what `window.mcode.miniapp` exposes.
 */
export interface MiniAppPageBridge {
  /** Absolute path on the proxy origin that serves the script, e.g. `/__miniapp/<plugin>/bridge.js`. */
  readonly path: string;
  readonly script: string;
  /**
   * The script served when this Mini App owns a hostname origin of its own.
   *
   * On a per-app origin the browser's own origin boundary provides storage,
   * cookie and request isolation, so the route/storage shim is not injected;
   * the page bridge (and its title reporter) is the same. Absent on a
   * path-mode listener or on a test bridge that only supplies `script`.
   */
  readonly perAppOriginScript?: string;
}

/**
 * One Mini App's registration on the shared listener.
 *
 * The target is what the runtime issued for this launch; the bridge is the
 * script the proxy injects into the document it serves for this plugin.
 */
export interface MiniAppSpeechRequest {
  readonly pluginId: string;
  readonly pcm: Uint8Array;
  readonly signal: AbortSignal;
  readonly onPartial: (text: string) => void;
}

/**
 * The Host ASR path behind the proxy's speech route.
 *
 * The proxy owns the page's origin and credential gate; the handler owns the
 * provider, the microphone switch and the size ceiling's policy. A handler that
 * refuses throws with a `code` the page can act on.
 */
export interface MiniAppSpeechHandler {
  transcribe(input: MiniAppSpeechRequest): Promise<string>;
}

export interface MiniAppProxyRegistration {
  readonly target: MiniAppProxyTarget;
  readonly bridge?: MiniAppPageBridge;
  readonly speech?: MiniAppSpeechHandler;
}

/**
 * The port every Mini App is published on.
 *
 * One port for all of them, so a Mini App that arrives in the store does not
 * ask the deployment for another firewall rule and another port forward. The
 * Mini Apps are told apart by the path they are served under, not by the port
 * they answer on.
 */
export const DEFAULT_MINIAPP_PROXY_PORT = 49_152;

/**
 * The hostname a Mini App owns on a per-origin loopback listener.
 *
 * A subdomain of `localhost` is reserved as loopback by browsers (RFC 6761),
 * so one listener can serve every Mini App on its own origin without asking
 * the deployment for another port. The digest keeps ids that sanitise to the
 * same slug apart, and the label stays a single valid DNS label.
 *
 * A published listener passes the configured base domain instead, so each app
 * owns `<label>.<base-domain>` on the same port. That requires the deployment
 * prerequisites recorded in `packages/webui/README.md`: wildcard DNS for the
 * base domain, a wildcard TLS certificate, and a reverse proxy that preserves
 * the `Host` header when forwarding to this listener.
 */
export function miniAppOriginHostname(pluginId: string, baseDomain = 'localhost'): string {
  const domain = baseDomain === 'localhost' ? 'localhost' : normalizeMiniAppOriginDomain(baseDomain);
  const slug =
    pluginId
      .toLowerCase()
      .replace(/[^a-z0-9-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 32) || 'app';
  const digest = createHash('sha256').update(pluginId).digest('hex').slice(0, 12);
  const hostname = `${slug}-${digest}.${domain}`;
  if (hostname.length > 253) {
    throw new TypeError('A Mini App origin hostname exceeds the DNS 253-character limit');
  }
  return hostname;
}

/**
 * A base domain for per-app origins, normalized or rejected with a reason.
 *
 * The wildcard origin scheme puts each app on its own subdomain, so the
 * deployment needs control of the whole domain: a wildcard DNS record and a
 * wildcard TLS certificate. Values that could not be used that way — a scheme,
 * port, path, wildcard, IP literal, single label or loopback-only
 * `localhost` — are refused here rather than silently producing unreachable
 * origins later.
 */
export function normalizeMiniAppOriginDomain(raw: string): string {
  const domain = raw.trim().toLowerCase().replace(/\.$/u, '');
  if (domain.length === 0) {
    throw new TypeError(
      'The Mini App origin domain must be a multi-label DNS domain such as miniapps.example.com',
    );
  }
  if (
    domain.includes('://') ||
    domain.includes('/') ||
    domain.includes(':') ||
    domain.includes('*') ||
    /\s/u.test(domain)
  ) {
    throw new TypeError(
      'The Mini App origin domain must be a bare DNS base domain such as miniapps.example.com (no scheme, port, path or wildcard)',
    );
  }
  if (domain === 'localhost' || domain.endsWith('.localhost')) {
    throw new TypeError(
      'The Mini App origin domain cannot be localhost or .localhost: remote browsers resolve those to their own machine; configure a real wildcard DNS base domain',
    );
  }
  const labels = domain.split('.');
  if (labels.length < 2) {
    throw new TypeError(
      'The Mini App origin domain must be a multi-label DNS domain such as miniapps.example.com',
    );
  }
  for (const label of labels) {
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label)) {
      throw new TypeError(
        `The Mini App origin domain contains an invalid DNS label: ${label}`,
      );
    }
  }
  if (/^\d+$/u.test(labels[labels.length - 1] ?? '') || domain.length > 253) {
    throw new TypeError(
      'The Mini App origin domain must be a DNS domain name, not an IP literal, and at most 253 characters',
    );
  }
  return domain;
}

/**
 * The query parameter and cookie name the proxy's gate reads.
 *
 * The name is namespaced so it cannot collide with a parameter the Mini App
 * itself serves, and the proxy strips it from the path it forwards.
 */
const PROXY_CREDENTIAL_PARAM = "webui_credential";

// How a request that names no Mini App says which one it belongs to.
//
// A Mini App's own page asks its server for `/api/…` and `/styles.css` —
// root-absolute paths, because that is how it was written against its own
// origin. Under one shared port those paths reach the proxy without saying
// whose they are, so the page says so itself: the bridge stamps a header on
// the requests it makes, and the browser's own `Referer` names the document a
// subresource came from. The names live with the page half of that contract.

/** The path segment the proxy serves a plugin's bridge script under. */
const BRIDGE_SEGMENT = "__miniapp";

const FRAME_BLOCKING_HEADERS = ['x-frame-options'] as const;
const CSP_HEADER = 'content-security-policy';

/** One Mini App's route on the shared listener. */
interface MiniAppRoute {
  readonly pluginId: string;
  /** The path segment this Mini App is served under. */
  readonly segment: string;
  readonly upstream: URL;
  readonly credential: string;
  readonly credentialHeader: string;
  readonly bridge?: MiniAppPageBridge;
  readonly speech?: MiniAppSpeechHandler;
  /** Present only on a host-origin listener. */
  readonly originHostname?: string;
  /**
   * The browser origin this Mini App owns on a host-origin listener, used to
   * enforce same-origin `Origin` headers for writes.
   */
  readonly publicOrigin?: string;
}

/**
 * The shared Mini App listener.
 *
 * One port, every Mini App on it. A registration is a route on that listener,
 * and the routes are told apart by the path segment the Mini App is served
 * under (`/<pluginId>/…`).
 *
 * The trade-off is explicit: Mini Apps that used to have an origin each now
 * share one, so their `localStorage` and `IndexedDB` are the same store. The
 * bridge namespaces that storage per plugin, and the proxy namespaces the
 * cookies a Mini App sets, so two Mini Apps do not read each other's state.
 */
export interface MiniAppProxyHost {
  /** The port the listener answers on. */
  readonly port: number;
  /**
   * Registers a Mini App, replacing the route it already had.
   *
   * The handle it returns closes that registration only: the listener stays
   * up, because the next Mini App is served on the same port.
   */
  register: (registration: MiniAppProxyRegistration) => Promise<MiniAppProxy>;
  /** Closes the listener and every route on it. */
  close: () => Promise<void>;
}

/**
 * How a Mini App is registered on the shared listener.
 *
 * The handler registers through it, and a test substitutes it to observe which
 * target a launch produced without owning the published port.
 */
export type MiniAppProxyStarter = (
  registration: MiniAppProxyRegistration,
) => Promise<MiniAppProxy>;

export interface MiniAppProxyHostOptions {
  /**
   * The address the listener binds. Defaults to the loopback interface.
   *
   * A listener bound beyond loopback is published, and then it carries the
   * same gate the WebUI service has: the credential arrives in the framed
   * URL's query or in the cookie the frame response sets.
   */
  readonly host?: string;
  /** The port to bind. Defaults to {@link DEFAULT_MINIAPP_PROXY_PORT}. */
  readonly port?: number;
  /**
   * The WebUI's per-start credential, for a listener bound beyond loopback.
   *
   * The proxy injects the Mini App's own credential upstream, so a published
   * listener without this gate would hand that credential to anyone who can
   * route to the port.
   */
  readonly credential?: WebuiCredential;
  /** Explicitly omit the WebUI token gate; upstream Mini App credentials stay internal. */
  readonly fullAccess?: boolean;
  /**
   * How Mini Apps are separated on the one listener.
   *
   * `path` is the legacy shared-origin layout (`/<plugin>/...`), which requires
   * the page shim and cannot give the browser an origin boundary. `host` gives
   * each Mini App its own hostname on the same port, so the browser's
   * same-origin policy is the boundary. Defaults to `path` for direct callers;
   * the registry selects `host` for a loopback bind and for a configured
   * published origin domain.
   */
  readonly originMode?: 'path' | 'host';
  /**
   * The base domain per-app hostnames are served under in `host` mode.
   *
   * Defaults to `localhost`, which browsers resolve to loopback. A published
   * listener must configure a real DNS base domain (for example
   * `miniapps.example.com`); its wildcard DNS, TLS and Host-preserving reverse
   * proxy are deployment prerequisites, not things this process can create.
   */
  readonly originDomain?: string;
  /** The browser-facing scheme for per-app origins. Defaults to `https` for a configured domain, `http` for `localhost`. */
  readonly originScheme?: 'http' | 'https';
  /**
   * The browser-facing port for per-app origins, when it is not the scheme
   * default. A reverse proxy that terminates TLS on a non-default port sets
   * this together with `originScheme: 'https'`.
   */
  readonly originPort?: number;
}

/**
 * Starts the shared Mini App listener.
 *
 * The listener is the deployment's one published Mini App port: everything a
 * Mini App needs to be reachable from a browser is one firewall rule and one
 * port forward, whatever the store adds later.
 */
export async function startMiniAppProxyHost(
  options: MiniAppProxyHostOptions = {},
): Promise<MiniAppProxyHost> {
  const bindHost = options.host ?? '127.0.0.1';
  const originMode = options.originMode ?? 'path';
  if (
    originMode !== 'host' &&
    (options.originDomain !== undefined ||
      options.originScheme !== undefined ||
      options.originPort !== undefined)
  ) {
    throw new TypeError('Per-app origin options require originMode "host"');
  }
  const originDomain =
    originMode === 'host'
      ? options.originDomain === undefined
        ? 'localhost'
        : normalizeMiniAppOriginDomain(options.originDomain)
      : undefined;
  const originScheme: 'http' | 'https' =
    options.originScheme ?? (originDomain === 'localhost' ? 'http' : 'https');
  if (
    options.originPort !== undefined &&
    (!Number.isInteger(options.originPort) || options.originPort < 1 || options.originPort > 65_535)
  ) {
    throw new TypeError('A Mini App origin port must be an integer between 1 and 65535');
  }
  // A listener on the loopback interface is reachable only from this
  // machine. One bound beyond it is published, so it asks for the credential
  // the WebUI service asks for: the framed URL carries it once, and the
  // cookie the frame response sets carries it from then on.
  const published = !isLoopbackHost(bindHost);
  // A configured per-app domain is a remote-facing origin even when the
  // listener itself binds loopback behind a reverse proxy, so it gets the same
  // credential gate as a published bind.
  const customOriginDomain =
    originMode === 'host' && originDomain !== undefined && originDomain !== 'localhost';
  const credentialGateScope = published || customOriginDomain;
  const credential = options.credential;
  const requireCredential =
    credentialGateScope && credential !== undefined && !options.fullAccess;
  /** The routes, by the path segment each Mini App is served under. */
  const bySegment = new Map<string, MiniAppRoute>();
  /** The routes, by plugin id: the bridge stamps the raw id on its requests. */
  const byPlugin = new Map<string, MiniAppRoute>();
  /** The routes, by the per-app hostname that is their browser origin. */
  const byHostname = new Map<string, MiniAppRoute>();
  // Anything this listener owns that can be torn down: inbound sockets, forwarded requests, upgrade pairs.
  const sockets = new Set<{ destroy(): void }>();

  const server = http.createServer((request, response) => {
    if (requireCredential && credential) {
      const gate = presentedProxyCredential(request, credential);
      if (!gate.presented) {
        // A published listener that refuses a request is invisible from the
        // browser: the frame is blank and the console says nothing about why.
        // The request's own shape is what separates a frame that never had the
        // credential from one whose page had it and lost it.
        console.warn('[webui] miniapp proxy refused a request', {
          path: request.url,
          host: request.headers.host,
          origin: request.headers.origin,
        });
        response.writeHead(401, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('Unauthorized');
        return;
      }
      if (gate.inQuery) {
        // The credential is in the URL, so the framed document could read it
        // off its own address. The page is redirected to the same path
        // without it, and the cookie takes over from there.
        response.writeHead(302, {
          location: withoutProxyCredential(request.url),
          'set-cookie': credentialCookie(credential.token, {
            secure: originMode === 'host' && originScheme === 'https',
          }),
          'cache-control': 'no-store',
        });
        response.end();
        return;
      }
    }
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://miniapp.invalid');
    } catch {
      response.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Bad Mini App request path');
      return;
    }
    const segments = url.pathname.split('/').filter((segment) => segment.length > 0);
    let route: MiniAppRoute | undefined;
    let prefixed = false;
    if (originMode === 'host') {
      // Each Mini App is its own browser origin (a loopback hostname on this
      // shared port). The Host header is the whole route: there is no shared
      // origin and no path-prefix or shim fallback to cross an app boundary.
      route = byHostname.get(hostnameOfHostHeader(request.headers.host));
      if (!route) {
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('No Mini App owns this origin');
        return;
      }
      if (!originAllowed(request.headers.origin, route)) {
        response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('Forbidden Origin');
        return;
      }
      if (route.bridge && url.pathname === route.bridge.path) {
        response
          .writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
          .end(route.bridge.perAppOriginScript ?? route.bridge.script);
        return;
      }
      if (route.speech && url.pathname === miniAppSpeechPath(route.pluginId)) {
        void handleSpeechRequest(request, response, route, sockets);
        return;
      }
    } else {
      const bridge = bridgeRequest(segments, bySegment);
      if (bridge) {
        response
          .writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
          .end(bridge.script);
        return;
      }
      const speech = speechRequest(segments, bySegment);
      if (speech) {
        void handleSpeechRequest(request, response, speech, sockets);
        return;
      }
      const resolved = resolveRoute(request, url, segments, bySegment, byPlugin);
      if (!resolved.route) {
        if (resolved.conflict) {
          response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
          response.end('Mini App route conflict');
          return;
        }
        // A request that names no Mini App and reaches no route is a page asking
        // for something the shared port cannot answer. Saying so is better than
        // forwarding it to a Mini App that did not ask for it.
        console.warn('[webui] miniapp proxy could not route a request', {
          path: request.url,
          host: request.headers.host,
          referer: request.headers.referer,
        });
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        response.end('No Mini App owns this request');
        return;
      }
      route = resolved.route;
      prefixed = resolved.prefixed;
    }
    const forwarded = http.request(
      {
        host: route.upstream.hostname,
        port: route.upstream.port,
        method: request.method,
        // The gate's parameter is consumed here and never reaches the Mini
        // App: a plugin that read it off its own address would learn a
        // credential that authorises the proxy.
        path: forwardedPath(url, { prefixed }, credentialGateScope),
        headers: forwardedHeaders(request, route, credentialGateScope, originMode),
        agent: false,
      },
      (upstreamResponse) => {
        const headers = frameableHeaders(upstreamResponse.headers);
        if (originMode === 'path') {
          // A Mini App's own cookies belong to that Mini App: they are renamed on
          // the way out and renamed back on the way in, so two Mini Apps sharing
          // this origin do not share a session.
          const scoped = scopedCookies(upstreamResponse.headers['set-cookie'], route);
          if (scoped) headers['set-cookie'] = scoped;
          else delete headers['set-cookie'];
          const location = headers.location;
          if (typeof location === 'string') headers.location = scopedLocation(location, route);
        }
        if (!isHtml(upstreamResponse.headers) || !route.bridge) {
          response.writeHead(upstreamResponse.statusCode ?? 502, headers);
          upstreamResponse.pipe(response);
          return;
        }
        // The document is the one response this proxy rewrites: the page bridge has to be in it before
        // the page's own scripts run, and a page cannot be allowed to decide it will not be framed.
        let html: Readable;
        try {
          html = decodeHtmlResponse(upstreamResponse);
        } catch {
          response.writeHead(502, { 'content-type': 'text/plain' });
          response.end('Mini App HTML used an unsupported content encoding');
          upstreamResponse.destroy();
          return;
        }
        const chunks: Buffer[] = [];
        html.on('data', (chunk: Buffer | string) =>
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
        );
        html.on('end', () => {
          const body = Buffer.from(
            injectBridge(
              originMode === 'path'
                ? prefixDocumentUrls(Buffer.concat(chunks).toString('utf8'), route.segment)
                : Buffer.concat(chunks).toString('utf8'),
              route.bridge as MiniAppPageBridge,
            ),
            'utf8',
          );
          // Rewriting invalidates compression, validators and upstream framing.
          delete headers['transfer-encoding'];
          delete headers['content-encoding'];
          headers['content-length'] = String(body.byteLength);
          delete headers.etag;
          delete headers['content-md5'];
          response.writeHead(upstreamResponse.statusCode ?? 502, headers);
          response.end(body);
        });
        html.on('error', () => response.destroy());
        upstreamResponse.on('error', () => response.destroy());
      },
    );
    forwarded.on('error', () => {
      if (!response.headersSent) {
        response.writeHead(502, { 'content-type': 'text/plain' });
      }
      response.end();
    });
    request.pipe(forwarded);
    sockets.add(forwarded);
    forwarded.once('close', () => sockets.delete(forwarded));
  });

  // Every socket this listener owns, so closing it cannot wait on a client that never said goodbye.
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  server.on('upgrade', (request, clientSocket, head) => {
    if (requireCredential && credential && !presentedProxyCredential(request, credential).presented) {
      clientSocket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://miniapp.invalid');
    } catch {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const segments = url.pathname.split('/').filter((segment) => segment.length > 0);
    let route: MiniAppRoute | undefined;
    let prefixed = false;
    if (originMode === 'host') {
      route = byHostname.get(hostnameOfHostHeader(request.headers.host));
      if (!route) {
        clientSocket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      if (!originAllowed(request.headers.origin, route)) {
        clientSocket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
    } else {
      const resolved = resolveRoute(request, url, segments, bySegment, byPlugin);
      if (!resolved.route) {
        clientSocket.end(
          resolved.conflict
            ? 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'
            : 'HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n',
        );
        return;
      }
      route = resolved.route;
      prefixed = resolved.prefixed;
    }
    const upstreamSocket = net.connect(
      { host: route.upstream.hostname, port: Number(route.upstream.port || 80) },
      () => {
        const headers = Object.entries(
          forwardedHeaders(request, route, credentialGateScope, originMode),
        )
          .filter(([, value]) => value !== undefined)
          .map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : value}`);
        upstreamSocket.write(
          `${request.method} ${forwardedPath(url, { prefixed }, credentialGateScope)} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`,
        );
        if (head.length > 0) upstreamSocket.write(head);
        upstreamSocket.pipe(clientSocket);
        clientSocket.pipe(upstreamSocket);
      },
    );
    sockets.add(clientSocket);
    sockets.add(upstreamSocket);
    // A half-closed pair would leak the other end and keep the upstream server open forever.
    const teardown = () => {
      clientSocket.destroy();
      upstreamSocket.destroy();
      sockets.delete(clientSocket);
      sockets.delete(upstreamSocket);
    };
    clientSocket.once('close', teardown);
    upstreamSocket.once('close', teardown);
    upstreamSocket.once('error', teardown);
    clientSocket.once('error', teardown);
  });

  const port = options.port ?? DEFAULT_MINIAPP_PROXY_PORT;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bindHost, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const boundPort = typeof address === 'object' && address ? address.port : port;

  return {
    port: boundPort,
    async register(registration: MiniAppProxyRegistration): Promise<MiniAppProxy> {
      const target = registration.target;
      const upstream = new URL(target.upstreamOrigin);
      if (upstream.protocol !== 'http:') {
        throw new TypeError('A Mini App proxy forwards to an http origin on loopback');
      }
      const surface = new URL(target.surfacePath, 'http://miniapp.invalid');
      if (!target.surfacePath.startsWith('/') || surface.origin !== 'http://miniapp.invalid') {
        throw new TypeError('A Mini App surface path must be an absolute path on its own origin');
      }
      const framed = new URL(target.path ?? target.surfacePath, 'http://miniapp.invalid');
      if (
        target.path !== undefined &&
        (!isWebuiMiniAppOpenPath(target.path) || framed.origin !== 'http://miniapp.invalid')
      ) {
        throw new TypeError('A Mini App open path must be an origin-relative path');
      }
      const segment = miniAppRouteSegment(target.pluginId);
      const originHostname =
        originMode === 'host' && originDomain !== undefined
          ? miniAppOriginHostname(target.pluginId, originDomain)
          : undefined;
      const publicPort =
        originMode === 'host'
          ? options.originPort ??
            (originDomain === 'localhost'
              ? boundPort
              : defaultPortForScheme(originScheme))
          : undefined;
      const publicOrigin =
        originHostname !== undefined && publicPort !== undefined
          ? originFor(originHostname, originScheme, publicPort)
          : undefined;
      if (originHostname) {
        const existing = byHostname.get(originHostname);
        if (existing && existing.pluginId !== target.pluginId) {
          throw new TypeError("A Mini App origin hostname collided with another Mini App");
        }
      }
      const route: MiniAppRoute = {
        pluginId: target.pluginId,
        segment,
        upstream,
        credential: target.credential,
        credentialHeader: target.credentialHeader,
        ...(registration.bridge ? { bridge: registration.bridge } : {}),
        ...(registration.speech ? { speech: registration.speech } : {}),
        ...(originHostname ? { originHostname } : {}),
        ...(publicOrigin ? { publicOrigin } : {}),
      };
      if (originHostname) byHostname.set(originHostname, route);
      else {
        bySegment.set(segment, route);
        byPlugin.set(target.pluginId, route);
      }
      // The client is handed the address the listener answers at. A wildcard
      // bind has no address of its own, so the client replaces the host with the
      // one the page itself was reached at; the port stays the proxy's, which is
      // what keeps the Mini App on an origin of its own (ADR 0020).
      const viewUrl = publicOrigin
        ? new URL(framed.pathname, publicOrigin)
        : new URL(`http://${urlHost(bindHost)}:${boundPort}/${segment}${framed.pathname}`);
      if (framed.search) viewUrl.search = framed.search;
      if (requireCredential && credential) viewUrl.searchParams.set(PROXY_CREDENTIAL_PARAM, credential.token);
      if (framed.hash) viewUrl.hash = framed.hash;
      return {
        port: boundPort,
        viewUrl: viewUrl.toString(),
        async close() {
          // Only this registration is dropped. A later registration for the
          // same plugin has already replaced the route, and closing the old
          // handle must not take the live one with it.
          if (originHostname) {
            if (byHostname.get(originHostname) === route) byHostname.delete(originHostname);
          } else if (byPlugin.get(target.pluginId) === route) {
            byPlugin.delete(target.pluginId);
            bySegment.delete(segment);
          }
        },
      };
    },
    async close() {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      byHostname.clear();
      bySegment.clear();
      byPlugin.clear();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * The bridge script a request asked for, when it asked for one.
 *
 * The script is served per Mini App, because it carries that Mini App's name:
 * the routes and the storage it namespaces are its own.
 */
/** The speech route one Mini App owns on the proxy origin. */
function speechRequest(
  segments: readonly string[],
  bySegment: ReadonlyMap<string, MiniAppRoute>,
): MiniAppRoute | undefined {
  if (segments.length !== 4) return undefined;
  if (segments[0] !== BRIDGE_SEGMENT || segments[2] !== 'speech' || segments[3] !== 'transcribe')
    return undefined;
  const route = bySegment.get(segments[1]);
  return route?.speech ? route : undefined;
}

function writeSpeechFrame(response: http.ServerResponse, frame: Record<string, unknown>): void {
  if (response.writableEnded) return;
  response.write(`data: ${JSON.stringify(frame)}\n\n`);
}

/**
 * Read one PCM upload, transcribe it and stream the partial/final frames.
 *
 * The content length is checked first, then the stream is bounded as it is read:
 * a chunked upload cannot claim a small length and then send a large body. The
 * response is SSE so a partial transcript reaches the page before the final one.
 */
function handleSpeechRequest(
  request: http.IncomingMessage,
  response: http.ServerResponse,
  route: MiniAppRoute,
  sockets: Set<{ destroy(): void }>,
): void {
  const speech = route.speech;
  if (!speech) {
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('No speech handler for this Mini App');
    return;
  }
  if (request.method !== 'POST') {
    response.writeHead(405, { allow: 'POST' });
    response.end();
    return;
  }
  const declared = Number(request.headers['content-length'] ?? 0);
  if (Number.isFinite(declared) && declared > MINIAPP_SPEECH_MAX_AUDIO_BYTES) {
    response.writeHead(413, { 'content-type': 'text/plain' });
    response.end('Audio too large');
    return;
  }
  const controller = new AbortController();
  const chunks: Buffer[] = [];
  let received = 0;
  let settled = false;
  const abort = () => {
    if (!settled) controller.abort(new DOMException('speech request aborted', 'AbortError'));
  };
  request.on('aborted', abort);
  response.on('close', () => {
    if (!response.writableEnded) abort();
  });

  request.on('data', (chunk: Buffer | string) => {
    if (settled) return;
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    received += bytes.byteLength;
    if (received > MINIAPP_SPEECH_MAX_AUDIO_BYTES) {
      settled = true;
      response.writeHead(413, { 'content-type': 'text/plain' });
      response.end('Audio too large');
      request.destroy();
      return;
    }
    chunks.push(bytes);
  });
  request.on('end', () => {
    if (settled) return;
    response.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    void speech
      .transcribe({
        pluginId: route.pluginId,
        pcm: Buffer.concat(chunks),
        signal: controller.signal,
        onPartial: (text) => writeSpeechFrame(response, { text, final: false }),
      })
      .then((text) => {
        writeSpeechFrame(response, { text, final: true });
      })
      .catch((error: unknown) => {
        const code =
          error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
            ? (error as { code: string }).code
            : 'transcription_failed';
        writeSpeechFrame(response, { error: { code } });
      })
      .finally(() => {
        settled = true;
        response.end();
      });
  });
  request.on('error', () => {
    if (!settled) {
      settled = true;
      response.destroy();
    }
  });
  sockets.add(request.socket as unknown as { destroy(): void });
  request.once('close', () => {
    sockets.delete(request.socket as unknown as { destroy(): void });
  });
}

function bridgeRequest(
  segments: readonly string[],
  bySegment: ReadonlyMap<string, MiniAppRoute>,
): MiniAppPageBridge | undefined {
  if (segments.length !== 3) return undefined;
  if (segments[0] !== BRIDGE_SEGMENT || segments[2] !== 'bridge.js') return undefined;
  const named = bySegment.get(segments[1])?.bridge;
  if (named) return named;
  // A bridge declares the path it is served under, and that path is the one
  // the route owns. A bridge whose path names another Mini App is still that
  // Mini App's own bridge, so the route that declares it serves it.
  for (const route of bySegment.values()) {
    if (route.bridge?.path === `/${BRIDGE_SEGMENT}/${segments[1]}/bridge.js`) return route.bridge;
  }
  return undefined;
}

/**
 * The Mini App a request belongs to, and the path it is forwarded under.
 *
 * The path says it: a Mini App is served under `/<pluginId>/…`, so the first
 * segment of the path names it. A request whose path does not — the
 * root-absolute paths a Mini App's own page asks for — says so another way:
 * the bridge stamps a header on what the page fetches, a socket URL carries a
 * parameter, and the browser's `Referer` names the document a subresource came
 * from. With one Mini App running there is nothing to choose between.
 */
function resolveRoute(
  request: http.IncomingMessage,
  url: URL,
  segments: readonly string[],
  bySegment: ReadonlyMap<string, MiniAppRoute>,
  byPlugin: ReadonlyMap<string, MiniAppRoute>,
): { readonly route?: MiniAppRoute; readonly prefixed: boolean; readonly conflict?: true } {
  const first = segments[0];
  const firstRoute = first === undefined ? undefined : bySegment.get(first);
  const stamped = request.headers[ROUTE_HEADER];
  const headerHint =
    typeof stamped === 'string' && stamped.length > 0
      ? (byPlugin.get(stamped) ?? bySegment.get(stamped))
      : undefined;
  const parameter = url.searchParams.get(ROUTE_PARAM);
  const paramHint =
    parameter !== null && parameter.length > 0
      ? (byPlugin.get(parameter) ?? bySegment.get(parameter))
      : undefined;
  // The shim names one Mini App; the path prefix names one too. If they
  // disagree the request is asking to cross an app boundary on the shared
  // origin, which no page is allowed to do through the routed APIs. This is
  // defence in depth for the shim, not an origin boundary.
  if (headerHint && paramHint && headerHint !== paramHint) {
    return { prefixed: false, conflict: true };
  }
  const hint = headerHint ?? paramHint;
  if (firstRoute) {
    if (hint && hint !== firstRoute) return { prefixed: true, conflict: true };
    return { route: firstRoute, prefixed: true };
  }
  if (hint) return { route: hint, prefixed: false };
  const referer = request.headers.referer;
  if (typeof referer === 'string' && referer.length > 0) {
    const refererPath = (() => {
      try {
        return new URL(referer, 'http://miniapp.invalid').pathname;
      } catch {
        return '';
      }
    })();
    const refererSegment = refererPath.split('/').filter((segment) => segment.length > 0)[0];
    if (refererSegment !== undefined) {
      const route = bySegment.get(refererSegment);
      if (route) return { route, prefixed: false };
    }
  }
  if (bySegment.size === 1) {
    const [route] = bySegment.values();
    return { route, prefixed: false };
  }
  return { prefixed: false };
}

/**
 * The path the proxy forwards upstream.
 *
 * A prefixed path loses its prefix: the Mini App serves the paths it wrote,
 * and the prefix is the proxy's own address book. Everything else is forwarded
 * unchanged, and the proxy's own parameters are consumed here — the Mini App
 * never sees the credential that authorises the proxy, nor the hint that named
 * the route.
 */
function forwardedPath(
  url: URL,
  resolved: { readonly prefixed: boolean },
  credentialGateScope: boolean,
): string {
  const segments = url.pathname.split('/').filter((segment) => segment.length > 0);
  const rest = resolved.prefixed ? segments.slice(1) : segments;
  const path = `/${rest.join('/')}`;
  const query = new URLSearchParams(url.search);
  if (credentialGateScope) query.delete(PROXY_CREDENTIAL_PARAM);
  query.delete(ROUTE_PARAM);
  const search = query.toString();
  return search.length > 0 ? `${path}?${search}` : path;
}

/**
 * The headers the Mini App receives.
 *
 * The upstream sees its own host and its own origin — a page that compares
 * `origin` against `host` on writes refuses every write otherwise — and the
 * credential it issued. The proxy's own parameters do not travel: the route
 * hint is the proxy's own address book, and the WebUI credential authorises
 * this proxy rather than the Mini App.
 */
function forwardedHeaders(
  request: http.IncomingMessage,
  route: MiniAppRoute,
  credentialGateScope: boolean,
  originMode: 'path' | 'host' = 'path',
): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...request.headers };
  delete headers[ROUTE_HEADER];
  // A browser's `Sec-Fetch-*` headers describe the relationship between the
  // frame and the proxy origin, not the Mini App's own origin. Forwarding
  // them makes a real Mini App that rejects cross-site requests (for example
  // email-workbench) refuse the WebUI shell's first iframe load as
  // `cross-site`. Desktop's proxy drops the same headers; the upstream sees
  // the rewritten Host/Origin of its own origin instead.
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase().startsWith('sec-fetch-')) delete headers[name];
  }
  headers.host = route.upstream.host;
  // Pages that serve their own API also compare `origin` against `host` on
  // writes (their reads usually skip the check), so a rewritten host with the
  // proxy's origin left in place reads fine and refuses every write — the
  // "read works, save does not" shape. Rewritten with the host, and left
  // absent when the browser sent none: a synthesized origin would be this
  // proxy claiming a request it did not make.
  if (request.headers.origin !== undefined) headers.origin = `http://${route.upstream.host}`;
  headers[route.credentialHeader] = route.credential;
  const cookie =
    originMode === 'host'
      ? forwardedCookieForHostOrigin(request.headers.cookie, credentialGateScope)
      : forwardedCookie(request.headers.cookie, route);
  if (cookie === undefined) delete headers.cookie;
  else headers.cookie = cookie;
  return headers;
}

/**
 * The cookies a Mini App receives: its own, and nothing else.
 *
 * A Mini App's cookies are renamed on the shared origin, so a request carries
 * the cookies of the Mini App it belongs to and no others. The WebUI's own
 * credential does not travel upstream: it authorises this proxy.
 */
function forwardedCookie(
  header: string | undefined,
  route: MiniAppRoute,
): string | undefined {
  if (!header) return undefined;
  const prefix = cookiePrefix(route);
  const parts: string[] = [];
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (name === PROXY_CREDENTIAL_PARAM) continue;
    if (!name.startsWith(prefix)) continue;
    parts.push(`${name.slice(prefix.length)}=${value}`);
  }
  return parts.length > 0 ? parts.join('; ') : undefined;
}

/**
 * On a per-app origin the browser's cookie jar is already per-app: the Mini
 * App's cookies travel with their own names, and only the WebUI credential
 * cookie is dropped so it never reaches the Mini App's server.
 */
function forwardedCookieForHostOrigin(
  header: string | undefined,
  credentialGateScope: boolean,
): string | undefined {
  if (!header) return undefined;
  if (!credentialGateScope) return header;
  const parts: string[] = [];
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name === PROXY_CREDENTIAL_PARAM) continue;
    parts.push(part.trim());
  }
  return parts.length > 0 ? parts.join('; ') : undefined;
}

/** The host's origin hostname without its port, for host-based routing. */
function hostnameOfHostHeader(value: string | undefined): string {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 0 ? raw.slice(1, end) : raw;
  }
  const colon = raw.indexOf(':');
  return colon >= 0 ? raw.slice(0, colon) : raw;
}

function defaultPortForScheme(scheme: 'http' | 'https'): number {
  return scheme === 'https' ? 443 : 80;
}

/**
 * The browser origin for one Mini App hostname, using the configured scheme
 * and public port. A default port is omitted the way a browser serializes it,
 * so comparing against a request's `Origin` header is an origin comparison and
 * not a string comparison.
 */
function originFor(hostname: string, scheme: 'http' | 'https', port: number): string {
  const url = new URL(`${scheme}://${hostname}`);
  if (port !== defaultPortForScheme(scheme)) url.port = String(port);
  return url.origin;
}

/**
 * Whether a request's `Origin`, when present, is this Mini App's own origin.
 *
 * On a per-app origin the browser's same-origin policy is the isolation
 * boundary. A request with no `Origin` is an ordinary navigation or subresource
 * load and passes; a cross-origin request is refused rather than forwarded, and
 * the proxy never adds CORS response headers of its own.
 */
function originAllowed(origin: string | undefined, route: MiniAppRoute): boolean {
  if (origin === undefined || origin.trim().length === 0) return true;
  if (route.publicOrigin === undefined) return false;
  try {
    return new URL(origin).origin === route.publicOrigin;
  } catch {
    return false;
  }
}

/** The speech route path this Mini App owns on either origin mode. */
function miniAppSpeechPath(pluginId: string): string {
  return `/${BRIDGE_SEGMENT}/${encodeURIComponent(pluginId)}/speech/transcribe`;
}

/**
 * The name a Mini App's cookies carry on the shared origin.
 *
 * The prefix is the Mini App's own, so the cookie jar of the shared origin
 * holds one session per Mini App and none of them collide.
 */
function cookiePrefix(route: MiniAppRoute): string {
  return `mcode.${route.segment}.`;
}

/**
 * The cookies a Mini App set, renamed for the shared origin.
 *
 * The attributes are the upstream's: its `Path`, its `HttpOnly`, its
 * `SameSite`. Only the name changes, and only for a cookie the Mini App
 * named itself.
 */
function scopedCookies(
  header: string | string[] | undefined,
  route: MiniAppRoute,
): string[] | undefined {
  if (header === undefined) return undefined;
  const values = Array.isArray(header) ? header : [header];
  const prefix = cookiePrefix(route);
  const scoped = values.map((value) => {
    const separator = value.indexOf('=');
    if (separator < 0) return value;
    const name = value.slice(0, separator).trim();
    if (name.startsWith(prefix)) return value;
    // A browser refuses a `__Host-` or `__Secure-` cookie whose name is not
    // the one the Mini App chose, so those keep their name and are shared.
    if (name.startsWith('__Host-') || name.startsWith('__Secure-')) return value;
    return `${prefix}${name}${value.slice(separator)}`;
  });
  return scoped.length > 0 ? scoped : undefined;
}

/**
 * The address a Mini App redirects to, back on this proxy's origin.
 *
 * A Mini App that redirects to its own root would otherwise leave the prefix
 * behind and land on a path no route owns.
 */
function scopedLocation(location: string, route: MiniAppRoute): string {
  if (location.startsWith('/')) return `/${route.segment}${location}`;
  return location;
}

/**
 * The credential a request presented, and where it presented it.
 *
 * The query parameter is the framed navigation's own credential: the client
 * puts it in the URL it frames. The cookie is what every request after that
 * carries, including the Mini App's own asset and API requests.
 */
function presentedProxyCredential(
  request: http.IncomingMessage,
  credential: WebuiCredential,
): { readonly presented: boolean; readonly inQuery: boolean } {
  const query = new URL(request.url ?? "/", "http://miniapp.invalid").searchParams.get(
    PROXY_CREDENTIAL_PARAM,
  );
  if (query !== null && credentialMatches(credential, query)) {
    return { presented: true, inQuery: true };
  }
  const cookie = credentialFromCookie(request.headers.cookie);
  if (cookie.kind === "presented" && credentialMatches(credential, cookie.token)) {
    return { presented: true, inQuery: false };
  }
  return { presented: false, inQuery: false };
}

/**
 * The same path without the gate's parameter, so the framed document's own
 * address carries no credential.
 */
function withoutProxyCredential(requestUrl: string | undefined): string {
  const url = new URL(requestUrl ?? "/", "http://miniapp.invalid");
  url.searchParams.delete(PROXY_CREDENTIAL_PARAM);
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * The host as it appears in a URL: an IPv6 literal carries its brackets.
 */
function urlHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}

function decodeHtmlResponse(response: http.IncomingMessage): Readable {
  const encoding = response.headers['content-encoding']?.trim().toLowerCase();
  if (!encoding || encoding === 'identity') return response;
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? createGunzip()
      : encoding === 'deflate'
        ? createInflate()
        : encoding === 'br'
          ? createBrotliDecompress()
          : undefined;
  if (!decoder) throw new TypeError(`Unsupported Mini App HTML content encoding: ${encoding}`);
  response.pipe(decoder);
  return decoder;
}

function isHtml(headers: http.IncomingHttpHeaders): boolean {
  const contentType = headers['content-type'];
  return typeof contentType === 'string' && contentType.toLowerCase().includes('text/html');
}

/**
 * The page is framed by the WebUI client, on a different origin, so a page that asks not to be framed
 * must not be able to refuse: `X-Frame-Options` is dropped and a `frame-ancestors` directive is removed
 * from the page's own CSP. Everything else the page declares is left alone — the Mini App's origin is a
 * separate origin from the client's, so its CSP governs a document that cannot reach the client anyway.
 */
function frameableHeaders(headers: http.IncomingHttpHeaders): http.OutgoingHttpHeaders {
  const result: http.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (FRAME_BLOCKING_HEADERS.includes(name.toLowerCase() as 'x-frame-options')) continue;
    if (name.toLowerCase() === CSP_HEADER && typeof value === 'string') {
      const directives = value
        .split(';')
        .map((directive) => directive.trim())
        .filter((directive) => directive.length > 0 && !directive.toLowerCase().startsWith('frame-ancestors'));
      result[name] = directives.join('; ');
      continue;
    }
    result[name] = value;
  }
  return result;
}

/**
 * The document's root-absolute URLs become the Mini App's own paths.
 *
 * A page's own module graph is the reason: a document at `/<pluginId>/…`
 * that loads `/app.js` has its script outside the prefix, and every module
 * that script imports is then asked for at the root as well — where the
 * shared port cannot say which Mini App they belong to. Putting the document's
 * own URLs under the prefix keeps the graph inside the address space the
 * proxy routes on.
 *
 * Only the document's attributes are rewritten. What the page's script asks
 * for at runtime is left alone, and reaches its Mini App because the bridge
 * says which Mini App the page belongs to.
 */
function prefixDocumentUrls(document: string, segment: string): string {
  return document.replace(
    /\b(src|href|poster)\s*=\s*(["'])\/(?!\/)([^"']*)\2/giu,
    (_match, attribute: string, quote: string, rest: string) =>
      `${attribute}=${quote}/${segment}/${rest}${quote}`,
  );
}

/**
 * The bridge goes in before the document's own scripts run.
 *
 * A Mini App asks for `window.mcode.miniapp` while it boots, and the route
 * and storage shims have to be in place before the page's first request. The
 * tag therefore goes at the head's start, not at its end.
 */
function injectBridge(document: string, bridge: MiniAppPageBridge): string {
  const tag = `<script src="${bridge.path}"></script>`;
  const headStart = document.search(/<head\b[^>]*>/iu);
  if (headStart >= 0) {
    const insertAt = headStart + document.slice(headStart).indexOf('>') + 1;
    return `${document.slice(0, insertAt)}${tag}${document.slice(insertAt)}`;
  }
  const bodyStart = document.search(/<body[^>]*>/iu);
  if (bodyStart >= 0) {
    const insertAt = document.indexOf('>', bodyStart) + 1;
    return `${document.slice(0, insertAt)}${tag}${document.slice(insertAt)}`;
  }
  return `${tag}${document}`;
}
