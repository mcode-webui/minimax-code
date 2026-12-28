// Coordinate normalization and brake-guarded input execution.

import type {
  LanDesktopCoordSpace,
  LanDesktopInputEvent,
} from "../../shared/contracts/lan-desktop.js";
import type { LanDesktopBrakeGuard } from "./brake-guard.js";
import type { LanDesktopNativeBackend } from "./win32-bridge.js";

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function resolveDesktopPoint(
  x: number,
  y: number,
  screenWidth: number,
  screenHeight: number,
  coordSpace: LanDesktopCoordSpace = "normalized",
): { readonly x: number; readonly y: number } {
  const maxW = Math.max(1, screenWidth) - 1;
  const maxH = Math.max(1, screenHeight) - 1;
  if (coordSpace === "physical") {
    return {
      x: clampInt(x, 0, maxW),
      y: clampInt(y, 0, maxH),
    };
  }
  const nx = Math.max(0, Math.min(1000, Number.isFinite(x) ? x : 0));
  const ny = Math.max(0, Math.min(1000, Number.isFinite(y) ? y : 0));
  return {
    x: clampInt((nx / 1000) * maxW, 0, maxW),
    y: clampInt((ny / 1000) * maxH, 0, maxH),
  };
}

export async function executeDesktopInput(
  backend: LanDesktopNativeBackend,
  brakeGuard: LanDesktopBrakeGuard,
  event: LanDesktopInputEvent,
  actor: "human" | "ai",
): Promise<void> {
  if (actor === "human") {
    brakeGuard.onHumanWebInput();
  } else {
    await brakeGuard.assertAiAllowed();
  }

  if (!backend.supported) {
    throw Object.assign(
      new Error(backend.unsupportedReason ?? "Desktop input unsupported on this platform"),
      { status: 501, code: "DESKTOP_PLATFORM_UNSUPPORTED" },
    );
  }

  switch (event.kind) {
    case "move":
    case "click":
    case "mouse_down":
    case "mouse_up": {
      const sz = await backend.getScreenSize();
      const pt = resolveDesktopPoint(
        event.x,
        event.y,
        sz.width,
        sz.height,
        event.coordSpace,
      );
      const send = () =>
        backend.sendPointer({
          action: event.kind,
          x: pt.x,
          y: pt.y,
          ...(event.kind === "click" || event.kind === "mouse_down" || event.kind === "mouse_up"
            ? { button: event.button ?? "left" }
            : {}),
          ...(event.kind === "click" ? { clicks: event.clicks ?? 1 } : {}),
        });
      if (actor === "ai") {
        await brakeGuard.runAiCursorAction(pt, send);
      } else {
        await send();
      }
      return;
    }
    case "drag": {
      const sz = await backend.getScreenSize();
      const from = resolveDesktopPoint(
        event.fromX,
        event.fromY,
        sz.width,
        sz.height,
        event.coordSpace,
      );
      const to = resolveDesktopPoint(
        event.toX,
        event.toY,
        sz.width,
        sz.height,
        event.coordSpace,
      );
      const send = () =>
        backend.sendPointer({
          action: "drag",
          x: from.x,
          y: from.y,
          toX: to.x,
          toY: to.y,
          button: event.button ?? "left",
        });
      if (actor === "ai") {
        await brakeGuard.runAiCursorAction(to, send);
      } else {
        await send();
      }
      return;
    }
    case "wheel": {
      const sz = await backend.getScreenSize();
      const pt = resolveDesktopPoint(
        event.x,
        event.y,
        sz.width,
        sz.height,
        event.coordSpace,
      );
      const send = () =>
        backend.sendWheel({
          x: pt.x,
          y: pt.y,
          deltaX: event.deltaX,
          deltaY: event.deltaY,
        });
      if (actor === "ai") {
        await brakeGuard.runAiCursorAction(pt, send);
      } else {
        await send();
      }
      return;
    }
    case "key": {
      await backend.sendKey({
        key: event.key,
        modifiers: event.modifiers,
      });
      return;
    }
    case "text": {
      await backend.typeTextViaClipboard(event.text);
      return;
    }
  }
}
