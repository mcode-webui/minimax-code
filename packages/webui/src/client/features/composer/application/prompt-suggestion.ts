// The next-message suggestion owner.
//
// The runtime generates one optional suggestion after a settled Turn and
// publishes it on the process-event channel. The composer decides whether it
// may be shown (empty draft, no attachments, no open popup) and accepts it via
// Tab / → / Enter / the hint. This owner keeps the per-Session cache and the
// stale-turn guards; it never calls a model on its own.
//
// Framework-free — no React, no DOM — so the transitions are testable against
// a scripted port.
import type {
  WebuiCancelPromptSuggestionResult,
  WebuiPromptSuggestionRequest,
  WebuiPromptSuggestionResult,
} from "../../../../shared/contracts/suggestions.js";
import type { WebuiRuntimeEvent } from "../../../../shared/contracts/stream.js";
import { createWebuiSnapshotStore, type WebuiSnapshotStore } from "../../../application/snapshot-store.js";

/** One validated next-message suggestion, bound to the Turn that produced it. */
export interface WebuiPromptSuggestion {
  readonly sessionId: string;
  readonly turnId: string;
  readonly text: string;
  readonly promptVersion?: string;
  readonly generatedAt?: number;
  readonly elapsedMs?: number;
}

export interface WebuiPromptSuggestionState {
  /** Undefined until the first switch read answers; false hides suggestions. */
  readonly enabled: boolean | undefined;
  readonly suggestions: Readonly<Record<string, WebuiPromptSuggestion | undefined>>;
}

export interface WebuiPromptSuggestionPort {
  readonly getPromptSuggestion?: (
    request: WebuiPromptSuggestionRequest,
  ) => Promise<WebuiPromptSuggestionResult>;
  readonly cancelPromptSuggestion?: (
    request: WebuiPromptSuggestionRequest,
  ) => Promise<WebuiCancelPromptSuggestionResult>;
}

export interface WebuiPromptSuggestionOwner {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => WebuiPromptSuggestionState;
  /** Applies one runtime event; unrelated events are ignored. */
  readonly observe: (event: WebuiRuntimeEvent) => void;
  /** Synchronizes the user's switch; turning it off clears suggestions. */
  readonly syncEnabled: (enabled: boolean) => void;
  /** Returns the stored suggestion so the composer can fill the draft; it stays stored. */
  readonly accept: (sessionId: string) => WebuiPromptSuggestion | undefined;
  /** Dismisses the suggestion and tombstones its Turn in the runtime. */
  readonly dismiss: (sessionId: string) => void;
  /** A send supersedes the suggestion. */
  readonly submitted: (sessionId: string) => void;
  /** Restores a cached suggestion for one exact settled Turn, pure read. */
  readonly restore: (sessionId: string, turnId: string) => Promise<void>;
  /** The composer unmounted while a suggestion was generating. */
  readonly detach: (sessionId: string) => void;
  readonly dispose: () => void;
}

interface TurnRecord {
  readonly turnId: string;
  settled: boolean;
  invalidated: boolean;
  generating: boolean;
  cancelSent: boolean;
}

const MAX_CHARS = 120;

function payloadString(
  event: WebuiRuntimeEvent,
  key: string,
): string | undefined {
  const value = event.payload[key];
  return typeof value === "string" ? value : undefined;
}

function sessionIdOf(event: WebuiRuntimeEvent): string | undefined {
  return payloadString(event, "sessionId") ?? payloadString(event, "session_id");
}

function isDisplayableText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_CHARS &&
    !/[\r\n]/u.test(value)
  );
}

export function createWebuiPromptSuggestionOwner(options: {
  readonly port: WebuiPromptSuggestionPort;
} = { port: {} }): WebuiPromptSuggestionOwner {
  const store: WebuiSnapshotStore<WebuiPromptSuggestionState> =
    createWebuiSnapshotStore<WebuiPromptSuggestionState>({
      enabled: undefined,
      suggestions: {},
    });
  const suggestions = new Map<string, WebuiPromptSuggestion>();
  const turns = new Map<string, TurnRecord>();
  const dismissedSessions = new Set<string>();
  const retiredSessions = new Set<string>();
  const attemptedRestores = new Set<string>();

  const publish = (changed: boolean): void => {
    if (!changed) return;
    store.set(() => ({
      enabled: store.getSnapshot().enabled,
      suggestions: Object.fromEntries(suggestions),
    }));
  };

  const setEnabledState = (enabled: boolean | undefined): void => {
    if (store.getSnapshot().enabled === enabled) return;
    store.set((current) => ({ ...current, enabled }));
  };

  const clearSession = (sessionId: string): boolean => {
    if (!suggestions.delete(sessionId)) return false;
    publish(true);
    return true;
  };

  const cancelTurn = (sessionId: string, turnId: string): void => {
    const record = turns.get(sessionId);
    if (record && record.turnId === turnId) {
      if (record.cancelSent) return;
      record.cancelSent = true;
    }
    try {
      void options.port.cancelPromptSuggestion?.({ id: sessionId, turnId });
    } catch {
      // Advisory: a failed cancel must not break the composer.
    }
  };

  const observe = (event: WebuiRuntimeEvent): void => {
    if (store.isDisposed()) return;
    if (event.type === "session.start") {
      const sessionId = sessionIdOf(event);
      if (!sessionId) return;
      const turnId = payloadString(event, "turnId") ?? payloadString(event, "turn_id");
      dismissedSessions.delete(sessionId);
      retiredSessions.delete(sessionId);
      attemptedRestores.forEach((key) => {
        if (key.startsWith(`${sessionId}\u0000`)) attemptedRestores.delete(key);
      });
      if (turnId) {
        turns.set(sessionId, {
          turnId,
          settled: false,
          invalidated: false,
          generating: false,
          cancelSent: false,
        });
      } else {
        turns.delete(sessionId);
      }
      clearSession(sessionId);
      return;
    }
    if (
      event.type === "session.finish" ||
      event.type === "session.abort" ||
      event.type === "session.error"
    ) {
      const sessionId = sessionIdOf(event);
      const turnId = payloadString(event, "turnId") ?? payloadString(event, "turn_id");
      if (!sessionId || !turnId) return;
      const record = turns.get(sessionId);
      if (!record || record.turnId !== turnId) return;
      const success = event.type === "session.finish";
      record.settled = success;
      record.generating = false;
      if (!success) {
        record.invalidated = true;
        clearSession(sessionId);
      }
      return;
    }
    if (event.type === "message.rewind" || event.type === "session.deleted") {
      const sessionId = sessionIdOf(event);
      if (!sessionId) return;
      retiredSessions.add(sessionId);
      turns.delete(sessionId);
      clearSession(sessionId);
      return;
    }
    if (event.type === "turn.prompt_suggestion.status") {
      const sessionId = sessionIdOf(event);
      const turnId = payloadString(event, "turnId") ?? payloadString(event, "turn_id");
      const status = payloadString(event, "status");
      if (
        !sessionId ||
        !turnId ||
        (status !== "generating" &&
          status !== "unavailable" &&
          status !== "cancelled")
      )
        return;
      const record = turns.get(sessionId);
      if (!record || record.turnId !== turnId) return;
      record.generating = status === "generating";
      if (status !== "generating") {
        const current = suggestions.get(sessionId);
        if (current?.turnId === turnId) clearSession(sessionId);
      } else if (record.invalidated) {
        cancelTurn(sessionId, turnId);
      }
      return;
    }
    if (event.type === "turn.prompt_suggestion.generated") {
      const sessionId = sessionIdOf(event);
      const turnId = payloadString(event, "turnId") ?? payloadString(event, "turn_id");
      const rawText = event.payload.suggestion;
      if (!sessionId || !turnId || !isDisplayableText(rawText)) return;
      if (store.getSnapshot().enabled === false) return;
      if (retiredSessions.has(sessionId) || dismissedSessions.has(sessionId)) return;
      let record = turns.get(sessionId);
      if (record && (record.turnId !== turnId || record.invalidated)) return;
      if (!record) {
        record = {
          turnId,
          settled: true,
          invalidated: false,
          generating: false,
          cancelSent: false,
        };
        turns.set(sessionId, record);
      }
      record.generating = false;
      const promptVersion = payloadString(event, "promptVersion");
      const elapsedMs =
        typeof event.payload.elapsedMs === "number" &&
        Number.isFinite(event.payload.elapsedMs)
          ? event.payload.elapsedMs
          : undefined;
      const generatedAt =
        typeof event.timestamp === "number" && Number.isFinite(event.timestamp)
          ? event.timestamp
          : Date.now();
      suggestions.set(sessionId, {
        sessionId,
        turnId,
        text: rawText.trim(),
        ...(promptVersion ? { promptVersion } : {}),
        ...(elapsedMs !== undefined ? { elapsedMs } : {}),
        generatedAt,
      });
      publish(true);
    }
  };

  const syncEnabled = (next: boolean): void => {
    if (store.getSnapshot().enabled === next) return;
    setEnabledState(next);
    if (!next) {
      for (const record of turns.values()) {
        record.invalidated = true;
        record.generating = false;
      }
      if (suggestions.size > 0) {
        suggestions.clear();
        publish(true);
      }
    }
  };

  const accept = (sessionId: string): WebuiPromptSuggestion | undefined =>
    suggestions.get(sessionId);

  const dismiss = (sessionId: string): void => {
    const suggestion = suggestions.get(sessionId);
    dismissedSessions.add(sessionId);
    const record = turns.get(sessionId);
    if (record) record.invalidated = true;
    clearSession(sessionId);
    const turnId = suggestion?.turnId ?? record?.turnId;
    if (turnId) cancelTurn(sessionId, turnId);
  };

  const submitted = (sessionId: string): void => {
    const record = turns.get(sessionId);
    if (record) record.invalidated = true;
    clearSession(sessionId);
  };

  const restore = async (sessionId: string, turnId: string): Promise<void> => {
    if (!sessionId || !turnId) return;
    if (store.getSnapshot().enabled === false) return;
    if (retiredSessions.has(sessionId) || dismissedSessions.has(sessionId)) return;
    if (suggestions.has(sessionId)) return;
    const record = turns.get(sessionId);
    if (record && (record.turnId !== turnId || record.invalidated)) return;
    const key = `${sessionId}\u0000${turnId}`;
    if (attemptedRestores.has(key)) return;
    const read = options.port.getPromptSuggestion;
    if (!read) return;
    attemptedRestores.add(key);
    let result: WebuiPromptSuggestionResult;
    try {
      result = await read({ id: sessionId, turnId });
    } catch {
      return;
    }
    if (store.isDisposed() || result.status !== "ready") return;
    if (!isDisplayableText(result.suggestion)) return;
    if (store.getSnapshot().enabled === false) return;
    if (retiredSessions.has(sessionId) || dismissedSessions.has(sessionId)) return;
    const latest = turns.get(sessionId);
    if (latest && (latest.turnId !== turnId || latest.invalidated)) return;
    if (!latest) {
      turns.set(sessionId, {
        turnId,
        settled: true,
        invalidated: false,
        generating: false,
        cancelSent: false,
      });
    }
    suggestions.set(sessionId, {
      sessionId,
      turnId,
      text: result.suggestion.trim(),
      ...(result.promptVersion ? { promptVersion: result.promptVersion } : {}),
      ...(typeof result.generatedAt === "number"
        ? { generatedAt: result.generatedAt }
        : {}),
      ...(typeof result.elapsedMs === "number"
        ? { elapsedMs: result.elapsedMs }
        : {}),
    });
    publish(true);
  };

  const detach = (sessionId: string): void => {
    const record = turns.get(sessionId);
    if (record?.generating) {
      record.invalidated = true;
      cancelTurn(sessionId, record.turnId);
    }
    clearSession(sessionId);
  };

  return {
    subscribe: store.subscribe,
    getSnapshot: store.getSnapshot,
    observe,
    syncEnabled,
    accept,
    dismiss,
    submitted,
    restore,
    detach,
    dispose: store.dispose,
  };
}
