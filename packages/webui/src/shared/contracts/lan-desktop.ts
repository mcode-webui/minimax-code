// Shared contracts for LAN virtual desktop capture, input passthrough, and auto-brake guard.

import type { LanMeshDevicePlatform } from "./lan-mesh.js";

export type LanDesktopBrakeState = "IDLE" | "AI_ACTIVE" | "PAUSED_BY_HUMAN";

export type LanDesktopFps = 1 | 3 | 5 | 10;

export const LAN_DESKTOP_ALLOWED_FPS: readonly LanDesktopFps[] = [1, 3, 5, 10];

export const LAN_DESKTOP_DEFAULT_FPS: LanDesktopFps = 3;

export const LAN_DESKTOP_DEFAULT_QUALITY = 70;

export interface LanDesktopBrakeStatus {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: LanMeshDevicePlatform;
  readonly state: LanDesktopBrakeState;
  readonly reason?: string;
  readonly updatedAt: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly fps: LanDesktopFps;
  readonly subscribers: number;
  readonly supported: boolean;
  readonly unsupportedReason?: string;
}

export interface LanDesktopFrame {
  readonly deviceId: string;
  readonly seq: number;
  readonly capturedAt: number;
  readonly width: number;
  readonly height: number;
  readonly mimeType: "image/jpeg";
  readonly dataBase64: string;
  readonly brakeState: LanDesktopBrakeState;
}

export type LanDesktopCoordSpace = "normalized" | "physical";

export type LanDesktopMouseButton = "left" | "right" | "middle";

export type LanDesktopModifier = "ctrl" | "alt" | "shift" | "meta";

export type LanDesktopInputEvent =
  | {
      readonly kind: "move";
      readonly x: number;
      readonly y: number;
      readonly coordSpace?: LanDesktopCoordSpace;
    }
  | {
      readonly kind: "click";
      readonly x: number;
      readonly y: number;
      readonly button?: LanDesktopMouseButton;
      readonly clicks?: 1 | 2;
      readonly coordSpace?: LanDesktopCoordSpace;
    }
  | {
      readonly kind: "mouse_down" | "mouse_up";
      readonly x: number;
      readonly y: number;
      readonly button?: LanDesktopMouseButton;
      readonly coordSpace?: LanDesktopCoordSpace;
    }
  | {
      readonly kind: "drag";
      readonly fromX: number;
      readonly fromY: number;
      readonly toX: number;
      readonly toY: number;
      readonly button?: LanDesktopMouseButton;
      readonly coordSpace?: LanDesktopCoordSpace;
    }
  | {
      readonly kind: "wheel";
      readonly x: number;
      readonly y: number;
      readonly deltaX: number;
      readonly deltaY: number;
      readonly coordSpace?: LanDesktopCoordSpace;
    }
  | {
      readonly kind: "key";
      readonly key: string;
      readonly modifiers?: readonly LanDesktopModifier[];
    }
  | {
      readonly kind: "text";
      readonly text: string;
    };

export interface WebuiLanDesktopGetStatusRequest {
  readonly deviceId?: string;
}

export interface WebuiLanDesktopSetBrakeRequest {
  readonly deviceId?: string;
  readonly action: "pause" | "resume" | "engage_ai";
  readonly reason?: string;
}

export interface WebuiLanDesktopSendInputRequest {
  readonly deviceId?: string;
  readonly actor: "human" | "ai";
  readonly event: LanDesktopInputEvent;
}

export interface WebuiLanDesktopSendInputResult {
  readonly ok: boolean;
  readonly brakeState: LanDesktopBrakeState;
  readonly code?: string;
  readonly message?: string;
}

export interface WebuiLanDesktopWatchFramesRequest {
  readonly deviceId?: string;
  readonly fps?: LanDesktopFps;
  readonly quality?: number;
}

export type WebuiLanDesktopWatchFramesResult =
  | {
      readonly ok: true;
      readonly source: AsyncIterable<LanDesktopFrame>;
    }
  | {
      readonly ok: false;
      readonly status: number;
      readonly body: {
        readonly key?: string;
        readonly message: string;
        readonly detail?: string;
      };
    };

export interface LanDesktopUiControl {
  readonly id: string;
  readonly name: string;
  readonly controlType: string;
  readonly automationId?: string;
  readonly isPassword: boolean;
  readonly isEnabled: boolean;
  readonly bounds: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly center: {
    readonly x: number;
    readonly y: number;
  };
}

export interface LanDesktopUiTreeSnapshot {
  readonly deviceId: string;
  readonly capturedAt: number;
  readonly windowTitle: string;
  readonly processId?: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly controls: readonly LanDesktopUiControl[];
}

export type LanDesktopToolName =
  | "desktop_screenshot"
  | "desktop_ui_tree"
  | "desktop_click"
  | "desktop_mouse"
  | "desktop_type"
  | "desktop_hotkey";

export type LanDesktopSensitiveCategory =
  | "password"
  | "payment"
  | "uac"
  | "destructive_delete";

export interface LanDesktopSensitiveHit {
  readonly category: LanDesktopSensitiveCategory;
  readonly reason: string;
  readonly matchedText?: string;
  readonly windowTitle?: string;
  readonly controlName?: string;
  readonly approvalId?: string;
}

export interface WebuiLanDesktopGetUiTreeRequest {
  readonly deviceId?: string;
  readonly maxControls?: number;
}

export interface WebuiLanDesktopInvokeToolRequest {
  readonly deviceId?: string;
  readonly tool: LanDesktopToolName;
  readonly args?: Record<string, unknown>;
  readonly approvedOverride?: boolean;
}

export interface WebuiLanDesktopInvokeToolResult {
  readonly ok: boolean;
  readonly tool: LanDesktopToolName;
  readonly deviceId: string;
  readonly data?: unknown;
  readonly code?: string;
  readonly status?: number;
  readonly message?: string;
  readonly sensitiveHit?: LanDesktopSensitiveHit;
}
