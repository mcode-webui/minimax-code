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
import { PluginDesktopFacade } from '../../../src/service/plugin-system/plugin/runtime/desktop-facade.js';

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

describe('synthetic installed-list cost', () => {
  it('measures verified package reads and mismatched catalogue fan-out', async () => {
    const { rename, stat } = await import('node:fs/promises');
    for (const fixture of [{ files: 1, bytes: 65536 }, { files: 64, bytes: 4096 }, { files: 1, bytes: 2097152 }]) {
      const root = await packageRoot();
      const cacheRoot = join(root, 'cache');
      await mkdir(cacheRoot);
      const storage = new PluginPackageStorage({ dataDir: root, officialCacheRoot: cacheRoot, repository: {} as never, metrics: { localScan: () => undefined } });
      const installations = [];
      let packageBytes = 0;
      for (let i = 0; i < 12; i++) {
        const stage = join(root, `stage-${i}`);
        await writePackage(stage);
        // A unique name is required so the facade does not collapse rows.
        const manifestPath = join(stage, '.minimax-plugin/plugin.json');
        const { readFile } = await import('node:fs/promises');
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
        manifest.name = `fixture-${i}`;
        await writeFile(manifestPath, JSON.stringify(manifest));
        for (let j = 0; j < fixture.files; j++) await write(stage, `payload/${j}.bin`, 'x'.repeat(fixture.bytes));
        if (i === 0) packageBytes = (await stat(manifestPath)).size + (await stat(join(stage, 'icon.png'))).size + (await stat(join(stage, 'skills/notes/SKILL.md'))).size + fixture.files * fixture.bytes;
        const { contentDigest } = await computePluginDirectoryDigest(stage);
        const cacheKey = pluginDigestCacheKey(contentDigest);
        await rename(stage, join(cacheRoot, cacheKey));
        expect((await readMiniMaxPluginPackage(join(cacheRoot, cacheKey), { source: 'OFFICIAL' })).name).toBe(`fixture-${i}`);
        const cached = { name: `fixture-${i}`, version: '1.0.0', archiveSha256: 'a'.repeat(64), contentDigest, cacheKey };
        installations.push({ name: cached.name, installed: true, enabled: true, package: cached, cachedPackages: [cached] });
      }
      let active = 0; let peak = 0; let detailCalls = 0;
      const system = {
        listOfficialPluginStates: () => Promise.all(installations.map(async (installation) => {
          const plugin = await storage.readCurrentOfficialPlugin(installation);
          expect(plugin, installation.name).toBeDefined();
          return { installation, plugin };
        })),
        refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [] }), forbiddenPluginNames: new Set(),
      };
      const registryClient = {
        listInstalled: async () => ({ plugins: installations.map((x) => ({ name: x.name, source: 1, enabled: true, version: '2.0.0' })), hasMore: false }),
        getMarketplace: async ({ pluginName }: { pluginName: string }) => { detailCalls++; active++; peak = Math.max(peak, active); await new Promise((resolve) => setTimeout(resolve, 5)); active--; return { plugin: { summary: { name: pluginName } } }; },
      };
      const facade = new PluginDesktopFacade({ system, registryClient } as never);
      const timings: number[] = [];
      const usage = process.resourceUsage();
      // Linux process I/O counts are observed, not an assertion of physical disk
      // traffic: page-cache hits still contribute rchar and syscr.
      const readIo = async (): Promise<Record<string, number> | undefined> => {
        try {
          const { readFile } = await import('node:fs/promises');
          const text = await readFile('/proc/self/io', 'utf8');
          return Object.fromEntries(text.trim().split('\n').map((line) => {
            const [key, value] = line.split(':');
            return [key, Number(value.trim())];
          }));
        } catch { return undefined; }
      };
      const beforeIo = await readIo();
      for (let n = 0; n < 3; n++) {
        const start = performance.now();
        const result = await facade.listInstalledPlugins({});
        timings.push(Math.round((performance.now() - start) * 100) / 100);
        expect(result.plugins).toHaveLength(12);
        expect(result.plugins.every((item) => item.version === '1.0.0')).toBe(true);
      }
      expect(detailCalls).toBe(36);
      expect(peak).toBe(12);
      const afterIo = await readIo();
      const io = beforeIo && afterIo ? Object.fromEntries(['rchar', 'syscr', 'read_bytes'].map((key) => [key, afterIo[key] - beforeIo[key]])) : undefined;
      process.stdout.write(`SYNTHETIC_LIST_COST ${JSON.stringify({ plugins: 12, filesPerPackage: fixture.files + 3, packageBytes, timingsMs: timings, firstRead: 'cold application cache; OS page cache not controlled', laterReads: 'warm OS and application process', estimatedHashBytesPerList: packageBytes * 12 * 2, processIoForThreeReads: io, detailCalls, peak, fsReadOperations: process.resourceUsage().fsRead - usage.fsRead })}\n`);
    }
  }, 120_000);
});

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

  it('retains a valid local showcase and rejects unsafe media without exposing it', async () => {
    const root = await packageRoot();
    const showcase = { items: [{ id: 'a', text: 't', query: 'q', media: { type: 'video', url: 'https://example.invalid/demo.mp4' }, referenceImages: [{ url: 'https://example.invalid/img.png' }] }] };
    await writePackage(root, { showCase: showcase });
    expect((await readMinimax(root, 'LOCAL_MINIMAX')).showcaseConfig).toEqual(showcase);
    await writePackage(root, { showCase: { items: [{ id: 'a', text: 't', query: 'q', media: { type: 'video', url: 'javascript:alert(1)' } }] } });
    const invalid = await readMinimax(root, 'LOCAL_MINIMAX');
    expect(invalid.showcaseConfig).toBeUndefined();
    expect(invalid.diagnostics).toContainEqual({ code: 'SHOWCASE_INVALID_IGNORED', name: 'showcase' });
  });

  it('leaves a missing showcase absent without a diagnostic', async () => {
    const root = await packageRoot();
    await writePackage(root);
    const plugin = await readMinimax(root, 'LOCAL_MINIMAX');
    expect(plugin.showcaseConfig).toBeUndefined();
    expect(plugin.diagnostics).not.toContainEqual({ code: 'SHOWCASE_INVALID_IGNORED', name: 'showcase' });
  });

  it.each([
    ['not an object', 'bad'],
    ['items not an array', { items: {} }],
    ['missing query', { items: [{ id: 'a', text: 't' }] }],
    ['invalid item', { items: [null] }],
    ['too many items', { items: Array(51).fill({ id: 'a', text: 't', query: 'q' }) }],
    ['credential URL', { items: [{ id: 'a', text: 't', query: 'q', media: { type: 'image', url: 'https://user:pw@example.invalid/x' } }] }],
    ['invalid reference', { items: [{ id: 'a', text: 't', query: 'q', referenceFiles: [{ url: 'https://example.invalid/x', sizeBytes: -1 }] }] }],
    ['invalid pages', { items: [{ id: 'a', text: 't', query: 'q', media: { type: 'image', url: 'https://example.invalid/x', pageUrls: ['http://example.invalid/x'] } }] }],
  ])('ignores %s safely without rejecting the package', async (_name, showCase) => {
    const root = await packageRoot();
    await writePackage(root, { showCase });
    const plugin = await readMinimax(root, 'LOCAL_MINIMAX');
    expect(plugin.showcaseConfig).toBeUndefined();
    expect(plugin.diagnostics).toContainEqual({ code: 'SHOWCASE_INVALID_IGNORED', name: 'showcase' });
  });

  it('preserves a multiline query and validated reference metadata', async () => {
    const root = await packageRoot();
    const showCase = { items: [{ id: 'a', text: 't', query: 'first\nsecond', referenceFiles: [{ url: 'https://example.invalid/f', fileName: 'f.pdf', mimeType: 'application/pdf', sizeBytes: 12 }] }] };
    await writePackage(root, { showCase, postInstall: validPostInstall });
    const plugin = await readMinimax(root, 'LOCAL_MINIMAX');
    expect(plugin.showcaseConfig).toEqual(showCase);
    expect(plugin.postInstall).toBeUndefined();
    expect(plugin.diagnostics).toContainEqual({ code: 'POST_INSTALL_SOURCE_IGNORED', name: 'postInstall' });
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
