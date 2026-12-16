import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CheckoutResult } from '../source/git-checkout.js';
import type {
  InstalledMarketplacePlugin,
  MarketplaceInstallerPort,
  PluginMarketplaceServiceOptions,
} from './marketplace-service.js';
import { createPluginMarketplaceService } from './marketplace-service.js';
import { MarketplaceRegistry } from './registry.js';

const roots: string[] = [];

async function waitForObservation(predicate: () => boolean): Promise<void> {
  const deadline = performance.now() + 5_000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw new Error('automatic update did not settle');
    await new Promise((resolve) => setImmediate(resolve));
  }
}

function useSyncTimers(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
}

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'marketplace-autosync-'));
  roots.push(root);
  return root;
}

async function snapshotWithVersion(root: string, name: string, version: string): Promise<string> {
  const dir = join(root, `snapshot-${name}-${version}`);
  await mkdir(join(dir, '.agents', 'plugins'), { recursive: true });
  await writeFile(
    join(dir, '.agents', 'plugins', 'marketplace.json'),
    JSON.stringify({
      name,
      plugins: [
        {
          name: 'remote',
          version,
          source: { source: 'github', repo: 'example/remote' },
        },
      ],
    }),
    'utf8',
  );
  return dir;
}

function checkoutResult(root: string): CheckoutResult {
  return {
    root,
    path: root,
    commitSha: 'a'.repeat(40),
    discard: async () => undefined,
  };
}

async function harness(options: { readonly updateFails?: boolean; readonly slowRefresh?: boolean } = {}) {
  const root = await tempRoot();
  const dataDir = join(root, 'data');
  const state = {
    installed: [] as InstalledMarketplacePlugin[],
    digest: 'digest-1',
    updates: 0,
    checkouts: 0,
    warnings: [] as string[],
  };
  const snapshots = {
    add: await snapshotWithVersion(root, 'git-tools', '1.0.0'),
    refresh: await snapshotWithVersion(root, 'git-tools', '2.0.0'),
  };
  let checkoutCalls = 0;
  const registry = new MarketplaceRegistry({
    dataDir,
    checkout: async () => {
      checkoutCalls += 1;
      // The fixed 800-turn settle previously failed before a slower refresh could finish.
      if (options.slowRefresh && checkoutCalls > 1) {
        for (let index = 0; index < 2_000; index += 1) {
          await new Promise((resolve) => setImmediate(resolve));
        }
      }
      const result = checkoutResult(checkoutCalls === 1 ? snapshots.add : snapshots.refresh);
      state.checkouts += 1;
      return result;
    },
  });
  const installer: MarketplaceInstallerPort = {
    install: async ({ id }) => {
      state.installed = [
        {
          id,
          rootPath: `/tmp/${id.name}@${id.marketplace}`,
          ownership: 'owned',
          enabled: true,
          contentDigest: state.digest,
          version: '1.0.0',
        },
      ];
      return {
        id,
        rootPath: `/tmp/${id.name}@${id.marketplace}`,
        enabled: true,
        contentDigest: state.digest,
      };
    },
    update: async ({ id }) => {
      state.updates += 1;
      if (options.updateFails) throw new Error('update failed');
      state.digest = 'digest-2';
      state.installed = state.installed.map((plugin) =>
        plugin.id.name === id.name
          ? { ...plugin, contentDigest: state.digest, version: '2.0.0' }
          : plugin,
      );
      return {
        id,
        rootPath: `/tmp/${id.name}@${id.marketplace}`,
        enabled: true,
        contentDigest: state.digest,
      };
    },
    uninstall: async () => undefined,
    listInstalled: async () => state.installed,
  };
  const settings: PluginMarketplaceServiceOptions = {
    dataDir,
    registry,
    installer,
    isEnabled: () => true,
    logger: {
      info: () => undefined,
      warn: (message) => {
        state.warnings.push(message);
      },
    },
    metrics: { incr: () => undefined, latency: () => undefined },
    checkoutEntry: async () => ({
      sourceRoot: root,
      commitSha: 'b'.repeat(40),
      discard: async () => undefined,
    }),
  };
  const service = createPluginMarketplaceService(settings);
  await service.add({ source: 'https://github.com/example/remote.git' });
  await service.install({ name: 'remote', marketplace: 'git-tools' });
  return { service, state };
}

describe('marketplace background sync', () => {
  it('updates an installed entry after a refresh when it has no local edits', async () => {
    useSyncTimers();
    const { service, state } = await harness({ slowRefresh: true });
    // The marketplace was just added; the auto-sync interval has passed.
    vi.setSystemTime(Date.now() + 15 * 60_000);
    try {
      service.start();
      await vi.advanceTimersByTimeAsync(30_000);
      await waitForObservation(() => state.updates > 0);

      expect(state.updates).toBe(1);
      expect(state.installed[0]).toMatchObject({
        contentDigest: 'digest-2',
        version: '2.0.0',
      });
    } finally {
      await service.dispose();
    }
  });

  it('leaves a locally modified installed entry alone', async () => {
    useSyncTimers();
    const { service, state } = await harness({ slowRefresh: true });
    state.digest = 'someone-edited-it';
    state.installed = state.installed.map((plugin) => ({
      ...plugin,
      contentDigest: 'someone-edited-it',
    }));
    vi.setSystemTime(Date.now() + 15 * 60_000);
    try {
      service.start();
      await vi.advanceTimersByTimeAsync(30_000);
      // The next timer is scheduled only in tick's finally, after sync and
      // every update decision have finished. Checkout alone is too early.
      await waitForObservation(() => state.checkouts === 2 && vi.getTimerCount() === 1);
      expect(state.warnings).toEqual([]);
      expect(state.updates).toBe(0);
      expect(state.installed[0]?.contentDigest).toBe('someone-edited-it');
    } finally {
      await service.dispose();
    }
  });

  it('keeps the marketplace usable when an automatic update fails', async () => {
    useSyncTimers();
    const { service, state } = await harness({ updateFails: true, slowRefresh: true });
    vi.setSystemTime(Date.now() + 15 * 60_000);
    try {
      service.start();
      await vi.advanceTimersByTimeAsync(30_000);
      await waitForObservation(() => state.warnings.includes('plugin marketplace auto update failed'));

      expect(state.updates).toBe(1);
      expect(state.warnings).toContain('plugin marketplace auto update failed');
      await expect(service.list()).resolves.toHaveLength(1);
    } finally {
      await service.dispose();
    }
  });
});
