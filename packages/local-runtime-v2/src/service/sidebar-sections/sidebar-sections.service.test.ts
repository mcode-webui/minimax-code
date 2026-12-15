import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DatabaseClient } from '../../infra/db/client.js';
import { initializeDatabase } from '../../infra/db/initialize.js';
import { projects } from '../../infra/db/schema/projects.js';
import { sessions } from '../../infra/db/schema/sessions.js';
import { SidebarSectionsService } from './sidebar-sections.service.js';
import { projectKey } from './state.js';

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function openService() {
  const dataDir = await mkdtemp(join(tmpdir(), 'sidebar-sections-'));
  cleanup.push(() => rm(dataDir, { recursive: true, force: true }));
  const database = new DatabaseClient({ dataDir });
  cleanup.push(() => database.close());
  await initializeDatabase({ database, dataDir });
  const pinned = new Set<string>();
  const service = new SidebarSectionsService({
    db: database.db,
    pins: {
      isPinned: async (target) =>
        pinned.has('sessionId' in target ? target.sessionId : target.projectKey),
      releasePin: async (target) => {
        pinned.delete('sessionId' in target ? target.sessionId : target.projectKey);
        return true;
      },
    },
  });
  return { database, service, pinned };
}

describe('SidebarSectionsService', () => {
  it('creates, reuses, renames and deletes sections in one serialized state', async () => {
    const { service } = await openService();
    const created = await service.create({ name: '  工作   区  ' });
    expect(created).toEqual({
      section: { section_id: expect.stringMatching(/^sec_/), name: '工作 区' },
      created: true,
    });
    const reused = await service.create({ name: '工作 区' });
    expect(reused.created).toBe(false);
    expect(reused.section.section_id).toBe(created.section.section_id);
    await expect(
      service.update({ section: created.section.name, name: '另一个' }),
    ).resolves.toMatchObject({ name: '另一个', collapsed: false });
    await expect(
      service.remove({ section: '另一个' }),
    ).resolves.toMatchObject({
      section: { section_id: created.section.section_id, name: '另一个' },
      released_sessions: 0,
      released_projects: 0,
    });
    expect(service.read().sections).toEqual([]);
  });

  it('moves chats and projects into sections, lists visible items, and releases them on delete', async () => {
    const { database, service } = await openService();
    const projectDir = '/workspace/demo';
    await database.db.insert(projects).values({
      projectKind: 'workspace',
      workspaceDir: projectDir,
      sessionCount: 1,
      createdAtMs: 1,
      updatedAtMs: 1,
    });
    await database.db.insert(sessions).values({
      sessionId: 's-1',
      recordJson: '{}',
      updatedAtMs: 10_000,
      createdAtMs: 10_000,
      agentName: 'mavis',
      workspaceDir: projectDir,
      title: 'Demo chat',
    });
    const section = await service.create({ name: '工作' });
    await service.move({
      item_type: 'project',
      id: projectDir,
      section: section.section.section_id,
    });
    await service.move({
      item_type: 'session',
      id: 's-1',
      section: section.section.section_id,
    });

    const listed = service.list();
    expect(listed.sections).toHaveLength(1);
    expect(listed.sections[0]).toMatchObject({
      section_id: section.section.section_id,
      name: '工作',
      projects: [
        {
          workspace_dir: projectDir,
          name: 'demo',
          session_count: 1,
          pinned: false,
        },
      ],
      sessions: [
        {
          session_id: 's-1',
          title: 'Demo chat',
          workspace_dir: projectDir,
        },
      ],
    });
    expect(listed.unsectioned_projects).toEqual([]);
    expect(listed.stale_entries).toBe(0);
    expect(
      service.visibleItems('session', ['s-1', 'missing']),
    ).toEqual(new Set(['s-1']));
    expect(
      service.visibleItems('project', [`${projectDir}/`]),
    ).toEqual(new Set([projectKey(projectDir)]));

    await service.move({ item_type: 'session', id: 's-1', section: null });
    expect(service.read().assignments).toEqual({});
    await service.move({
      item_type: 'session',
      id: 's-1',
      section: section.section.section_id,
      position: 0,
    });
    await expect(
      service.remove({ section: section.section.section_id }),
    ).resolves.toMatchObject({ released_sessions: 1, released_projects: 1 });
    expect(service.read()).toMatchObject({
      sections: [],
      assignments: {},
      projectAssignments: {},
    });
  });

  it('unpins an item before moving it into a section and keeps the block order partial', async () => {
    const { service, pinned } = await openService();
    const a = await service.create({ name: 'A' });
    const b = await service.create({ name: 'B' });
    pinned.add('s-pinned');
    const moved = await service.move({
      item_type: 'session',
      id: 's-pinned',
      section: a.section.name,
    });
    expect(moved.unpinned).toBe(true);
    expect(pinned.has('s-pinned')).toBe(false);
    expect(service.sectionOfTarget({ sessionId: 's-pinned' })).toBe(
      a.section.section_id,
    );

    const before = (await service.setBlockOrder({ order: ['pinned'] })).order;
    expect(before[0]).toBe('pinned');
    const reordered = await service.setBlockOrder({
      order: [b.section.section_id, 'pinned'],
    });
    expect(reordered.order).toEqual([
      b.section.section_id,
      a.section.section_id,
      'pinned',
    ]);
  });

  it('restores a section when an unpinned chat comes back, and normalizes project keys', async () => {
    const { service, pinned } = await openService();
    const section = await service.create({ name: '工作' });
    await service.move({
      item_type: 'session',
      id: 's-1',
      section: section.section.section_id,
    });
    await service.commitPin({
      item_type: 'session',
      id: 's-1',
      pinned: true,
      section_before: section.section.section_id,
    });
    pinned.add('s-1');
    expect(service.read().assignments).toEqual({});
    await service.commitPin({ item_type: 'session', id: 's-1', pinned: false });
    expect(service.sectionOfTarget({ sessionId: 's-1' })).toBe(
      section.section.section_id,
    );
    expect(projectKey('/workspace/repo/.worktrees/branch')).toBe(
      '/workspace/repo',
    );
  });
});
