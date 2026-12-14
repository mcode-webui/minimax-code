import { describe, expect, it, vi } from 'vitest';

import { AutoUpdater, AUTO_SYNC_FIRST_TICK_MS } from './auto-updater.js';

describe('marketplace auto sync scheduling', () => {
  it('syncs a due marketplace once per interval and stops after dispose', async () => {
    vi.useFakeTimers();
    try {
      const sync = vi.fn(async () => undefined);
      const candidates = vi.fn(async () => [{ name: 'team-tools' }]);
      const updater = new AutoUpdater(
        { candidates, sync },
        { now: () => Date.now(), onError: () => undefined },
      );

      updater.start();
      expect(sync).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(AUTO_SYNC_FIRST_TICK_MS);
      expect(sync).toHaveBeenCalledTimes(1);

      // A second tick inside the minimum interval does not sync again.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sync).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(sync).toHaveBeenCalledTimes(2);

      await updater.dispose();
      const callsAtDispose = sync.mock.calls.length;
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(sync).toHaveBeenCalledTimes(callsAtDispose);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a failed attempt counting against the interval', async () => {
    vi.useFakeTimers();
    try {
      const sync = vi.fn(async () => {
        throw new Error('unreachable');
      });
      const errors: unknown[] = [];
      const updater = new AutoUpdater(
        { candidates: async () => [{ name: 'team-tools' }], sync },
        { now: () => Date.now(), onError: (error) => errors.push(error) },
      );

      updater.start();
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_FIRST_TICK_MS);
      expect(sync).toHaveBeenCalledTimes(1);
      expect(errors).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(sync).toHaveBeenCalledTimes(1);

      await updater.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
