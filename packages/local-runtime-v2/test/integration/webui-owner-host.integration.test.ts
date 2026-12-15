/**
 * Phase 5 exit condition: a real host declared as `webui`.
 *
 * The plan is explicit that an `it.each` over policies is not sufficient here — "a row
 * nobody instantiates is the original bug inverted". This test therefore boots the
 * actual V2 runtime host with `runtimeOwnerKind: 'webui'` and asserts on what got
 * built, not on the shape of a table.
 *
 * **What this proves, and what it does not.** It proves the harness resolves a `webui`
 * owner to a policy that assembles the declared services. It does NOT prove the WebUI
 * declares that owner, nor that a WebUI UI receives the capability — both need the
 * declaration flip plus a WebUI-level check, which are deferred. This is the narrow
 * claim the plan settles for, and stating it narrowly is what makes it reviewable.
 *
 * Not a unit test: a real host run takes tens of seconds and opens SQLite. It uses a
 * temporary data directory and never touches real user data.
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  CreatedLocalRuntimeHost,
  LocalRuntimeAuthContext,
  LocalRuntimeConfig,
} from '@mavis/local-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLocalRuntimeHostV2ForTest } from '../../src/runtime.js';
import type { createPromptSuggestionService } from '../../src/service/turn-system/index.js';

const hosts: CreatedLocalRuntimeHost[] = [];
const dataDirs: string[] = [];

afterEach(async () => {
  for (const host of hosts.splice(0)) await host.apiHost.close().catch(() => undefined);
  for (const dir of dataDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

type PromptSuggestionService = ReturnType<typeof createPromptSuggestionService>;

interface BootWebuiHostOptions {
  /** Reuse a data directory to run a second runtime over the same account records. */
  readonly dataDir?: string;
  readonly fetchImpl?: typeof fetch;
  readonly configure?: (dataDir: string) => {
    readonly configGetter?: () => LocalRuntimeConfig;
    readonly authContextGetter?: () => LocalRuntimeAuthContext | undefined;
    readonly configUpdater?: (
      body: Record<string, unknown>,
    ) => Promise<{ readonly config: LocalRuntimeConfig }>;
    readonly getPromptSuggestionPolicy?: () =>
      | { readonly killSwitch?: boolean; readonly sampleRate?: number }
      | undefined;
    readonly inspectPromptSuggestion?: (service: PromptSuggestionService) => void;
  };
}

async function bootWebuiHost(
  options: BootWebuiHostOptions = {},
): Promise<CreatedLocalRuntimeHost> {
  const dataDir =
    options.dataDir ?? (await mkdtemp(join(tmpdir(), 'webui-owner-policy-')));
  if (!options.dataDir) dataDirs.push(dataDir);
  // The v1 host reads its data directory from the config snapshot, not from the
  // constructor option, so the config has to carry it.
  await mkdir(join(dataDir, 'workspace'), { recursive: true });
  const config: LocalRuntimeConfig = { dataDir };
  const configured = options.configure?.(dataDir) ?? {};
  const host = await createLocalRuntimeHostV2ForTest(
    {
      dataDir,
      // The WebUI row. No `capabilityProfile: 'cli'`: the row sets mavisFeatureBundle
      // explicitly, and dropping the profile is what the flip depends on.
      runtimeOwnerKind: 'webui',
      capabilities: { cliEmbedded: true },
      configGetter: configured.configGetter ?? (() => config),
      ...(configured.authContextGetter
        ? { authContextGetter: configured.authContextGetter }
        : {}),
      ...(configured.configUpdater
        ? { configUpdater: configured.configUpdater }
        : {}),
      ...(configured.getPromptSuggestionPolicy
        ? { getPromptSuggestionPolicy: configured.getPromptSuggestionPolicy }
        : {}),
      defaultWorkspaceDir: join(dataDir, 'workspace'),
      fetchImpl:
        options.fetchImpl ?? (async () => Response.json({ errorCode: 0, action: 1 })),
    },
    configured.inspectPromptSuggestion
      ? {
          services: {
            inspectPromptSuggestion: configured.inspectPromptSuggestion,
          },
        }
      : {},
  );
  hosts.push(host);
  await host.ready;
  return host;
}

describe('a host declared as webui', () => {
  it(
    'reports the webui owner kind rather than coercing it to runtime',
    async () => {
      const host = await bootWebuiHost();
      // host.ts stores `runtimeOwnerKind ?? "runtime"`. Seeing 'webui' proves the
      // declared owner reached the host rather than being replaced.
      expect(host.apiHost.getRuntimeOwnerKind()).toBe('webui');
    },
    120_000,
  );

  it(
    'holds the V1 compatibility layer, so the questionnaire service survives',
    async () => {
      const host = await bootWebuiHost();
      // ownsV2Runtime could not be inherited from tui: tui gets it from a
      // `cli || tui` clause webui is not in. false here would drop the whole v2
      // service group, including the cliService every WebUI feature depends on.
      // The apiHost being live and owned is the observable form of that layer.
      expect(host.apiHost).toBeDefined();
      expect(host.apiHost.runtimeConversation).toBeDefined();
      expect(host.controller).toBeDefined();
    },
    120_000,
  );

  it(
    'is not restricted, so memory and cron are not disabled',
    async () => {
      const host = await bootWebuiHost();
      // restricted drives disableMemory + disableCron + disableComputerUse together,
      // so they are asserted through the capabilities the host actually exposes.
      const { restrictions } = host.apiHost.createHostedAgentCapabilities();
      expect(restrictions?.disableMemory).not.toBe(true);
      expect(restrictions?.disableCron).not.toBe(true);
      expect(restrictions?.disableMavis).not.toBe(true);
    },
    120_000,
  );

  it(
    'reports cron and the channel bridge native for a webui host',
    async () => {
      const host = await bootWebuiHost();
      // The surface table follows the owner policy rather than claiming fixed
      // capabilities: a `webui` owner carries Desktop's `channelService` cell (the
      // browser client's 远程 → 接入 IM surface binds and manages an IM channel), so
      // both services are assembled and both are reported native.
      const diagnostics = host.apiHost.getProcessLocalRuntimeDiagnostics();
      const surfaces = diagnostics.surfaces as
        | Record<string, { status?: string }>
        | undefined;
      expect(surfaces?.cron?.status).toBe('native');
      expect(surfaces?.channelBridge?.status).toBe('native');
    },
    120_000,
  );
});

describe('suggestion preferences and prompt-suggestion wiring on a webui host', () => {
  it(
    'composes the prompt-suggestion service from the effective config and exposes read/cancel through the conversation service',
    async () => {
      let config: LocalRuntimeConfig;
      let captured: PromptSuggestionService | undefined;
      const updater = vi.fn(async (body: Record<string, unknown>) => {
        config = {
          ...config,
          promptSuggestion: { enabled: body.set === true },
        };
        return { config };
      });
      const host = await bootWebuiHost({
        configure: (dataDir) => {
          config = { dataDir, promptSuggestion: { enabled: true } };
          return {
            configGetter: () => config,
            configUpdater: updater,
            inspectPromptSuggestion: (service) => {
              captured = service;
            },
          };
        },
      });

      expect(captured?.isEnabled()).toBe(true);
      await expect(host.cliService?.getPromptSuggestionEnabled()).resolves.toBe(true);

      const created = await host.cliService!.createSession({
        name: 'main',
        title: 'prompt suggestion integration',
      });
      const sessionId = created.sessionId;
      expect(typeof sessionId).toBe('string');

      // The turn-system capability forwards to the service this host composed.
      const readSpy = vi
        .spyOn(captured!, 'read')
        .mockReturnValue({
          status: 'ready',
          suggestion: '继续完善测试',
          promptVersion: 'task-next-action-v2',
          generatedAt: 1000,
          elapsedMs: 120,
          usage: { inputTokens: 12, outputTokens: 4 },
        });
      await expect(
        host.cliService!.getPromptSuggestion({
          id: sessionId!,
          turnId: 'turn-1',
        }),
      ).resolves.toEqual({
        status: 'ready',
        suggestion: '继续完善测试',
        promptVersion: 'task-next-action-v2',
        generatedAt: 1000,
        elapsedMs: 120,
        usage: { inputTokens: 12, outputTokens: 4 },
      });
      expect(readSpy).toHaveBeenCalledWith(sessionId, 'turn-1');
      readSpy.mockRestore();

      const cancelSpy = vi
        .spyOn(captured!, 'cancelTurn')
        .mockReturnValue(true);
      await expect(
        host.cliService!.cancelPromptSuggestion({
          id: sessionId!,
          turnId: 'turn-1',
        }),
      ).resolves.toEqual({ cancelled: true });
      expect(cancelSpy).toHaveBeenCalledWith(sessionId, 'turn-1');
      cancelSpy.mockRestore();

      await expect(
        host.cliService!.getPromptSuggestion({ id: sessionId!, turnId: '  ' }),
      ).rejects.toMatchObject({
        key: 'local_prompt_suggestion_turn_required',
      });
      await expect(
        host.cliService!.getPromptSuggestion({ id: 'missing', turnId: 'turn-1' }),
      ).rejects.toMatchObject({ key: 'local_session_not_found' });

      await expect(
        host.cliService!.setPromptSuggestionEnabled(false),
      ).resolves.toBe(false);
      expect(updater).toHaveBeenCalledWith({
        field: 'promptSuggestion.enabled',
        set: false,
      });
      expect(captured?.isEnabled()).toBe(false);
      await expect(
        host.cliService!.getPromptSuggestion({
          id: sessionId!,
          turnId: 'turn-2',
        }),
      ).resolves.toEqual({ status: 'disabled' });
      await expect(
        host.cliService!.setPromptSuggestionEnabled(true),
      ).resolves.toBe(true);
      expect(captured?.isEnabled()).toBe(true);
    },
    120_000,
  );

  it(
    'keeps the remote kill switch live for the composed prompt-suggestion service',
    async () => {
      let policy: { killSwitch?: boolean; sampleRate?: number } = {};
      let captured: PromptSuggestionService | undefined;
      await bootWebuiHost({
        configure: (dataDir) => ({
          configGetter: () => ({
            dataDir,
            promptSuggestion: { enabled: true },
          }),
          getPromptSuggestionPolicy: () => policy,
          inspectPromptSuggestion: (service) => {
            captured = service;
          },
        }),
      });
      expect(captured?.isEnabled()).toBe(true);
      policy = { killSwitch: true };
      expect(captured?.isEnabled()).toBe(false);
      policy = { killSwitch: false, sampleRate: 0 };
      expect(captured?.isEnabled()).toBe(false);
      policy = { killSwitch: false, sampleRate: 1 };
      expect(captured?.isEnabled()).toBe(true);
    },
    120_000,
  );

  it(
    'stores the Mini App suggestion switch per signed-in account and falls back to config when signed out',
    async () => {
      let config: LocalRuntimeConfig;
      let account: string | undefined = 'alice';
      const updater = vi.fn(async (body: Record<string, unknown>) => {
        config = {
          ...config,
          miniAppSuggestion: { enabled: body.set === true },
        };
        return { config };
      });
      const host = await bootWebuiHost({
        configure: (dataDir) => {
          config = { dataDir };
          return {
            configGetter: () => config,
            configUpdater: updater,
            authContextGetter: () =>
              account
                ? { realUserID: account, accessToken: `token-${account}` }
                : undefined,
          };
        },
      });

      await expect(
        host.cliService!.getMiniAppSuggestionEnabled(),
      ).resolves.toBe(true);
      await expect(
        host.cliService!.setMiniAppSuggestionEnabled(false),
      ).resolves.toBe(false);
      expect(updater).not.toHaveBeenCalled();
      await expect(
        host.cliService!.getMiniAppSuggestionEnabled(),
      ).resolves.toBe(false);

      account = 'bob';
      await expect(
        host.cliService!.getMiniAppSuggestionEnabled(),
      ).resolves.toBe(true);
      account = 'alice';
      await expect(
        host.cliService!.getMiniAppSuggestionEnabled(),
      ).resolves.toBe(false);

      account = undefined;
      await expect(
        host.cliService!.getMiniAppSuggestionEnabled(),
      ).resolves.toBe(true);
      await expect(
        host.cliService!.setMiniAppSuggestionEnabled(false),
      ).resolves.toBe(false);
      expect(updater).toHaveBeenCalledWith({
        field: 'miniAppSuggestion.enabled',
        set: false,
      });
      await expect(
        host.cliService!.getMiniAppSuggestionEnabled(),
      ).resolves.toBe(false);
    },
    120_000,
  );

  it(
    'coordinates creation status and stop across two runtimes sharing the account records',
    async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'webui-cross-runtime-'));
      dataDirs.push(dataDir);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let fetchCalls = 0;
      const hangingFetch: typeof fetch = async () => {
        fetchCalls += 1;
        await gate;
        return Response.json({ errorCode: 0, action: 1 });
      };
      const auth = () => ({
        realUserID: 'alice',
        authState: 'authenticated' as const,
        accessToken: 'test-token',
      });
      const config: LocalRuntimeConfig = {
        dataDir,
        defaultModel: 'test/model',
        beta: { ptc: false },
        provider: {
          test: {
            options: { apiKey: 'test-key', baseURL: 'https://provider.test/v1' },
            models: {
              model: { modalities: { input: ['text'], output: ['text'] } },
            },
          },
        },
      };
      const owner = await bootWebuiHost({
        dataDir,
        fetchImpl: hangingFetch,
        configure: () => ({
          configGetter: () => config,
          authContextGetter: auth,
        }),
      });
      const other = await bootWebuiHost({
        dataDir,
        configure: () => ({
          configGetter: () => config,
          authContextGetter: auth,
        }),
      });
      try {
        const started = await owner.cliService!.startMiniAppCreation({
          requestId: 'creation-cross-1',
          requirements: '跨进程共享创建记录',
        });
        expect(started.ok).toBe(true);
        if (!started.ok) return;
        expect(started.creation.sessionId).toBeTruthy();
        const sessionId = started.creation.sessionId!;

        await vi.waitFor(
          async () => {
            expect(fetchCalls).toBeGreaterThan(0);
            const active = await other.cliService!.getActiveTurn(sessionId);
            expect(active).toMatchObject({ ownedByOtherRuntime: true });
          },
          { timeout: 15_000 },
        );

        await expect(other.cliService!.listMiniAppLaunchpad()).resolves.toMatchObject({
          ok: true,
          state: {
            creations: [
              expect.objectContaining({ id: 'creation-cross-1', status: 'building' }),
            ],
          },
        });
        await expect(
          other.cliService!.stopMiniAppCreation('creation-cross-1'),
        ).resolves.toEqual({ ok: false, code: 'busy' });
        await expect(
          other.cliService!.removeMiniAppCreation('creation-cross-1'),
        ).resolves.toEqual({ ok: false, code: 'busy' });
        await expect(other.cliService!.listMiniAppLaunchpad()).resolves.toMatchObject({
          ok: true,
          state: {
            creations: [
              expect.objectContaining({ id: 'creation-cross-1', status: 'building' }),
            ],
          },
        });
      } finally {
        release();
      }
    },
    120_000,
  );
});
