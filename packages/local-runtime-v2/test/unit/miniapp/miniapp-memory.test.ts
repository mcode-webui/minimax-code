/**
 * Mini App memory decisions.
 *
 * These are the rules, not the process: tiers from Host-observed state, the
 * admission victim, pressure classification/debounce, and the coordinator's
 * stop calls. The Supervisor's own start/stop behavior is covered by its suite.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  admissionEvictionCandidates,
  classifyMiniAppMemoryPressure,
  classifyMiniAppTiers,
  createMiniAppMemoryCoordinator,
  debounceMiniAppMemoryPressure,
  deviceMiniAppCapacity,
  INITIAL_MINIAPP_PRESSURE_STATE,
  pressureReclaimCandidates,
} from '../../../src/service/miniapp/memory/index.js';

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
      heldForTurn: () => false,
      activity: () => ({ inFlight: 0 }),
      tabs: () => [],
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
});
