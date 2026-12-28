// 6 atomic GUI Computer-Use tools with mandatory brake-guard and sensitive-guard checks.

import type {
  LanDesktopCoordSpace,
  LanDesktopInputEvent,
  LanDesktopModifier,
  LanDesktopMouseButton,
  LanDesktopSensitiveHit,
  LanDesktopToolName,
  WebuiLanDesktopInvokeToolResult,
} from "../../shared/contracts/lan-desktop.js";
import { LanDesktopBrakeConflictError, type LanDesktopBrakeGuard } from "./brake-guard.js";
import { resolveDesktopPoint } from "./input.js";
import { evaluateSensitiveDesktopAction } from "./sensitive-guard.js";
import type { LanDesktopNativeBackend } from "./win32-bridge.js";
import type {
  LanDesktopFrame,
  LanDesktopUiTreeSnapshot,
  WebuiLanDesktopGetUiTreeRequest,
  WebuiLanDesktopSendInputRequest,
  WebuiLanDesktopSendInputResult,
} from "../../shared/contracts/lan-desktop.js";

export interface LanDesktopToolHost {
  readonly backend: LanDesktopNativeBackend;
  readonly brakeGuard: LanDesktopBrakeGuard;
  readonly captureOnce: (quality?: number) => Promise<LanDesktopFrame>;
  readonly getUiTree: (request?: WebuiLanDesktopGetUiTreeRequest) => Promise<LanDesktopUiTreeSnapshot>;
  readonly sendInput: (request: WebuiLanDesktopSendInputRequest) => Promise<WebuiLanDesktopSendInputResult>;
}

export interface LanDesktopToolDefinition {
  readonly name: LanDesktopToolName;
  readonly description: string;
  readonly readOnly: boolean;
}

export const LAN_DESKTOP_TOOL_DEFINITIONS: readonly LanDesktopToolDefinition[] = [
  {
    name: "desktop_screenshot",
    description: "截取当前目标设备桌面画面 (JPEG Base64)，用于视觉定位。",
    readOnly: true,
  },
  {
    name: "desktop_ui_tree",
    description: "通过 Windows UI Automation 提取前台窗口可交互控件树、中心坐标与 IsPassword 属性。",
    readOnly: true,
  },
  {
    name: "desktop_click",
    description: "在指定坐标执行鼠标单击或双击（支持 0..1000 归一化或物理像素）。",
    readOnly: false,
  },
  {
    name: "desktop_mouse",
    description: "执行鼠标移动、按下、抬起、拖拽或滚轮滚动。",
    readOnly: false,
  },
  {
    name: "desktop_type",
    description: "通过剪贴板备份 → 写入 → Ctrl+V → 还原，安全输入中文与 Unicode 文本。",
    readOnly: false,
  },
  {
    name: "desktop_hotkey",
    description: "发送按键或组合键（如 Enter、Tab、Ctrl+S）。",
    readOnly: false,
  },
];

function buildEventFromToolArgs(
  tool: LanDesktopToolName,
  args: Record<string, unknown>,
): LanDesktopInputEvent | null {
  const coordSpace: LanDesktopCoordSpace =
    args.coordSpace === "physical" ? "physical" : "normalized";
  const button: LanDesktopMouseButton =
    args.button === "right" || args.button === "middle" ? args.button : "left";

  switch (tool) {
    case "desktop_click":
      return {
        kind: "click",
        x: Number(args.x ?? 500),
        y: Number(args.y ?? 500),
        button,
        clicks: args.clicks === 2 ? 2 : 1,
        coordSpace,
      };
    case "desktop_mouse": {
      const action = String(args.action ?? "move");
      if (action === "drag") {
        return {
          kind: "drag",
          fromX: Number(args.fromX ?? args.x ?? 0),
          fromY: Number(args.fromY ?? args.y ?? 0),
          toX: Number(args.toX ?? 0),
          toY: Number(args.toY ?? 0),
          button,
          coordSpace,
        };
      }
      if (action === "wheel") {
        return {
          kind: "wheel",
          x: Number(args.x ?? 500),
          y: Number(args.y ?? 500),
          deltaX: Number(args.deltaX ?? 0),
          deltaY: Number(args.deltaY ?? -120),
          coordSpace,
        };
      }
      if (action === "mouse_down" || action === "mouse_up") {
        return {
          kind: action,
          x: Number(args.x ?? 500),
          y: Number(args.y ?? 500),
          button,
          coordSpace,
        };
      }
      return {
        kind: "move",
        x: Number(args.x ?? 500),
        y: Number(args.y ?? 500),
        coordSpace,
      };
    }
    case "desktop_type":
      return {
        kind: "text",
        text: String(args.text ?? ""),
      };
    case "desktop_hotkey": {
      const mods = Array.isArray(args.modifiers)
        ? (args.modifiers.filter((m) =>
            m === "ctrl" || m === "alt" || m === "shift" || m === "meta",
          ) as LanDesktopModifier[])
        : undefined;
      return {
        kind: "key",
        key: String(args.key ?? ""),
        ...(mods && mods.length > 0 ? { modifiers: mods } : {}),
      };
    }
    default:
      return null;
  }
}

export async function executeLocalLanDesktopTool(input: {
  readonly service: LanDesktopToolHost;
  readonly deviceId: string;
  readonly tool: LanDesktopToolName;
  readonly args?: Record<string, unknown>;
  readonly approvedOverride?: boolean;
  readonly onSensitiveIntercept?: (hit: LanDesktopSensitiveHit) => Promise<string | undefined> | string | undefined;
}): Promise<WebuiLanDesktopInvokeToolResult> {
  const { service, deviceId, tool, approvedOverride, onSensitiveIntercept } = input;
  const args = input.args ?? {};

  // Read-only tools stay allowed even when paused by human.
  if (tool === "desktop_screenshot") {
    try {
      const quality = typeof args.quality === "number" ? args.quality : 70;
      const frame = await service.captureOnce(quality);
      return { ok: true, tool, deviceId, data: frame };
    } catch (error) {
      const err = error as { readonly status?: number; readonly code?: string; readonly message?: string };
      return {
        ok: false,
        tool,
        deviceId,
        status: err.status ?? 500,
        code: err.code ?? "SCREENSHOT_FAILED",
        message: err.message ?? String(error),
      };
    }
  }

  if (tool === "desktop_ui_tree") {
    try {
      const maxControls = typeof args.maxControls === "number" ? args.maxControls : 80;
      const tree = await service.getUiTree({ deviceId, maxControls });
      return { ok: true, tool, deviceId, data: tree };
    } catch (error) {
      const err = error as { readonly status?: number; readonly code?: string; readonly message?: string };
      return {
        ok: false,
        tool,
        deviceId,
        status: err.status ?? 500,
        code: err.code ?? "UI_TREE_FAILED",
        message: err.message ?? String(error),
      };
    }
  }

  // 1. Mandatory brake-guard check before ANY mutating GUI action.
  try {
    await service.brakeGuard.assertAiAllowed();
  } catch (error) {
    if (error instanceof LanDesktopBrakeConflictError) {
      return {
        ok: false,
        tool,
        deviceId,
        status: 409,
        code: error.code,
        message: error.message,
      };
    }
    throw error;
  }

  const event = buildEventFromToolArgs(tool, args);
  if (!event) {
    return {
      ok: false,
      tool,
      deviceId,
      status: 400,
      code: "INVALID_DESKTOP_TOOL",
      message: `Unknown desktop tool: ${tool}`,
    };
  }

  // 2. Mandatory sensitive-action redline check (unless explicitly approved by human).
  if (!approvedOverride) {
    const uiTree = service.backend.supported
      ? await service.getUiTree({ deviceId, maxControls: 80 }).catch(() => undefined)
      : undefined;
    let targetPoint: { readonly x: number; readonly y: number } | undefined;
    if (event.kind === "click" || event.kind === "move" || event.kind === "mouse_down" || event.kind === "mouse_up" || event.kind === "wheel") {
      const sz = uiTree
        ? { width: uiTree.screenWidth, height: uiTree.screenHeight }
        : await service.backend.getScreenSize().catch(() => ({ width: 1, height: 1 }));
      targetPoint = resolveDesktopPoint(
        event.x,
        event.y,
        sz.width,
        sz.height,
        event.coordSpace,
      );
    }
    const hit = evaluateSensitiveDesktopAction({
      tool,
      args,
      uiTree,
      targetPoint,
    });
    if (hit) {
      service.brakeGuard.pauseByHuman(hit.reason);
      const approvalId = await onSensitiveIntercept?.(hit);
      const finalHit: LanDesktopSensitiveHit = approvalId
        ? { ...hit, approvalId }
        : hit;
      return {
        ok: false,
        tool,
        deviceId,
        status: 423,
        code: "SENSITIVE_ACTION_INTERCEPTED",
        message: finalHit.reason,
        sensitiveHit: finalHit,
      };
    }
  }

  // 3. Execute through brake-guarded input layer.
  const res = await service.sendInput({
    deviceId,
    actor: "ai",
    event,
  });
  if (!res.ok) {
    return {
      ok: false,
      tool,
      deviceId,
      status: res.code === "HUMAN_TAKEOVER_CONFLICT" ? 409 : 500,
      code: res.code ?? "DESKTOP_INPUT_ERROR",
      message: res.message,
    };
  }
  return {
    ok: true,
    tool,
    deviceId,
    data: { executed: true, brakeState: res.brakeState },
  };
}
