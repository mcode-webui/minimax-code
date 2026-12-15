/**
 * The Launchpad records as the runtime stores them.
 *
 * One seam: the store over a real database created by the migrations this tree
 * ships. What it proves is the persistence contract — an account sees only its
 * own records, summaries are bounded and ordered, capacity counts the unfinished
 * set, and an end status reaches the observation sink once. What it does not
 * cover: who writes the records (the creation Session) or the UI that lists them.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DatabaseClient } from '../../src/infra/db/client.js';
import { initializeDatabase } from '../../src/infra/db/initialize.js';
import { initializeMiniAppLaunchpad } from '../../src/service/miniapp-launchpad/index.js';
import type {
  MiniAppCreation,
  MiniAppCreationObservation,
} from '@mavis/shared/miniapp-launchpad';

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), 'miniapp-launchpad-'));
  const client = new DatabaseClient({ dataDir });
  await initializeDatabase({ database: client, dataDir });
  cleanup.push(
    () => rm(dataDir, { recursive: true, force: true }),
    () => client.close(),
  );
  return client;
}

function creation(overrides: Partial<MiniAppCreation> = {}): MiniAppCreation {
  return {
    id: 'creation-1',
    pluginId: 'saved-filters',
    requirements: '记住筛选条件并恢复',
    status: 'building',
    createdAt: 1_000,
    ...overrides,
  };
}

describe('the Launchpad creation records', () => {
  it('writes a record and lists it as a summary, keeping accounts apart', async () => {
    const client = await setup();
    const store = initializeMiniAppLaunchpad(client.db, 'cn-prod');

    await store.transaction('alice', { kind: 'create', id: 'creation-1' }, async (state) => {
      expect(state.creations).toEqual([]);
      expect(state.capacity).toEqual({ unfinished: 0, building: 0 });
      (state.creations as MiniAppCreation[]).push(creation());
      await store.write('alice', state);
    });

    expect(store.summaries('alice')).toEqual([
      {
        id: 'creation-1',
        pluginId: 'saved-filters',
        title: '记住筛选条件并恢复',
        status: 'building',
        createdAt: 1_000,
      },
    ]);
    expect(store.summaries('bob')).toEqual([]);

    await store.transaction('alice', { kind: 'create', id: 'creation-2' }, async (state) => {
      expect(state.capacity).toEqual({ unfinished: 1, building: 1 });
    });
  });

  it('keeps deployments apart even on one database', async () => {
    const client = await setup();
    const china = initializeMiniAppLaunchpad(client.db, 'cn-prod');
    const global = initializeMiniAppLaunchpad(client.db, 'global-prod');

    await china.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      (state.creations as MiniAppCreation[]).push(creation());
      await china.write('alice', state);
    });

    expect(china.summaries('alice')).toHaveLength(1);
    expect(global.summaries('alice')).toEqual([]);
    // The same account in another deployment is a different scope, not a leak.
    const read = await global.transaction('alice', { kind: 'create', id: 'creation-2' }, (state) =>
      Promise.resolve(state.capacity),
    );
    expect(read).toEqual({ unfinished: 0, building: 0 });
  });

  it('observes an end status once, and only when it was observed', async () => {
    const client = await setup();
    const observations: MiniAppCreationObservation[] = [];
    const store = initializeMiniAppLaunchpad(
      client.db,
      'cn-prod',
      () => undefined,
      () => (observation) => observations.push(observation),
    );

    await store.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      (state.creations as MiniAppCreation[]).push(creation());
      await store.write('alice', state);
    });

    // An inferred status is persisted but not reported; the launchpad reads it.
    await store.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      (state.creations as MiniAppCreation[])[0] = creation({ status: 'ready' });
      await store.write('alice', state, { unobserved: new Set(['creation-1']) });
    });
    expect(observations).toEqual([]);
    expect(store.summaries('alice')[0]?.status).toBe('ready');

    // A later read that confirms the same status reports it exactly once.
    await store.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      await store.write('alice', state, { confirmed: new Set(['creation-1']) });
    });
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      creationId: 'creation-1',
      pluginId: 'saved-filters',
      status: 'ready',
    });

    await store.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      await store.write('alice', state, { confirmed: new Set(['creation-1']) });
    });
    expect(observations).toHaveLength(1);
  });

  it('bounds and orders the list: unfinished first, then ready, newest first', async () => {
    const client = await setup();
    const store = initializeMiniAppLaunchpad(client.db, 'cn-prod');

    for (const item of [
      creation({ id: 'ready-old', createdAt: 100, status: 'ready' }),
      creation({ id: 'pending-new', createdAt: 400, status: 'waiting' }),
      creation({ id: 'ready-new', createdAt: 300, status: 'ready' }),
    ]) {
      await store.transaction('alice', { kind: 'id', id: item.id }, async (state) => {
        (state.creations as MiniAppCreation[]).push(item);
        await store.write('alice', state);
      });
    }

    expect(store.summaries('alice').map((row) => row.id)).toEqual([
      'pending-new',
      'ready-new',
      'ready-old',
    ]);
  });

  it('does not let a stale cross-process snapshot overwrite or delete a newer record', async () => {
    const client = await setup();
    const writer = initializeMiniAppLaunchpad(client.db, 'cn-prod');
    const reader = initializeMiniAppLaunchpad(client.db, 'cn-prod');

    await writer.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      (state.creations as MiniAppCreation[]).push(creation());
      await writer.write('alice', state);
    });
    let stale: Parameters<typeof reader.write>[1] | undefined;
    await reader.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      stale = state;
    });
    await writer.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      (state.creations as MiniAppCreation[])[0] = creation({ status: 'waiting' });
      await writer.write('alice', state);
    });

    // A stale reconciliation is skipped rather than reverting the newer status.
    ((stale!.creations as MiniAppCreation[])[0] as { status: string }).status = 'interrupted';
    await reader.write('alice', stale!);
    expect(writer.summaries('alice')[0]?.status).toBe('waiting');

    // A stale removal is also skipped, leaving the newer record intact.
    (stale!.creations as MiniAppCreation[]).splice(0, 1);
    await reader.write('alice', stale!);
    expect(writer.summaries('alice')[0]?.status).toBe('waiting');
  });

  it('rejects a user mutation whose snapshot lost a cross-process race and keeps the newer row', async () => {
    const client = await setup();
    const writer = initializeMiniAppLaunchpad(client.db, 'cn-prod');
    const reader = initializeMiniAppLaunchpad(client.db, 'cn-prod');

    await writer.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      (state.creations as MiniAppCreation[]).push(creation());
      await writer.write('alice', state);
    });
    let stale: Parameters<typeof reader.write>[1] | undefined;
    await reader.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      stale = state;
    });
    await writer.transaction('alice', { kind: 'id', id: 'creation-1' }, async (state) => {
      (state.creations as MiniAppCreation[])[0] = creation({ status: 'ready' });
      await writer.write('alice', state);
    });

    ((stale!.creations as MiniAppCreation[])[0] as { status: string }).status = 'interrupted';
    await expect(
      reader.write('alice', stale!, { conflict: 'throw' }),
    ).rejects.toThrow('BUSY');
    expect(writer.summaries('alice')[0]?.status).toBe('ready');
  });
});
