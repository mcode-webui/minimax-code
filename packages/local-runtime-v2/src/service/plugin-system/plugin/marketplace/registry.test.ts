import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  MarketplaceRegistry,
  parseMarketplaceSource,
  resolveMarketplaceSource,
} from './registry.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'plugin-marketplace-'));
  roots.push(root);
  return root;
}

async function catalogFolder(root: string, catalog: Record<string, unknown>): Promise<string> {
  const folder = join(root, `market-${String(catalog.name)}`);
  await mkdir(join(folder, '.agents', 'plugins'), { recursive: true });
  await writeFile(
    join(folder, '.agents', 'plugins', 'marketplace.json'),
    `${JSON.stringify(catalog)}\n`,
    'utf8',
  );
  return folder;
}

describe('marketplace source parsing', () => {
  it('keeps git URLs and absolute folders, refusing relative paths and unsafe refs', () => {
    expect(parseMarketplaceSource({ source: 'example/plugins' })).toMatchObject({ kind: 'git' });
    const folder = '/tmp/plugins-market';
    expect(parseMarketplaceSource({ source: folder })).toEqual({ kind: 'directory', path: folder });
    expect(() => parseMarketplaceSource({ source: './plugins' })).toThrowError(/absolute folder/u);
    expect(() => parseMarketplaceSource({ source: 'example/plugins', ref: '--evil' })).toThrowError(
      /valid branch/u,
    );
    expect(() =>
      parseMarketplaceSource({ source: 'example/plugins', sparsePaths: ['../escape'] }),
    ).toThrowError(/inside the repository/u);
  });

  it('asks the remote only when a browser route may hold a ref with a slash', async () => {
    const parsed = await resolveMarketplaceSource({ source: 'https://github.com/a/b/tree/main' });
    expect(parsed).toMatchObject({ kind: 'git', ref: 'main' });
    const explicit = await resolveMarketplaceSource({
      source: 'https://github.com/a/b/tree/release/v2',
      ref: 'main',
    });
    expect(explicit).toMatchObject({ kind: 'git', ref: 'main' });
  });
});

describe('marketplace registry', () => {
  it('adds a folder marketplace once and lists it by name', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    const folder = await catalogFolder(root, {
      name: 'team-tools',
      displayName: 'Team Tools',
      plugins: [{ name: 'one', source: './one' }],
    });
    const registry = new MarketplaceRegistry({ dataDir, now: () => 1000 });

    const first = await registry.add({ kind: 'directory', path: folder });
    const again = await registry.add({ kind: 'directory', path: folder });

    expect(first.alreadyAdded).toBe(false);
    expect(again.alreadyAdded).toBe(true);
    expect(again.record.name).toBe('team-tools');
    expect((await registry.list()).map((record) => record.name)).toEqual(['team-tools']);
  });

  it('keeps a folder marketplace in place and never auto-syncs it', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    const folder = await catalogFolder(root, { name: 'folder-market', plugins: [] });
    const registry = new MarketplaceRegistry({ dataDir });

    const { record } = await registry.add({ kind: 'directory', path: folder });
    const updated = await registry.setAutoUpdate(record.name, true);

    expect(registry.rootOf(updated)).toBe(folder);
    expect(updated.autoUpdate).toBe(false);
  });

  it('refreshes a folder catalog without changing its registered name', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    const folder = await catalogFolder(root, { name: 'before', plugins: [] });
    const registry = new MarketplaceRegistry({ dataDir });
    await registry.add({ kind: 'directory', path: folder });

    await writeFile(
      join(folder, '.agents', 'plugins', 'marketplace.json'),
      JSON.stringify({ name: 'after', plugins: [{ name: 'one', source: './one' }] }),
      'utf8',
    );
    const refreshed = await registry.refresh('before');

    expect(refreshed.name).toBe('before');
    expect(refreshed.lastErrorCode).toBeUndefined();
  });

  it('rejects reserved and duplicate marketplace names', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    const registry = new MarketplaceRegistry({ dataDir });

    const reserved = await catalogFolder(root, { name: 'official', plugins: [] });
    await expect(registry.add({ kind: 'directory', path: reserved })).rejects.toMatchObject({
      code: 'PLUGIN_MARKETPLACE_NAME_RESERVED',
    });

    const first = await catalogFolder(root, { name: 'taken', plugins: [] });
    await registry.add({ kind: 'directory', path: first });
    const secondFolder = join(root, 'second');
    await mkdir(join(secondFolder, '.agents', 'plugins'), { recursive: true });
    await writeFile(
      join(secondFolder, '.agents', 'plugins', 'marketplace.json'),
      JSON.stringify({ name: 'taken', plugins: [] }),
      'utf8',
    );
    await expect(registry.add({ kind: 'directory', path: secondFolder })).rejects.toMatchObject({
      code: 'PLUGIN_MARKETPLACE_NAME_TAKEN',
    });
  });

  it('reports an unreadable catalog as a refresh failure and keeps the record', async () => {
    const root = await tempRoot();
    const dataDir = join(root, 'data');
    const folder = await catalogFolder(root, { name: 'kept', plugins: [] });
    const registry = new MarketplaceRegistry({ dataDir });
    await registry.add({ kind: 'directory', path: folder });

    await rm(join(folder, '.agents', 'plugins', 'marketplace.json'));
    const refreshed = await registry.refresh('kept');

    expect(refreshed.lastErrorCode).toBe('PLUGIN_MARKETPLACE_MANIFEST_NOT_FOUND');
    expect((await registry.list()).map((record) => record.name)).toEqual(['kept']);
  });
});
