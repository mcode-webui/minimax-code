/**
 * Creation commands over the real store.
 *
 * The Session, turn and plugin surfaces are scripted at this seam: what is
 * proven is the record/lifecycle contract the Launchpad owns — capacity,
 * idempotency, the authoring Session binding, stop/remove, and the status a
 * settled stream leaves. What is not proven: the agent actually builds a package
 * (the miniapp-real-flow suite owns that) or the WebUI page.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { DatabaseClient } from '../../src/infra/db/client.js';
import { initializeDatabase } from '../../src/infra/db/initialize.js';
import { initializeMiniAppLaunchpad } from '../../src/service/miniapp-launchpad/index.js';
import { MiniAppLaunchpadApplication } from '../../src/application/session/miniapp-launchpad-application.js';
import {
  MiniAppCreationWorkflow,
  type MiniAppCreationStreamFrame,
  type MiniAppCreationWorkflowPorts,
} from '../../src/application/session/miniapp-creation-workflow.js';

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function setup(
  overrides: Partial<MiniAppCreationWorkflowPorts> = {},
): Promise<{
  app: MiniAppLaunchpadApplication;
  ports: MiniAppCreationWorkflowPorts;
  created: string[];
  aborted: string[];
}> {
  const dataDir = await mkdtemp(join(tmpdir(), 'miniapp-creation-'));
  const client = new DatabaseClient({ dataDir });
  await initializeDatabase({ database: client, dataDir });
  cleanup.push(
    () => rm(dataDir, { recursive: true, force: true }),
    () => client.close(),
  );
  const store = initializeMiniAppLaunchpad(client.db, 'cn-prod');
  const created: string[] = [];
  const aborted: string[] = [];
  const ports: MiniAppCreationWorkflowPorts = {
    createSession: async ({ title }) => {
      const id = `session-${created.length + 1}`;
      created.push(id);
      expect(title).toContain('Mini App');
      return id;
    },
    getSession: async (sessionId) => ({
      sessionId,
      title: '来源任务',
      purpose: 'miniapp-authoring',
      // The scripted stream ends in failure, which is what the Session reports.
      statusType: 2,
    }),
    readMessages: async () => ({ messages: [{ role: 'user', text: '把筛选条件记住' }] }),
    sendMessage: async () => ({
      ok: true as const,
      source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
        yield { dataJson: JSON.stringify({ type: 'session_status', session_status: { type: 'running' } }) };
        yield { dataJson: JSON.stringify({ type: 'session_status', session_status: { type: 'failed' } }) };
      })(),
    }),
    abortSession: async (sessionId) => {
      aborted.push(sessionId);
    },
    listAvailableApps: async () => [],
    nowMs: () => 1_000,
    ...overrides,
  };
  const app = new MiniAppLaunchpadApplication(
    store,
    () => 'alice',
    new MiniAppCreationWorkflow(store, ports),
  );
  return { app, ports, created, aborted };
}

describe('the Launchpad creation commands', () => {
  it('binds a visible authoring Session and settles a failed turn as failed', async () => {
    const { app, created } = await setup();

    const started = await app.start({
      requestId: 'creation-1',
      requirements: '记住筛选条件并恢复',
    });

    expect(started).toMatchObject({
      ok: true,
      creation: {
        id: 'creation-1',
        requirements: '记住筛选条件并恢复',
        status: 'building',
        sessionId: 'session-1',
      },
    });
    expect(created).toEqual(['session-1']);
    await vi.waitFor(
      async () => {
        const listed = await app.list();
        expect(listed).toMatchObject({
          ok: true,
          state: { creations: [{ id: 'creation-1', status: 'failed' }] },
        });
      },
      { timeout: 5_000 },
    );
  });

  it('takes the same request twice without starting a second Session', async () => {
    const { app, created } = await setup();

    await app.start({ requestId: 'creation-1', requirements: '同一个需求' });
    const again = await app.start({ requestId: 'creation-1', requirements: '同一个需求' });

    expect(again).toMatchObject({ ok: true, creation: { id: 'creation-1' } });
    expect(created).toEqual(['session-1']);
  });

  it('refuses a second request id with different content', async () => {
    const { app } = await setup();

    await app.start({ requestId: 'creation-1', requirements: '第一个需求' });
    const failure = await app.start({ requestId: 'creation-1', requirements: '另一个需求' });

    expect(failure).toEqual({ ok: false, code: 'invalid_request' });
  });

  it('stops the authoring turn and records the creation as interrupted', async () => {
    const { app, aborted } = await setup({
      // A stream that never settles keeps the creation in flight for the stop.
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          yield { dataJson: JSON.stringify({ type: 'session_status', session_status: { type: 'running' } }) };
          await new Promise(() => undefined);
        })(),
      }),
    });

    await app.start({ requestId: 'creation-1', requirements: '长任务' });
    const stopped = await app.stop('creation-1');

    expect(stopped).toEqual({ ok: true, success: true });
    expect(aborted).toEqual(['session-1']);
    expect(await app.get({ creationId: 'creation-1' })).toMatchObject({
      ok: true,
      creation: { status: 'interrupted' },
    });
  });

  it('removes an unfinished record', async () => {
    const { app } = await setup();

    await app.start({ requestId: 'creation-1', requirements: '可删除' });
    expect(await app.remove('creation-1')).toEqual({ ok: true, success: true });
    expect(await app.get({ creationId: 'creation-1' })).toEqual({
      ok: false,
      code: 'invalid_request',
    });

    await app.start({ requestId: 'creation-2', requirements: '同样可删除' });
    expect(await app.remove('creation-2')).toEqual({ ok: true, success: true });
  });

  it('reports source-empty and oversize references instead of inventing a prompt', async () => {
    const empty = await setup({ readMessages: async () => ({ messages: [] }) });
    expect(
      await empty.app.start({
        requestId: 'creation-empty',
        requirements: '',
        sourceSessionId: 'source-1',
      }),
    ).toEqual({ ok: false, code: 'source_empty' });

    const large = await setup({
      readMessages: async () => ({
        messages: [{ role: 'user', text: 'x'.repeat(100_001) }],
      }),
    });
    expect(
      await large.app.start({
        requestId: 'creation-large',
        requirements: '',
        sourceSessionId: 'source-1',
      }),
    ).toEqual({ ok: false, code: 'source_too_large' });
  });
});
