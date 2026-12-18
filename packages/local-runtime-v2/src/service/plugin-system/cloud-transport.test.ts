import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { MARKETPLACE_VISIBILITY_DESKTOP_VERSION } from '@mavis/shared/marketplace-visibility';
import { getPluginPreparationReadiness } from '@mavis/shared/questionnaire';
import { withConnectorCatalog } from './app/plugin-apps.js';

import { PluginSystemCloudTransport, PluginSystemCloudTransportError } from './cloud-transport.js';
import { PluginRegistryClient } from './plugin/runtime/registry-client.js';
import { PluginDesktopFacade } from './plugin/runtime/desktop-facade.js';
import { readMiniMaxPluginPackage } from './plugin/package/minimax-reader.js';
import { readImportedPluginPackage } from './plugin/package/package-readers.js';
import { writeFileChunkFully } from './file-chunk-writer.js';
import { createWebuiDesktopToolAdapters, type WebuiDesktopToolAdapterDependencies } from '../desktop-agent-tools/adapters.js';

// The transport is shared by the Plugin registry and Connector app clients.
const roots: string[] = [];

describe('app-manage installed plugin pagination', () => {
  it('collects every page and rejects an invalid continuation', async () => {
    const read = vi.fn(async ({ cursor }: { cursor?: string }) => cursor
      ? { plugins: [{ name: 'last', enabled: true }], hasMore: false }
      : { plugins: Array.from({ length: 100 }, (_, i) => ({ name: `p-${i}`, enabled: true })), hasMore: true, nextCursor: 'next' });
    const deps = { sessionSystem: { projects: { service: {} } }, sidebarSections: {},
      application: { plugins: { listInstalledPlugins: read } } } as unknown as WebuiDesktopToolAdapterDependencies;
    const adapter = createWebuiDesktopToolAdapters(deps).appManageAdapter;
    const result = await adapter.listPlugins();
    expect(result.plugins).toHaveLength(101);
    expect(result.plugins[100]?.name).toBe('last');
    expect(read).toHaveBeenCalledTimes(2);
    read.mockImplementation(async () => ({ plugins: [], hasMore: true, nextCursor: 'same' }));
    await expect(adapter.listPlugins()).rejects.toThrow();
    const controller = new AbortController();
    read.mockImplementation(async () => { controller.abort(); return { plugins: [], hasMore: false }; });
    await expect(adapter.listPlugins(controller.signal)).rejects.toThrow();
  });
});

describe('app-manage resolves the installed identity before mutation', () => {
  it('routes local, marketplace and official entries and refuses ambiguity', async () => {
    let rows: Array<{ name: string; source: number; marketplace?: string; enabled: boolean }> = [];
    const mutate = vi.fn(async () => ({ enabled: false, installExists: true }));
    const uninstall = vi.fn(async () => ({ enabled: false, installExists: false }));
    const deps = { sessionSystem: { projects: { service: {} } }, sidebarSections: {}, application: { plugins: {
      listInstalledPlugins: async () => ({ plugins: rows, hasMore: false }),
      disablePlugin: mutate, enablePlugin: mutate, uninstallPlugin: uninstall,
    } } } as unknown as WebuiDesktopToolAdapterDependencies;
    const adapter = createWebuiDesktopToolAdapters(deps).appManageAdapter;
    rows = [{ name: 'demo', source: 2, enabled: true }];
    await adapter.setPluginEnabled({ name: 'demo', enabled: false });
    expect(mutate).toHaveBeenLastCalledWith({ pluginName: 'demo', source: 2 });
    rows = [{ name: 'demo', source: 2, marketplace: 'team', enabled: true }];
    await adapter.uninstallPlugin({ name: 'demo' });
    expect(uninstall).toHaveBeenLastCalledWith({ pluginName: 'demo', source: 2, marketplace: 'team' });
    rows = [{ name: 'demo', source: 1, enabled: true }];
    await adapter.setPluginEnabled({ name: 'demo', enabled: false });
    expect(mutate).toHaveBeenLastCalledWith({ pluginName: 'demo', source: 1 });
    rows = [{ name: 'demo', source: 1, enabled: true }, { name: 'demo', source: 2, enabled: true }];
    const count = mutate.mock.calls.length;
    await expect(adapter.setPluginEnabled({ name: 'demo', enabled: false })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(mutate).toHaveBeenCalledTimes(count);
    rows = [{ name: 'demo', source: 99, enabled: true }];
    await expect(adapter.uninstallPlugin({ name: 'demo' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(uninstall).toHaveBeenCalledTimes(1);
  });
});

describe('the marketplace visibility version', () => {
  it('declares the visibility version for official state recovery', async () => {
    const versions: (string | null)[] = [];
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example', appVersion: 'webui-dev',
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
      fetchImpl: async (input) => {
        const version = new URL(String(input)).searchParams.get('desktop_version');
        versions.push(version);
        return Response.json(version === MARKETPLACE_VISIBILITY_DESKTOP_VERSION
          ? { runtime_enabled: true, installations: [], effective_plugins: [] }
          : { base_resp: { status_code: 1406010011 } });
      },
    });
    const client = new PluginRegistryClient(transport, MARKETPLACE_VISIBILITY_DESKTOP_VERSION);
    await expect(client.getFullState()).resolves.toMatchObject({ runtimeEnabled: true });
    expect(versions).toEqual([MARKETPLACE_VISIBILITY_DESKTOP_VERSION]);
  });

  it('declares the visibility version for package download authorization', async () => {
    const versions: (string | null)[] = [];
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example', appVersion: 'webui-dev',
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
      fetchImpl: async (input) => {
        const version = new URL(String(input)).searchParams.get('desktop_version');
        versions.push(version);
        return Response.json(version === MARKETPLACE_VISIBILITY_DESKTOP_VERSION
          ? { authorization: { download_url: 'https://example.invalid/package.zip', expires_at_ms: 123,
              package: { name: 'minimax-bot', version: '0.7.9', archive_sha256: 'a'.repeat(64),
                content_digest: `sha256-tree-v1:${'b'.repeat(64)}` } } }
          : { base_resp: { status_code: 1406010011 } });
      },
    });
    const client = new PluginRegistryClient(transport, MARKETPLACE_VISIBILITY_DESKTOP_VERSION);
    await expect(client.authorizeDownload('minimax-bot', '0.7.9')).resolves.toMatchObject({
      package: { name: 'minimax-bot', version: '0.7.9' },
    });
    expect(versions).toEqual([MARKETPLACE_VISIBILITY_DESKTOP_VERSION]);
  });

  it('declares the visibility version for an installation', async () => {
    const versions: (string | null)[] = [];
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      appVersion: 'webui-dev',
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
      fetchImpl: async (input) => {
        const version = new URL(String(input)).searchParams.get('desktop_version');
        versions.push(version);
        return Response.json(version === MARKETPLACE_VISIBILITY_DESKTOP_VERSION
          ? { source: 1, install_exists: true, enabled: true }
          : { base_resp: { status_code: 1406010011 } });
      },
    });
    const client = new PluginRegistryClient(transport, MARKETPLACE_VISIBILITY_DESKTOP_VERSION);
    await expect(client.mutate('minimax-bot', 'install')).resolves.toMatchObject({ installExists: true });
    expect(versions).toEqual([MARKETPLACE_VISIBILITY_DESKTOP_VERSION]);
  });

  it('declares the visibility version for the marketplace requests and only those', async () => {
    const versions: (string | null)[] = [];
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      appVersion: 'webui-dev',
      fetchImpl: async (input) => {
        versions.push(new URL(String(input)).searchParams.get('desktop_version'));
        return Response.json({ plugins: [], base_resp: { status_code: 0 } });
      },
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
    });
    const client = new PluginRegistryClient(transport, MARKETPLACE_VISIBILITY_DESKTOP_VERSION);
    // The marketplace reads, and the install the catalogue decides on, declare
    // the visibility version. The rest act on what the client already has and
    // keep the host's own version.
    await client.listMarketplace({ source: 1 }).catch(() => undefined);
    await client.getMarketplace({ pluginName: 'board', source: 1 }).catch(() => undefined);
    await client.getFullState().catch(() => undefined);
    await client.mutate('board', 'install').catch(() => undefined);
    await client.authorizeDownload('board', '1.0.0').catch(() => undefined);
    await client.mutate('board', 'enable').catch(() => undefined);
    await client.listEnabled().catch(() => undefined);
    expect(versions).toEqual([
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
      'webui-dev',
      'webui-dev',
    ]);
  });

  it('declares the desktop release version on every marketplace request', async () => {
    // A literal, so a changed constant is caught here instead of passing
    // because both sides read the same constant.
    const queries: string[] = [];
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      appVersion: 'webui-dev',
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
      fetchImpl: async (input) => {
        queries.push(String(input));
        return Response.json({ plugins: [], base_resp: { status_code: 0 } });
      },
    });
    const client = new PluginRegistryClient(transport, MARKETPLACE_VISIBILITY_DESKTOP_VERSION);
    await client.listMarketplace({ source: 1 }).catch(() => undefined);
    await client.getMarketplace({ pluginName: 'board', source: 1 }).catch(() => undefined);
    await client.getFullState().catch(() => undefined);
    await client.mutate('board', 'install').catch(() => undefined);
    await client.authorizeDownload('board', '1.0.0').catch(() => undefined);

    expect(queries).toHaveLength(5);
    for (const url of queries) {
      expect(new URL(url).searchParams.get('desktop_version')).toBe('3.1.24');
    }
  });

  it('reads the detail sections the catalogue sends', async () => {
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: async () =>
        Response.json({
          plugin: {
            summary: {
              name: 'github',
              display_name: 'GitHub',
              install_exists: false,
              enabled: false,
              update_available: true,
              capabilities: { app_count: 1, mcp_server_count: 0, skill_count: 0 },
            },
            apps: [{ provider: 'github', status: 'disconnected' }],
            mcp_servers: [],
            skills: [],
            showcase_config: {
              items: [{ id: 'case-1', text: '分析日志', query: '分析日志' }],
            },
            dependencies: ['minimax-bot'],
            agents: [{ name: 'reviewer', content: '# agent' }],
            post_install: { type: 'openSettings', label: '打开设置', settings_page: 'browser' },
          },
        }),
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
    });
    const result = await new PluginRegistryClient(transport).getMarketplace({
      pluginName: 'github',
    });
    // The fields this round added all reach the DTO, which is what the detail
    // surface renders: a section the reader drops is a section that never shows.
    expect(result.plugin?.summary.updateAvailable).toBe(true);
    expect(result.plugin?.showcaseConfig?.items.map((item) => item.id)).toEqual(['case-1']);
    expect(result.plugin?.dependencies).toEqual(['minimax-bot']);
    expect(result.plugin?.agents?.map((agent) => agent.name)).toEqual(['reviewer']);
    expect(result.plugin?.postInstall).toBeUndefined();
  });

  it('keeps nested connector status from registry detail through readiness', async () => {
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: async () => Response.json({ plugin: {
        summary: { name: 'demo', install_exists: true, enabled: true, capabilities: { app_count: 1, mcp_server_count: 0, skill_count: 0 } },
        apps: [{ provider: 'example', connection: { status: 'connected' } }],
        mcp_servers: [], skills: [],
      } }),
      authContextGetter: () => undefined,
    });
    const detail = (await new PluginRegistryClient(transport).getMarketplace({ pluginName: 'demo' })).plugin!;
    const decorated = { ...detail, apps: withConnectorCatalog(detail.apps, []) };
    expect(decorated.apps[0]?.connection?.status).toBe('connected');
    expect(getPluginPreparationReadiness(decorated, ['example'])).toBe('ready');
  });

  it('leaves a detail section absent when the cloud omits it', async () => {
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: async () =>
        Response.json({
          plugin: {
            summary: {
              name: 'plain',
              install_exists: true,
              enabled: true,
              capabilities: { app_count: 0, mcp_server_count: 0, skill_count: 0 },
            },
            apps: [],
            mcp_servers: [],
            skills: [],
          },
        }),
      authContextGetter: () => undefined,
    });
    const result = await new PluginRegistryClient(transport).getMarketplace({
      pluginName: 'plain',
    });
    // Absent keys, not empty objects: the surface decides by presence, so an
    // invented empty section would render a heading with nothing under it.
    expect(result.plugin && 'showcaseConfig' in result.plugin).toBe(false);
    expect(result.plugin && 'postInstall' in result.plugin).toBe(false);
    expect(result.plugin && 'dependencies' in result.plugin).toBe(false);
    expect(result.plugin?.summary.updateAvailable).toBeUndefined();
  });

  it('counts a refusal of the declared version and names the version it declared', async () => {
    const metrics = { incr: vi.fn(), gauge: vi.fn(), latency: vi.fn() };
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      appVersion: 'webui-dev',
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
      fetchImpl: async () => Response.json({ base_resp: { status_code: 1406010011 } }),
    });
    const client = new PluginRegistryClient(transport, MARKETPLACE_VISIBILITY_DESKTOP_VERSION, metrics);
    await expect(client.listMarketplace({ source: 1 })).rejects.toMatchObject({
      code: 'CLIENT_VERSION_REJECTED',
    });
    expect(metrics.incr).toHaveBeenCalledWith('plugin_marketplace_version_rejected_total', {
      version: MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
    });
  });

  it('preserves the category definition and plugin tag from the cloud response', async () => {
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: async () => Response.json({
        plugins: [{ name: 'board', capabilities: { app_count: 0, mcp_server_count: 0, skill_count: 0 }, install_exists: false, enabled: false,
          tags: [{ key: 'miniapp', display_name: 'Mini App' }] }],
        tag_definitions: [{ key: 'miniapp', display_name: 'Mini App' }],
      }),
      authContextGetter: () => undefined,
    });
    const result = await new PluginRegistryClient(transport).listMarketplace({ source: 1 });
    expect(result.tagDefinitions).toEqual([{ key: 'miniapp', displayName: 'Mini App' }]);
    expect(result.plugins[0]?.tags).toEqual([{ key: 'miniapp', displayName: 'Mini App' }]);
  });
});

describe('published showcase media enum', () => {
  it('maps numeric media types to names and skips malformed cases without failing the detail', async () => {
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      authContextGetter: () => undefined,
      fetchImpl: async () => Response.json({ plugin: {
        summary: { name: 'imagegen', capabilities: { app_count: 0, mcp_server_count: 0, skill_count: 0 }, install_exists: false, enabled: false },
        apps: [], mcp_servers: [], skills: [],
        showcase_config: { items: [
          { id: 'img', text: '', query: '生成图片', media: { type: 1, url: 'https://cdn.example/a.png', page_urls: ['https://cdn.example/a.png', 'https://cdn.example/b.png'] }, reference_images: [{ url: 'https://cdn.example/ref.png', file_name: 'ref.png' }] },
          { id: 'vid', text: '视频', query: '生成视频', media: { type: 2, url: 'https://cdn.example/a.mp4', poster_url: 'https://cdn.example/p.png' } },
          { id: 'missing-query' },
          null,
        ] },
      } }),
    });
    const result = await new PluginRegistryClient(transport).getMarketplace({ pluginName: 'imagegen' });
    const items = result.plugin?.showcaseConfig?.items;
    expect(items).toHaveLength(2);
    expect(items?.[0]).toMatchObject({
      id: 'img', text: '生成图片', query: '生成图片',
      media: { type: 'image', url: 'https://cdn.example/a.png', pageUrls: ['https://cdn.example/a.png', 'https://cdn.example/b.png'] },
      referenceImages: [{ url: 'https://cdn.example/ref.png', fileName: 'ref.png' }],
    });
    expect(items?.[1]).toMatchObject({
      id: 'vid', media: { type: 'video', url: 'https://cdn.example/a.mp4', posterUrl: 'https://cdn.example/p.png' },
    });
  });
});

describe('installed update state and marketplace detail', () => {
  it('measures catalogue fan-out for twelve mismatched official installations', async () => {
    const names = Array.from({ length: 12 }, (_, i) => `fixture-${i}`);
    const system = {
      listOfficialPluginStates: async () => names.map((name) => ({ installation: {
        name, installed: true, enabled: true, package: { version: '1.0.0' },
      } })),
      refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [] }),
      forbiddenPluginNames: new Set(),
    };
    const listInstalled = vi.fn(async () => ({ plugins: names.map((name) => ({
      name, source: 1, enabled: true, version: '2.0.0',
    })), hasMore: false }));
    let active = 0;
    let peak = 0;
    const getMarketplace = vi.fn(async ({ pluginName }: { pluginName: string }) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return { plugin: { summary: { name: pluginName, version: '2.0.0', updateAvailable: true } } };
    });
    const facade = new PluginDesktopFacade({ system, registryClient: { listInstalled, getMarketplace } } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    const result = await facade.listInstalledPlugins({});
    expect(result.plugins).toHaveLength(12);
    expect(listInstalled).toHaveBeenCalledTimes(1);
    expect(getMarketplace).toHaveBeenCalledTimes(12);
    expect(peak).toBe(12);
    console.info('catalogue fan-out: 12 fixtures, 1 installed-list call, 12 detail calls, peak 12 in flight');
  });

  it('compares the local installed version with the catalogue version when the account record is from another version', async () => {
    const installation = { name: 'official', installed: true, enabled: true, package: { version: '1.0.0' } };
    const system = { listOfficialPluginStates: async () => [{ installation }],
      refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [] }), forbiddenPluginNames: new Set() };
    const listInstalled = vi.fn(async () => ({ plugins: [{ name: 'official', source: 1, enabled: true, version: '2.0.0', updateAvailable: false }], hasMore: false }));
    const getMarketplace = vi.fn(async () => ({ plugin: { summary: { name: 'official', version: '2.0.0', updateAvailable: true } } }));
    const facade = new PluginDesktopFacade({ system, registryClient: { listInstalled, getMarketplace } } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    expect((await facade.listInstalledPlugins({})).plugins[0]).toMatchObject({ name: 'official', version: '1.0.0', enabled: true, updateAvailable: true });
    expect(getMarketplace).toHaveBeenCalledWith({ pluginName: 'official', source: 1 });
    // Another device is behind and makes the detail flag true, while this
    // machine already has the catalogue version: no update is projected here.
    getMarketplace.mockResolvedValueOnce({ plugin: { summary: { name: 'official', version: '1.0.0', updateAvailable: true } } });
    expect((await facade.listInstalledPlugins({})).plugins[0]?.updateAvailable).toBeUndefined();
    // The reverse: another device is ahead and makes the detail flag false,
    // while this machine is still on an older local version.
    getMarketplace.mockResolvedValueOnce({ plugin: { summary: { name: 'official', version: '2.0.0', updateAvailable: false } } });
    expect((await facade.listInstalledPlugins({})).plugins[0]?.updateAvailable).toBe(true);
    getMarketplace.mockRejectedValueOnce(new Error('offline'));
    expect((await facade.listInstalledPlugins({})).plugins[0]).not.toHaveProperty('updateAvailable');
    listInstalled.mockRejectedValueOnce(new Error('offline'));
    const offline = (await facade.listInstalledPlugins({})).plugins[0];
    expect(offline).toMatchObject({ name: 'official', enabled: true });
    expect(offline?.updateAvailable).toBeUndefined();
    expect(getMarketplace).toHaveBeenCalledTimes(4);
  });

  it('compares the catalogue version when the remote version is absent and ignores an unrelated detail', async () => {
    const installation = { name: 'official', installed: true, enabled: true, package: { version: '1.0.0' } };
    const system = { listOfficialPluginStates: async () => [{ installation }],
      refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [] }), forbiddenPluginNames: new Set() };
    const listInstalled = vi.fn(async () => ({ plugins: [{ name: 'official', source: 1, enabled: true, updateAvailable: false }], hasMore: false }));
    const getMarketplace = vi.fn(async () => ({ plugin: { summary: { name: 'official', version: '2.0.0', updateAvailable: false } } }));
    const facade = new PluginDesktopFacade({ system, registryClient: { listInstalled, getMarketplace } } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    expect((await facade.listInstalledPlugins({})).plugins[0]?.updateAvailable).toBe(true);
    getMarketplace.mockResolvedValueOnce({ plugin: { summary: { name: 'unrelated', version: '2.0.0', updateAvailable: true } } });
    expect((await facade.listInstalledPlugins({})).plugins[0]?.updateAvailable).toBeUndefined();
    getMarketplace.mockResolvedValueOnce({ plugin: { summary: { name: 'official', updateAvailable: true } } });
    expect((await facade.listInstalledPlugins({})).plugins[0]?.updateAvailable).toBeUndefined();
  });

  it('overlays paginated official flags without inventing local updates and retains marketplace identity', async () => {
    const cloud = new PluginRegistryClient(new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example', authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
      fetchImpl: async (input) => {
        const cursor = new URL(String(input)).searchParams.get('cursor');
        const row = (name: string, update_available: boolean) => ({ name, version: '1.0.0', source: 1, enabled: true,
          capabilities: { app_count: 0, mcp_server_count: 0, skill_count: 0 }, update_available });
        return Response.json(cursor ? { plugins: [row('official-current', false)], has_more: false }
          : { plugins: [row('official-update', true)], has_more: true, next_cursor: 'next' });
      },
    }));
    const installation = (name: string) => ({ installation: { name, installed: true, enabled: true, package: { version: '1.0.0' } } });
    const packageData = { name: 'local', source: 'LOCAL_MINIMAX', category: 'Other', apps: [], mcpServers: [], skills: [], hooks: [], exampleQueries: [] };
    const local = (name: string, marketplace: string) => ({ id: { name, marketplace }, name, enabled: true, rootPath: '/synthetic', contentDigest: 'digest', plugin: { ...packageData, name } });
    const snapshot = { localPlugins: [local('plain', 'local'), local('market', 'team-tools')] };
    const marketplaces = { describeInstalled: async () => new Map([['market@team-tools', { updateAvailable: true, hasLocalChanges: false }]]),
      getEntry: async () => ({ id: { name: 'market', marketplace: 'team-tools' }, name: 'market', category: 'Other', dependencies: [],
        capabilities: { appCount: 0, mcpServerCount: 0, skillCount: 0, hookCount: 0, agentCount: 0 }, installExists: true, enabled: true, updateAvailable: true }) };
    const system = { listOfficialPluginStates: async () => [installation('official-update'), installation('official-current')],
      refreshLocalPluginsForMarketplace: async () => snapshot, forbiddenPluginNames: new Set() };
    const facade = new PluginDesktopFacade({ system, registryClient: cloud, marketplaces } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    const rows = (await facade.listInstalledPlugins({})).plugins;
    expect(rows.find((row) => row.name === 'official-update')).toMatchObject({ source: 1, updateAvailable: true });
    expect(rows.find((row) => row.name === 'official-current')?.updateAvailable).toBeUndefined();
    expect(rows.find((row) => row.name === 'plain')).toMatchObject({ source: 2 });
    expect(rows.find((row) => row.name === 'plain')?.marketplace).toBeUndefined();
    expect(rows.find((row) => row.name === 'plain')?.updateAvailable).toBeUndefined();
    expect(rows.find((row) => row.name === 'market')).toMatchObject({ source: 2, marketplace: 'team-tools', updateAvailable: true });
    const detail = await facade.getMarketplacePlugin({ pluginName: 'market', marketplace: 'team-tools' });
    expect(detail.plugin?.summary).toMatchObject({ name: 'market', marketplace: 'team-tools', installExists: true, updateAvailable: true });
  });

  it('projects a Mini App identity from the installed official package, not the cold runtime snapshot', async () => {
    const installation = { name: 'cold.miniapp', installed: true, enabled: true, package: { version: '1.0.0' } };
    const system = {
      listOfficialPluginInstallations: async () => [installation],
      listOfficialPluginStates: async () => [{
        installation,
        plugin: { name: 'cold.miniapp', source: 'OFFICIAL', miniapp: { manifestPath: 'miniapp/miniapp.json' } },
      }],
      forbiddenPluginNames: new Set(),
      // The published snapshot's cold projection strips plugin.miniapp from
      // every Mini App that is not currently active in this process.
      currentSnapshot: {
        officialPackages: [{ name: 'cold.miniapp', plugin: { name: 'cold.miniapp', source: 'OFFICIAL' } }],
      },
    };
    const getMarketplace = vi.fn(async () => ({
      plugin: { summary: { name: 'cold.miniapp', version: '1.0.0' }, apps: [], mcpServers: [], skills: [] },
    }));
    const facade = new PluginDesktopFacade({ system, registryClient: { getMarketplace } } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    const detail = await facade.getMarketplacePlugin({ pluginName: 'cold.miniapp', source: 1 });
    expect(detail.plugin?.miniapp).toEqual({ pluginId: 'cold.miniapp' });
    expect(detail.plugin?.summary).toMatchObject({ name: 'cold.miniapp', installExists: true, enabled: true });
  });

  it('omits the Mini App identity when the installed official package declares no Mini App', async () => {
    const installation = { name: 'plain.plugin', installed: true, enabled: true, package: { version: '1.0.0' } };
    const system = {
      listOfficialPluginInstallations: async () => [installation],
      listOfficialPluginStates: async () => [{
        installation,
        plugin: { name: 'plain.plugin', source: 'OFFICIAL' },
      }],
      forbiddenPluginNames: new Set(),
      currentSnapshot: { officialPackages: [] },
    };
    const getMarketplace = vi.fn(async () => ({
      plugin: { summary: { name: 'plain.plugin', version: '1.0.0' }, apps: [], mcpServers: [], skills: [] },
    }));
    const facade = new PluginDesktopFacade({ system, registryClient: { getMarketplace } } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    const detail = await facade.getMarketplacePlugin({ pluginName: 'plain.plugin', source: 1 });
    expect(detail.plugin?.miniapp).toBeUndefined();
    expect(detail.plugin?.summary).toMatchObject({ name: 'plain.plugin', installExists: true, enabled: true });
  });
});

describe('plugin update source dispatch', () => {
  it('dispatches official and marketplace updates and rejects a bare local update', async () => {
    const scope = { identity: 'test' };
    const applyOfficialMutation = vi.fn(async () => undefined);
    const setLocalPluginEnabled = vi.fn();
    const mutate = vi.fn(async () => ({ source: 1, installExists: true, enabled: true }));
    const update = vi.fn(async () => ({ enabled: true }));
    const facade = new PluginDesktopFacade({
      system: { captureOfficialScope: () => scope, applyOfficialMutation, setLocalPluginEnabled },
      registryClient: { mutate }, marketplaces: { update }, waitForOfficialAuth: async () => 'ready',
    } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    await expect(facade.updatePlugin({ pluginName: 'official-item', source: 1 })).resolves.toMatchObject({ source: 1, enabled: true });
    expect(mutate).toHaveBeenCalledWith('official-item', 'update');
    expect(applyOfficialMutation).toHaveBeenCalledOnce();
    await expect(facade.updatePlugin({ pluginName: 'local-item', source: 2 })).rejects.toMatchObject({ code: 'PLUGIN_UPDATE_UNSUPPORTED' });
    expect(setLocalPluginEnabled).not.toHaveBeenCalled();
    await expect(facade.updatePlugin({ pluginName: 'market-item', source: 2, marketplace: 'team-tools' })).resolves.toMatchObject({ source: 2, enabled: true });
    expect(update).toHaveBeenCalledWith({ name: 'market-item', marketplace: 'team-tools' });
  });
});

describe('official uninstall without a local gate', () => {
  it('sends the uninstall by default without any operator opt-in', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ source: 1, install_exists: false, enabled: false }));
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl,
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
    });
    const waitForOfficialAuth = vi.fn(async () => 'ready' as const);
    const applyOfficialMutation = vi.fn(async () => undefined);
    const facade = new PluginDesktopFacade({
      system: { captureOfficialScope: () => ({ identity: 'test' }), applyOfficialMutation },
      registryClient: new PluginRegistryClient(transport),
      waitForOfficialAuth,
    } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    await expect(facade.uninstallPlugin({ pluginName: 'official', source: 1 }))
      .resolves.toMatchObject({ source: 1, installExists: false, enabled: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toContain('/plugins/official/uninstall');
    expect(waitForOfficialAuth).toHaveBeenCalledOnce();
    expect(applyOfficialMutation).toHaveBeenCalledOnce();
  });
});

describe('official uninstall Connector side effects', () => {
  const officialUninstall = (overrides: {
    readonly apps?: readonly { readonly provider: string }[];
    readonly connectorApps?: unknown;
    readonly listConnected?: () => Promise<unknown>;
    readonly disconnect?: (provider: string) => Promise<unknown>;
  } = {}) => {
    const mutate = vi.fn(async () => ({ source: 1, installExists: false, enabled: false }));
    const applyOfficialMutation = vi.fn(async () => undefined);
    const listConnected = vi.fn(overrides.listConnected ?? (async () => [{ provider: 'github' }]));
    const disconnect = vi.fn(overrides.disconnect ?? (async () => ({ status: 'disconnected', revoked: true })));
    const connectorApps = overrides.connectorApps === null
      ? undefined
      : overrides.connectorApps === undefined
        ? { listConnected, disconnect }
        : overrides.connectorApps;
    const facade = new PluginDesktopFacade({
      system: {
        captureOfficialScope: () => ({ identity: 'test' }),
        applyOfficialMutation,
        listOfficialPluginStates: async () => [{ installation: { name: 'official' }, plugin: { apps: overrides.apps ?? [{ provider: 'github' }] } }],
      },
      registryClient: { mutate },
      waitForOfficialAuth: async () => 'ready',
      ...(connectorApps === undefined ? {} : { connectorApps }),
    } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
    return { facade, mutate, applyOfficialMutation, listConnected, disconnect };
  };

  it('reports uninstall_app_disconnect_failed when the associated App cannot be disconnected', async () => {
    const { facade, disconnect } = officialUninstall({
      disconnect: async () => { throw new Error('disconnect failed'); },
    });
    const result = await facade.uninstallPlugin({ pluginName: 'official', source: 1 });
    expect(disconnect).toHaveBeenCalledWith('github');
    expect(result).toMatchObject({ installExists: false, uninstallWarning: 'uninstall_app_disconnect_failed' });
  });

  it('reports uninstall_app_disconnect_failed fail-closed when the Connector client is absent or the connected list is unreadable', async () => {
    const missing = officialUninstall({ connectorApps: null }).facade;
    await expect(missing.uninstallPlugin({ pluginName: 'official', source: 1 }))
      .resolves.toMatchObject({ uninstallWarning: 'uninstall_app_disconnect_failed' });
    const unreadable = officialUninstall({ listConnected: async () => { throw new Error('offline'); } }).facade;
    await expect(unreadable.uninstallPlugin({ pluginName: 'official', source: 1 }))
      .resolves.toMatchObject({ uninstallWarning: 'uninstall_app_disconnect_failed' });
  });

  it.each([false, undefined])('reports uninstall_github_revocation_incomplete when GitHub revocation is %s', async (revoked) => {
    const { facade, disconnect } = officialUninstall({
      disconnect: async () => ({ status: 'disconnected', ...(revoked === undefined ? {} : { revoked }) }),
    });
    const result = await facade.uninstallPlugin({ pluginName: 'official', source: 1 });
    expect(disconnect).toHaveBeenCalledWith('github');
    expect(result).toMatchObject({ installExists: false, uninstallWarning: 'uninstall_github_revocation_incomplete' });
  });

  it('leaves the success path unchanged when disconnect completes and GitHub reports revocation', async () => {
    const { facade, disconnect } = officialUninstall();
    const result = await facade.uninstallPlugin({ pluginName: 'official', source: 1 });
    expect(disconnect).toHaveBeenCalledWith('github');
    expect(result).toEqual({ source: 1, installExists: false, enabled: false });
    expect(result).not.toHaveProperty('uninstallWarning');
  });

  it('skips connector writes for a plugin that declares no App or whose App is not connected', async () => {
    const noApps = officialUninstall({ apps: [] });
    const noAppsResult = await noApps.facade.uninstallPlugin({ pluginName: 'official', source: 1 });
    expect(noApps.listConnected).not.toHaveBeenCalled();
    expect(noApps.disconnect).not.toHaveBeenCalled();
    expect(noAppsResult).not.toHaveProperty('uninstallWarning');
    const notConnected = officialUninstall({ listConnected: async () => [] });
    const notConnectedResult = await notConnected.facade.uninstallPlugin({ pluginName: 'official', source: 1 });
    expect(notConnected.disconnect).not.toHaveBeenCalled();
    expect(notConnectedResult).not.toHaveProperty('uninstallWarning');
  });
});

describe('synthetic identities of the separately named local plugins', () => {
  // Identity fixtures only: neither original manifest nor package is represented here.
  it.each(['filmcraft', 'github-explore'])('projects synthetic %s through marketplace, detail and installed list', async (name) => {
    const plugin = { name, source: 'LOCAL_MINIMAX', apps: [], mcpServers: [], skills: [], exampleQueries: [], category: 'Other' };
    const local = { id: { name, marketplace: 'local' }, name, enabled: true, plugin };
    let present = true;
    const system = { refreshLocalPluginsForMarketplace: async () => ({ localPlugins: present ? [local] : [] }), listOfficialPluginStates: async () => [], forbiddenPluginNames: new Set() };
    const facade = new PluginDesktopFacade({ system, registryClient: {}, listStandaloneSkills: async () => ({ skills: [], hasMore: false }) } as never);
    expect((await facade.listMarketplacePlugins({ source: 2 })).plugins).toContainEqual(expect.objectContaining({ name, installExists: true, enabled: true }));
    expect((await facade.getMarketplacePlugin({ pluginName: name, source: 2 })).plugin?.summary).toMatchObject({ name, installExists: true, enabled: true });
    expect((await facade.listInstalledPlugins({})).plugins).toContainEqual(expect.objectContaining({ name, enabled: true }));
    present = false;
    expect((await facade.listMarketplacePlugins({ source: 2 })).plugins).not.toContainEqual(expect.objectContaining({ name }));
    expect((await facade.listInstalledPlugins({})).plugins).not.toContainEqual(expect.objectContaining({ name }));
    await expect(facade.getMarketplacePlugin({ pluginName: name, source: 2 })).rejects.toMatchObject({ code: 'PLUGIN_NOT_FOUND' });
  });
});

describe('local App capability counts', () => {
  it.each([0, 1, 2])('counts %i declarations in list, installed and detail even when decoration fails', async (count) => {
    const plugin = { name: 'notes', source: 'LOCAL_MINIMAX', apps: Array.from({ length: count }, (_, i) => ({ provider: `provider-${i}` })), mcpServers: [], skills: [], exampleQueries: [], category: 'Other' };
    const local = { id: { name: 'notes', marketplace: 'local' }, name: 'notes', enabled: true, plugin };
    const system = { refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [local] }), listOfficialPluginStates: async () => [], forbiddenPluginNames: new Set() };
    const facade = new PluginDesktopFacade({ system, registryClient: {}, connectorCatalog: { listConnectors: async () => { throw new Error('offline'); } }, listStandaloneSkills: async () => ({ skills: [], hasMore: false }) } as never);
    const market = await facade.listMarketplacePlugins({ source: 2 });
    const installed = await facade.listInstalledPlugins({});
    const detail = await facade.getMarketplacePlugin({ pluginName: 'notes', source: 2 });
    expect(market.plugins[0]?.capabilities.appCount).toBe(count);
    expect(installed.plugins[0]?.capabilities.appCount).toBe(count);
    expect(detail.plugin?.summary.capabilities.appCount).toBe(count);
    expect(detail.plugin?.apps).toHaveLength(count);
  });
});

describe('marketplace installed state and App count', () => {
  it.each([true, false, undefined])('preserves local-change state %s across installed, market and detail', async (changed) => {
    const plugin = { name: 'notes', source: 'LOCAL_MINIMAX', apps: [{ provider: 'one' }, { provider: 'two' }], mcpServers: [], skills: [], exampleQueries: [], category: 'Other' };
    const local = { id: { name: 'notes', marketplace: 'team-tools' }, name: 'notes', enabled: true, rootPath: '/synthetic', contentDigest: 'digest', plugin };
    const entry = { id: local.id, name: 'notes', category: 'Other', dependencies: [], capabilities: { appCount: 0, mcpServerCount: 0, skillCount: 0, hookCount: 0, agentCount: 0 }, installExists: true, enabled: true };
    const marketplaces = { listEntries: async () => ({ entries: [entry], total: 1, hasMore: false }), getEntry: async () => entry,
      describeInstalled: async () => new Map([['notes@team-tools', { updateAvailable: false, ...(changed === undefined ? {} : { hasLocalChanges: changed }) }]]) };
    const system = { refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [local] }), listOfficialPluginStates: async () => [], forbiddenPluginNames: new Set() };
    const facade = new PluginDesktopFacade({ system, registryClient: {}, marketplaces, connectorCatalog: { listConnectors: async () => { throw new Error('offline'); } } } as never);
    const installed = (await facade.listInstalledPlugins({})).plugins[0];
    const market = (await facade.listMarketplacePlugins({ marketplace: 'team-tools' })).plugins[0];
    const detail = (await facade.getMarketplacePlugin({ pluginName: 'notes', marketplace: 'team-tools' })).plugin;
    expect([installed?.hasLocalChanges, market?.hasLocalChanges, detail?.summary.hasLocalChanges]).toEqual([changed, changed, changed]);
    expect([installed?.capabilities.appCount, market?.capabilities.appCount, detail?.summary.capabilities.appCount, detail?.apps.length]).toEqual([2, 2, 2, 2]);
  });
});

describe('post-install provenance through the detail entry', () => {
  it('exposes only validated actions from an installed official package', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plugin-action-'));
    roots.push(root);
    await mkdir(join(root, '.minimax-plugin'), { recursive: true });
    await mkdir(join(root, 'skills', 'notes'), { recursive: true });
    await writeFile(join(root, 'icon.png'), 'icon');
    await writeFile(join(root, 'skills', 'notes', 'SKILL.md'), '---\nname: notes\ndescription: Notes.\n---\n\n# Notes\n');
    const manifest = { schemaVersion: 1, name: 'notes', version: '1.0.0', description: 'Notes',
      author: 'Test', icon: 'icon.png', category: 'Productivity', exampleQueries: [], apps: [],
      mcpServers: [], skills: ['skills/notes/SKILL.md'], source: 'OFFICIAL',
      showcase: { items: [{ id: 'case', text: 'Example', query: 'Try example' }] } };
    const path = join(root, '.minimax-plugin', 'plugin.json');
    const actions = [
      { type: 'openUrl', label: 'Store', url: 'https://chromewebstore.google.com/detail/test', browser: 'chrome' },
      { type: 'openSettings', label: 'Settings', page: 'browser' },
      { type: 'openUrl', label: 'Bad', url: 'https://evil.invalid/?secret=test-secret', browser: 'chrome' },
      { type: 'openUrl', label: 'Bad HTTP', url: 'http://evil.invalid/?secret=test-secret' },
    ];
    for (const [index, action] of actions.entries()) {
      await writeFile(path, JSON.stringify({ ...manifest, postInstall: action }));
      const official = await readMiniMaxPluginPackage(root, { source: 'OFFICIAL' });
      const local = await readMiniMaxPluginPackage(root, { source: 'LOCAL_MINIMAX' });
      const imported = await readImportedPluginPackage(root, { dataDir: root });
      for (const plugin of [local, imported]) {
        expect(plugin.postInstall).toBeUndefined();
        expect(plugin.diagnostics).toContainEqual({ code: 'POST_INSTALL_SOURCE_IGNORED', name: 'postInstall' });
        expect(JSON.stringify(plugin.diagnostics)).not.toContain('test-secret');
      }
      if (index >= 2) expect(official.diagnostics).toContainEqual({ code: 'POST_INSTALL_INVALID_IGNORED', name: 'postInstall' });
      const installation = { name: 'notes', installed: true, enabled: true };
      const system = {
        listOfficialPluginInstallations: async () => [installation],
        listOfficialPluginStates: async () => [{ installation, plugin: official }],
        forbiddenPluginNames: new Set(), currentSnapshot: { officialPackages: [] },
        refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [{ id: { name: 'notes', marketplace: 'team-tools' }, name: 'notes', enabled: true, plugin: local }] }),
      };
      const registryClient = { getMarketplace: async () => ({ plugin: {
        summary: { name: 'notes', installExists: true, enabled: true, capabilities: { appCount: 0, mcpServerCount: 0, skillCount: 1 } },
        apps: [], mcpServers: [], skills: [], postInstall: { type: 'openUrl', label: 'Spoof', url: 'https://evil.invalid/' },
      } }) };
      const marketplaces = { describeInstalled: async () => new Map(), getEntry: async () => ({ id: { name: 'notes', marketplace: 'team-tools' }, name: 'notes', category: 'Other', dependencies: [], capabilities: { appCount: 0, mcpServerCount: 0, skillCount: 1, hookCount: 0, agentCount: 0 }, installExists: true, enabled: true }) };
      const facade = new PluginDesktopFacade({ system, registryClient, marketplaces } as unknown as ConstructorParameters<typeof PluginDesktopFacade>[0]);
      const detail = await facade.getMarketplacePlugin({ pluginName: 'notes', source: 1 });
      expect(detail.plugin?.postInstall).toEqual(official.postInstall);
      for (const plugin of [local, imported]) {
        system.refreshLocalPluginsForMarketplace = async () => ({ localPlugins: [{ id: { name: 'notes', marketplace: 'team-tools' }, name: 'notes', enabled: true, plugin }] });
        const localDetail = await facade.getMarketplacePlugin({ pluginName: 'notes', source: 2 });
        const marketDetail = await facade.getMarketplacePlugin({ pluginName: 'notes', marketplace: 'team-tools' });
        expect(localDetail.plugin?.postInstall).toBeUndefined();
        expect(marketDetail.plugin?.summary).toMatchObject({ name: 'notes', marketplace: 'team-tools', installExists: true });
        expect(marketDetail.plugin?.skills).toHaveLength(1);
        expect(localDetail.plugin?.showcaseConfig?.items[0]?.id).toBe('case');
        expect(marketDetail.plugin?.showcaseConfig?.items[0]?.id).toBe('case');
        expect(marketDetail.plugin?.postInstall).toBeUndefined();
        expect(JSON.stringify([localDetail, marketDetail])).not.toContain('test-secret');
      }
    }
  });
});

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('writeFileChunkFully', () => {
  it('retries short file writes until the complete download chunk is persisted', async () => {
    const persisted: number[] = [];
    const writer = {
      write: vi.fn(async (buffer: Uint8Array, offset: number, length: number, _position: null) => {
        const bytesWritten = Math.min(2, length);
        persisted.push(...buffer.subarray(offset, offset + bytesWritten));
        return { bytesWritten };
      }),
    };

    await writeFileChunkFully(writer, new TextEncoder().encode('plugin'), downloadWriteError);

    expect(new TextDecoder().decode(Uint8Array.from(persisted))).toBe('plugin');
    expect(writer.write.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      [0, 6],
      [2, 4],
      [4, 2],
    ]);
  });

  it('fails closed when a file write makes no progress', async () => {
    const writer = {
      write: vi.fn(async () => ({ bytesWritten: 0 })),
    };

    await expect(
      writeFileChunkFully(writer, new Uint8Array([1]), downloadWriteError),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_WRITE_FAILED' });
  });
});

function downloadWriteError(): PluginSystemCloudTransportError {
  return new PluginSystemCloudTransportError(
    'DOWNLOAD_WRITE_FAILED',
    'Plugin package download could not be written completely',
  );
}

describe('PluginSystemCloudTransport admission credential', () => {
  it('uses an explicit admission credential without re-reading the live identity', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ base_resp: { status_code: 0 } }),
    );
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl,
      authContextGetter: () => ({ accessToken: 'token-b', realUserID: 'bob' }),
      nowMs: () => 1_700_000_000_123,
    });

    await transport.request({
      method: 'POST',
      path: '/minimax-cloud/api/v1/connectors/tools/call',
      auth: 'required',
      authContext: { accessToken: 'token-a', realUserID: 'alice' },
      body: { provider: 'drive' },
    });

    const firstCall = fetchImpl.mock.calls[0];
    if (!firstCall) throw new Error('Cloud transport did not dispatch');
    const [url, init] = firstCall;
    expect(String(url)).toContain('user_id=alice');
    expect(String(url)).not.toContain('user_id=bob');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token-a');
    expect(new Headers(init?.headers).has('token')).toBe(false);
    expect(init?.body).toBe('{"provider":"drive","common_param":{"user_id":"alice"}}');
  });
});

describe('PluginSystemCloudTransport dispatch boundary', () => {
  it('does not mark dispatch when authentication preflight rejects before fetch', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const onDispatch = vi.fn();
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl,
      authContextGetter: () => undefined,
    });

    await expect(
      transport.request({
        method: 'POST',
        path: '/minimax-cloud/api/v1/connectors/tools/call',
        auth: 'required',
        onDispatch,
      }),
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(onDispatch).not.toHaveBeenCalled();
  });

  it('does not mark dispatch when fetch throws synchronously', async () => {
    const fetchImpl = vi.fn<typeof fetch>(() => {
      throw new Error('sync fetch setup failed');
    });
    const onDispatch = vi.fn();
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl,
      authContextGetter: () => undefined,
    });

    await expect(
      transport.request({
        method: 'POST',
        path: '/minimax-cloud/api/v1/connectors/tools/call',
        auth: 'none',
        onDispatch,
      }),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(onDispatch).not.toHaveBeenCalled();
  });

  it('marks dispatch once after fetch returns its response promise', async () => {
    const events: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(() => {
      events.push('fetch');
      return Promise.resolve(Response.json({ base_resp: { status_code: 0 } }));
    });
    const onDispatch = vi.fn(() => events.push('dispatch'));
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl,
      authContextGetter: () => undefined,
    });

    await transport.request({
      method: 'POST',
      path: '/minimax-cloud/api/v1/connectors/tools/call',
      auth: 'none',
      onDispatch,
    });

    expect(events).toEqual(['fetch', 'dispatch']);
    expect(onDispatch).toHaveBeenCalledOnce();
  });
});

describe('PluginSystemCloudTransport', () => {
  it('signs anonymous and authenticated requests from the live trusted identity', async () => {
    let identity: { accessToken?: string; realUserID?: string } | undefined;
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ base_resp: { status_code: 0 } }),
    );
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl,
      authContextGetter: () => identity,
      appVersion: '2.3.4',
      previewSecret: 'preview',
      lane: 'blue',
      nowMs: () => 1_700_000_000_123,
    });

    await transport.request({
      method: 'GET',
      path: '/minimax-cloud/api/v1/marketplace/plugins',
      query: { keyword: 'notes' },
      auth: 'optional',
    });
    const anonymous = fetchImpl.mock.calls[0];
    expect(String(anonymous?.[0])).toContain('keyword=notes');
    expect(String(anonymous?.[0])).not.toContain('user_id=');
    expect(new Headers(anonymous?.[1]?.headers).has('token')).toBe(false);
    expect(new Headers(anonymous?.[1]?.headers).has('authorization')).toBe(false);

    identity = { accessToken: 'token-new', realUserID: '42' };
    await transport.request({
      method: 'GET',
      path: '/minimax-cloud/api/v1/marketplace/plugins',
      auth: 'none',
    });
    const forcedAnonymous = fetchImpl.mock.calls[1];
    expect(String(forcedAnonymous?.[0])).not.toContain('user_id=');
    expect(new Headers(forcedAnonymous?.[1]?.headers).has('token')).toBe(false);
    expect(new Headers(forcedAnonymous?.[1]?.headers).has('authorization')).toBe(false);

    await transport.request({
      method: 'GET',
      path: '/minimax-cloud/api/v1/marketplace/plugins',
      auth: 'optional',
    });
    const optionallyAuthenticated = fetchImpl.mock.calls[2];
    expect(String(optionallyAuthenticated?.[0])).toContain('user_id=42');
    expect(new Headers(optionallyAuthenticated?.[1]?.headers).get('authorization')).toBe(
      'Bearer token-new',
    );
    expect(new Headers(optionallyAuthenticated?.[1]?.headers).has('token')).toBe(false);

    await transport.request({
      method: 'POST',
      path: '/minimax-cloud/api/v1/plugins/notes/enable',
      body: { action: 'enable', common_param: { user_id: 'forged' } },
      auth: 'required',
    });
    const authenticated = fetchImpl.mock.calls[3];
    const headers = new Headers(authenticated?.[1]?.headers);
    expect(String(authenticated?.[0])).toContain('user_id=42');
    expect(authenticated?.[1]?.body).toBe('{"action":"enable","common_param":{"user_id":"42"}}');
    expect(headers.get('authorization')).toBe('Bearer token-new');
    expect(headers.has('token')).toBe(false);
    expect(headers.get('yy')).toMatch(/^[0-9a-f]{32}$/u);
    expect(headers.get('x-signature')).toMatch(/^[0-9a-f]{32}$/u);
    expect(headers.get('X-Minimax-Agent-Preview-Secret')).toBe('preview');
    expect(headers.get('bedrock-lane')).toBe('blue');
  });

  it('fails closed for missing auth and response errors without exposing response text', async () => {
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: vi.fn<typeof fetch>(async () => Response.json({ base_resp: { status_code: 7 } })),
      authContextGetter: () => undefined,
    });

    await expect(
      transport.request({ method: 'GET', path: '/private', auth: 'required' }),
    ).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    await expect(
      transport.request({ method: 'GET', path: '/public', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'BUSINESS_ERROR' });

    const broken = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: vi.fn<typeof fetch>(async () => new Response('secret', { status: 503 })),
      authContextGetter: () => undefined,
    });
    await expect(
      broken.request({ method: 'GET', path: '/public', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'HTTP_ERROR', status: 503 });
  });

  it('normalizes network, payload, path, and download failures to stable errors', async () => {
    const network = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example/',
      fetchImpl: vi.fn<typeof fetch>(async () => {
        throw new Error('private network detail');
      }),
      authContextGetter: () => ({ accessToken: 'partial' }),
      timeoutMs: 1,
    });
    await expect(
      network.request({ method: 'GET', path: '/public', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    await expect(network.downloadToFile('not-a-url', '/tmp/unused')).rejects.toMatchObject({
      code: 'DOWNLOAD_URL_INVALID',
    });
    await expect(
      network.downloadToFile('https://oss.example/package.zip', '/tmp/unused'),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });

    const responses = [
      new Response('not-json'),
      Response.json([]),
      Response.json({ baseResp: {} }),
    ];
    const malformed = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: vi.fn<typeof fetch>(async () => responses.shift() ?? Response.json({})),
      authContextGetter: () => undefined,
    });
    await expect(
      malformed.request({ method: 'GET', path: '/invalid-json', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'RESPONSE_INVALID' });
    await expect(
      malformed.request({ method: 'GET', path: '/invalid-record', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'RESPONSE_INVALID' });
    await expect(
      malformed.request({ method: 'POST', path: '/no-status', auth: 'optional' }),
    ).resolves.toEqual({ baseResp: {} });
    await expect(
      malformed.request({ method: 'GET', path: 'relative', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'PATH_INVALID' });
    await expect(
      malformed.request({ method: 'GET', path: '/https://invalid', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'PATH_INVALID' });
  });

  it('distinguishes caller cancellation from the bounded request timeout', async () => {
    const waitingFetch = vi.fn<typeof fetch>(async (_url, init) => {
      init?.signal?.throwIfAborted();
      await new Promise<void>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      });
      throw new Error('unreachable');
    });
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: waitingFetch,
      authContextGetter: () => undefined,
      timeoutMs: 5,
    });

    await expect(
      transport.request({ method: 'GET', path: '/slow', auth: 'optional' }),
    ).rejects.toMatchObject({ code: 'REQUEST_TIMEOUT' });

    const controller = new AbortController();
    controller.abort();
    await expect(
      transport.request({
        method: 'GET',
        path: '/cancelled',
        auth: 'optional',
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'REQUEST_ABORTED' });
  });

  it('streams a bounded HTTPS package to an exclusive regular file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'plugin-cloud-transport-'));
    roots.push(root);
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: vi.fn<typeof fetch>(async () => new Response(Buffer.from('plugin-bytes'))),
      authContextGetter: () => undefined,
    });
    const target = join(root, 'package.zip');

    await transport.downloadToFile('https://oss.example/package.zip', target);
    await expect(readFile(target, 'utf8')).resolves.toBe('plugin-bytes');
    await transport.downloadToFile('http://localhost/package.zip', join(root, 'local.zip'));
    await expect(
      transport.downloadToFile('http://oss.example/package.zip', join(root, 'bad.zip')),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_URL_INVALID' });

    const tooLarge = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      fetchImpl: vi.fn<typeof fetch>(
        async () =>
          new Response(Buffer.from('x'), {
            headers: { 'content-length': String(1024 * 1024 * 1024) },
          }),
      ),
      authContextGetter: () => undefined,
    });
    await expect(
      tooLarge.downloadToFile('https://oss.example/large.zip', join(root, 'large.zip')),
    ).rejects.toMatchObject({ code: 'DOWNLOAD_TOO_LARGE' });
  });

  it('rejects invalid base URLs at construction', () => {
    expect(
      () =>
        new PluginSystemCloudTransport({
          baseUrl: '/relative',
          fetchImpl: vi.fn<typeof fetch>(),
          authContextGetter: () => undefined,
        }),
    ).toThrow(PluginSystemCloudTransportError);
  });
});
