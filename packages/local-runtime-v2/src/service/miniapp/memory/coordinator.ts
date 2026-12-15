import {
  admissionEvictionCandidates,
  classifyMiniAppTiers,
  pressureReclaimCandidates,
  type MiniAppTierEntry,
} from './tiers.js';
import type { MiniAppVisibleSurface } from '@mavis/shared/miniapp-surface';
import {
  classifyMiniAppMemoryPressure,
  createPlatformMiniAppPressureSampler,
  debounceMiniAppMemoryPressure,
  INITIAL_MINIAPP_PRESSURE_STATE,
  type MiniAppMemoryPressure,
  type MiniAppMemorySample,
  type MiniAppPressureState,
} from './pressure.js';

const DEFAULT_SAMPLE_INTERVAL_MS = 5_000;
/** A unit that refused or failed to sleep is left alone this long. */
const FAILED_UNIT_SKIP_MS = 5 * 60_000;
/** Released turns remembered so a late hold for a settled turn is ignored. */
const RELEASED_TURN_MEMORY = 256;

export interface MiniAppMemoryRunning {
  readonly pluginId: string;
  readonly phase?: string;
  readonly startedAtMs?: number;
  readonly starting?: boolean;
}

export interface MiniAppMemoryCoordinatorOptions {
  readonly nowMs?: () => number;
  readonly samplePressure?: () => Promise<MiniAppMemorySample>;
  readonly scheduleInterval?: (delayMs: number, callback: () => void) => { cancel(): void };
  readonly sampleIntervalMs?: number;
  readonly capacity: number;
  readonly readRunning: () => Promise<readonly MiniAppMemoryRunning[]>;
  readonly activity: (pluginId: string) => {
    readonly inFlight: number;
    readonly lastEndedAtMs?: number;
  };
  /** Stop one backend; `true` when this call put it to sleep. */
  readonly stop: (pluginId: string) => Promise<boolean>;
  readonly logger?: { info(fields: Record<string, unknown>, message: string): void };
}

/**
 * Admission and memory-pressure decisions for Mini App backends.
 *
 * Capacity is the device's K_device. An open that would exceed it sleeps the
 * least recently attended `normal` backend first — the same rule Desktop uses to
 * free a slot for a person's request. Pressure reclaims whole apps only at
 * `critical`: Desktop's moderate policy reclaims hidden pages, and this Host has
 * no page unit to sleep.
 */
export class MiniAppMemoryCoordinator {
  private readonly nowMs: () => number;
  private readonly samplePressure: () => Promise<MiniAppMemorySample>;
  private readonly schedule: (delayMs: number, callback: () => void) => { cancel(): void };
  private readonly sampleIntervalMs: number;
  private readonly attendedAtMs = new Map<string, number>();
  private readonly holds = new Map<string, Set<string>>();
  private readonly releasedTurns = new Set<string>();
  private readonly sleptAtMs = new Map<string, number>();
  private readonly skipped = new Map<string, number>();
  private tabs: readonly MiniAppVisibleSurface[] = [];
  private pressureState: MiniAppPressureState = INITIAL_MINIAPP_PRESSURE_STATE;
  private timer: { cancel(): void } | undefined;
  private serial: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: MiniAppMemoryCoordinatorOptions) {
    this.nowMs = options.nowMs ?? Date.now;
    this.samplePressure =
      options.samplePressure ?? createPlatformMiniAppPressureSampler();
    this.schedule = options.scheduleInterval ?? defaultScheduleInterval;
    this.sampleIntervalMs = options.sampleIntervalMs ?? DEFAULT_SAMPLE_INTERVAL_MS;
  }

  /** Whether opening another backend needs a slot and who may give it up. */
  async admit(pluginId: string): Promise<void> {
    await this.enqueue(async () => {
      this.recordAttentionNow(pluginId);
      const running = await this.options.readRunning();
      if (running.some((entry) => entry.pluginId === pluginId)) return;
      if (running.length < this.options.capacity) return;
      const tiers = this.classify(running);
      const victim = admissionEvictionCandidates(tiers)[0];
      if (!victim) return;
      await this.sleep(victim.pluginId);
    });
  }

  /** Whether this backend was slept by the coordinator rather than stopped by a person. */
  isSlept(pluginId: string): boolean {
    return this.sleptAtMs.has(pluginId);
  }

  recordAttention(pluginId: string): void {
    if (this.closed) return;
    this.recordAttentionNow(pluginId);
    this.sleptAtMs.delete(pluginId);
    this.ensureLoop();
  }

  /** Visible again after a sleep: the row stops saying it is asleep. */
  noteRestored(pluginId: string): void {
    const sleptAtMs = this.sleptAtMs.get(pluginId);
    if (sleptAtMs === undefined) return;
    this.sleptAtMs.delete(pluginId);
    this.options.logger?.info(
      { event: 'miniapp.memory_restored', pluginId, sleptForMs: this.nowMs() - sleptAtMs },
      'Mini App restored after sleep',
    );
  }

  /** A person's own stop is not a sleep; the row must not keep claiming it is asleep. */
  clearSleep(pluginId: string): void {
    this.sleptAtMs.delete(pluginId);
  }

  /** Full snapshot of the tabs clients report as visible or hidden. */
  reportSurfaces(snapshot: { readonly tabs: readonly MiniAppVisibleSurface[] }): void {
    if (this.closed) return;
    this.tabs = snapshot.tabs;
    for (const tab of snapshot.tabs) {
      if (tab.state === 'visible') this.noteRestored(tab.pluginId);
    }
    this.ensureLoop();
  }

  holdForTurn(turnId: string, pluginIds: readonly string[]): void {
    if (pluginIds.length === 0 || this.closed || this.releasedTurns.has(turnId)) return;
    const holds = this.holds.get(turnId) ?? new Set<string>();
    for (const pluginId of pluginIds) holds.add(pluginId);
    this.holds.set(turnId, holds);
    this.ensureLoop();
  }

  releaseTurn(turnId: string): void {
    this.holds.delete(turnId);
    this.releasedTurns.delete(turnId);
    this.releasedTurns.add(turnId);
    if (this.releasedTurns.size > RELEASED_TURN_MEMORY) {
      const oldest = this.releasedTurns.values().next();
      if (!oldest.done) this.releasedTurns.delete(oldest.value);
    }
  }

  /** One pressure reading and the reclaim it justifies. */
  async sampleAndReclaim(): Promise<MiniAppMemoryPressure> {
    const sample = await this.samplePressure();
    const measured = classifyMiniAppMemoryPressure(sample);
    this.pressureState = debounceMiniAppMemoryPressure(this.pressureState, measured);
    if (this.pressureState.level === 'critical')
      await this.enqueue(async () => {
        const running = await this.options.readRunning();
        for (const entry of pressureReclaimCandidates(
          { pressure: this.pressureState.level },
          this.classify(running),
        ))
          await this.sleep(entry.pluginId);
      });
    return this.pressureState.level;
  }

  view(): readonly (MiniAppTierEntry & { readonly sleptAtMs?: number })[] {
    // The view is synchronous and advisory; callers that have a fresh running
    // set can pass it through `classify`.
    return [...this.sleptAtMs.entries()].map(([pluginId, sleptAtMs]) => ({
      pluginId,
      tier: 'normal' as const,
      sleptAtMs,
    }));
  }

  close(): void {
    this.closed = true;
    this.timer?.cancel();
    this.timer = undefined;
  }

  private classify(running: readonly MiniAppMemoryRunning[]): readonly MiniAppTierEntry[] {
    return classifyMiniAppTiers({
      nowMs: this.nowMs(),
      runningPluginIds: running.map((entry) => entry.pluginId),
      phaseOf: (pluginId) => running.find((entry) => entry.pluginId === pluginId)?.phase,
      isStarting: (pluginId) =>
        running.find((entry) => entry.pluginId === pluginId)?.starting === true,
      startedAtMs: (pluginId) =>
        running.find((entry) => entry.pluginId === pluginId)?.startedAtMs,
      heldForTurn: (pluginId) => [...this.holds.values()].some((set) => set.has(pluginId)),
      activity: this.options.activity,
      recordedAttentionMs: (pluginId) => this.attendedAtMs.get(pluginId),
      tabs: this.tabs,
    });
  }

  private async sleep(pluginId: string): Promise<void> {
    const skippedUntil = this.skipped.get(pluginId);
    if (skippedUntil !== undefined && this.nowMs() < skippedUntil) return;
    try {
      const slept = await this.options.stop(pluginId);
      if (!slept) {
        this.skipped.set(pluginId, this.nowMs() + FAILED_UNIT_SKIP_MS);
        return;
      }
      this.sleptAtMs.set(pluginId, this.nowMs());
      this.options.logger?.info(
        { event: 'miniapp.memory_sleep', pluginId },
        'Mini App backend put to sleep',
      );
    } catch {
      this.skipped.set(pluginId, this.nowMs() + FAILED_UNIT_SKIP_MS);
    }
  }

  private recordAttentionNow(pluginId: string): void {
    this.attendedAtMs.set(pluginId, this.nowMs());
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.serial.then(operation, operation);
    this.serial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private ensureLoop(): void {
    if (this.closed || this.timer) return;
    const tick = (): void => {
      if (this.closed) return;
      void this.sampleAndReclaim()
        .catch(() => undefined)
        .finally(() => {
          if (!this.closed) this.timer = this.schedule(this.sampleIntervalMs, tick);
        });
    };
    this.timer = this.schedule(this.sampleIntervalMs, tick);
  }
}

export function createMiniAppMemoryCoordinator(
  options: MiniAppMemoryCoordinatorOptions,
): MiniAppMemoryCoordinator {
  return new MiniAppMemoryCoordinator(options);
}

function defaultScheduleInterval(
  delayMs: number,
  callback: () => void,
): { cancel(): void } {
  const timer = setTimeout(callback, Math.max(0, delayMs));
  timer.unref();
  return { cancel: () => clearTimeout(timer) };
}
