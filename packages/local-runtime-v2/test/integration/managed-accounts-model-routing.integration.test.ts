import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  CreatedLocalRuntimeHost,
  LocalRuntimeConfig,
} from '@mavis/local-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLocalRuntimeHostV2ForTest } from '../../src/runtime.js';
import type {
  BoundAuth,
  ManagedAccountsPort,
  ManagedAccountsSnapshot,
} from '../../src/service/model-system/managed-accounts-contract.js';

const hosts: CreatedLocalRuntimeHost[] = [];
const dataDirs: string[] = [];

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.apiHost.close().catch(() => undefined);
  for (const dir of dataDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

interface AccountsFixture {
  readonly snapshot: ManagedAccountsSnapshot;
  readonly port: ManagedAccountsPort;
  readonly tokens: Map<string, string>;
}

function accountsFixture(options: { readonly rejectFirstTokenA?: boolean } = {}): AccountsFixture {
  const snapshot: ManagedAccountsSnapshot = {
    revision: 4,
    activeRef: 'account-a',
    accounts: [
      { accountRef: 'account-a', displayName: 'Account A', status: 'ready' },
      { accountRef: 'account-b', displayName: 'Account B', status: 'ready' },
    ],
  };
  const tokens = new Map<string, string>([
    ['account-a', 'token-a-v1'],
    ['account-b', 'token-b-v1'],
  ]);
  const port: ManagedAccountsPort = {
    snapshot: vi.fn(async () => snapshot),
    bind: vi.fn(async (source, expectedRevision) => {
      if (expectedRevision !== undefined && expectedRevision !== snapshot.revision) {
        throw new Error('stale revision');
      }
      const accountRef = source.kind === 'pinned' ? source.accountRef : snapshot.activeRef;
      if (!accountRef) throw new Error('missing active account');
      return { accountRef, authorizationRevision: `rev-${accountRef}-1` };
    }),
    open: vi.fn(async (binding): Promise<BoundAuth> => ({
      binding,
      authContextGetter: () => ({
        accessToken: tokens.get(binding.accountRef),
        loginEpoch: `epoch-${binding.accountRef}`,
        realUserID: `uid-${binding.accountRef}`,
      }),
      authContextInvalidator: async (rejected) => {
        if (
          options.rejectFirstTokenA &&
          binding.accountRef === 'account-a' &&
          rejected === 'token-a-v1'
        ) {
          tokens.set('account-a', 'token-a-v2');
        }
      },
    })),
  };
  return { snapshot, port, tokens };
}

async function bootHost(
  managedAccounts: ManagedAccountsPort,
  options: {
    readonly fetchImpl?: typeof fetch;
    readonly modelSourceDefault?: 'managed';
  } = {},
) {
  const dataDir = await mkdtemp(join(tmpdir(), 'managed-accounts-routing-'));
  dataDirs.push(dataDir);
  await mkdir(join(dataDir, 'workspace'), { recursive: true });
  const config: LocalRuntimeConfig = {
    dataDir,
    defaultModel: 'minimax/MiniMax-M3',
    provider: {
      minimax: {
        name: 'MiniMax',
        ...(options.modelSourceDefault ? { api: 'openai-completions' } : {}),
        options: {
          authMode: 'managed-login',
          baseURL: 'https://agent.minimax.io/mavis/api/v1/llm/v1',
          apiKey: 'placeholder',
        },
        models: {
          'MiniMax-M3': {
            reasoning: true,
            thinking_config: { mode: 'switchable', default_value: 'true' },
            ...(options.modelSourceDefault
              ? {
                  limit: { context: 100_000, output: 4096 },
                  modalities: { input: ['text'], output: ['text'] },
                }
              : {}),
          },
          'MiniMax-M3.1': {
            reasoning: true,
            thinking_config: { mode: 'switchable', default_value: 'true' },
          },
        },
      },
    },
    custom_provider: {
      local: {
        name: 'Local',
        api: 'openai-completions',
        options: { baseURL: 'http://127.0.0.1:9/v1', apiKey: 'sk-local' },
        models: { localModel: {} },
      },
    },
  } as LocalRuntimeConfig;
  const host = await createLocalRuntimeHostV2ForTest({
    dataDir,
    runtimeOwnerKind: 'webui',
    capabilities: { cliEmbedded: true },
    configGetter: () => config,
    configSource: 'explicit',
    authContextGetter: () => undefined,
    managedAccounts,
    defaultWorkspaceDir: join(dataDir, 'workspace'),
    fetchImpl:
      options.fetchImpl ?? (async () => Response.json({ errorCode: 0, action: 1 })),
  });
  hosts.push(host);
  await host.ready;
  return host;
}

interface Receiver {
  readonly url: string;
  readonly requests: Array<{ readonly authorization?: string; readonly body: string }>;
  close(): Promise<void>;
}

async function startReceiver(options: { readonly rejectTokenA?: boolean } = {}): Promise<Receiver> {
  const requests: Array<{ readonly authorization?: string; readonly body: string }> = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
    });
    request.on('end', () => {
      const authorization =
        typeof request.headers.authorization === 'string'
          ? request.headers.authorization
          : undefined;
      requests.push({ ...(authorization ? { authorization } : {}), body });
      if (options.rejectTokenA && authorization === 'Bearer token-a-v1') {
        response.statusCode = 401;
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ error: { type: 'authentication_error' } }));
        return;
      }
      response.statusCode = 200;
      response.setHeader('content-type', 'text/event-stream');
      response.setHeader('cache-control', 'no-cache');
      if (request.headers['x-stub-format'] === 'anthropic') {
        const event = (name: string, payload: Record<string, unknown>) =>
          `event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`;
        response.write(
          event('message_start', {
            type: 'message_start',
            message: {
              id: 'msg_stub',
              type: 'message',
              role: 'assistant',
              model: 'MiniMax-M3',
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 10, output_tokens: 1 },
            },
          }),
        );
        response.write(
          event('content_block_start', {
            type: 'content_block_start',
            index: 0,
            content_block: { type: 'text', text: '' },
          }),
        );
        response.write(
          event('content_block_delta', {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'stub answer' },
          }),
        );
        response.write(event('content_block_stop', { type: 'content_block_stop', index: 0 }));
        response.write(
          event('message_delta', {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn', stop_sequence: null },
            usage: { output_tokens: 2 },
          }),
        );
        response.write(event('message_stop', { type: 'message_stop' }));
        response.end();
        return;
      }
      const frame = (delta: Record<string, unknown>, finishReason: string | null) =>
        `data: ${JSON.stringify({
          id: 'chatcmpl-stub',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'MiniMax-M3',
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`;
      response.write(frame({ role: 'assistant', content: 'stub answer' }, null));
      response.write(frame({}, 'stop'));
      response.write('data: [DONE]\n\n');
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('managed accounts model routing through the real runtime host', () => {
  it(
    'lists per-account model rows and persists pinned selection per session',
    async () => {
      const fixture = accountsFixture();
      const host = await bootHost(fixture.port);
      const cli = host.cliService;
      if (!cli) throw new Error('cliService unavailable');

      const rows = (await cli.listModels()) as Array<Record<string, unknown>>;
      const official = rows.filter((row) => row.providerId === 'minimax');
      expect(official.map((row) => row.modelSource)).toEqual([
        { kind: 'follow-active' },
        { kind: 'pinned', accountRef: 'account-a' },
        { kind: 'pinned', accountRef: 'account-b' },
        { kind: 'follow-active' },
        { kind: 'pinned', accountRef: 'account-a' },
        { kind: 'pinned', accountRef: 'account-b' },
      ]);
      expect(official[0]).toMatchObject({
        accountLabel: 'Account A',
        resolvedAccountRef: 'account-a',
        availability: 'candidate',
      });
      expect(official[0]?.available).toBeUndefined();
      expect(official[2]).toMatchObject({
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
        accountLabel: 'Account B',
        resolvedAccountRef: 'account-b',
        availability: 'candidate',
      });
      expect(official[2]?.available).toBeUndefined();
      const local = rows.filter((row) => row.providerId === 'custom_provider:local');
      expect(local).toHaveLength(1);
      expect(local[0]).toMatchObject({
        modelSource: { kind: 'provider-owned' },
        availability: 'available',
        available: true,
      });

      const created = await cli.createSession(
        {
          name: 'mavis',
          title: 'pinned B',
          model: {
            providerId: 'minimax',
            modelId: 'MiniMax-M3',
            modelSource: { kind: 'pinned', accountRef: 'account-b' },
          },
        } as never,
        {},
      );
      const sessionId = created.sessionId;
      if (!sessionId) throw new Error('session not created');
      expect(created.session?.model?.modelSource).toEqual({
        kind: 'pinned',
        accountRef: 'account-b',
      });

      const sessionRows = (await cli.listModels({ sessionId })) as Array<
        Record<string, unknown>
      >;
      const selected = sessionRows.filter((row) => row.selected);
      expect(selected).toHaveLength(1);
      expect(selected[0]).toMatchObject({
        modelId: 'MiniMax-M3',
        modelSource: { kind: 'pinned', accountRef: 'account-b' },
        accountLabel: 'Account B',
      });

      // Switching the active account does not rewrite a pinned session selection.
      fixture.snapshot.activeRef = 'account-a';
      const afterSwitch = (
        await cli.getSession({ id: sessionId })
      ) as { session?: { model?: { modelSource?: unknown } } };
      expect(afterSwitch.session?.model?.modelSource).toEqual({
        kind: 'pinned',
        accountRef: 'account-b',
      });

      // Selecting the local model replaces the source instead of inheriting the pin.
      await cli.selectModel({
        sessionId,
        providerId: 'custom_provider:local',
        modelId: 'localModel',
      });
      const localSelected = (
        await cli.getSession({ id: sessionId })
      ) as { session?: { model?: { modelSource?: unknown } } };
      expect(localSelected.session?.model?.modelSource).toEqual({ kind: 'provider-owned' });
    },
    120_000,
  );

  it(
    'binds concurrent turns to their accepted accounts and refreshes only the rejected account',
    async () => {
      const fixture = accountsFixture({ rejectFirstTokenA: true });
      const receiver = await startReceiver({ rejectTokenA: true });
      const seenUrls: string[] = [];
      const fetchImpl: typeof fetch = async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const url = request.url;
        seenUrls.push(`${request.method} ${url}`);
        if (url.includes('/content')) {
          return Response.json({ pass: true, safe: true, action: 1, errorCode: 0 });
        }
        if (url.includes('/chat/completions') || url.includes('/llm')) {
          const authorization = request.headers.get('authorization');
          const body = await request.text();
          const anthropic = url.endsWith('/messages');
          return globalThis.fetch(receiver.url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(anthropic ? { 'x-stub-format': 'anthropic' } : {}),
              ...(authorization ? { authorization } : {}),
            },
            body,
          });
        }
        return Response.json({ errorCode: 0, action: 1 });
      };
      try {
        const host = await bootHost(fixture.port, {
          fetchImpl,
          modelSourceDefault: 'managed',
        });
        const cli = host.cliService;
        if (!cli) throw new Error('cliService unavailable');
        const followSession = await cli.createSession(
          {
            name: 'mavis',
            title: 'follow active',
            model: {
              providerId: 'minimax',
              modelId: 'MiniMax-M3',
              modelSource: { kind: 'follow-active' },
            },
          } as never,
          {},
        );
        const pinnedSession = await cli.createSession(
          {
            name: 'mavis',
            title: 'pinned B',
            model: {
              providerId: 'minimax',
              modelId: 'MiniMax-M3',
              modelSource: { kind: 'pinned', accountRef: 'account-b' },
            },
          } as never,
          {},
        );
        const followId = followSession.sessionId;
        const pinnedId = pinnedSession.sessionId;
        if (!followId || !pinnedId) throw new Error('sessions not created');

        const turnFrames: Array<Record<string, unknown>> = [];
        const runTurn = async (sessionId: string, content: string) => {
          const result = await cli.sendMessage({ id: sessionId, content });
          if (!result.ok) throw new Error(`send failed: ${JSON.stringify(result)}`);
          for await (const frame of result.source) {
            turnFrames.push(frame as unknown as Record<string, unknown>);
          }
        };
        await Promise.all([
          runTurn(followId, 'prompt-follow-first'),
          runTurn(pinnedId, 'prompt-pinned-first'),
        ]);

        const findRequest = (prompt: string) => {
          const matches = receiver.requests.filter((entry) => entry.body.includes(prompt));
          if (matches.length === 0) {
            throw new Error(
              `no receiver request for ${prompt}: urls=${JSON.stringify(seenUrls)} frames=${JSON.stringify(turnFrames).slice(0, 2000)}`,
            );
          }
          return matches[0];
        };
        // Follow-active started on account A (with a 401 retry inside A's round);
        // pinned stayed on B. Neither turn ever sent using the other account's token.
        const followRequest = findRequest('prompt-follow-first');
        const pinnedRequest = findRequest('prompt-pinned-first');
        expect(pinnedRequest.authorization).toBe('Bearer token-b-v1');
        const followTokens = new Set(
          receiver.requests
            .filter((entry) => entry.body.includes('prompt-follow-first'))
            .map((entry) => entry.authorization),
        );
        expect([...followTokens].sort()).toEqual(['Bearer token-a-v1', 'Bearer token-a-v2']);
        const pinnedTokens = new Set(
          receiver.requests
            .filter((entry) => entry.body.includes('prompt-pinned-first'))
            .map((entry) => entry.authorization),
        );
        expect([...pinnedTokens]).toEqual(['Bearer token-b-v1']);

        // Switching the active account changes future follow-active turns, while
        // the pinned session keeps its original account.
        fixture.snapshot.activeRef = 'account-b';
        await runTurn(followId, 'prompt-follow-after-switch');
        await runTurn(pinnedId, 'prompt-pinned-after-switch');
        expect(findRequest('prompt-follow-after-switch').authorization).toBe(
          'Bearer token-b-v1',
        );
        expect(findRequest('prompt-pinned-after-switch').authorization).toBe(
          'Bearer token-b-v1',
        );
        expect(
          receiver.requests.some(
            (entry) =>
              entry.body.includes('prompt-pinned') &&
              entry.authorization?.includes('token-a'),
          ),
        ).toBe(false);
      } finally {
        await receiver.close();
      }
    },
    120_000,
  );

  it(
    'pins scheduled tasks to the creation account and executes them through the real session entry',
    async () => {
      const fixture = accountsFixture();
      const receiver = await startReceiver();
      const fetchImpl: typeof fetch = async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const url = request.url;
        if (url.includes('/content')) {
          return Response.json({ pass: true, safe: true, action: 1, errorCode: 0 });
        }
        if (url.includes('/chat/completions') || url.includes('/llm')) {
          const authorization = request.headers.get('authorization');
          const body = await request.text();
          const anthropic = url.endsWith('/messages');
          return globalThis.fetch(receiver.url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(anthropic ? { 'x-stub-format': 'anthropic' } : {}),
              ...(authorization ? { authorization } : {}),
            },
            body,
          });
        }
        return Response.json({ errorCode: 0, action: 1 });
      };
      try {
        const host = await bootHost(fixture.port, {
          fetchImpl,
          modelSourceDefault: 'managed',
        });
        const cli = host.cliService;
        if (!cli) throw new Error('cliService unavailable');
        const created = await cli.createCronTask({
          name: 'pinned scheduled task',
          agentName: 'mavis',
          schedule: { kind: 'recurring', expression: '0 0 1 1 *' },
          prompt: 'prompt-cron-pinned',
          sessionTarget: { mode: 'new' },
          model: 'minimax/MiniMax-M3',
          modelSource: { kind: 'follow-active' },
          expectedAccountRevision: fixture.snapshot.revision,
        });
        expect(created.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-a' });

        // A prompt edit keeps the fixed source.
        const edited = await cli.updateCronTask({
          cronId: created.cronId,
          prompt: 'prompt-cron-pinned-edited',
          expectedAccountRevision: fixture.snapshot.revision,
        });
        expect(edited.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-a' });

        // Switching the active account after creation must not redirect the task.
        fixture.snapshot.activeRef = 'account-b';
        fixture.snapshot.revision += 1;

        const run = await cli.runCronTaskNow(created.cronId);
        expect(run.cronId).toBe(created.cronId);
        expect(run.sessionId).toBeTypeOf('string');
        const deadline = Date.now() + 15_000;
        while (
          !receiver.requests.some((entry) => entry.body.includes('prompt-cron-pinned-edited')) &&
          Date.now() < deadline
        ) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const request = receiver.requests.find((entry) =>
          entry.body.includes('prompt-cron-pinned-edited'),
        );
        if (!request) {
          throw new Error('scheduled task never reached the controlled model receiver');
        }
        expect(request.authorization).toBe('Bearer token-a-v1');
        expect(
          receiver.requests.some(
            (entry) =>
              entry.body.includes('prompt-cron-pinned-edited') &&
              entry.authorization === 'Bearer token-b-v1',
          ),
        ).toBe(false);

        const sessionView = (await cli.getSession({
          id: run.sessionId ?? '',
        })) as {
          readonly session?: {
            readonly model?: {
              readonly modelSource?: unknown;
            };
          };
        };
        expect(sessionView.session?.model?.modelSource).toEqual({
          kind: 'pinned',
          accountRef: 'account-a',
        });
        // Readback through the CLI list keeps the source.
        const listed = cli.listCronTasks().items.find((item) => item.cronId === created.cronId);
        expect(listed?.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-a' });

        // A fixed target session owned by another account is re-bound by the task's fixed source.
        const fixedSession = await cli.createSession(
          {
            name: 'mavis',
            title: 'fixed target',
            model: {
              providerId: 'minimax',
              modelId: 'MiniMax-M3',
              modelSource: { kind: 'pinned', accountRef: 'account-b' },
            },
          } as never,
          {},
        );
        const fixedSessionId = fixedSession.sessionId;
        if (!fixedSessionId) throw new Error('fixed session not created');
        const fixedTask = await cli.createCronTask({
          name: 'fixed session task',
          agentName: 'mavis',
          schedule: { kind: 'recurring', expression: '0 0 1 1 *' },
          prompt: 'prompt-cron-fixed-session',
          sessionTarget: { mode: 'sessionId', sessionId: fixedSessionId },
          model: 'minimax/MiniMax-M3',
          modelSource: { kind: 'pinned', accountRef: 'account-a' },
        });
        expect(fixedTask.modelSource).toEqual({ kind: 'pinned', accountRef: 'account-a' });
        await cli.runCronTaskNow(fixedTask.cronId);
        const fixedDeadline = Date.now() + 15_000;
        while (
          !receiver.requests.some((entry) => entry.body.includes('prompt-cron-fixed-session')) &&
          Date.now() < fixedDeadline
        ) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const fixedRequest = receiver.requests.find((entry) =>
          entry.body.includes('prompt-cron-fixed-session'),
        );
        if (!fixedRequest) {
          throw new Error('fixed-session scheduled task never reached the controlled receiver');
        }
        expect(fixedRequest.authorization).toBe('Bearer token-a-v1');
        const reboundSession = (await cli.getSession({
          id: fixedSessionId,
        })) as {
          readonly session?: {
            readonly model?: {
              readonly modelSource?: unknown;
            };
          };
        };
        expect(reboundSession.session?.model?.modelSource).toEqual({
          kind: 'pinned',
          accountRef: 'account-a',
        });
      } finally {
        await receiver.close();
      }
    },
    120_000,
  );
});
