// Unit tests for M2 LAN desktop on-demand capture, auto-brake guard, input
// routing, and workspace "桌面 (Desktop)" tab reducer behavior.

import { describe, expect, it } from "vitest";
import {
  LanDesktopBrakeConflictError,
  LanDesktopBrakeGuard,
} from "../../src/runtime/lan-desktop/brake-guard.js";
import { LanDesktopCaptureBroadcaster } from "../../src/runtime/lan-desktop/capture.js";
import { executeDesktopInput } from "../../src/runtime/lan-desktop/input.js";
import type { LanDesktopNativeBackend } from "../../src/runtime/lan-desktop/win32-bridge.js";
import { createSerializedDesktopInputQueue } from "../../src/client/features/lan-desktop/application/lan-desktop-owner.js";
import type { LanDesktopInputEvent } from "../../src/shared/contracts/lan-desktop.js";
import {
  WEBUI_WORKSPACE_LAUNCHER_TILE_ORDER,
  initialWorkspacePanelState,
  reduceWorkspacePanelState,
  webuiWorkspaceTabLabel,
} from "../../src/client/features/workspace/projection/workspace-panel-state.js";

function createFakeBackend() {
  let cursor = { x: 100, y: 100 };
  let captures = 0;
  const actions: string[] = [];
  const backend: LanDesktopNativeBackend = {
    supported: true,
    getScreenSize: async () => ({ width: 1001, height: 501 }),
    getCursorPos: async () => ({ ...cursor }),
    captureJpeg: async () => {
      captures += 1;
      return { width: 1001, height: 501, dataBase64: Buffer.from(`frame-${captures}`).toString("base64") };
    },
    sendPointer: async (input) => {
      cursor = {
        x: input.action === "drag" && input.toX !== undefined ? input.toX : input.x,
        y: input.action === "drag" && input.toY !== undefined ? input.toY : input.y,
      };
      actions.push(`pointer:${input.action}:${input.x},${input.y}`);
    },
    sendWheel: async (input) => {
      actions.push(`wheel:${input.deltaY}`);
    },
    sendKey: async (input) => {
      actions.push(`key:${input.key}`);
    },
    typeTextViaClipboard: async (text) => {
      actions.push(`text:${text}`);
    },
    getUiTree: async () => ({
      windowTitle: "记事本",
      screenWidth: 1001,
      screenHeight: 501,
      controls: [],
    }),
    dispose: async () => undefined,
  };
  return {
    backend,
    actions,
    getCaptures: () => captures,
    moveHumanMouse: (x: number, y: number) => {
      cursor = { x, y };
    },
  };
}

describe("M2 LAN desktop brake guard & input", () => {
  it("trips PAUSED_BY_HUMAN on >35px unexpected cursor move and blocks AI with 409", async () => {
    const fake = createFakeBackend();
    const guard = new LanDesktopBrakeGuard({
      getCursorPos: () => fake.backend.getCursorPos(),
      displacementThresholdPx: 35,
      pollIntervalMs: 5_000,
    });
    try {
      await executeDesktopInput(
        fake.backend,
        guard,
        { kind: "click", x: 500, y: 500 },
        "ai",
      );
      expect(guard.getSnapshot().state).toBe("AI_ACTIVE");
      // AI's own cursor movement must NOT self-trip the brake.
      expect(await guard.checkCursorDisplacement()).toBe(false);

      // Small drift <= 35px does not trip.
      fake.moveHumanMouse(520, 260);
      expect(await guard.checkCursorDisplacement()).toBe(false);

      // Physical mouse move > 35px immediately trips brake.
      fake.moveHumanMouse(700, 400);
      expect(await guard.checkCursorDisplacement()).toBe(true);
      expect(guard.getSnapshot().state).toBe("PAUSED_BY_HUMAN");

      await expect(
        executeDesktopInput(fake.backend, guard, { kind: "key", key: "Enter" }, "ai"),
      ).rejects.toBeInstanceOf(LanDesktopBrakeConflictError);

      try {
        await guard.assertAiAllowed();
      } catch (err) {
        const conflict = err as LanDesktopBrakeConflictError;
        expect(conflict.status).toBe(409);
        expect(conflict.code).toBe("HUMAN_TAKEOVER_CONFLICT");
      }

      // Clicking "交回 AI" resumes cleanly.
      guard.resumeAi();
      expect(guard.getSnapshot().state).toBe("IDLE");
      await executeDesktopInput(fake.backend, guard, { kind: "text", text: "你好" }, "ai");
      expect(fake.actions).toContain("text:你好");
    } finally {
      guard.dispose();
    }
  });

  it("does not self-trip brake when displacement poll runs mid-flight during AI drag", async () => {
    const fake = createFakeBackend();
    let midFlightTripped: boolean | undefined;
    const guard = new LanDesktopBrakeGuard({
      getCursorPos: () => fake.backend.getCursorPos(),
      displacementThresholdPx: 35,
      pollIntervalMs: 5_000,
    });
    const slowBackend: LanDesktopNativeBackend = {
      ...fake.backend,
      sendPointer: async (input) => {
        // Cursor is still at the old position while IPC is in flight.
        midFlightTripped = await guard.checkCursorDisplacement();
        await fake.backend.sendPointer(input);
      },
    };
    try {
      await executeDesktopInput(
        slowBackend,
        guard,
        { kind: "drag", fromX: 100, fromY: 100, toX: 900, toY: 800 },
        "ai",
      );
      expect(midFlightTripped).toBe(false);
      expect(guard.getSnapshot().state).toBe("AI_ACTIVE");
      expect(await guard.checkCursorDisplacement()).toBe(false);
    } finally {
      guard.dispose();
    }
  });

  it("does not overwrite expectedCursor or self-trip when AI pointer action rejects", async () => {
    const fake = createFakeBackend();
    const guard = new LanDesktopBrakeGuard({
      getCursorPos: () => fake.backend.getCursorPos(),
      displacementThresholdPx: 35,
      pollIntervalMs: 5_000,
    });
    const failingBackend: LanDesktopNativeBackend = {
      ...fake.backend,
      sendPointer: async () => {
        throw new Error("SendInput failed");
      },
    };
    try {
      await guard.beginAiSession();
      await expect(
        executeDesktopInput(
          failingBackend,
          guard,
          { kind: "click", x: 900, y: 900 },
          "ai",
        ),
      ).rejects.toThrow("SendInput failed");
      // Cursor never moved from (100,100), so expectedCursor must remain there.
      expect(await guard.checkCursorDisplacement()).toBe(false);
      expect(guard.getSnapshot().state).toBe("AI_ACTIVE");
    } finally {
      guard.dispose();
    }
  });

  it("ignores stale cursor poll that began before an AI cursor action completed", async () => {
    let cursor = { x: 100, y: 100 };
    let resolveStalePoll: ((pos: { x: number; y: number }) => void) | undefined;
    let pollCalls = 0;
    const guard = new LanDesktopBrakeGuard({
      getCursorPos: () => {
        pollCalls += 1;
        if (pollCalls === 2) {
          return new Promise<{ x: number; y: number }>((resolve) => {
            resolveStalePoll = resolve;
          });
        }
        return Promise.resolve({ ...cursor });
      },
      displacementThresholdPx: 35,
      pollIntervalMs: 5_000,
    });
    const backend: LanDesktopNativeBackend = {
      ...createFakeBackend().backend,
      getCursorPos: async () => ({ ...cursor }),
      sendPointer: async (input) => {
        cursor = { x: input.x, y: input.y };
      },
    };
    try {
      await guard.beginAiSession();
      const staleCheck = guard.checkCursorDisplacement();
      expect(resolveStalePoll).toBeDefined();

      // AI moves cursor while the earlier poll IPC is still suspended.
      await executeDesktopInput(backend, guard, { kind: "move", x: 900, y: 900 }, "ai");

      // Earlier poll resolves with the old pre-move coordinates.
      resolveStalePoll!({ x: 100, y: 100 });
      expect(await staleCheck).toBe(false);
      expect(guard.getSnapshot().state).toBe("AI_ACTIVE");
      expect(await guard.checkCursorDisplacement()).toBe(false);
    } finally {
      guard.dispose();
    }
  });

  it("trips brake immediately on human web click", async () => {
    const fake = createFakeBackend();
    const guard = new LanDesktopBrakeGuard({
      getCursorPos: () => fake.backend.getCursorPos(),
      pollIntervalMs: 5_000,
    });
    try {
      await guard.beginAiSession();
      expect(guard.getSnapshot().state).toBe("AI_ACTIVE");
      await executeDesktopInput(
        fake.backend,
        guard,
        { kind: "click", x: 100, y: 100 },
        "human",
      );
      expect(guard.getSnapshot().state).toBe("PAUSED_BY_HUMAN");
    } finally {
      guard.dispose();
    }
  });
});

describe("M2 on-demand capture broadcaster", () => {
  it("starts capture on first subscriber and stops immediately on last unsubscribe", async () => {
    const fake = createFakeBackend();
    const broadcaster = new LanDesktopCaptureBroadcaster({
      deviceId: "dev-1",
      backend: fake.backend,
      getBrakeState: () => "IDLE",
    });
    expect(broadcaster.subscriberCount()).toBe(0);
    expect(fake.getCaptures()).toBe(0);

    const ac = new AbortController();
    const received: number[] = [];
    const iter = broadcaster.subscribe({ fps: 10, quality: 60 }, ac.signal);
    const reader = (async () => {
      for await (const frame of iter) {
        received.push(frame.seq);
        if (received.length >= 2) ac.abort();
      }
    })();
    await reader;
    expect(received.length).toBeGreaterThanOrEqual(2);
    expect(broadcaster.subscriberCount()).toBe(0);
    const countAfterStop = fake.getCaptures();
    await new Promise((resolve) => setTimeout(resolve, 260));
    expect(fake.getCaptures()).toBe(countAfterStop);
    broadcaster.dispose();
  });
});

describe("M2 workspace desktop tab reducer", () => {
  it("opens and reuses a desktop tab per device without modifying launcher tile order", () => {
    expect(WEBUI_WORKSPACE_LAUNCHER_TILE_ORDER).toEqual([
      "miniapp-picker",
      "review",
      "terminal",
      "canvas",
      "files",
    ]);
    let state = reduceWorkspacePanelState(initialWorkspacePanelState, {
      type: "open-desktop-tab",
      deviceId: "node-b",
      deviceName: "办公机-B",
    });
    expect(state.open).toBe(true);
    expect(state.tabs).toHaveLength(1);
    expect(webuiWorkspaceTabLabel(state.tabs[0]!)).toBe("桌面 · 办公机-B");

    // Reopening the same device reuses the existing slot.
    state = reduceWorkspacePanelState(state, {
      type: "open-desktop-tab",
      deviceId: "node-b",
      deviceName: "办公机-B",
    });
    expect(state.tabs).toHaveLength(1);
  });
});

describe("SerializedDesktopInputQueue", () => {
  it("preserves FIFO ordering, coalesces consecutive moves, and survives errors", async () => {
    const started: string[] = [];
    const completed: string[] = [];
    let releaseMouseDown!: () => void;

    const queue = createSerializedDesktopInputQueue(async (event: LanDesktopInputEvent) => {
      const tag =
        event.kind === "move"
          ? `move:${event.x},${event.y}`
          : event.kind === "mouse_down" || event.kind === "mouse_up"
            ? `${event.kind}:${event.button}`
            : event.kind;
      started.push(tag);
      if (event.kind === "mouse_down") {
        await new Promise<void>((resolve) => {
          releaseMouseDown = resolve;
        });
      }
      if (event.kind === "move" && event.x === 20) {
        completed.push(`${tag}:err`);
        throw new Error("transient drop");
      }
      completed.push(tag);
    });

    queue.enqueue({ kind: "mouse_down", x: 1, y: 1, button: "left" });
    queue.enqueue({ kind: "move", x: 10, y: 10 });
    queue.enqueue({ kind: "move", x: 20, y: 20 });
    queue.enqueue({ kind: "mouse_up", x: 20, y: 20, button: "left" });

    // Only mouse_down may be in flight until it completes.
    expect(started).toEqual(["mouse_down:left"]);
    releaseMouseDown();
    await queue.flush();

    expect(started).toEqual(["mouse_down:left", "move:20,20", "mouse_up:left"]);
    expect(completed).toEqual(["mouse_down:left", "move:20,20:err", "mouse_up:left"]);
  });
});
