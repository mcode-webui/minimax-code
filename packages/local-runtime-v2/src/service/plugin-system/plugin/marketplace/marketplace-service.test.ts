import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PluginId } from '@mavis/shared';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PluginDesktopFacade } from '../runtime/desktop-facade.js';
import { projectWebuiPluginCatalogue } from '../../../../../../webui/src/client/features/plugins/projection/catalogue-view.js';
import { projectWebuiPluginDetail } from '../../../../../../webui/src/client/features/plugins/projection/plugin-detail-view.js';
import { PluginManagementList } from '../../../../../../webui/src/client/features/plugins/ui/PluginManagementList.js';

import {
  createPluginMarketplaceService,
  type GitMaterializedEntry,
  type InstalledMarketplacePlugin,
  type PluginMarketplaceServiceOptions,
} from './marketplace-service.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plugin-marketplace-service-'));
  roots.push(root);
  return root;
}

async function catalogFolder(root: string): Promise<string> {
  const folder = join(root, 'market');
  await mkdir(join(folder, '.agents', 'plugins'), { recursive: true });
  await writeFile(
    join(folder, '.agents', 'plugins', 'marketplace.json'),
    JSON.stringify({
      name: 'team-tools',
      metadata: { displayName: 'Team Tools' },
      plugins: [
        { name: 'one', source: './one' },
        { name: 'two', source: './two' },
      ],
    }),
    'utf8',
  );
  return folder;
}

function service(
  dataDir: string,
  options: {
    readonly enabled?: boolean;
    readonly installed?: readonly InstalledMarketplacePlugin[];
    readonly uninstall?: (id: PluginId) => Promise<void>;
    readonly policyBlocked?: boolean;
    readonly checkoutEntry?: PluginMarketplaceServiceOptions['checkoutEntry'];
  } = {},
) {
  const warnings: string[] = [];
  const calls: string[] = [];
  const settings: PluginMarketplaceServiceOptions = {
    dataDir,
    installer: {
      install: async (input) => {
        calls.push(`install:${input.id.name}@${input.id.marketplace}`);
        return {
          id: input.id,
          rootPath: `/tmp/${input.id.name}@${input.id.marketplace}`,
          enabled: true,
          contentDigest: 'digest-installed',
        };
      },
      listInstalled: async () => options.installed ?? [],
      update: async (input) => {
        calls.push(`update:${input.id.name}@${input.id.marketplace}`);
        return {
          id: input.id,
          rootPath: `/tmp/${input.id.name}@${input.id.marketplace}`,
          enabled: true,
          contentDigest: 'digest-updated',
        };
      },
      uninstall: async (id) => {
        calls.push(`uninstall:${id.name}@${id.marketplace}`);
        if (options.uninstall) await options.uninstall(id);
      },
    },
    isEnabled: () => options.enabled ?? true,
    isPolicyBlocked: () => options.policyBlocked ?? false,
    logger: {
      info: () => undefined,
      warn: (message) => {
        warnings.push(message);
      },
    },
    metrics: { incr: () => undefined, latency: () => undefined },
    ...(options.checkoutEntry ? { checkoutEntry: options.checkoutEntry } : {}),
  };
  return { marketplaces: createPluginMarketplaceService(settings), calls, warnings };
}

async function writeGitMarketplaceRegistry(
  dataDir: string,
  catalog: Record<string, unknown>,
): Promise<void> {
  const stateDir = join(dataDir, 'v2', 'plugin-marketplaces');
  const snapshot = '11111111-1111-4111-8111-111111111111';
  await mkdir(join(stateDir, 'snapshots', snapshot, '.agents', 'plugins'), { recursive: true });
  await writeFile(
    join(stateDir, 'snapshots', snapshot, '.agents', 'plugins', 'marketplace.json'),
    JSON.stringify(catalog),
    'utf8',
  );
  await writeFile(
    join(stateDir, 'registry.json'),
    JSON.stringify({
      version: 1,
      marketplaces: [
        {
          name: catalog.name,
          source: { kind: 'git', url: 'https://github.com/example/remote.git' },
          autoUpdate: true,
          snapshot,
          lastSyncedAtMs: 1,
        },
      ],
    }),
    'utf8',
  );
}

describe('plugin marketplace service', () => {
  it('serves synthetic entries by exact marketplace identity with pagination, states and errors', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    const installed: InstalledMarketplacePlugin[] = [
      { id: { name: 'one', marketplace: 'team-tools' }, rootPath: '/one', ownership: 'owned', enabled: true, version: '1.0.0' },
      { id: { name: 'two', marketplace: 'elsewhere' }, rootPath: '/two', ownership: 'owned', enabled: true },
    ];
    const { marketplaces } = service(join(root, 'data'), { installed });
    await marketplaces.add({ source: folder });
    const first = await marketplaces.listEntries('team-tools', { limit: 1 });
    expect(first).toMatchObject({ total: 2, hasMore: true, nextCursor: '1', entries: [{ name: 'one', installExists: true, enabled: true }] });
    const second = await marketplaces.listEntries('team-tools', { limit: 1, cursor: first.nextCursor });
    expect(second).toMatchObject({ total: 2, hasMore: false, entries: [{ name: 'two', installExists: false, enabled: false }] });
    expect(await marketplaces.getEntry({ name: 'one', marketplace: 'team-tools' })).toMatchObject(first.entries[0]!);
    expect(await marketplaces.getEntry({ name: 'two', marketplace: 'team-tools' })).toMatchObject(second.entries[0]!);
    expect(await marketplaces.listEntries('team-tools', { keyword: 'absent' })).toMatchObject({ entries: [], total: 0, hasMore: false });
    await expect(marketplaces.getEntry({ name: 'missing', marketplace: 'team-tools' })).rejects.toMatchObject({ code: 'PLUGIN_NOT_FOUND' });
    await expect(marketplaces.listEntries('missing', {})).rejects.toThrow();
  });


  it('refuses every operation while the release gate is off', async () => {
    const root = await tempRoot();
    const { marketplaces } = service(join(root, 'data'), { enabled: false });

    await expect(marketplaces.list()).rejects.toMatchObject({
      code: 'PLUGIN_MARKETPLACE_DISABLED',
    });
    await expect(marketplaces.add({ source: root })).rejects.toMatchObject({
      code: 'PLUGIN_MARKETPLACE_DISABLED',
    });
  });

  it('reports update availability and local edits from install records', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    await mkdir(join(folder, 'plugins', 'one'), { recursive: true });
    await writeFile(
      join(folder, '.agents', 'plugins', 'marketplace.json'),
      JSON.stringify({
        name: 'team-tools',
        metadata: { pluginRoot: 'plugins' },
        plugins: [{ name: 'one', version: '1.0.0', source: './one', dependencies: ['core', { name: 'lint' }] }],
      }),
      'utf8',
    );
    const { marketplaces } = service(join(root, 'data'));
    await marketplaces.add({ source: folder });
    await marketplaces.install({ name: 'one', marketplace: 'team-tools' });

    // Rewrite the catalog version, then refresh: the installed copy is older.
    await writeFile(
      join(folder, '.agents', 'plugins', 'marketplace.json'),
      JSON.stringify({
        name: 'team-tools',
        metadata: { pluginRoot: 'plugins' },
        plugins: [{ name: 'one', version: '2.0.0', source: './one', dependencies: ['core', { name: 'lint' }] }],
      }),
      'utf8',
    );
    await marketplaces.refresh('team-tools');
    const states = await marketplaces.describeInstalled([
      {
        id: { name: 'one', marketplace: 'team-tools' },
        rootPath: '/tmp/one@team-tools',
        ownership: 'owned',
        enabled: true,
        version: '1.0.0',
        contentDigest: 'digest-installed',
      },
    ]);
    expect(states.get('one@team-tools')).toEqual({
      updateAvailable: true,
      hasLocalChanges: false,
    });

    const edited = await marketplaces.describeInstalled([
      {
        id: { name: 'one', marketplace: 'team-tools' },
        rootPath: '/tmp/one@team-tools',
        ownership: 'owned',
        enabled: true,
        version: '1.0.0',
        contentDigest: 'someone-edited-the-package',
      },
    ]);
    expect(edited.get('one@team-tools')?.hasLocalChanges).toBe(true);
    const unknown = await marketplaces.describeInstalled([{ id: { name: 'one', marketplace: 'team-tools' }, rootPath: '/tmp/one@team-tools', ownership: 'owned', enabled: true, version: '1.0.0' }]);
    expect(unknown.get('one@team-tools')?.hasLocalChanges).toBeUndefined();

    // Exercise the actual digest comparison through facade, wire serialization and UI projection.
    for (const [digest, expected] of [['digest-installed', false], ['someone-edited-the-package', true], [undefined, undefined]] as const) {
      const plugin = { name: 'one', source: 'LOCAL_MINIMAX', category: 'Other', apps: [], mcpServers: [], skills: [], exampleQueries: [] };
      const installed = { id: { name: 'one', marketplace: 'team-tools' }, name: 'one', enabled: true, rootPath: '/tmp/one@team-tools', version: '1.0.0', contentDigest: digest, plugin };
      const system = { refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [installed] }), listOfficialPluginStates: async () => [], forbiddenPluginNames: new Set() };
      const facade = new PluginDesktopFacade({ system, registryClient: {}, marketplaces } as never);
      const wireRow = JSON.parse(JSON.stringify((await facade.listInstalledPlugins({})).plugins[0]));
      const wireDetail = JSON.parse(JSON.stringify(await facade.getMarketplacePlugin({ pluginName: 'one', marketplace: 'team-tools' })));
      const rows = projectWebuiPluginCatalogue({ data: [wireRow], query: '', area: 'plugins', view: 'personal', pluginTotal: 1, skillTotal: null }).rows;
      const markup = renderToStaticMarkup(createElement(PluginManagementList, { area: 'plugins', rows, onMutate: () => {}, onConfirmMutation: () => {}, onPrepareMcp: () => {} }));
      expect(rows[0]?.hasLocalChanges).toBe(expected);
      expect(markup.includes('本地已修改')).toBe(expected === true);
      expect(wireDetail.plugin.dependencies).toEqual(['core', 'lint']);
      expect(wireDetail.plugin.summary.marketplace).toBe('team-tools');
      expect(projectWebuiPluginDetail(wireDetail)?.dependencies).toEqual(['core', 'lint']);
      expect(projectWebuiPluginDetail(wireDetail)?.hasLocalChanges).toBe(expected);
    }
  });

  it('reports a policy-blocked marketplace separately from a build gate', async () => {
    const root = await tempRoot();
    const { marketplaces } = service(join(root, 'data'), {
      enabled: false,
      policyBlocked: true,
    });

    await expect(marketplaces.list()).rejects.toMatchObject({
      code: 'PLUGIN_MARKETPLACE_POLICY_DISABLED',
    });
  });

  it('lists an added folder marketplace with its catalog size and installed ids', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    const installed: InstalledMarketplacePlugin[] = [
      { id: { name: 'one', marketplace: 'team-tools' }, rootPath: '/tmp/one', ownership: 'owned' },
    ];
    const { marketplaces } = service(join(root, 'data'), { installed });

    const added = await marketplaces.add({ source: folder });
    const views = await marketplaces.list();

    expect(added.alreadyAdded).toBe(false);
    expect(added.marketplace).toMatchObject({
      name: 'team-tools',
      displayName: 'Team Tools',
      pluginCount: 2,
      installedPlugins: [{ name: 'one', marketplace: 'team-tools' }],
      source: { kind: 'directory', path: folder },
    });
    expect(views).toHaveLength(1);
  });

  it('lists a folder marketplace entry with its catalog capabilities', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    await mkdir(join(folder, 'plugins', 'review'), { recursive: true });
    await writeFile(
      join(folder, '.agents', 'plugins', 'marketplace.json'),
      JSON.stringify({
        name: 'team-tools',
        metadata: { pluginRoot: 'plugins' },
        plugins: [
          {
            name: 'review',
            source: './review',
            description: 'Review tools',
            skills: ['a'],
            mcpServers: ['b'],
            agents: ['c'],
            hooks: ['d'],
          },
        ],
      }),
      'utf8',
    );
    const installed: InstalledMarketplacePlugin[] = [
      { id: { name: 'review', marketplace: 'team-tools' }, rootPath: '/tmp/review', ownership: 'owned', enabled: true },
    ];
    const { marketplaces } = service(join(root, 'data'), { installed });
    await marketplaces.add({ source: folder });

    const page = await marketplaces.listEntries('team-tools', { keyword: 'review' });

    expect(page.total).toBe(1);
    expect(page.entries[0]).toMatchObject({
      id: { name: 'review', marketplace: 'team-tools' },
      description: 'Review tools',
      installExists: true,
      enabled: true,
      capabilities: { skillCount: 1, mcpServerCount: 1, agentCount: 1, hookCount: 1 },
    });
    expect(page.entries[0]?.unavailableReason).toBeUndefined();
  });

  it('installs a folder entry from its catalog directory by PluginId', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    await mkdir(join(folder, 'plugins', 'review'), { recursive: true });
    await writeFile(
      join(folder, '.agents', 'plugins', 'marketplace.json'),
      JSON.stringify({
        name: 'team-tools',
        metadata: { pluginRoot: 'plugins' },
        plugins: [{ name: 'review', source: './review' }],
      }),
      'utf8',
    );
    const { marketplaces, calls } = service(join(root, 'data'));
    await marketplaces.add({ source: folder });

    const installed = await marketplaces.install({
      name: 'review',
      marketplace: 'team-tools',
    });

    expect(calls).toContain('install:review@team-tools');
    expect(installed).toMatchObject({ enabled: true });
  });

  it('reads a Git entry without installing and always discards the checkout', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    await writeGitMarketplaceRegistry(dataDir, { name: 'git-tools', plugins: [{ name: 'remote', dependencies: ['shared-tool'], source: { source: 'github', repo: 'example/remote', ref: 'main' } }] });
    const checkout = join(root, 'checkout');
    await mkdir(join(checkout, '.minimax-plugin'), { recursive: true });
    await mkdir(join(checkout, 'skills', 'notes'), { recursive: true });
    const manifest = { schemaVersion: 1, name: 'remote', version: '1.0.0', description: 'Synthetic', author: 'Test', icon: 'icon.png', category: 'Other', exampleQueries: [], apps: [], mcpServers: [], skills: ['skills/notes/SKILL.md'] };
    const manifestPath = join(checkout, '.minimax-plugin', 'plugin.json');
    await writeFile(manifestPath, JSON.stringify(manifest));
    await writeFile(join(checkout, 'icon.png'), 'icon');
    await writeFile(join(checkout, 'skills', 'notes', 'SKILL.md'), '---\nname: notes\ndescription: Synthetic notes\n---\n\nSynthetic content\n');
    let discarded = 0;
    const { marketplaces, calls } = service(dataDir, { checkoutEntry: async () => ({ sourceRoot: checkout, commitSha: 'a'.repeat(40), discard: async () => { discarded++; } }) });
    const plugin = await marketplaces.readEntryPackage({ name: 'remote', marketplace: 'git-tools' });
    expect(plugin.skills).toHaveLength(1);
    expect(plugin.skills[0]?.content).toContain('Synthetic content');
    expect(calls).toEqual([]);
    expect(discarded).toBe(1);
    const system = { refreshLocalPluginsForMarketplace: async () => ({ localPlugins: [] }), listOfficialPluginStates: async () => [], forbiddenPluginNames: new Set() };
    const facade = new PluginDesktopFacade({ system, registryClient: {}, marketplaces } as never);
    const wireDetail = JSON.parse(JSON.stringify(await facade.getMarketplacePlugin({ pluginName: 'remote', marketplace: 'git-tools' })));
    expect(wireDetail.plugin.summary).toMatchObject({ name: 'remote', marketplace: 'git-tools', installExists: false });
    expect(projectWebuiPluginDetail(wireDetail)?.dependencies).toEqual(['shared-tool']);
    expect(discarded).toBe(2);
    await writeFile(manifestPath, JSON.stringify({ ...manifest, name: 'other' }));
    await expect(marketplaces.readEntryPackage({ name: 'remote', marketplace: 'git-tools' })).rejects.toMatchObject({ code: 'PLUGIN_ID_MISMATCH' });
    expect(discarded).toBe(3);
  });

  it('materializes a Git entry for install and update, discarding the checkout', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    await writeGitMarketplaceRegistry(dataDir, {
      name: 'git-tools',
      plugins: [
        {
          name: 'remote',
          version: '2.0.0',
          source: { source: 'github', repo: 'example/remote', ref: 'main' },
        },
      ],
    });
    let discarded = 0;
    const checkoutEntry = vi.fn(
      async (): Promise<GitMaterializedEntry> => ({
        sourceRoot: join(root, 'checkout'),
        commitSha: 'a'.repeat(40),
        discard: async () => {
          discarded += 1;
        },
      }),
    );
    const installed: InstalledMarketplacePlugin[] = [
      {
        id: { name: 'remote', marketplace: 'git-tools' },
        rootPath: '/tmp/remote',
        ownership: 'owned',
        enabled: true,
        version: '1.0.0',
      },
    ];
    const { marketplaces, calls } = service(dataDir, {
      installed,
      checkoutEntry,
    });

    const page = await marketplaces.listEntries('git-tools', {});
    expect(page.entries[0]).toMatchObject({ updateAvailable: true });
    expect(page.entries[0]?.unavailableReason).toBeUndefined();

    await marketplaces.install({ name: 'remote', marketplace: 'git-tools' });
    await marketplaces.update({ name: 'remote', marketplace: 'git-tools' });

    expect(checkoutEntry).toHaveBeenCalledTimes(2);
    expect(calls).toContain('install:remote@git-tools');
    expect(calls).toContain('update:remote@git-tools');
    expect(discarded).toBe(2);
  });

  it('refuses an entry the catalog marks unavailable', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    const blockedRoot = join(folder, 'plugins', 'blocked');
    await mkdir(join(blockedRoot, '.minimax-plugin'), { recursive: true });
    await mkdir(join(blockedRoot, 'skills', 'notes'), { recursive: true });
    await writeFile(join(blockedRoot, '.minimax-plugin', 'plugin.json'), JSON.stringify({ schemaVersion: 1, name: 'blocked', version: '1.0.0', description: 'Synthetic', author: 'Test', icon: 'icon.png', category: 'Other', exampleQueries: [], apps: [], mcpServers: [], skills: ['skills/notes/SKILL.md'] }));
    await writeFile(join(blockedRoot, 'icon.png'), 'icon');
    await writeFile(join(blockedRoot, 'skills', 'notes', 'SKILL.md'), '---\nname: notes\ndescription: Synthetic notes\n---\n\nContent\n');
    await writeFile(
      join(folder, '.agents', 'plugins', 'marketplace.json'),
      JSON.stringify({
        name: 'team-tools',
        metadata: { pluginRoot: 'plugins' },
        plugins: [
          {
            name: 'blocked',
            source: './blocked',
            policy: { installation: 'NOT_AVAILABLE' },
          },
        ],
      }),
      'utf8',
    );
    const { marketplaces, calls } = service(join(root, 'data'));
    await marketplaces.add({ source: folder });

    expect((await marketplaces.readEntryPackage({ name: 'blocked', marketplace: 'team-tools' })).skills).toHaveLength(1);
    await expect(
      marketplaces.install({ name: 'blocked', marketplace: 'team-tools' }),
    ).rejects.toMatchObject({ code: 'PLUGIN_MARKETPLACE_ENTRY_UNAVAILABLE' });
    expect(calls).toEqual([]);
  });

  it('installs a relative entry that lives inside a Git marketplace snapshot', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    await writeGitMarketplaceRegistry(dataDir, {
      name: 'git-tools',
      metadata: { pluginRoot: 'plugins' },
      plugins: [{ name: 'review', source: './review' }],
    });
    const snapshotRoot = join(
      dataDir,
      'v2',
      'plugin-marketplaces',
      'snapshots',
      '11111111-1111-4111-8111-111111111111',
      'plugins',
      'review',
    );
    await mkdir(snapshotRoot, { recursive: true });
    const { marketplaces, calls } = service(dataDir);

    const page = await marketplaces.listEntries('git-tools', {});
    expect(page.entries[0]?.unavailableReason).toBeUndefined();

    await marketplaces.install({ name: 'review', marketplace: 'git-tools' });
    expect(calls).toEqual(['install:review@git-tools']);
  });

  it('refreshes a folder entry from its source directory', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    await mkdir(join(folder, 'one'), { recursive: true });
    const installed: InstalledMarketplacePlugin[] = [
      {
        id: { name: 'one', marketplace: 'team-tools' },
        rootPath: '/tmp/one',
        ownership: 'owned',
        enabled: true,
      },
    ];
    const { marketplaces, calls } = service(join(root, 'data'), { installed });
    await marketplaces.add({ source: folder });

    await marketplaces.update({ name: 'one', marketplace: 'team-tools' });
    expect(calls).toContain('update:one@team-tools');
  });

  it('uninstalls the marketplace entries before forgetting it', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    const installed: InstalledMarketplacePlugin[] = [
      { id: { name: 'one', marketplace: 'team-tools' }, rootPath: '/tmp/one', ownership: 'owned' },
    ];
    const { marketplaces, calls } = service(join(root, 'data'), { installed });
    await marketplaces.add({ source: folder });

    const removed = await marketplaces.remove('team-tools');

    expect(removed).toEqual({
      removed: true,
      uninstalled: [{ name: 'one', marketplace: 'team-tools' }],
      failed: [],
    });
    expect(calls).toEqual(['uninstall:one@team-tools']);
    expect(await marketplaces.list()).toEqual([]);
  });

  it('keeps the marketplace when an entry cannot be uninstalled', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    const installed: InstalledMarketplacePlugin[] = [
      { id: { name: 'one', marketplace: 'team-tools' }, rootPath: '/tmp/one', ownership: 'owned' },
    ];
    const { marketplaces } = service(join(root, 'data'), {
      installed,
      uninstall: async () => {
        throw new Error('uninstall failed');
      },
    });
    await marketplaces.add({ source: folder });

    const removed = await marketplaces.remove('team-tools');

    expect(removed.removed).toBe(false);
    expect(removed.failed).toEqual([
      { id: { name: 'one', marketplace: 'team-tools' }, code: 'PLUGIN_MARKETPLACE_UNINSTALL_FAILED' },
    ]);
    expect((await marketplaces.list()).map((view) => view.name)).toEqual(['team-tools']);
  });

  it('reports a folder refresh failure on the view instead of dropping the marketplace', async () => {
    const root = await tempRoot();
    const folder = await catalogFolder(root);
    const { marketplaces } = service(join(root, 'data'));
    await marketplaces.add({ source: folder });
    await rm(join(folder, '.agents', 'plugins', 'marketplace.json'));

    const refreshed = await marketplaces.refresh('team-tools');

    expect(refreshed[0]).toMatchObject({
      name: 'team-tools',
      lastErrorCode: 'PLUGIN_MARKETPLACE_MANIFEST_NOT_FOUND',
    });
  });
});
