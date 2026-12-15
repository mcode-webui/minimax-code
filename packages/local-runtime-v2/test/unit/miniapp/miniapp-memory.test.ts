/**
 * Mini App memory decisions.
 *
 * These are the rules, not the process: tiers from Host-observed state, the
 * admission victim, pressure classification/debounce, and the coordinator's
 * stop calls. The Supervisor's own start/stop behavior is covered by its suite.
 */
import { describe, expect, it, vi } from 'vitest';

import { createProcessLocalMiniAppApplication } from '../../../src/application/session/process-local-miniapp-application.js';
import type { MiniAppStatus, MiniAppSupervisor } from '../../../src/service/miniapp/index.js';
import type { MiniAppPluginControl } from '../../../src/service/plugin-system/index.js';
import {
  admissionEvictionCandidates,
  classifyMiniAppMemoryPressure,
  classifyMiniAppTiers,
  createMiniAppHostRequestActivityTracker,
  createMiniAppMemoryCoordinator,
  createMiniAppMemoryHooks,
  debounceMiniAppMemoryPressure,
  deviceMiniAppCapacity,
  INITIAL_MINIAPP_PRESSURE_STATE,
  pressureReclaimCandidates,
} from '../../../src/service/miniapp/memory/index.js';

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  return { ...actual, totalmem: () => 8 * 1024 ** 3 };
});

const tiers = (input: Partial<Parameters<typeof classifyMiniAppTiers>[0]> = {}) =>
  classifyMiniAppTiers({
    nowMs: 1_000_000,
    runningPluginIds: ['normal', 'visible', 'busy', 'starting', 'active'],
    phaseOf: (pluginId) => (pluginId === 'starting' ? 'starting' : 'active'),
    isStarting: (pluginId) => pluginId === 'starting',
    startedAtMs: (pluginId) => (pluginId === 'starting' ? 999_999 : 1_000),
    heldForTurn: (pluginId) => pluginId === 'busy',
    activity: (pluginId) =>
      pluginId === 'active'
        ? { inFlight: 0, lastEndedAtMs: 999_999 }
        : { inFlight: 0 },
    recordedAttentionMs: () => undefined,
    tabs: [{ pluginId: 'visible', state: 'visible' as const }],
    ...input,
  });

describe('Mini App tiers', () => {
  it('protects visible, in-use, transitioning and recently active backends', () => {
    const byId = new Map(tiers().map((entry) => [entry.pluginId, entry]));

    expect(byId.get('visible')?.tier).toBe('foreground');
    expect(byId.get('busy')?.tier).toBe('foreground');
    expect(byId.get('starting')?.tier).toBe('foreground');
    expect(byId.get('active')?.tier).toBe('active');
    expect(byId.get('normal')?.tier).toBe('normal');
  });

  it('evicts only normal backends, least recently attended first', () => {
    const classified = [
      { pluginId: 'new', tier: 'normal' as const, lastAttendedAtMs: 900 },
      { pluginId: 'old', tier: 'normal' as const, lastAttendedAtMs: 100 },
      { pluginId: 'never', tier: 'normal' as const },
      { pluginId: 'busy', tier: 'foreground' as const, lastAttendedAtMs: 1 },
    ];

    expect(admissionEvictionCandidates(classified).map((entry) => entry.pluginId)).toEqual([
      'never',
      'old',
      'new',
    ]);
    expect(pressureReclaimCandidates({ pressure: 'normal' }, classified)).toEqual([]);
    expect(pressureReclaimCandidates({ pressure: 'moderate' }, classified)).toEqual([]);
    expect(
      pressureReclaimCandidates({ pressure: 'critical' }, classified).map((entry) => entry.pluginId),
    ).toEqual(['never', 'old', 'new']);
  });
});

describe('memory pressure', () => {
  it('classifies samples and debounces a lower reading', () => {
    expect(classifyMiniAppMemoryPressure({ source: 'sysctl', level: 4 })).toBe('critical');
    expect(classifyMiniAppMemoryPressure({ source: 'sysctl', level: 2 })).toBe('normal');
    expect(
      classifyMiniAppMemoryPressure({ source: 'available-bytes', availableBytes: 512 * 1024 ** 2 }),
    ).toBe('critical');
    expect(classifyMiniAppMemoryPressure({ source: 'unavailable' })).toBe('normal');

    expect(debounceMiniAppMemoryPressure(INITIAL_MINIAPP_PRESSURE_STATE, 'critical').level).toBe(
      'critical',
    );
    const first = debounceMiniAppMemoryPressure({ level: 'critical', lowerReadings: 0 }, 'normal');
    expect(first).toEqual({ level: 'critical', lowerReadings: 1 });
    expect(debounceMiniAppMemoryPressure(first, 'normal')).toEqual({ level: 'normal', lowerReadings: 0 });
  });
});

describe('the memory coordinator', () => {
  function coordinator(options: {
    running: readonly { pluginId: string; phase?: string; starting?: boolean }[];
    capacity?: number;
    stop?: (pluginId: string) => Promise<boolean>;
  }) {
    const stopped: string[] = [];
    const coordinator = createMiniAppMemoryCoordinator({
      capacity: options.capacity ?? 3,
      readRunning: async () => options.running,
      activity: () => ({ inFlight: 0 }),
      stop: async (pluginId) => {
        stopped.push(pluginId);
        return options.stop ? options.stop(pluginId) : true;
      },
      samplePressure: async () => ({ source: 'available-bytes', availableBytes: 512 * 1024 ** 2 }),
    });
    return { coordinator, stopped };
  }

  it('sleeps the least attended normal backend to admit at capacity', async () => {
    const { coordinator: memory, stopped } = coordinator({
      capacity: 2,
      running: [
        { pluginId: 'new', phase: 'active' },
        { pluginId: 'old', phase: 'active' },
      ],
    });
    memory.recordAttention('new');

    await memory.admit('incoming');

    expect(stopped).toEqual(['old']);
    expect(memory.isSlept('old')).toBe(true);
    expect(memory.isSlept('new')).toBe(false);
  });

  it('does not evict when a slot is free or only protected backends run', async () => {
    const free = coordinator({
      capacity: 3,
      running: [{ pluginId: 'one', phase: 'active' }],
    });
    await free.coordinator.admit('incoming');
    expect(free.stopped).toEqual([]);

    const protectedOnly = coordinator({
      capacity: 1,
      running: [{ pluginId: 'busy', phase: 'starting', starting: true }],
    });
    await protectedOnly.coordinator.admit('incoming');
    expect(protectedOnly.stopped).toEqual([]);
  });

  it('reclaims normal and active backends under critical pressure only', async () => {
    const { coordinator: memory, stopped } = coordinator({
      running: [
        { pluginId: 'normal', phase: 'active' },
        { pluginId: 'starting', phase: 'starting', starting: true },
      ],
    });

    await memory.sampleAndReclaim();

    expect(stopped).toEqual(['normal']);
  });

  it('skips a backend that refused to sleep for the skip window', async () => {
    const stop = vi.fn(async () => false);
    const { coordinator: memory, stopped } = coordinator({
      capacity: 1,
      running: [{ pluginId: 'one', phase: 'active' }],
      stop,
    });

    await memory.admit('incoming');
    await memory.admit('incoming-2');

    expect(stopped).toEqual(['one']);
  });

  it('keeps a visible tab protected from admission eviction and clears its sleep mark when seen', async () => {
    const { coordinator: memory, stopped } = coordinator({
      capacity: 1,
      running: [{ pluginId: 'shown', phase: 'active' }],
    });

    await memory.sampleAndReclaim();
    expect(stopped).toEqual(['shown']);
    expect(memory.isSlept('shown')).toBe(true);

    memory.reportSurfaces({ tabs: [{ pluginId: 'shown', state: 'visible' }] });
    expect(memory.isSlept('shown')).toBe(false);

    await memory.admit('incoming');
    expect(stopped).toEqual(['shown']);
  });

  it('holds mentioned backends for the turn and releases them when it settles', async () => {
    const { coordinator: memory, stopped } = coordinator({
      capacity: 1,
      running: [{ pluginId: 'held', phase: 'active' }],
    });

    memory.holdForTurn('turn-1', ['held']);
    await memory.admit('incoming');
    expect(stopped).toEqual([]);

    memory.releaseTurn('turn-1');
    await memory.admit('incoming-2');
    expect(stopped).toEqual(['held']);
  });
});

describe('Mini App request activity and memory hooks', () => {
  it('counts in-flight requests and records when the last one ended', () => {
    let now = 100;
    const activity = createMiniAppHostRequestActivityTracker({ nowMs: () => now });
    expect(activity.read('one')).toEqual({ inFlight: 0 });

    activity.requestStarted('one', 'tool.call');
    activity.requestStarted('one', 'tool.call');
    expect(activity.read('one')).toEqual({ inFlight: 2 });

    now = 250;
    activity.requestEnded('one', 'tool.call');
    activity.requestEnded('one', 'tool.call');
    expect(activity.read('one')).toEqual({ inFlight: 0, lastEndedAtMs: 250 });
    activity.requestEnded('missing', 'tool.call');
    expect(activity.read('missing')).toEqual({ inFlight: 0 });
  });

  it('forwards turn holds and releases through the late-bound hooks', () => {
    const hooks = createMiniAppMemoryHooks();
    hooks.holdForTurn({ turnId: 't', pluginIds: ['a'] });
    hooks.releaseTurn('t');
    const held: unknown[] = [];
    const released: string[] = [];
    hooks.bind({
      holdForTurn: (input) => held.push(input),
      releaseTurn: (turnId) => released.push(turnId),
    });
    hooks.holdForTurn({ turnId: 't2', pluginIds: ['b'] });
    hooks.holdForTurn({ turnId: 't3', pluginIds: ['app@official'] });
    hooks.releaseTurn('t2');
    expect(held).toEqual([
      { turnId: 't2', pluginIds: ['b'] },
      { turnId: 't3', pluginIds: ['app@official', 'app'] },
    ]);
    expect(released).toEqual(['t2']);
  });
});

describe('the Mini App application sleep lifecycle', () => {
  function applicationHarness() {
    const running = new Set<string>(['a', 'b', 'c']);
    const definitions = ['a', 'b', 'c', 'incoming'].map((pluginId) => ({
      pluginId,
      source: 'official' as const,
      candidate: { pluginId },
      accepted: { candidate: { pluginId } },
    }));
    const statusFor = (pluginId: string): MiniAppStatus => ({
      pluginId,
      phase: running.has(pluginId) ? 'active' : 'cold',
      retiringGenerationIds: [],
      leaseCount: 0,
      logs: [],
      ...(running.has(pluginId)
        ? {
            active: {
              pluginId,
              origin: 'http://127.0.0.1:43210',
              surfacePath: '/',
              processGeneration: `gen-${pluginId}`,
            },
          }
        : {}),
    });
    const statuses = new Map(definitions.map((entry) => [entry.pluginId, statusFor(entry.pluginId)]));
    const plugins = {
      listAvailableMiniApps: async () =>
        definitions.map(({ pluginId, source }) => ({ pluginId, source })),
      listInstalledMiniApps: async () =>
        definitions.map(({ pluginId, source }) => ({ pluginId, source })),
      listAcceptedMiniApps: () => definitions.map(({ accepted }) => accepted),
      isAcceptedMiniAppRunning: (pluginId: string) => running.has(pluginId),
      stopMiniApp: async ({ pluginId }: { pluginId: string }) => {
        running.delete(pluginId);
        statuses.set(pluginId, statusFor(pluginId));
      },
      activateMiniApp: async ({ pluginId }: { pluginId: string }) => {
        running.add(pluginId);
        statuses.set(pluginId, statusFor(pluginId));
      },
      restartMiniApp: async () => undefined,
      applyUpdateMiniApp: async () => undefined,
      listMiniAppPermissions: async (pluginId: string) => ({
        pluginId,
        source: 'official' as const,
        items: [],
      }),
    } as unknown as MiniAppPluginControl;
    const supervisor = {
      inspect: (pluginId?: string) =>
        [...statuses.values()].filter((status) => pluginId === undefined || status.pluginId === pluginId),
      launchCredential: (pluginId: string) => (running.has(pluginId) ? `credential-${pluginId}` : undefined),
      ownerClient: async () => undefined,
      stopElsewhere: async () => ({ stopped: true }),
    } as unknown as Pick<
      MiniAppSupervisor,
      'inspect' | 'launchCredential' | 'ownerClient' | 'stopElsewhere'
    >;
    const application = createProcessLocalMiniAppApplication(plugins, supervisor);
    if (!application) throw new Error('Mini App application was not composed');
    return { application, running };
  }

  it('reports an evicted backend as sleeping and resumes it on open', async () => {
    const { application } = applicationHarness();

    await application.open({ pluginId: 'incoming' });
    const afterAdmission = await application.list();
    expect(
      afterAdmission.miniApps.find((row) => row.pluginId === 'a')?.runtime.status,
    ).toBe('sleeping');
    expect(
      afterAdmission.miniApps.find((row) => row.pluginId === 'incoming')?.runtime.status,
    ).toBe('running');

    await application.open({ pluginId: 'a' });
    const afterResume = await application.list();
    expect(afterResume.miniApps.find((row) => row.pluginId === 'a')?.runtime.status).toBe(
      'running',
    );
    expect(afterResume.miniApps.find((row) => row.pluginId === 'b')?.runtime.status).toBe(
      'sleeping',
    );
  });

  it('stops calling a person-stopped backend sleeping', async () => {
    const { application } = applicationHarness();

    await application.open({ pluginId: 'incoming' });
    await application.stop({ pluginId: 'a' });
    const rows = await application.list();
    expect(rows.miniApps.find((row) => row.pluginId === 'a')?.runtime.status).toBe('stopped');
  });
});
