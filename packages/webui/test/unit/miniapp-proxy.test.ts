import http from 'node:http';
import net from 'node:net';
import { gzipSync } from 'node:zlib';
import type { Duplex } from 'node:stream';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  DEFAULT_MINIAPP_PROXY_PORT,
  miniAppOriginHostname,
  normalizeMiniAppOriginDomain,
  startMiniAppProxyHost,
  type MiniAppProxyHost,
} from '../../src/server/miniapp/proxy.js';
import {
  createMiniAppProxyRegistry,
  parseMiniAppOriginOptions,
  resolveMiniAppOrigin,
} from '../../src/server/miniapp/proxy-registry.js';

const CREDENTIAL = 'upstream-credential-0123456789';
const SECOND_CREDENTIAL = 'upstream-credential-9876543210';
const CREDENTIAL_HEADER = 'x-mavis-miniapp-token';

interface Seen {
  readonly method?: string;
  readonly url?: string;
  readonly headers: http.IncomingHttpHeaders;
}

const seen: Seen[] = [];
const upgraded = new Set<Duplex>();
let upstream: http.Server;
let secondUpstream: http.Server;
let upstreamPort = 0;
let secondUpstreamPort = 0;
let host: MiniAppProxyHost;

beforeAll(async () => {
  upstream = http.createServer((request, response) => {
    seen.push({ method: request.method, url: request.url, headers: { ...request.headers } });
    if (request.url?.startsWith('/page')) {
      response
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'x-frame-options': 'DENY',
          'content-security-policy': "default-src 'self'; frame-ancestors 'none'; script-src 'self'",
        })
        .end('<!doctype html><html><head><title>app</title></head><body>page</body></html>');
      return;
    }
    if (request.url === '/compressed') {
      const body = gzipSync('<!doctype html><html><head></head><body>compressed</body></html>');
      response
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-encoding': 'gzip',
          'content-length': body.byteLength,
        })
        .end(body);
      return;
    }
    if (request.url === '/bare') {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<p>no head here</p>');
      return;
    }
    if (request.url === '/assets') {
      response
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(
          '<!doctype html><html><head><link rel="stylesheet" href="/styles.css" /><script type="module" src="/app.js"></script></head><body>assets</body></html>',
        );
      return;
    }
    if (request.url === '/echo') {
      response.writeHead(200, { 'content-type': 'text/plain' }).end('from-upstream');
      return;
    }
    if (request.url === '/session') {
      response
        .writeHead(200, { 'content-type': 'text/plain', 'set-cookie': 'sid=abc; Path=/' })
        .end('session');
      return;
    }
    if (request.url === '/redirect') {
      response.writeHead(302, { location: '/page' }).end();
      return;
    }
    response.writeHead(404).end();
  });
  upstream.on('upgrade', (request, socket) => {
    upgraded.add(socket);
    socket.once('close', () => upgraded.delete(socket));
    seen.push({ method: request.method, url: request.url, headers: { ...request.headers } });
    socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const address = upstream.address();
  upstreamPort = typeof address === 'object' && address ? address.port : 0;

  // A second Mini App, on its own upstream, so a routed request says which
  // Mini App it reached.
  secondUpstream = http.createServer((request, response) => {
    seen.push({ method: request.method, url: request.url, headers: { ...request.headers } });
    if (request.url?.startsWith('/page')) {
      response
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end('<!doctype html><html><head><title>second</title></head><body>second</body></html>');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/plain' }).end('from-second-upstream');
  });
  await new Promise<void>((resolve) => secondUpstream.listen(0, '127.0.0.1', resolve));
  const secondAddress = secondUpstream.address();
  secondUpstreamPort = typeof secondAddress === 'object' && secondAddress ? secondAddress.port : 0;

  host = await startMiniAppProxyHost({ port: 0 });
});

afterAll(async () => {
  await host?.close();
  // An upgraded socket leaves the server's own tracking, so the fixture ends it explicitly.
  for (const socket of upgraded) socket.destroy();
  upgraded.clear();
  upstream?.closeAllConnections();
  await new Promise<void>((resolve) => upstream?.close(() => resolve()));
  secondUpstream?.closeAllConnections();
  await new Promise<void>((resolve) => secondUpstream?.close(() => resolve()));
});

interface Result {
  readonly status: number;
  readonly body: string;
  readonly headers: http.IncomingHttpHeaders;
}

function get(port: number, path: string, headers: Record<string, string> = {}): Promise<Result> {
  return send(port, 'GET', path, headers);
}

function send(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, method, path, headers, agent: false },
      (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, body, headers: response.headers }),
        );
      },
    );
    request.on('error', reject);
    request.end();
  });
}

function post(
  port: number,
  path: string,
  body: Buffer,
  headers: Record<string, string> = {},
): Promise<Result> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, method: 'POST', path, headers, agent: false },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
        });
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, body: text, headers: response.headers }),
        );
      },
    );
    request.on('error', reject);
    request.end(body);
  });
}

async function registerFirst(): Promise<{ readonly viewUrl: string; readonly port: number }> {
  return host.register({
    target: {
      pluginId: 'fixture.miniapp',
      upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
      surfacePath: '/page?mode=dashboard',
      credential: CREDENTIAL,
      credentialHeader: CREDENTIAL_HEADER,
    },
    bridge: { path: '/__miniapp/fixture.miniapp/bridge.js', script: 'globalThis.__bridge = true;' },
  });
}

describe('the shared Mini App port', () => {
  it('publishes every Mini App on one port', () => {
    expect(DEFAULT_MINIAPP_PROXY_PORT).toBe(49_152);
  });

  it('serves a Mini App under its own path segment, on the one port', async () => {
    const proxy = await registerFirst();

    expect(proxy.viewUrl).toBe(`http://127.0.0.1:${proxy.port}/fixture.miniapp/page?mode=dashboard`);
    expect(proxy.port).toBe(host.port);
  });

  it('forwards a prefixed path to that Mini App without the prefix', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/page?mode=dashboard');

    expect(result.status).toBe(200);
    expect(seen.at(-1)?.url).toBe('/page?mode=dashboard');
  });

  it('routes a request that names no Mini App by the header the page stamped', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/echo', {
      'x-mcode-miniapp-route': 'fixture.miniapp',
    });

    expect(result.status).toBe(200);
    expect(result.body).toBe('from-upstream');
    expect(seen.at(-1)?.url).toBe('/echo');
  });

  it('routes a request that names no Mini App by the document it came from', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/echo', {
      referer: `http://127.0.0.1:${proxy.port}/fixture.miniapp/page`,
    });

    expect(result.status).toBe(200);
    expect(result.body).toBe('from-upstream');
    expect(seen.at(-1)?.url).toBe('/echo');
  });

  it('keeps two Mini Apps apart on the one port', async () => {
    const first = await host.register({
      target: {
        pluginId: 'fixture.miniapp',
        upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
        surfacePath: '/page?mode=dashboard',
        credential: CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
    });
    const second = await host.register({
      target: {
        pluginId: 'second.miniapp',
        upstreamOrigin: `http://127.0.0.1:${secondUpstreamPort}`,
        surfacePath: '/page',
        credential: SECOND_CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
    });

    expect(first.port).toBe(second.port);
    expect(second.viewUrl).toContain('/second.miniapp/page');

    const routed = await get(first.port, '/second.miniapp/page');
    expect(routed.body).toContain('second');
    expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(SECOND_CREDENTIAL);

    // A request that names neither Mini App is not forwarded to either of
    // them: the shared port answers rather than guesses.
    const ambiguous = await get(first.port, '/api/bootstrap');
    expect(ambiguous.status).toBe(404);
    expect(ambiguous.body).toContain('No Mini App owns this request');
  });

  it('refuses a request whose path prefix and route hint name different Mini Apps', async () => {
    const first = await registerFirst();
    const second = await host.register({
      target: {
        pluginId: 'second.miniapp',
        upstreamOrigin: `http://127.0.0.1:${secondUpstreamPort}`,
        surfacePath: '/page',
        credential: SECOND_CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
    });
    try {
      // A page of the first app asking for the second app's prefixed path
      // carries its own route hint through the shim. The proxy must not let
      // that request reach the second app.
      const beforeConflict = seen.length;
      const conflict = await get(first.port, '/second.miniapp/page', {
        'x-mcode-miniapp-route': 'fixture.miniapp',
      });
      expect(conflict.status).toBe(403);
      expect(conflict.body).toContain('Mini App route conflict');
      expect(seen.length).toBe(beforeConflict);

      // The header and the socket/beacon query hint must also agree.
      const paramConflict = await get(first.port, '/echo?mcode_route=second.miniapp', {
        'x-mcode-miniapp-route': 'fixture.miniapp',
      });
      expect(paramConflict.status).toBe(403);
      expect(seen.length).toBe(beforeConflict);

      // A matching prefix and hint still routes normally.
      const matching = await get(first.port, '/fixture.miniapp/page', {
        'x-mcode-miniapp-route': 'fixture.miniapp',
      });
      expect(matching.status).toBe(200);
      expect(seen.at(-1)?.url).toBe('/page');
    } finally {
      await second.close();
    }
  });

  it('serves the one Mini App that is running when the request names none', async () => {
    // A listener of its own: the case is "one Mini App is running", so nothing
    // else may be registered on it.
    const solo = await startMiniAppProxyHost({ port: 0 });
    try {
      const proxy = await solo.register({
        target: {
          pluginId: 'solo.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });

      const result = await get(proxy.port, '/echo');

      expect(result.status).toBe(200);
      expect(result.body).toBe('from-upstream');
      expect(seen.at(-1)?.url).toBe('/echo');
    } finally {
      await solo.close();
    }
  });
});

describe('a per-app origin Mini App proxy', () => {
  it('gives each Mini App its own hostname origin on the one port and refuses the shared path', async () => {
    const perApp = await startMiniAppProxyHost({ port: 0, originMode: 'host' });
    try {
      const alpha = await perApp.register({
        target: {
          pluginId: 'alpha.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page?mode=dashboard',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
        bridge: {
          path: '/__miniapp/alpha.miniapp/bridge.js',
          script: 'SHARED_SHIM',
          perAppOriginScript: 'ORIGIN_ONLY_BRIDGE',
        },
      });
      const beta = await perApp.register({
        target: {
          pluginId: 'beta.miniapp',
          upstreamOrigin: `http://127.0.0.1:${secondUpstreamPort}`,
          surfacePath: '/page',
          credential: SECOND_CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });

      const alphaHost = miniAppOriginHostname('alpha.miniapp');
      const betaHost = miniAppOriginHostname('beta.miniapp');
      expect(alphaHost).not.toBe(betaHost);
      expect(alpha.viewUrl).toBe(
        `http://${alphaHost}:${alpha.port}/page?mode=dashboard`,
      );
      expect(beta.viewUrl).toBe(`http://${betaHost}:${beta.port}/page`);
      expect(alpha.port).toBe(beta.port);
      expect(new URL(alpha.viewUrl).origin).not.toBe(new URL(beta.viewUrl).origin);

      // Routing is by Host only: the old shared host/path route is gone.
      const onHost = await get(alpha.port, '/page?mode=dashboard', {
        host: `${alphaHost}:${alpha.port}`,
      });
      expect(onHost.status).toBe(200);
      expect(seen.at(-1)?.url).toBe('/page?mode=dashboard');
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
      const sharedHost = await get(alpha.port, '/alpha.miniapp/page');
      expect(sharedHost.status).toBe(404);
      expect(sharedHost.body).toContain('No Mini App owns this origin');

      // A per-app hostname origin uses the native-origin bridge script, and
      // document URLs stay root-relative (the host already names the app).
      const bridge = await get(alpha.port, '/__miniapp/alpha.miniapp/bridge.js', {
        host: `${alphaHost}:${alpha.port}`,
      });
      expect(bridge.status).toBe(200);
      expect(bridge.body).toBe('ORIGIN_ONLY_BRIDGE');
      const page = await get(alpha.port, '/assets', { host: `${alphaHost}:${alpha.port}` });
      expect(page.body).toContain('<script src="/__miniapp/alpha.miniapp/bridge.js"></script>');
      expect(page.body).toContain('href="/styles.css"');
      expect(page.body).not.toContain('/alpha.miniapp/styles.css');

      // A forged route header cannot move a request to another app's host.
      const forged = await get(alpha.port, '/page', {
        host: `${alphaHost}:${alpha.port}`,
        'x-mcode-miniapp-route': 'beta.miniapp',
      });
      expect(forged.status).toBe(200);
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
      expect(seen.at(-1)?.url).toBe('/page');

      // Cookies are native to the per-app origin: no prefix is added or
      // stripped, so the browser's own cookie jar isolates them.
      const session = await get(alpha.port, '/session', {
        host: `${alphaHost}:${alpha.port}`,
      });
      expect(session.headers['set-cookie']).toEqual(['sid=abc; Path=/']);
      await get(alpha.port, '/echo', {
        host: `${alphaHost}:${alpha.port}`,
        cookie: 'sid=abc',
      });
      expect(seen.at(-1)?.headers.cookie).toBe('sid=abc');
    } finally {
      await perApp.close();
    }
  });
});

describe('Mini App proxy forwarding', () => {
  it('injects the credential outbound and never returns it to the caller', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/echo');

    expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
    expect(seen.at(-1)?.headers.host).toBe(`127.0.0.1:${upstreamPort}`);
    expect(result.headers).not.toHaveProperty(CREDENTIAL_HEADER);
  });

  it('rewrites origin with host, so a same-origin check upstream can pass', async () => {
    const proxy = await registerFirst();

    const result = await send(proxy.port, 'PATCH', '/fixture.miniapp/echo', {
      origin: `http://127.0.0.1:${proxy.port}`,
    });

    expect(result.status).toBe(200);
    const forwarded = seen.at(-1);
    expect(forwarded?.headers.host).toBe(`127.0.0.1:${upstreamPort}`);
    expect(forwarded?.headers.origin).toBe(`http://127.0.0.1:${upstreamPort}`);
  });

  it('never forwards the route hint upstream', async () => {
    const proxy = await registerFirst();

    await get(proxy.port, '/api/bootstrap?mcode_route=fixture.miniapp', {
      'x-mcode-miniapp-route': 'fixture.miniapp',
    });

    expect(seen.at(-1)?.url).toBe('/api/bootstrap');
    expect(seen.at(-1)?.headers['x-mcode-miniapp-route']).toBeUndefined();
  });

  it('drops browser Sec-Fetch-* headers so a Mini App sees its own same-origin requests', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/echo', {
      'sec-fetch-site': 'cross-site',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-dest': 'iframe',
      'sec-fetch-user': '?1',
    });

    expect(result.status).toBe(200);
    const headers = seen.at(-1)?.headers;
    expect(headers?.['sec-fetch-site']).toBeUndefined();
    expect(headers?.['sec-fetch-mode']).toBeUndefined();
    expect(headers?.['sec-fetch-dest']).toBeUndefined();
    expect(headers?.['sec-fetch-user']).toBeUndefined();
  });

  it('gives each Mini App its own cookies on the shared origin', async () => {
    const proxy = await registerFirst();

    const set = await get(proxy.port, '/fixture.miniapp/session');
    const cookies = set.headers['set-cookie'];
    expect(Array.isArray(cookies) ? cookies[0] : cookies).toContain('mcode.fixture.miniapp.sid=abc');

    // The Mini App receives its own cookie under its own name, and no other
    // Mini App's cookie.
    const echoed = await get(proxy.port, '/fixture.miniapp/echo', {
      cookie: 'mcode.fixture.miniapp.sid=abc; mcode.second.miniapp.sid=zzz',
    });
    expect(echoed.status).toBe(200);
    expect(seen.at(-1)?.headers.cookie).toBe('sid=abc');
  });

  it('brings a redirect back onto the Mini App own path', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/redirect');

    expect(result.status).toBe(302);
    expect(result.headers.location).toBe('/fixture.miniapp/page');
  });
});

describe('Mini App proxy document rewrite', () => {
  it('injects the bridge before the document own scripts run', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/page');

    expect(result.status).toBe(200);
    expect(result.body).toContain('<script src="/__miniapp/fixture.miniapp/bridge.js"></script>');
    expect(result.body.indexOf('<script src="/__miniapp/fixture.miniapp/bridge.js"></script>')).toBeLessThan(
      result.body.indexOf('<title>app</title>'),
    );
  });

  it('makes the document framable: drops X-Frame-Options and the frame-ancestors directive', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/page');

    expect(result.headers).not.toHaveProperty('x-frame-options');
    expect(result.headers['content-security-policy']).toBe("default-src 'self'; script-src 'self'");
  });

  it('rewrites a compressed HTML document after decoding it', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/compressed');

    expect(result.status).toBe(200);
    expect(result.headers).not.toHaveProperty('content-encoding');
    expect(result.body).toContain('<script src="/__miniapp/fixture.miniapp/bridge.js"></script>');
    expect(result.body).toContain('compressed');
  });

  it('injects before the body when the document has no head', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/bare');

    expect(result.body).toContain('<script src="/__miniapp/fixture.miniapp/bridge.js"></script>');
    expect(result.body).toContain('<p>no head here</p>');
  });

  it('serves the document own assets under the Mini App path, so its module graph stays routable', async () => {
    const proxy = await registerFirst();

    const result = await get(proxy.port, '/fixture.miniapp/assets');

    expect(result.status).toBe(200);
    expect(result.body).toContain('href="/fixture.miniapp/styles.css"');
    expect(result.body).toContain('src="/fixture.miniapp/app.js"');
    // The bridge keeps the path it is served under: it is not one of the
    // Mini App's own assets.
    expect(result.body).toContain('src="/__miniapp/fixture.miniapp/bridge.js"');
  });

  it('serves the bridge itself and never forwards that path upstream', async () => {
    const proxy = await registerFirst();
    const before = seen.length;

    const result = await get(proxy.port, '/__miniapp/fixture.miniapp/bridge.js');

    expect(result.status).toBe(200);
    expect(result.body).toBe('globalThis.__bridge = true;');
    expect(result.headers['content-type']).toContain('text/javascript');
    expect(seen.length).toBe(before);
  });
});

describe('Mini App proxy with an Agent-named path', () => {
  it('frames the path the Agent named instead of the declared surface', async () => {
    const named = await host.register({
      target: {
        pluginId: 'fixture.path.miniapp',
        upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
        surfacePath: '/page?mode=dashboard',
        path: '/items/42?tab=details',
        credential: CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
    });

    try {
      expect(named.viewUrl).toContain('/fixture.path.miniapp/items/42?tab=details');
      expect(named.viewUrl).not.toContain('/page');
    } finally {
      await named.close();
    }
  });

  it('frames the declared surface when the Agent named no path', async () => {
    const plain = await host.register({
      target: {
        pluginId: 'fixture.surface.miniapp',
        upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
        surfacePath: '/page?mode=dashboard',
        credential: CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
    });

    try {
      expect(plain.viewUrl).toContain('/fixture.surface.miniapp/page?mode=dashboard');
    } finally {
      await plain.close();
    }
  });

  it('refuses a path that could leave the Mini App origin', async () => {
    await expect(
      host.register({
        target: {
          pluginId: 'fixture.bad.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page',
          path: '//elsewhere.example/steal',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      }),
    ).rejects.toThrow(/origin-relative path/);
  });
});

describe('a published Mini App proxy', () => {
  const WEBUI_CREDENTIAL = 'webui-credential-0123456789';

  for (const [fullAccess, presented, status] of [
    [false, 'none', 401], [false, 'query', 101], [false, 'cookie', 101],
    [true, 'none', 101], [true, 'stale', 101],
  ] as const) {
    it(`published upgrades with fullAccess=${fullAccess} and ${presented} credentials return ${status}`, async () => {
      const published = await startMiniAppProxyHost({
        host: '0.0.0.0', port: 0, credential: { token: WEBUI_CREDENTIAL }, fullAccess,
      });
      try {
        const proxy = await published.register({ target: {
          pluginId: 'upgrade.miniapp', upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page', credential: CREDENTIAL, credentialHeader: CREDENTIAL_HEADER,
        } });
        const requestPath = `/upgrade.miniapp/socket${presented === 'query' ? `?webui_credential=${WEBUI_CREDENTIAL}` : ''}`;
        const response = await new Promise<string>((resolve, reject) => {
          const socket = net.connect({ host: '127.0.0.1', port: proxy.port });
          socket.once('connect', () => socket.write(
            `GET ${requestPath} HTTP/1.1\r\nHost: 127.0.0.1:${proxy.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n${presented === 'cookie' || presented === 'stale' ? `Cookie: webui_credential=${presented === 'cookie' ? WEBUI_CREDENTIAL : 'stale'}\r\n` : ''}\r\n`,
          ));
          socket.once('data', (chunk) => { socket.destroy(); resolve(chunk.toString('utf8')); });
          socket.once('error', reject);
          socket.setTimeout(2_000, () => { socket.destroy(); reject(new Error('upgrade timed out')); });
        });
        expect(response).toContain(`HTTP/1.1 ${status}`);
        if (status === 101) {
          expect(seen.at(-1)?.url).toBe('/socket');
          expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
          expect(seen.at(-1)?.headers.cookie ?? '').not.toContain('webui_credential');
        }
      } finally {
        await published.close();
      }
    });
  }

  it('full access serves a published Mini App without a credential or redirect', async () => {
    const published = await startMiniAppProxyHost({
      host: '0.0.0.0', port: 0, credential: { token: WEBUI_CREDENTIAL }, fullAccess: true,
    });
    try {
      const proxy = await published.register({ target: {
        pluginId: 'full.miniapp', upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
        surfacePath: '/page', credential: CREDENTIAL, credentialHeader: CREDENTIAL_HEADER,
      } });
      expect(proxy.viewUrl).not.toContain('webui_credential');
      const response = await get(proxy.port, '/full.miniapp/page');
      expect(response.status).toBe(200);
      expect(response.headers['set-cookie']).toBeUndefined();
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
    } finally {
      await published.close();
    }
  });

  async function startPublished(): Promise<MiniAppProxyHost> {
    return startMiniAppProxyHost({
      port: 0,
      host: '0.0.0.0',
      credential: { token: WEBUI_CREDENTIAL },
    });
  }

  it('refuses a request that presents no credential', async () => {
    const published = await startPublished();
    try {
      const proxy = await published.register({
        target: {
          pluginId: 'published.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page?mode=dashboard',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      const refused = await send(proxy.port, 'GET', '/published.miniapp/page?mode=dashboard', {});
      expect(refused.status).toBe(401);
    } finally {
      await published.close();
    }
  });

  it('redirects the framed document to a URL without the credential and sets the cookie', async () => {
    const published = await startPublished();
    try {
      const proxy = await published.register({
        target: {
          pluginId: 'published.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page?mode=dashboard',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      const framed = await send(
        proxy.port,
        'GET',
        `/published.miniapp/page?mode=dashboard&webui_credential=${WEBUI_CREDENTIAL}`,
        {},
      );
      expect(framed.status).toBe(302);
      expect(String(framed.headers.location)).toBe('/published.miniapp/page?mode=dashboard');
      expect(String(framed.headers['set-cookie'])).toContain('webui_credential=');
    } finally {
      await published.close();
    }
  });

  it('serves the document to a request that carries the cookie', async () => {
    const published = await startPublished();
    try {
      const proxy = await published.register({
        target: {
          pluginId: 'published.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page?mode=dashboard',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      const served = await send(proxy.port, 'GET', '/published.miniapp/page?mode=dashboard', {
        cookie: `webui_credential=${WEBUI_CREDENTIAL}`,
      });
      expect(served.status).toBe(200);
      expect(served.body).toContain('page');
    } finally {
      await published.close();
    }
  });

  it('never forwards the credential upstream', async () => {
    const published = await startPublished();
    try {
      const proxy = await published.register({
        target: {
          pluginId: 'published.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page?mode=dashboard',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      await send(
        proxy.port,
        'GET',
        `/published.miniapp/page?mode=dashboard&webui_credential=${WEBUI_CREDENTIAL}`,
        {},
      );
      const last = seen[seen.length - 1];
      expect(last?.url).toBe('/page?mode=dashboard');
      expect(last?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
    } finally {
      await published.close();
    }
  });

  it('hands the client a framed URL that carries the credential', async () => {
    const published = await startPublished();
    try {
      const proxy = await published.register({
        target: {
          pluginId: 'published.miniapp',
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page?mode=dashboard',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      expect(proxy.viewUrl.startsWith(`http://0.0.0.0:${proxy.port}/`)).toBe(true);
      expect(proxy.viewUrl).toContain(`webui_credential=${WEBUI_CREDENTIAL}`);
    } finally {
      await published.close();
    }
  });
});

describe('the Mini App proxy websocket', () => {
  it('forwards an upgrade with the credential, under the path the Mini App serves', async () => {
    const proxy = await registerFirst();

    const response = await new Promise<string>((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port: proxy.port });
      let received = '';
      socket.once('connect', () => {
        socket.write(
          `GET /fixture.miniapp/socket HTTP/1.1\r\nHost: 127.0.0.1:${proxy.port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
        );
      });
      socket.on('data', (chunk) => {
        received += chunk.toString('utf8');
        socket.destroy();
        resolve(received);
      });
      socket.once('error', reject);
      socket.setTimeout(2_000, () => {
        socket.destroy();
        reject(new Error('upgrade timed out'));
      });
    });

    expect(response).toContain('101');
    expect(seen.at(-1)?.url).toBe('/socket');
    expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
    expect(seen.at(-1)?.headers.host).toBe(`127.0.0.1:${upstreamPort}`);
  });

  it('refuses an upgrade whose path prefix and route hint disagree', async () => {
    const proxy = await registerFirst();
    const second = await host.register({
      target: {
        pluginId: 'second.miniapp',
        upstreamOrigin: `http://127.0.0.1:${secondUpstreamPort}`,
        surfacePath: '/page',
        credential: SECOND_CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
    });
    try {
      const before = seen.length;
      const response = await new Promise<string>((resolve, reject) => {
        const socket = net.connect({ host: '127.0.0.1', port: proxy.port });
        let received = '';
        socket.once('connect', () => {
          socket.write(
            `GET /second.miniapp/socket HTTP/1.1\r\nHost: 127.0.0.1:${proxy.port}\r\nx-mcode-miniapp-route: fixture.miniapp\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
          );
        });
        socket.on('data', (chunk) => {
          received += chunk.toString('utf8');
          socket.destroy();
          resolve(received);
        });
        socket.once('error', reject);
        socket.setTimeout(2_000, () => {
          socket.destroy();
          reject(new Error('upgrade timed out'));
        });
      });

      expect(response).toContain('403');
      expect(seen.length).toBe(before);
    } finally {
      await second.close();
    }
  });
});

describe('the speech route', () => {
  it('streams partial and final frames through the proxy', async () => {
    const registered = await host.register({
      target: {
        pluginId: 'speech.miniapp',
        upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
        surfacePath: '/page',
        credential: CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
      speech: {
        transcribe: async ({ onPartial }) => {
          onPartial('你好');
          return '你好世界';
        },
      },
    });
    const port = registered.port;
    const result = await post(
      port,
      '/__miniapp/speech.miniapp/speech/transcribe',
      Buffer.from([1, 2, 3, 4]),
      { 'content-type': 'application/octet-stream' },
    );

    expect(result.status).toBe(200);
    expect(result.headers['content-type']).toContain('text/event-stream');
    expect(result.body).toContain('"text":"你好","final":false');
    expect(result.body).toContain('"text":"你好世界","final":true');
  });

  it('refuses an oversized body and an unknown Mini App', async () => {
    const registered = await host.register({
      target: {
        pluginId: 'speech.limit',
        upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
        surfacePath: '/page',
        credential: CREDENTIAL,
        credentialHeader: CREDENTIAL_HEADER,
      },
      speech: { transcribe: async () => 'unused' },
    });
    const port = registered.port;

    const large = await post(
      port,
      '/__miniapp/speech.limit/speech/transcribe',
      Buffer.alloc(8),
      { 'content-length': String(16_000_001) },
    );
    expect(large.status).toBe(413);

    const missing = await post(
      port,
      '/__miniapp/not.registered/speech/transcribe',
      Buffer.from([1]),
    );
    expect(missing.status).toBe(404);
  });
});

describe('Mini App origin configuration', () => {
  it('parses valid environment options and rejects invalid ones with the variable name', () => {
    expect(
      parseMiniAppOriginOptions({
        WEBUI_MINIAPP_ORIGIN_ISOLATION: 'per-app',
        WEBUI_MINIAPP_ORIGIN_DOMAIN: 'MiniApps.Example.COM.',
        WEBUI_MINIAPP_ORIGIN_SCHEME: 'https',
        WEBUI_MINIAPP_ORIGIN_PORT: '8443',
      }),
    ).toEqual({
      isolation: 'per-app',
      domain: 'miniapps.example.com',
      scheme: 'https',
      port: 8443,
    });
    expect(parseMiniAppOriginOptions({})).toEqual({});
    expect(() =>
      parseMiniAppOriginOptions({ WEBUI_MINIAPP_ORIGIN_ISOLATION: 'isolated' }),
    ).toThrow(/WEBUI_MINIAPP_ORIGIN_ISOLATION must be auto, per-app or shared/);
    expect(() =>
      parseMiniAppOriginOptions({ WEBUI_MINIAPP_ORIGIN_SCHEME: 'ws' }),
    ).toThrow(/WEBUI_MINIAPP_ORIGIN_SCHEME must be http or https/);
    expect(() =>
      parseMiniAppOriginOptions({ WEBUI_MINIAPP_ORIGIN_PORT: '0' }),
    ).toThrow(/WEBUI_MINIAPP_ORIGIN_PORT must be an integer between 1 and 65535/);
    expect(() =>
      parseMiniAppOriginOptions({ WEBUI_MINIAPP_ORIGIN_DOMAIN: 'localhost' }),
    ).toThrow(/WEBUI_MINIAPP_ORIGIN_DOMAIN|cannot be localhost/);
  });

  it('resolves loopback to per-app .localhost origins without configuration', () => {
    const resolved = resolveMiniAppOrigin('127.0.0.1', {});
    expect(resolved).toEqual({ mode: 'per-app', scheme: 'http', warnings: [] });
  });

  it('refuses a published bind with neither an origin domain nor an explicit shared opt-in', () => {
    for (const host of ['0.0.0.0', '192.168.1.10', '::']) {
      expect(() => resolveMiniAppOrigin(host, {})).toThrow(
        /WEBUI_MINIAPP_ORIGIN_DOMAIN[\s\S]*WEBUI_MINIAPP_ORIGIN_ISOLATION=shared/,
      );
      expect(() =>
        resolveMiniAppOrigin(host, { isolation: 'per-app' }),
      ).toThrow(/WEBUI_MINIAPP_ORIGIN_DOMAIN[\s\S]*shared/);
    }
  });

  it('resolves a published bind with a domain to per-app HTTPS origins', () => {
    const resolved = resolveMiniAppOrigin('0.0.0.0', {
      domain: 'miniapps.example.com',
    });
    expect(resolved).toEqual({
      mode: 'per-app',
      domain: 'miniapps.example.com',
      scheme: 'https',
      warnings: [],
    });
    expect(
      resolveMiniAppOrigin('127.0.0.1', { domain: 'miniapps.example.com' }).mode,
    ).toBe('per-app');
    expect(
      resolveMiniAppOrigin('0.0.0.0', {
        domain: 'miniapps.example.com',
        scheme: 'http',
      }).warnings.join(' '),
    ).toMatch(/TLS/);
  });

  it('never opts into shared silently: explicit shared reports its risk and ignores the domain', () => {
    const resolved = resolveMiniAppOrigin('0.0.0.0', {
      isolation: 'shared',
      domain: 'miniapps.example.com',
    });
    expect(resolved.mode).toBe('shared');
    expect(resolved.domain).toBeUndefined();
    expect(resolved.warnings.join(' ')).toMatch(/not a browser security boundary/);
    expect(resolved.warnings.join(' ')).toMatch(/DOMAIN is ignored/);
  });

  it('accepts only a multi-label DNS base domain, never a scheme, path, wildcard, IP or localhost', () => {
    expect(normalizeMiniAppOriginDomain(' MiniApps.Example.COM. ')).toBe(
      'miniapps.example.com',
    );
    for (const bad of [
      '',
      'https://miniapps.example.com',
      'miniapps.example.com:443',
      'miniapps.example.com/sub',
      '*.example.com',
      'localhost',
      'app.localhost',
      '127.0.0.1',
      'singlelabel',
      '-bad.example.com',
      'bad-.example.com',
      'bad..example.com',
    ]) {
      expect(() => normalizeMiniAppOriginDomain(bad), bad).toThrow(/Mini App origin domain/);
    }
  });

  it('refuses per-app origin options on a path-mode listener and an invalid public port', async () => {
    await expect(
      startMiniAppProxyHost({ port: 0, originDomain: 'miniapps.example.com' }),
    ).rejects.toThrow(/originMode "host"/);
    await expect(
      startMiniAppProxyHost({
        port: 0,
        originMode: 'host',
        originDomain: 'miniapps.example.com',
        originPort: 70_000,
      }),
    ).rejects.toThrow(/origin port/);
  });

  it('registry refuses a published auto bind without a domain but accepts explicit shared or a domain', async () => {
    expect(() => createMiniAppProxyRegistry({ host: '0.0.0.0' })).toThrow(
      /WEBUI_MINIAPP_ORIGIN_DOMAIN/,
    );
    const shared = createMiniAppProxyRegistry({
      host: '0.0.0.0',
      originIsolation: 'shared',
    });
    expect(shared.originIsolation()).toBe('shared');
    const perApp = createMiniAppProxyRegistry({
      host: '0.0.0.0',
      originDomain: 'miniapps.example.com',
      start: async () => ({ port: 0, viewUrl: 'https://x', close: async () => {} }),
    });
    expect(perApp.originIsolation()).toBe('per-app');
  });
});

describe('a published per-app origin Mini App proxy', () => {
  const WEBUI_CREDENTIAL = 'webui-credential-0123456789';
  const ALPHA = 'alpha.miniapp';
  const BETA = 'beta.miniapp';

  it('serves each app on its own configured HTTPS origin, gates the credential and ignores forwarded host headers', async () => {
    const published = await startMiniAppProxyHost({
      host: '0.0.0.0',
      port: 0,
      credential: { token: WEBUI_CREDENTIAL },
      originMode: 'host',
      originDomain: 'miniapps.example.test',
      originScheme: 'https',
    });
    try {
      const alpha = await published.register({
        target: {
          pluginId: ALPHA,
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page?mode=dashboard',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
        bridge: {
          path: `/__miniapp/${ALPHA}/bridge.js`,
          script: 'SHARED_SHIM',
          perAppOriginScript: 'ORIGIN_ONLY_BRIDGE',
        },
      });
      const beta = await published.register({
        target: {
          pluginId: BETA,
          upstreamOrigin: `http://127.0.0.1:${secondUpstreamPort}`,
          surfacePath: '/page',
          credential: SECOND_CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      const alphaHost = miniAppOriginHostname(ALPHA, 'miniapps.example.test');
      const betaHost = miniAppOriginHostname(BETA, 'miniapps.example.test');
      expect(alpha.viewUrl).toBe(
        `https://${alphaHost}/page?mode=dashboard&webui_credential=${WEBUI_CREDENTIAL}`,
      );
      expect(beta.viewUrl.startsWith(`https://${betaHost}/page?webui_credential=`)).toBe(true);
      expect(new URL(alpha.viewUrl).origin).not.toBe(new URL(beta.viewUrl).origin);
      expect(alpha.port).toBe(beta.port);

      // No credential: refused before any route or upstream is reached.
      const before = seen.length;
      const anonymous = await send(alpha.port, 'GET', '/page', { host: alphaHost });
      expect(anonymous.status).toBe(401);
      expect(seen.length).toBe(before);

      // A framed URL with the query credential redirects to an address without
      // it and sets a host-only Secure cookie.
      const framed = await get(
        alpha.port,
        `/page?mode=dashboard&webui_credential=${WEBUI_CREDENTIAL}`,
        { host: alphaHost },
      );
      expect(framed.status).toBe(302);
      expect(framed.headers.location).toBe('/page?mode=dashboard');
      const cookie = String(framed.headers['set-cookie']);
      expect(cookie).toContain(`webui_credential=${WEBUI_CREDENTIAL}`);
      expect(cookie).toContain('Secure');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('SameSite=Strict');
      expect(cookie).not.toContain('Domain=');

      const cookieHeader = `webui_credential=${WEBUI_CREDENTIAL}`;
      const alphaPage = await get(alpha.port, '/page', {
        host: alphaHost,
        cookie: cookieHeader,
      });
      expect(alphaPage.status).toBe(200);
      expect(alphaPage.body).toContain('<script src="/__miniapp/alpha.miniapp/bridge.js"></script>');
      expect(alphaPage.body).not.toContain('/alpha.miniapp/styles.css');
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
      const bridge = await get(alpha.port, `/__miniapp/${ALPHA}/bridge.js`, {
        host: alphaHost,
        cookie: cookieHeader,
      });
      expect(bridge.status).toBe(200);
      expect(bridge.body).toBe('ORIGIN_ONLY_BRIDGE');

      // Host is the only route: unknown hosts and the shared 127.0.0.1 host
      // are refused even with the credential, and X-Forwarded-Host cannot
      // redirect a request to another app.
      const unknownHost = await get(alpha.port, '/page', {
        host: 'unknown.miniapps.example.test',
        cookie: cookieHeader,
      });
      expect(unknownHost.status).toBe(404);
      expect(unknownHost.body).toContain('No Mini App owns this origin');
      const loopbackHost = await get(alpha.port, `/${ALPHA}/page`, {
        host: `127.0.0.1:${alpha.port}`,
        cookie: cookieHeader,
      });
      expect(loopbackHost.status).toBe(404);
      const forwarded = await get(alpha.port, '/page', {
        host: alphaHost,
        cookie: cookieHeader,
        'x-forwarded-host': betaHost,
      });
      expect(forwarded.status).toBe(200);
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
      const betaPage = await get(beta.port, '/page', {
        host: betaHost,
        cookie: cookieHeader,
      });
      expect(betaPage.status).toBe(200);
      expect(betaPage.body).toContain('second');
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(SECOND_CREDENTIAL);

      // The old shared path layout is not a cross-app route on a host origin.
      const betaPathOnAlpha = await get(alpha.port, `/${BETA}/page`, {
        host: alphaHost,
        cookie: cookieHeader,
      });
      // The path is forwarded to alpha's own upstream, never routed to beta.
      expect(betaPathOnAlpha.status).toBe(404);
      expect(seen.at(-1)?.url).toBe(`/${BETA}/page`);
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);

      // A native per-app cookie returns with its own name; the WebUI
      // credential never reaches the Mini App.
      await get(alpha.port, '/session', {
        host: alphaHost,
        cookie: `${cookieHeader}; sid=abc`,
      });
      expect(seen.at(-1)?.headers.cookie).toBe('sid=abc');
      expect(seen.at(-1)?.headers[CREDENTIAL_HEADER]).toBe(CREDENTIAL);
    } finally {
      await published.close();
    }
  });

  it('enforces same-origin Origin on HTTP and WebSocket requests and adds no CORS headers', async () => {
    const published = await startMiniAppProxyHost({
      host: '0.0.0.0',
      port: 0,
      credential: { token: WEBUI_CREDENTIAL },
      originMode: 'host',
      originDomain: 'miniapps.example.test',
      originScheme: 'https',
    });
    try {
      const alpha = await published.register({
        target: {
          pluginId: ALPHA,
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      const alphaHost = miniAppOriginHostname(ALPHA, 'miniapps.example.test');
      const betaHost = miniAppOriginHostname(BETA, 'miniapps.example.test');
      const cookie = `webui_credential=${WEBUI_CREDENTIAL}`;
      const before = seen.length;

      for (const origin of [
        'https://evil.example',
        `https://${betaHost}`,
        `http://${alphaHost}`,
        'null',
      ]) {
        const refused = await send(alpha.port, 'POST', '/echo', {
          host: alphaHost,
          cookie,
          origin,
        });
        expect(refused.status, origin).toBe(403);
        expect(refused.body).toBe('Forbidden Origin');
        expect(refused.headers['access-control-allow-origin']).toBeUndefined();
      }
      const preflight = await send(alpha.port, 'OPTIONS', '/echo', {
        host: alphaHost,
        cookie,
        origin: 'https://evil.example',
        'access-control-request-method': 'POST',
      });
      expect(preflight.status).toBe(403);
      expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
      expect(seen.length).toBe(before);

      const sameOrigin = await send(alpha.port, 'POST', '/echo', {
        host: alphaHost,
        cookie,
        origin: `https://${alphaHost}`,
      });
      expect(sameOrigin.status).toBe(200);
      expect(sameOrigin.headers['access-control-allow-origin']).toBeUndefined();
      expect(seen.at(-1)?.headers.origin).toBe(`http://127.0.0.1:${upstreamPort}`);
      const noOrigin = await send(alpha.port, 'GET', '/echo', {
        host: alphaHost,
        cookie,
      });
      expect(noOrigin.status).toBe(200);

      const upgrade = (headers: string) =>
        new Promise<string>((resolve, reject) => {
          const socket = net.connect({ host: '127.0.0.1', port: alpha.port });
          let received = '';
          socket.once('connect', () => {
            socket.write(
              `GET /socket HTTP/1.1\r\nHost: ${alphaHost}\r\n${headers}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`,
            );
          });
          socket.on('data', (chunk) => {
            received += chunk.toString('utf8');
            socket.destroy();
            resolve(received);
          });
          socket.once('error', reject);
          socket.setTimeout(2_000, () => {
            socket.destroy();
            reject(new Error('upgrade timed out'));
          });
        });
      const badUpgrade = await upgrade(`Cookie: ${cookie}\r\nOrigin: https://evil.example`);
      expect(badUpgrade).toContain('403');
      const goodUpgrade = await upgrade(`Cookie: ${cookie}\r\nOrigin: https://${alphaHost}`);
      expect(goodUpgrade).toContain('101');
      expect(seen.at(-1)?.url).toBe('/socket');
    } finally {
      await published.close();
    }
  });

  it('uses the configured public port in the view URL and enforces it in the Origin check', async () => {
    const published = await startMiniAppProxyHost({
      host: '0.0.0.0',
      port: 0,
      credential: { token: WEBUI_CREDENTIAL },
      originMode: 'host',
      originDomain: 'miniapps.example.test',
      originScheme: 'https',
      originPort: 8443,
    });
    try {
      const alpha = await published.register({
        target: {
          pluginId: ALPHA,
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      const alphaHost = miniAppOriginHostname(ALPHA, 'miniapps.example.test');
      expect(alpha.viewUrl).toContain(`https://${alphaHost}:8443/page`);
      const hostHeader = `${alphaHost}:8443`;
      const cookie = `webui_credential=${WEBUI_CREDENTIAL}`;
      const allowed = await get(alpha.port, '/echo', {
        host: hostHeader,
        cookie,
        origin: `https://${hostHeader}`,
      });
      expect(allowed.status).toBe(200);
      const wrongPort = await get(alpha.port, '/echo', {
        host: hostHeader,
        cookie,
        origin: `https://${alphaHost}`,
      });
      expect(wrongPort.status).toBe(403);
    } finally {
      await published.close();
    }
  });

  it('gates the credential for a configured domain even when the listener binds loopback behind a proxy', async () => {
    const published = await startMiniAppProxyHost({
      host: '127.0.0.1',
      port: 0,
      credential: { token: WEBUI_CREDENTIAL },
      originMode: 'host',
      originDomain: 'miniapps.example.test',
      originScheme: 'https',
    });
    try {
      const alpha = await published.register({
        target: {
          pluginId: ALPHA,
          upstreamOrigin: `http://127.0.0.1:${upstreamPort}`,
          surfacePath: '/page',
          credential: CREDENTIAL,
          credentialHeader: CREDENTIAL_HEADER,
        },
      });
      const alphaHost = miniAppOriginHostname(ALPHA, 'miniapps.example.test');
      expect(alpha.viewUrl).toBe(
        `https://${alphaHost}/page?webui_credential=${WEBUI_CREDENTIAL}`,
      );
      const refused = await get(alpha.port, '/page', { host: alphaHost });
      expect(refused.status).toBe(401);
      const framed = await get(
        alpha.port,
        `/page?webui_credential=${WEBUI_CREDENTIAL}`,
        { host: alphaHost },
      );
      expect(framed.status).toBe(302);
      expect(String(framed.headers['set-cookie'])).toContain('Secure');
      const cookie = `webui_credential=${WEBUI_CREDENTIAL}; sid=abc`;
      const served = await get(alpha.port, '/page', {
        host: alphaHost,
        cookie,
      });
      expect(served.status).toBe(200);
      expect(seen.at(-1)?.headers.cookie).toBe('sid=abc');
    } finally {
      await published.close();
    }
  });
});
