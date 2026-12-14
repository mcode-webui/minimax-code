import { RuntimeEventStatus, RuntimeEventType } from '@mavis/agent-core/protocol';
import { SessionStatusView } from '@mavis/protocol/local';

/**
 * What one turn's stream said about how it is ending.
 *
 * A creation may settle more than once (`interrupted`, then `ready`), so this is
 * read as the stream goes rather than only at the end.
 */
export interface MiniAppCreationOutcome {
  completed: boolean;
  failed: boolean;
  aborted: boolean;
  waiting: boolean;
}

/** Reads one frame; answers whether the waiting flag changed. */
export function observeEvent(event: unknown, outcome: MiniAppCreationOutcome): boolean {
  const record = (event ?? {}) as {
    type?: unknown;
    status?: unknown;
    session_status?: { type?: unknown };
    payload?: { status?: unknown };
  };
  const status =
    record.type === 'session_status'
      ? record.session_status?.type
      : (record.payload?.status ?? record.status);
  const wasWaiting = outcome.waiting;
  // Legacy SSE agent_message frames also use type 2; only Runtime events carry payload.
  if (
    (record.type === RuntimeEventType.ACTION_REQUIRED && record.payload !== undefined) ||
    [RuntimeEventStatus.WAITING_ACTION, 'waiting_action'].includes(status as never)
  )
    outcome.waiting = true;
  if ([RuntimeEventStatus.RUNNING, 'running', 'started'].includes(status as never))
    outcome.waiting = false;
  if ([RuntimeEventStatus.COMPLETED, 'completed', 'finished'].includes(status as never))
    outcome.completed = true;
  if ([RuntimeEventStatus.FAILED, 'failed', 'error'].includes(status as never))
    outcome.failed = true;
  if ([RuntimeEventStatus.ABORTED, 'aborted', 'interrupted'].includes(status as never))
    outcome.aborted = true;
  return wasWaiting !== outcome.waiting;
}

/** The status the stream alone decided; `undefined` when plugin state still matters. */
export function settledStatus(outcome: MiniAppCreationOutcome): 'failed' | 'interrupted' | undefined {
  if (outcome.failed) return 'failed';
  if (outcome.aborted) return 'interrupted';
  return undefined;
}

/**
 * The status a finished turn leaves on the record, and whether the stream told us how it ended.
 * A settled stream (failure, abort) decides on its own; otherwise the plugin state and the
 * pending question decide. An iterator that exhausted without a terminal frame leaves
 * `interrupted` as a repair of the record: a guess about a session whose real state is unknown,
 * not an event. Status and observedness come from one reading of the outcome so they cannot
 * drift apart.
 */
export function buildStatus(
  installed: boolean,
  outcome: MiniAppCreationOutcome,
): { readonly status: 'ready' | 'waiting' | 'interrupted' | 'failed'; readonly observed: boolean } {
  const settled = settledStatus(outcome);
  if (settled) return { status: settled, observed: true };
  if (outcome.waiting) return { status: 'waiting', observed: true };
  if (installed && outcome.completed) return { status: 'ready', observed: true };
  if (outcome.completed) return { status: 'waiting', observed: true };
  return { status: 'interrupted', observed: false };
}

export function stoppedCreationStatus(
  status: SessionStatusView | undefined,
): 'failed' | 'interrupted' | undefined {
  if (status === SessionStatusView.Error) return 'failed';
  if (status === SessionStatusView.Abort) return 'interrupted';
  return undefined;
}
