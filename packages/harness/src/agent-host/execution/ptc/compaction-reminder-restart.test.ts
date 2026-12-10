import { describe, expect, it } from 'vitest';

import { createPtcCompactionReminderRestorer } from './compaction-reminder.js';

/**
 * §4.2 restart acceptance: the durable marker survives the process and the
 * post-restart request carries the reminder exactly once.
 *
 * A fresh restorer instance with the persisted history is the in-process
 * analogue of a restarted host: the marker is already in canonical messages, so
 * the hook must not append a second one, and a marker that is missing in a fresh
 * compaction window is appended once and only once.
 */
const REMINDER =
  'PTC is enabled for this turn. These tools are only callable inside run_code in this turn: read, bash.';

const summary = {
  role: 'compactionSummary',
  summary: 'Earlier: the parser was located.',
  tokensBefore: 90_000,
  timestamp: 0,
} as never;

function input(messages: readonly unknown[], phase: 'iteration' | 'initial' = 'iteration') {
  return {
    sessionId: 'mvs_ptc_restart',
    turnId: 'turn-1',
    phase,
    messages,
    canonicalMessages: messages,
    model: {},
    thinkingLevel: 'off',
  } as never;
}

describe('PTC compaction reminder across a restart', () => {
  it('appends the marker once, then never again from a fresh restorer', async () => {
    const first = createPtcCompactionReminderRestorer('mvs_ptc_restart', REMINDER);
    expect(first).toBeDefined();
    const decision = await first!.afterCompaction(input([summary]));
    expect(decision?.type).toBe('appendMessage');
    if (decision?.type !== 'appendMessage') return;
    const marker = decision.message;
    expect((marker as { customType?: string }).customType).toBe('ptc_compaction_reminder');

    // Restart: a new restorer over history that already holds the marker.
    const restarted = createPtcCompactionReminderRestorer('mvs_ptc_restart', REMINDER);
    const again = await restarted!.afterCompaction(input([summary, marker]));
    expect(again === undefined || again.type !== 'appendMessage').toBe(true);

    // The same process does not append twice in one compaction window either.
    const repeated = await restarted!.afterCompaction(input([summary, marker]));
    expect(repeated === undefined || repeated.type !== 'appendMessage').toBe(true);

    // A later compaction generation starts a new window and gets one marker.
    const nextGeneration = await restarted!.afterCompaction(
      input([
        summary,
        marker,
        {
          role: 'compactionSummary',
          summary: 'Second compaction in the restarted process.',
          tokensBefore: 91_000,
          timestamp: 1,
        } as never,
      ]),
    );
    expect(nextGeneration?.type).toBe('appendMessage');
  });
});
