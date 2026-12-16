// The plugin detail's data sources, applied to the cases the review named.
//
// Three things are pinned here, because each was a real defect and none of them is
// visible from the dialog:
//
//  1. **`postInstall` is read from a package, with the source boundary and the
//     https-only rule the reference client applies.** A malformed declaration is
//     dropped with a diagnostic instead of blocking the install, and a local
//     package's declaration never becomes a button.
//  2. **A package's declared Apps and its Mini App identity reach the detail.**
//     The detail used to answer `apps: []` for a local package, which is why its
//     App section never rendered.
//  3. **The catalogue join is a projection.** A declared provider the catalogue
//     does not hold keeps its identity and gains no state, and nothing in it
//     decides whether the plugin can be installed.

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

import { afterEach, describe, expect, it } from 'vitest';

import { readMiniMaxPluginPackage } from '../../../src/service/plugin-system/plugin/package/minimax-reader.js';
import { withConnectorCatalog } from '../../../src/service/plugin-system/app/plugin-apps.js';
import { ConnectorCloudClient } from '../../../src/service/plugin-system/app/cloud-client.js';
import { PluginPackageStorage } from '../../../src/service/plugin-system/plugin/runtime/package-storage.js';
import { computePluginDirectoryDigest, pluginDigestCacheKey } from '../../../src/service/plugin-system/plugin/package/package-contract.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function packageRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'minimax-plugin-detail-'));
  roots.push(root);
  return root;
}

async function write(root: string, relativePath: string, content: string): Promise<void> {
  const target = join(root, relativePath);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, 'utf8');
}

interface PackageFixture {
  readonly postInstall?: unknown;
  readonly showCase?: unknown;
  readonly apps?: readonly string[];
  readonly withSkill?: boolean;
}

async function writePackage(root: string, fixture: PackageFixture = {}): Promise<void> {
  const manifest = {
    schemaVersion: 1,
    name: 'notes-sync',
    version: '1.0.0',
    description: 'Sync notes.',
    author: 'Test',
    icon: 'icon.png',
    category: 'Productivity',
    exampleQueries: ['sync my notes'],
    apps: fixture.apps ?? [],
    mcpServers: [],
    skills: fixture.withSkill === false ? [] : ['skills/notes/SKILL.md'],
    ...(fixture.postInstall === undefined ? {} : { postInstall: fixture.postInstall }),
    ...(fixture.showCase === undefined ? {} : { showcase: fixture.showCase }),
  };
  await write(root, '.minimax-plugin/plugin.json', `${JSON.stringify(manifest, null, 2)}\n`);
  await write(root, 'icon.png', 'icon');
  if (fixture.withSkill !== false) {
    await write(
      root,
      'skills/notes/SKILL.md',
      '---\nname: notes\ndescription: Sync notes.\n---\n\n# notes\n',
    );
  }
}

const validPostInstall = {
  type: 'openUrl',
  label: '打开文档',
  url: 'https://example.invalid/docs',
};

describe('the official cache and postInstall', () => {
  it('refuses modified cache content even after an earlier successful read', async () => {
    const root = await packageRoot();
    const staging = join(root, 'staging');
    await writePackage(staging, { postInstall: validPostInstall });
    const { contentDigest } = await computePluginDirectoryDigest(staging);
    const cacheKey = pluginDigestCacheKey(contentDigest);
    const cacheRoot = join(root, 'cache');
    await mkdir(cacheRoot);
    const { rename } = await import('node:fs/promises');
    await rename(staging, join(cacheRoot, cacheKey));
    const cached = { name: 'notes-sync', version: '1.0.0', archiveSha256: 'a'.repeat(64), contentDigest, cacheKey };
    const installation = { name: 'notes-sync', installed: true, enabled: true, package: cached, cachedPackages: [cached] };
    const storage = new PluginPackageStorage({ dataDir: root, officialCacheRoot: cacheRoot, repository: {} as never, metrics: { localScan: () => undefined } });
    expect((await storage.readCurrentOfficialPlugin(installation))?.postInstall).toEqual(validPostInstall);
    await writePackage(join(cacheRoot, cacheKey), { postInstall: { type: 'openUrl', label: 'Tampered', url: 'https://example.invalid/changed' } });
    expect(await storage.readCurrentOfficialPlugin(installation)).toBeUndefined();
  });
});

describe('the package reader and postInstall', () => {
  it('reads an official package action', async () => {
    const root = await packageRoot();
    await writePackage(root, { postInstall: validPostInstall });
    const plugin = await readMiniMaxPluginPackage(root, { source: 'OFFICIAL' });
    expect(plugin.postInstall).toEqual(validPostInstall);
    expect(plugin.diagnostics).toEqual([]);
  });

  it('drops a local package action and says why', async () => {
    // Only an official package may put a button beside the install action.
    const root = await packageRoot();
    await writePackage(root, { postInstall: validPostInstall });
    const plugin = await readMinimax(root, 'LOCAL_MINIMAX');
    expect(plugin.postInstall).toBeUndefined();
    expect(plugin.diagnostics).toEqual([
      { code: 'POST_INSTALL_SOURCE_IGNORED', name: 'postInstall' },
    ]);
  });

  it.each([
    ['a plain-http URL', { ...validPostInstall, url: 'http://example.invalid/docs' }],
    ['credential-bearing URL', { ...validPostInstall, url: 'https://user:pw@example.invalid/x' }],
    ['a label over the bound', { ...validPostInstall, label: 'x'.repeat(41) }],
    ['an unknown type', { type: 'openMail', label: 'x', url: 'https://example.invalid' }],
    ['an extra field', { ...validPostInstall, extra: true }],
    ['a browser store mismatch', { ...validPostInstall, browser: 'chrome' }],
    ['an unknown settings page', { type: 'openSettings', label: 'x', page: 'plugins' }],
  ])('drops %s without blocking the install', async (_label, postInstall) => {
    const root = await packageRoot();
    await writePackage(root, { postInstall });
    const plugin = await readMinimax(root, 'OFFICIAL');
    expect(plugin.postInstall).toBeUndefined();
    expect(plugin.diagnostics).toEqual([
      { code: 'POST_INSTALL_INVALID_IGNORED', name: 'postInstall' },
    ]);
  });

  it('keeps a browser action only on that vendor store', async () => {
    const root = await packageRoot();
    await writePackage(root, {
      postInstall: {
        type: 'openUrl',
        label: '安装扩展',
        url: 'https://chromewebstore.google.com/detail/x',
        browser: 'chrome',
      },
    });
    const plugin = await readMinimax(root, 'OFFICIAL');
    expect(plugin.postInstall?.browser).toBe('chrome');
  });

  it('maps a settings action to the page name the client opens', async () => {
    const root = await packageRoot();
    await writePackage(root, { postInstall: { type: 'openSettings', label: '打开浏览器设置', page: 'browser' } });
    const plugin = await readMinimax(root, 'OFFICIAL');
    expect(plugin.postInstall).toEqual({
      type: 'openSettings',
      label: '打开浏览器设置',
      settingsPage: 'browser',
    });
  });

  it('accepts a manifest that declares showcase without projecting it', async () => {
    // Accepted (the manifest is not rejected over a section this build does not
    // render) and not projected (no local showcase exists to show).
    const root = await packageRoot();
    await writePackage(root, { showCase: { items: [{ id: 'a', text: 't', query: 'q' }] } });
    const plugin = await readMinimax(root, 'LOCAL_MINIMAX');
    expect(plugin.diagnostics).toEqual([]);
    expect('showcase' in plugin).toBe(false);
  });

  it('carries a package Mini App identity and its declared Apps', async () => {
    const root = await packageRoot();
    await writePackage(root, { apps: ['drive.app.json'] });
    await write(
      root,
      'drive.app.json',
      `${JSON.stringify({ schemaVersion: 1, provider: 'google_drive' }, null, 2)}\n`,
    );
    // A Mini App contributes only when the package points at its manifest.
    await write(
      root,
      'package.json',
      `${JSON.stringify({
        name: 'notes-sync',
        version: '1.0.0',
        mcode: { schemaVersion: 2, miniApp: './miniapp/miniapp.json' },
      })}\n`,
    );
    await write(
      root,
      'miniapp/miniapp.json',
      `${JSON.stringify({
        schemaVersion: 1,
        artifacts: { client: ['./miniapp/client'], node: ['./miniapp/node'] },
        runtime: { kind: 'process', entry: './miniapp/node/server.js' },
        surface: { path: '/dashboard' },
      })}\n`,
    );
    await write(root, 'miniapp/client/index.html', '<!doctype html>\n');
    await write(root, 'miniapp/node/server.js', 'export {};\n');
    const plugin = await readMinimax(root, 'LOCAL_MINIMAX');
    expect(plugin.apps).toEqual([{ provider: 'google_drive' }]);
    expect(plugin.miniapp).toBeDefined();
  });
});

async function readMinimax(root: string, source: 'OFFICIAL' | 'LOCAL_MINIMAX') {
  return readMiniMaxPluginPackage(root, { source });
}

describe('the App decoration', () => {
  const declared = [{ provider: 'google_drive' }, { provider: 'unlisted' }];

  it('joins by provider and keeps an unlisted provider as declared', () => {
    const apps = withConnectorCatalog(declared, [
      {
        provider: 'google_drive',
        displayName: 'Google Drive',
        logoUrl: 'https://example.invalid/drive.png',
        status: 'connected',
        connection: { status: 'connected' },
        actions: { canDisconnect: true },
      },
    ]);
    expect(apps[0]).toMatchObject({
      provider: 'google_drive',
      displayName: 'Google Drive',
      logoUrl: 'https://example.invalid/drive.png',
      status: 'connected',
    });
    // The provider the catalogue does not hold gains nothing — not a status, not
    // an action, not a display name.
    expect(apps[1]).toEqual({ provider: 'unlisted' });
  });

  it('takes the catalogue naming and keeps the declared logo, as the reference does', () => {
    const apps = withConnectorCatalog(
      [{ provider: 'drive', displayName: 'Our name', logoUrl: 'https://example.invalid/ours.png' }],
      [{ provider: 'drive', displayName: 'Their name', logoUrl: 'https://example.invalid/theirs.png' }],
    );
    // The catalogue owns what a provider is called and what state it is in; the
    // package's own icon is the one it shipped, so it wins.
    expect(apps[0]).toMatchObject({
      displayName: 'Their name',
      logoUrl: 'https://example.invalid/ours.png',
    });
  });
});

describe('the connector catalogue read', () => {
  it('reads branding, status and the connection view', async () => {
    const client = new ConnectorCloudClient({
      request: async () => ({
        connectors: [
          {
            provider: 'google_drive',
            display_name: 'Google Drive',
            logo_url: 'https://example.invalid/drive.png',
            status: 'connected',
            connection: { status: 'connected', connected_at_ms: 1, expires_at_ms: 2 },
            actions: { can_disconnect: true, disabled_reason: 'x' },
          },
        ],
      }),
    } as never);
    await expect(client.listConnectors()).resolves.toEqual([
      {
        provider: 'google_drive',
        displayName: 'Google Drive',
        logoUrl: 'https://example.invalid/drive.png',
        status: 'connected',
        connection: { status: 'connected', connectedAtMs: 1, expiresAtMs: 2 },
        actions: { canDisconnect: true, disabledReason: 'x' },
      },
    ]);
  });

  it('answers an empty catalogue rather than a malformed one', async () => {
    const client = new ConnectorCloudClient({
      request: async () => ({}),
    } as never);
    await expect(client.listConnectors()).resolves.toEqual([]);
  });

  it('asks for the status column and requires the signed-in identity', async () => {
    const calls: { path?: string; query?: unknown; auth?: string; timeoutMs?: number }[] = [];
    const client = new ConnectorCloudClient({
      request: async (input: { path?: string; query?: unknown; auth?: string; timeoutMs?: number }) => {
        calls.push(input);
        return { connectors: [] };
      },
    } as never);
    await client.listConnectors();
    expect(calls[0]).toMatchObject({
      path: '/minimax-cloud/api/v1/connectors',
      query: { include_status: true },
      auth: 'required',
    });
    // The decoration's budget is short: a slow catalogue must not hold a dialog open.
    expect(calls[0]?.timeoutMs).toBe(5_000);
  });
});
