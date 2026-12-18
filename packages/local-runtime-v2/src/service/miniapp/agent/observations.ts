// The watches an `agent.observe` call opens.
//
// A page asks to watch every conversation or one conversation. That is a long-lived
// subscription, not a request: it has no result, it ends when the page cancels it or the
// frame goes away, and the events arrive in the shape the page's own code reads.
//
// The source (the session ports) decides what happens in a session; this file decides
// who hears it and owns the watch's lifetime (one cancel, one settle, no events
// afterwards).

import type { MiniAppAgentObserveEvent } from './contracts.js';

export type { MiniAppAgentObserveEvent };

export interface MiniAppAgentObservationTarget {
  readonly pluginId: string;
  /** The handle the page cancels with. Unique across every watch, not per plugin. */
  readonly requestId: string;
  /** Every conversation, or just `sessionId`. */
  readonly all?: boolean;
  readonly sessionId?: string;
}

export interface MiniAppAgentObservationOptions {
  readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
  /** Aborting is the frame going away; the watch ends the same way a cancel does. */
  readonly signal?: AbortSignal;
}

/** Where an observation reads its events from (implemented by the session ports). */
export interface MiniAppAgentObservationSource {
  observeSessions(input: {
    readonly signal: AbortSignal;
    readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
  }): Promise<void>;
  observeSession(input: {
    readonly sessionId: string;
    readonly signal: AbortSignal;
    readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
  }): Promise<void>;
}

export interface MiniAppAgentObservations {
  /**
   * Opens a watch over `source`. Resolves when the watch ends; throws `busy` when the id
   * is already taken. The promise rejects if the source fails before it could start.
   */
  observe(
    target: MiniAppAgentObservationTarget,
    options: MiniAppAgentObservationOptions,
    source: MiniAppAgentObservationSource,
  ): Promise<void>;
  /** Ends the watch this plugin opened under this id. False when there is none. */
  cancel(pluginId: string, requestId: string): boolean;
  /** Ends every watch this plugin opened; a revoked `session.read` stops them all. */
  cancelAll(pluginId: string): void;
  /** How many watches are live. For the runtime's own teardown check. */
  count(): number;
}

interface Watch {
  readonly target: MiniAppAgentObservationTarget;
  readonly settle: (error?: unknown) => void;
}

export function createMiniAppAgentObservations(): MiniAppAgentObservations {
  const watches = new Map<string, Watch>();

  return {
    observe(target, options, source) {
      // The id is the only handle the page can cancel with, so two watches sharing one
      // would make a cancel pick a victim. The page is told `busy` and decides.
      if (watches.has(target.requestId)) {
        throw Object.assign(new Error("busy"), { code: "busy" });
      }

      return new Promise<void>((resolve, reject) => {
        let settled = false;
        const controller = new AbortController();
        const settle = (error?: unknown): void => {
          if (settled) return;
          settled = true;
          watches.delete(target.requestId);
          options.signal?.removeEventListener("abort", onAbort);
          controller.abort();
          if (error === undefined) resolve();
          else reject(error);
        };
        const onAbort = (): void => settle();

        watches.set(target.requestId, { target, settle });

        if (options.signal) {
          if (options.signal.aborted) {
            onAbort();
            return;
          }
          options.signal.addEventListener("abort", onAbort, { once: true });
        }

        const signal = options.signal
          ? AbortSignal.any([controller.signal, options.signal])
          : controller.signal;

        // The page's own handler failing is the page's problem: it must not settle the
        // watch or starve another watcher.
        const onEvent = (event: MiniAppAgentObserveEvent): void => {
          if (settled) return;
          try {
            options.onEvent(event);
          } catch {
            // Dropped for this handler only.
          }
        };

        let started: Promise<void>;
        try {
          started =
            target.all === true
              ? source.observeSessions({ signal, onEvent })
              : source.observeSession({ sessionId: target.sessionId ?? "", signal, onEvent });
        } catch (error) {
          settle(error);
          return;
        }
        Promise.resolve(started).then(
          () => settle(),
          (error) => settle(error),
        );
      });
    },

    cancel(pluginId, requestId) {
      const watch = watches.get(requestId);
      if (!watch || watch.target.pluginId !== pluginId) return false;
      watch.settle();
      return true;
    },

    cancelAll(pluginId) {
      for (const watch of [...watches.values()]) {
        if (watch.target.pluginId === pluginId) watch.settle();
      }
    },

    count() {
      return watches.size;
    },
  };
}
