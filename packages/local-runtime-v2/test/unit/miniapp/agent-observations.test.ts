// The observation an `agent.observe` call opens.
//
// One seam: a source streams events in, `onEvent` call out. A page asks to watch every
// conversation or one conversation, gets events until it cancels or aborts, and never
// learns anything the event does not carry.
//
// Three rules the tests pin:
//
//   * A subscription ends when it is cancelled or aborted, and ends once: the promise
//     a page awaits settles, and nothing arrives after it.
//   * Two subscriptions never share a request id. The id is the handle a page cancels
//     with, so a duplicate is `busy` rather than a silent replacement.
//   * One listener throwing is that listener's problem. A page that breaks its own
//     handler does not stop the other pages watching.

import { describe, expect, it } from "vitest";

import { createMiniAppAgentObservations } from "../../../src/service/miniapp/agent/observations.js";
import type { MiniAppAgentObserveEvent } from "../../../src/service/miniapp/agent/contracts.js";

interface SourceCall {
  readonly kind: "all" | "session";
  readonly sessionId?: string;
}

function fakeSource() {
  const calls: SourceCall[] = [];
  const listeners = new Set<(event: MiniAppAgentObserveEvent) => void>();
  const signals: AbortSignal[] = [];
  const open = (
    call: SourceCall,
    signal: AbortSignal,
    onEvent: (event: MiniAppAgentObserveEvent) => void,
  ): Promise<void> => {
    calls.push(call);
    signals.push(signal);
    listeners.add(onEvent);
    return new Promise<void>((resolve) => {
      const finish = (): void => {
        listeners.delete(onEvent);
        resolve();
      };
      if (signal.aborted) {
        finish();
        return;
      }
      signal.addEventListener("abort", finish, { once: true });
    });
  };
  return {
    calls,
    signals,
    source: {
      observeSessions: (input: {
        readonly signal: AbortSignal;
        readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
      }) => open({ kind: "all" }, input.signal, input.onEvent),
      observeSession: (input: {
        readonly sessionId: string;
        readonly signal: AbortSignal;
        readonly onEvent: (event: MiniAppAgentObserveEvent) => void;
      }) => open({ kind: "session", sessionId: input.sessionId }, input.signal, input.onEvent),
    },
    emit(event: MiniAppAgentObserveEvent): void {
      for (const listener of [...listeners]) listener(event);
    },
  };
}

const LIFECYCLE: MiniAppAgentObserveEvent[] = [
  {
    type: "turn.started",
    sessionId: "s1",
    turnId: "t1",
    title: "A conversation",
    model: { providerId: "minimax", modelId: "M3" },
  },
  { type: "tool.started", sessionId: "s1", turnId: "t1", name: "ask_user" },
  { type: "tool.finished", sessionId: "s1", turnId: "t1", name: "ask_user", ok: true },
  {
    type: "turn.finished",
    sessionId: "s1",
    turnId: "t1",
    title: "A conversation",
    status: "finished",
    text: "done",
  },
];

describe("watching every conversation", () => {
  it("receives turn.started, status and tool events from the source", async () => {
    const observations = createMiniAppAgentObservations();
    const fake = fakeSource();
    const seen: MiniAppAgentObserveEvent[] = [];
    const done = observations.observe(
      { pluginId: "pet", requestId: "r1", all: true },
      { onEvent: (event) => seen.push(event) },
      fake.source,
    );

    expect(fake.calls).toEqual([{ kind: "all" }]);
    for (const event of LIFECYCLE) fake.emit(event);

    expect(seen).toEqual(LIFECYCLE);
    observations.cancel("pet", "r1");
    await done;
  });

  it("stops when cancelled, and the promise a page awaits settles", async () => {
    const observations = createMiniAppAgentObservations();
    const fake = fakeSource();
    const seen: MiniAppAgentObserveEvent[] = [];
    const done = observations.observe(
      { pluginId: "pet", requestId: "r2", all: true },
      { onEvent: (event) => seen.push(event) },
      fake.source,
    );

    expect(observations.cancel("pet", "r2")).toBe(true);
    await expect(done).resolves.toBeUndefined();
    expect(fake.signals[0]?.aborted).toBe(true);

    fake.emit(LIFECYCLE[0]);
    expect(seen).toEqual([]);
  });

  it("ends when the page that opened it goes away", async () => {
    const observations = createMiniAppAgentObservations();
    const fake = fakeSource();
    const controller = new AbortController();
    const seen: MiniAppAgentObserveEvent[] = [];
    const done = observations.observe(
      { pluginId: "pet", requestId: "r3", all: true },
      { onEvent: (event) => seen.push(event), signal: controller.signal },
      fake.source,
    );

    controller.abort();
    await expect(done).resolves.toBeUndefined();

    fake.emit(LIFECYCLE[0]);
    expect(seen).toEqual([]);
  });
});

describe("watching one conversation", () => {
  it("asks the source for that session and delivers its tool events", async () => {
    const observations = createMiniAppAgentObservations();
    const fake = fakeSource();
    const seen: MiniAppAgentObserveEvent[] = [];
    const done = observations.observe(
      { pluginId: "pet", requestId: "r4", sessionId: "s1" },
      { onEvent: (event) => seen.push(event) },
      fake.source,
    );

    expect(fake.calls).toEqual([{ kind: "session", sessionId: "s1" }]);
    fake.emit({ type: "tool.started", sessionId: "s1", turnId: "t1", name: "ask_user" });
    fake.emit({
      type: "turn.finished",
      sessionId: "s1",
      turnId: "t1",
      status: "aborted",
    });

    expect(seen).toEqual([
      { type: "tool.started", sessionId: "s1", turnId: "t1", name: "ask_user" },
      { type: "turn.finished", sessionId: "s1", turnId: "t1", status: "aborted" },
    ]);
    observations.cancel("pet", "r4");
    await done;
  });
});

describe("revoking a plugin's read permission", () => {
  it("cancels every watch that plugin opened and leaves other plugins alone", async () => {
    const observations = createMiniAppAgentObservations();
    const fake = fakeSource();
    const first = observations.observe(
      { pluginId: "pet", requestId: "r1", all: true },
      { onEvent: () => undefined },
      fake.source,
    );
    const second = observations.observe(
      { pluginId: "pet", requestId: "r2", sessionId: "s1" },
      { onEvent: () => undefined },
      fake.source,
    );
    const other = observations.observe(
      { pluginId: "kid", requestId: "r3", all: true },
      { onEvent: () => undefined },
      fake.source,
    );

    expect(observations.count()).toBe(3);
    observations.cancelAll("pet");

    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(observations.count()).toBe(1);

    observations.cancelAll("kid");
    await expect(other).resolves.toBeUndefined();
    expect(observations.count()).toBe(0);
  });
});

describe("more than one caller", () => {
  it("refuses a request id another watch already holds", () => {
    const observations = createMiniAppAgentObservations();
    const fake = fakeSource();
    const first = observations.observe(
      { pluginId: "pet", requestId: "r5", all: true },
      { onEvent: () => undefined },
      fake.source,
    );

    expect(() =>
      observations.observe(
        { pluginId: "other", requestId: "r5", all: true },
        { onEvent: () => undefined },
        fake.source,
      ),
    ).toThrow(/busy/);

    observations.cancel("pet", "r5");
    void first;
  });

  it("keeps watching for the others when one listener throws", async () => {
    const observations = createMiniAppAgentObservations();
    const fake = fakeSource();
    const seen: MiniAppAgentObserveEvent[] = [];
    const broken = observations.observe(
      { pluginId: "pet", requestId: "r6", all: true },
      {
        onEvent: () => {
          throw new Error("page bug");
        },
      },
      fake.source,
    );
    const sound = observations.observe(
      { pluginId: "kid", requestId: "r7", all: true },
      { onEvent: (event) => seen.push(event) },
      fake.source,
    );

    expect(() => fake.emit(LIFECYCLE[0])).not.toThrow();
    expect(seen).toHaveLength(1);

    observations.cancel("pet", "r6");
    observations.cancel("kid", "r7");
    void broken;
    await sound;
  });
});
