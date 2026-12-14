import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PluginId } from '@mavis/shared';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createPluginMarketplaceService,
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
  } = {},
) {
  const warnings: string[] = [];
  const calls: string[] = [];
  const settings: PluginMarketplaceServiceOptions = {
    dataDir,
    installer: {
      listInstalled: async () => options.installed ?? [],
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
  };
  return { marketplaces: createPluginMarketplaceService(settings), calls, warnings };
}

describe('plugin marketplace service', () => {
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
