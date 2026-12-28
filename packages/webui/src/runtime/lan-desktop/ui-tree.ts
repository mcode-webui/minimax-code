// Windows UI Automation snapshot helper & hit-testing utilities.

import type {
  LanDesktopUiControl,
  LanDesktopUiTreeSnapshot,
} from "../../shared/contracts/lan-desktop.js";
import type { LanDesktopNativeBackend } from "./win32-bridge.js";

export async function captureUiTreeSnapshot(
  backend: LanDesktopNativeBackend,
  deviceId: string,
  maxControls: number = 80,
): Promise<LanDesktopUiTreeSnapshot> {
  const raw = await backend.getUiTree(maxControls);
  const controls: LanDesktopUiControl[] = raw.controls.map((c, idx) => {
    const x = Math.round(c.bounds.x);
    const y = Math.round(c.bounds.y);
    const width = Math.max(0, Math.round(c.bounds.width));
    const height = Math.max(0, Math.round(c.bounds.height));
    return {
      id: c.id || `c-${idx}`,
      name: c.name ?? "",
      controlType: c.controlType ?? "",
      ...(c.automationId ? { automationId: c.automationId } : {}),
      isPassword: Boolean(c.isPassword),
      isEnabled: c.isEnabled !== false,
      bounds: { x, y, width, height },
      center: {
        x: Math.round(x + width / 2),
        y: Math.round(y + height / 2),
      },
    };
  });
  return {
    deviceId,
    capturedAt: Date.now(),
    windowTitle: raw.windowTitle ?? "",
    ...(raw.processId !== undefined ? { processId: raw.processId } : {}),
    screenWidth: raw.screenWidth,
    screenHeight: raw.screenHeight,
    controls,
  };
}

export function findControlAtPoint(
  tree: LanDesktopUiTreeSnapshot | undefined,
  px: number,
  py: number,
): LanDesktopUiControl | undefined {
  if (!tree) return undefined;
  let best: LanDesktopUiControl | undefined;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const control of tree.controls) {
    const { x, y, width, height } = control.bounds;
    if (width <= 0 || height <= 0) continue;
    if (px >= x && px <= x + width && py >= y && py <= y + height) {
      const area = width * height;
      if (area < bestArea) {
        bestArea = area;
        best = control;
      }
    }
  }
  return best;
}
