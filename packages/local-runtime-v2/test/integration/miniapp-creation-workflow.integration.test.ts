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
import type { MiniAppCreation } from '@mavis/shared/miniapp-launchpad';

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0).reverse()) await dispose();
});

async function setup(
  overrides: Partial<MiniAppCreationWorkflowPorts> & {
    readonly accountId?: () => string | undefined;
  } = {},
): Promise<{
  app: MiniAppLaunchpadApplication;
  ports: MiniAppCreationWorkflowPorts;
  created: string[];
  aborted: string[];
  store: ReturnType<typeof initializeMiniAppLaunchpad>;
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
    hasPendingQuestion: async () => false,
    nowMs: () => 1_000,
    ...overrides,
  };
  const app = new MiniAppLaunchpadApplication(
    store,
    overrides.accountId ?? (() => 'alice'),
    new MiniAppCreationWorkflow(store, ports),
  );
  return { app, ports, created, aborted, store };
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

  it('keeps a Session waiting on an answer as waiting, not building', async () => {
    const { app } = await setup({
      // The turn ended without a terminal frame, so the record settles as a guess.
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          yield { dataJson: JSON.stringify({ type: 'session_status', session_status: { type: 'running' } }) };
        })(),
      }),
      getSession: async (sessionId) => ({
        sessionId,
        title: '来源任务',
        purpose: 'miniapp-authoring',
        statusType: 1,
      }),
      hasPendingQuestion: async () => true,
      // Started while a question is pending: the reconcile path must see the question.
      getSession: async (sessionId) => ({
        sessionId,
        title: '来源任务',
        purpose: 'miniapp-authoring',
        statusType: 1,
      }),
    });

    await app.start({ requestId: 'creation-1', requirements: '需要澄清' });
    await vi.waitFor(
      async () => {
        const listed = await app.list();
        expect(listed).toMatchObject({
          ok: true,
          state: { creations: [{ id: 'creation-1', status: 'waiting' }] },
        });
      },
      { timeout: 5_000 },
    );
  });

  it('reconciles a detail read instead of returning the persisted guess', async () => {
    const { app } = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          yield { dataJson: JSON.stringify({ type: 'session_status', session_status: { type: 'running' } }) };
        })(),
      }),
      getSession: async (sessionId) => ({
        sessionId,
        title: '来源任务',
        purpose: 'miniapp-authoring',
        statusType: 2,
      }),
    });

    await app.start({ requestId: 'creation-1', requirements: '会失败的回合' });
    await vi.waitFor(async () => {
      const detail = await app.get({ creationId: 'creation-1' });
      expect(detail).toMatchObject({ ok: true, creation: { status: 'failed' } });
    });
  });

  it('refuses to abort a Session that is not an authoring Session', async () => {
    const { app, aborted } = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          await new Promise(() => undefined);
        })(),
      }),
      getSession: async (sessionId) => ({
        sessionId,
        title: '不是创作会话',
        purpose: 'conversation',
        statusType: 1,
      }),
    });

    await app.start({ requestId: 'creation-1', requirements: '长任务' });

    expect(await app.stop('creation-1')).toEqual({ ok: false, code: 'invalid_request' });
    expect(aborted).toEqual([]);
  });

  it('refuses to stop or remove a creation while another runtime owns its active turn', async () => {
    const { app, aborted } = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          await new Promise(() => undefined);
        })(),
      }),
      getActiveTurn: async () => ({ ownedByOtherRuntime: true as const }),
    });

    await app.start({ requestId: 'creation-1', requirements: '另一个客户端正在创建' });

    expect(await app.stop('creation-1')).toEqual({ ok: false, code: 'busy' });
    expect(await app.remove('creation-1')).toEqual({ ok: false, code: 'busy' });
    expect(aborted).toEqual([]);
    expect(await app.get({ creationId: 'creation-1' })).toMatchObject({
      ok: true,
      creation: { status: 'building' },
    });
  });

  it('maps an abort refused for the owning runtime to busy without touching the record', async () => {
    const { app, aborted } = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          await new Promise(() => undefined);
        })(),
      }),
      abortSession: async (sessionId) => {
        aborted.push(sessionId);
        throw Object.assign(new Error('Session is running in another MCode process.'), {
          status: 409,
          key: 'local_session_busy',
        });
      },
    });

    await app.start({ requestId: 'creation-1', requirements: '跨进程竞态' });

    expect(await app.stop('creation-1')).toEqual({ ok: false, code: 'busy' });
    expect(await app.remove('creation-1')).toEqual({ ok: false, code: 'busy' });
    expect(aborted).toEqual(['session-1', 'session-1']);
    expect(await app.get({ creationId: 'creation-1' })).toMatchObject({
      ok: true,
      creation: { status: 'building' },
    });
  });

  it('does not reconcile over a shared creation while another runtime owns its turn', async () => {
    const { app, store } = await setup({
      getActiveTurn: async () => ({ ownedByOtherRuntime: true as const }),
      getSession: async (sessionId) => ({
        sessionId,
        purpose: 'miniapp-authoring',
        statusType: 0,
      }),
    });
    await store.transaction('alice', { kind: 'create', id: 'remote-1' }, async (state) => {
      (state.creations as MiniAppCreation[]).push({
        id: 'remote-1',
        pluginId: 'miniapp-remote',
        requirements: '另一个客户端创建',
        status: 'building',
        createdAt: 1_000,
        sessionId: 'session-remote',
      });
      await store.write('alice', state);
    });

    expect(await app.list()).toEqual({
      ok: true,
      state: {
        creations: [
          expect.objectContaining({ id: 'remote-1', status: 'building' }),
        ],
      },
    });
    expect(await app.get({ creationId: 'remote-1' })).toMatchObject({
      ok: true,
      creation: { status: 'building' },
    });
  });

  it('returns an existing shared creation to a second runtime with the same request id', async () => {
    const first = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          await new Promise(() => undefined);
        })(),
      }),
    });
    await first.app.start({ requestId: 'shared-1', requirements: '同一个需求' });
    const secondWorkflow = new MiniAppCreationWorkflow(first.store, {
      ...first.ports,
      createSession: async () => {
        throw new Error('a duplicate request must not create another Session');
      },
    });
    const second = new MiniAppLaunchpadApplication(
      first.store,
      () => 'alice',
      secondWorkflow,
    );

    expect(
      await second.start({ requestId: 'shared-1', requirements: '同一个需求' }),
    ).toMatchObject({ ok: true, creation: { id: 'shared-1', sessionId: 'session-1' } });
    expect(first.created).toEqual(['session-1']);
  });

  it('validates command shapes at the runtime layer', async () => {
    const { app, created } = await setup();

    expect(
      await app.start({ requestId: 'bad id!', requirements: 'x' }),
    ).toEqual({ ok: false, code: 'invalid_request' });
    expect(
      await app.start({ requestId: 'creation-1', requirements: 'x'.repeat(12_001) }),
    ).toEqual({ ok: false, code: 'invalid_request' });
    expect(await app.get({})).toEqual({ ok: false, code: 'invalid_request' });
    expect(await app.stop('bad id!')).toEqual({ ok: false, code: 'invalid_request' });
    expect(created).toEqual([]);
  });

  it('answers unavailable if the account changes after the workflow ran', async () => {
    let call = 0;
    // start entry and the transaction's pre-check see alice; the post-check sees bob.
    const { app, created } = await setup({
      accountId: () => {
        call += 1;
        return call <= 2 ? 'alice' : 'bob';
      },
    });

    expect(
      await app.start({ requestId: 'creation-1', requirements: '切换账号' }),
    ).toEqual({ ok: false, code: 'unavailable' });
    // The side effect happened before the post-check, which is exactly why the
    // check exists: the caller must not receive the previous account's record.
    expect(created).toEqual(['session-1']);
  });

  it('answers unavailable if the account changes while a stop runs', async () => {
    let account = 'alice';
    const { app, aborted } = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          await new Promise(() => undefined);
        })(),
      }),
      accountId: () => account,
      abortSession: async (sessionId) => {
        // The mutation runs first; the account changes before the post-check.
        aborted.push(sessionId);
        account = 'bob';
      },
    });

    await app.start({ requestId: 'creation-1', requirements: '长任务' });
    expect(await app.stop('creation-1')).toEqual({ ok: false, code: 'unavailable' });
    expect(aborted).toEqual(['session-1']);
  });

  it('still stops and removes when the authoring chat was deleted', async () => {
    const missing = () =>
      Object.assign(new Error('session not found'), { key: 'SESSION_NOT_FOUND' });
    const stopped = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          await new Promise(() => undefined);
        })(),
      }),
      getSession: async () => {
        throw missing();
      },
    });

    await stopped.app.start({ requestId: 'creation-1', requirements: '聊天被删' });
    expect(await stopped.app.stop('creation-1')).toEqual({ ok: true, success: true });
    expect(stopped.aborted).toEqual([]);
    expect(await stopped.app.get({ creationId: 'creation-1' })).toMatchObject({
      ok: true,
      creation: { status: 'interrupted' },
    });

    const removed = await setup({
      getSession: async () => {
        throw missing();
      },
    });
    await removed.app.start({ requestId: 'creation-1', requirements: '聊天被删' });
    expect(await removed.app.remove('creation-1')).toEqual({ ok: true, success: true });
    expect(await removed.app.get({ creationId: 'creation-1' })).toEqual({
      ok: false,
      code: 'invalid_request',
    });
  });

  it('settles a completed turn as waiting while a question is pending', async () => {
    const { app } = await setup({
      sendMessage: async () => ({
        ok: true as const,
        source: (async function* frames(): AsyncIterable<MiniAppCreationStreamFrame> {
          yield { dataJson: JSON.stringify({ type: 'session_status', session_status: { type: 'completed' } }) };
        })(),
      }),
      // The package is published, so without the pending question this would be ready.
      listAvailableApps: async () =>
        ({ some: () => true } as unknown) as readonly {
          readonly pluginId: string;
          readonly source: 'official' | 'local';
        }[],
      hasPendingQuestion: async () => true,
      // Started while a question is pending: the reconcile path must see the question.
      getSession: async (sessionId) => ({
        sessionId,
        title: '来源任务',
        purpose: 'miniapp-authoring',
        statusType: 1,
      }),
    });

    await app.start({ requestId: 'creation-1', requirements: '需要澄清' });
    await vi.waitFor(
      async () => {
        const detail = await app.get({ creationId: 'creation-1' });
        expect(detail).toMatchObject({ ok: true, creation: { status: 'waiting' } });
      },
      { timeout: 5_000 },
    );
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

describe('the Launchpad maintenance commands', () => {
  async function seed(
    store: Awaited<ReturnType<typeof setup>>['store'],
    overrides: Partial<MiniAppCreation> = {},
  ): Promise<MiniAppCreation> {
    const creation: MiniAppCreation = {
      id: 'creation-1',
      pluginId: 'saved-filters',
      requirements: '记住筛选条件并恢复',
      status: 'ready',
      createdAt: 1_000,
      sessionId: 'session-1',
      ...overrides,
    };
    await store.transaction(
      'alice',
      { kind: 'id', id: creation.id },
      async (state) => {
        (state.creations as MiniAppCreation[]).push(creation);
        await store.write('alice', state);
      },
    );
    return creation;
  }

  it('opens an existing authoring session and recovers only when asked', async () => {
    const archivedSessions: string[] = [];
    let archived = false;
    const { app, store, ports } = await setup({
      getSession: async (sessionId) => ({
        sessionId,
        title: 'Mini App · 记住筛选条件并恢复',
        purpose: 'miniapp-authoring',
        archived,
      }),
      archiveSession: async (sessionId) => {
        archivedSessions.push(sessionId);
        archived = false;
      },
    });
    await seed(store);

    expect(
      await app.maintain({ pluginId: 'saved-filters', recover: false }),
    ).toMatchObject({
      ok: true,
      creation: { id: 'creation-1', sessionId: 'session-1' },
    });
    expect(archivedSessions).toEqual([]);

    archived = true;
    expect(
      await app.maintain({ pluginId: 'saved-filters', recover: false }),
    ).toEqual({ ok: false, code: 'maintenance_archived' });
    expect(
      await app.maintain({ pluginId: 'saved-filters', recover: true }),
    ).toMatchObject({ ok: true, creation: { id: 'creation-1' } });
    expect(archivedSessions).toEqual(['session-1']);
    expect(ports.listAvailableApps).toBeDefined();
  });

  it('replaces a deleted maintenance session only for an existing local app', async () => {
    const sent: { sessionId: string; content: string }[] = [];
    const missingShared = await setup({
      getSession: async () => undefined,
      listAvailableApps: async () => [{ pluginId: 'saved-filters', source: 'official' }],
      sendMessage: async (sessionId, input) => {
        sent.push({ sessionId, content: input.content });
        return {
          ok: true as const,
          source: (async function* pending(): AsyncIterable<MiniAppCreationStreamFrame> {
            await new Promise(() => undefined);
          })(),
        };
      },
    });
    await seed(missingShared.store);
    expect(
      await missingShared.app.maintain({
        pluginId: 'saved-filters',
        recover: true,
      }),
    ).toEqual({ ok: false, code: 'maintenance_unavailable' });

    const local = await setup({
      getSession: async () => undefined,
      listAvailableApps: async () => [{ pluginId: 'saved-filters', source: 'local' }],
      sendMessage: async (sessionId, input) => {
        sent.push({ sessionId, content: input.content });
        return {
          ok: true as const,
          source: (async function* pending(): AsyncIterable<MiniAppCreationStreamFrame> {
            await new Promise(() => undefined);
          })(),
        };
      },
    });
    await seed(local.store, { sessionId: 'old-session' });
    expect(
      await local.app.maintain({ pluginId: 'saved-filters', recover: false }),
    ).toEqual({ ok: false, code: 'maintenance_missing' });
    const recovered = await local.app.maintain({
      pluginId: 'saved-filters',
      recover: true,
    });
    expect(recovered).toMatchObject({
      ok: true,
      creation: {
        id: 'creation-1',
        pluginId: 'saved-filters',
        status: 'ready',
        sessionId: 'session-1',
      },
    });
    expect(local.created).toEqual(['session-1']);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.sessionId).toBe('session-1');
    expect(sent[0]?.content).toContain('原维护对话已删除');
    expect(sent[0]?.content).toContain('saved-filters');
    expect(sent[0]?.content).toContain('记住筛选条件并恢复');
  });

  it('refuses a session with another purpose and a non-authoring app record', async () => {
    const wrongPurpose = await setup({
      getSession: async (sessionId) => ({
        sessionId,
        title: '普通会话',
        purpose: 'ordinary-chat',
      }),
    });
    await seed(wrongPurpose.store);
    expect(
      await wrongPurpose.app.maintain({
        pluginId: 'saved-filters',
        recover: true,
      }),
    ).toEqual({ ok: false, code: 'maintenance_unavailable' });

    const noSession = await setup();
    await seed(noSession.store, { sessionId: undefined });
    expect(
      await noSession.app.maintain({
        pluginId: 'saved-filters',
        recover: false,
      }),
    ).toEqual({ ok: false, code: 'maintenance_unavailable' });
  });

  it('validates maintenance arguments and preserves account checks', async () => {
    const { app } = await setup();
    expect(
      await app.maintain({ pluginId: 'Bad Plugin', recover: false }),
    ).toEqual({ ok: false, code: 'invalid_request' });
    expect(
      await app.maintain({ pluginId: 'saved-filters', recover: false }),
    ).toEqual({ ok: false, code: 'maintenance_unavailable' });
  });
});
