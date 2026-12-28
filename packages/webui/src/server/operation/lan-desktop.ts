// Wire operation descriptors and validators for LAN virtual desktop operations.

import {
  LAN_DESKTOP_ALLOWED_FPS,
  type LanDesktopFps,
  type LanDesktopInputEvent,
  type LanDesktopToolName,
  type WebuiLanDesktopGetStatusRequest,
  type WebuiLanDesktopGetUiTreeRequest,
  type WebuiLanDesktopInvokeToolRequest,
  type WebuiLanDesktopSendInputRequest,
  type WebuiLanDesktopSetBrakeRequest,
  type WebuiLanDesktopWatchFramesRequest,
} from "../../shared/contracts/lan-desktop.js";
import {
  LAN_DESKTOP_GET_STATUS_OPERATION_NAME,
  LAN_DESKTOP_GET_UI_TREE_OPERATION_NAME,
  LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME,
  LAN_DESKTOP_SEND_INPUT_OPERATION_NAME,
  LAN_DESKTOP_SET_BRAKE_OPERATION_NAME,
  LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME,
} from "../../shared/operation-names.js";
import {
  invalidBody,
  requireRecord,
  type WebuiOperation,
  type WebuiOperationValidation,
} from "./operation-contract.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalDeviceId(
  value: unknown,
  op: string,
): WebuiOperationValidation<string | undefined> {
  if (value === undefined) return { ok: true, body: undefined };
  if (typeof value !== "string" || value.trim().length === 0) {
    return invalidBody(`${op} requires a non-empty deviceId when provided`);
  }
  return { ok: true, body: value.trim() };
}

function validateInputEvent(
  raw: unknown,
  op: string,
): WebuiOperationValidation<LanDesktopInputEvent> {
  if (!isRecord(raw) || typeof raw.kind !== "string") {
    return invalidBody(`${op} requires an event object with a kind`);
  }
  switch (raw.kind) {
    case "move":
    case "click":
    case "mouse_down":
    case "mouse_up":
      if (typeof raw.x !== "number" || typeof raw.y !== "number" || !Number.isFinite(raw.x) || !Number.isFinite(raw.y)) {
        return invalidBody(`${op} ${raw.kind} event requires finite x and y`);
      }
      return { ok: true, body: raw as unknown as LanDesktopInputEvent };
    case "drag":
      if (
        typeof raw.fromX !== "number" ||
        typeof raw.fromY !== "number" ||
        typeof raw.toX !== "number" ||
        typeof raw.toY !== "number"
      ) {
        return invalidBody(`${op} drag event requires finite fromX/fromY/toX/toY`);
      }
      return { ok: true, body: raw as unknown as LanDesktopInputEvent };
    case "wheel":
      if (
        typeof raw.x !== "number" ||
        typeof raw.y !== "number" ||
        typeof raw.deltaX !== "number" ||
        typeof raw.deltaY !== "number"
      ) {
        return invalidBody(`${op} wheel event requires finite x/y/deltaX/deltaY`);
      }
      return { ok: true, body: raw as unknown as LanDesktopInputEvent };
    case "key":
      if (typeof raw.key !== "string" || raw.key.trim().length === 0) {
        return invalidBody(`${op} key event requires a non-empty key`);
      }
      return { ok: true, body: raw as unknown as LanDesktopInputEvent };
    case "text":
      if (typeof raw.text !== "string") {
        return invalidBody(`${op} text event requires a string text`);
      }
      return { ok: true, body: raw as unknown as LanDesktopInputEvent };
    default:
      return invalidBody(`${op} unknown event kind "${raw.kind}"`);
  }
}

export const lanDesktopGetStatusOperation: WebuiOperation<WebuiLanDesktopGetStatusRequest> = {
  name: LAN_DESKTOP_GET_STATUS_OPERATION_NAME,
  validate: (raw) => {
    if (raw === undefined || raw === null) return { ok: true, body: {} };
    const r = requireRecord(LAN_DESKTOP_GET_STATUS_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const d = optionalDeviceId(r.body.deviceId, LAN_DESKTOP_GET_STATUS_OPERATION_NAME);
    if (!d.ok) return d;
    return { ok: true, body: d.body ? { deviceId: d.body } : {} };
  },
};

export const lanDesktopSetBrakeOperation: WebuiOperation<WebuiLanDesktopSetBrakeRequest> = {
  name: LAN_DESKTOP_SET_BRAKE_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_DESKTOP_SET_BRAKE_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const action = r.body.action;
    if (action !== "pause" && action !== "resume" && action !== "engage_ai") {
      return invalidBody(
        `${LAN_DESKTOP_SET_BRAKE_OPERATION_NAME} action must be pause, resume, or engage_ai`,
      );
    }
    const d = optionalDeviceId(r.body.deviceId, LAN_DESKTOP_SET_BRAKE_OPERATION_NAME);
    if (!d.ok) return d;
    const reason = typeof r.body.reason === "string" ? r.body.reason : undefined;
    return {
      ok: true,
      body: {
        action,
        ...(d.body ? { deviceId: d.body } : {}),
        ...(reason ? { reason } : {}),
      },
    };
  },
};

export const lanDesktopSendInputOperation: WebuiOperation<WebuiLanDesktopSendInputRequest> = {
  name: LAN_DESKTOP_SEND_INPUT_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_DESKTOP_SEND_INPUT_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const actor = r.body.actor;
    if (actor !== "human" && actor !== "ai") {
      return invalidBody(`${LAN_DESKTOP_SEND_INPUT_OPERATION_NAME} actor must be human or ai`);
    }
    const d = optionalDeviceId(r.body.deviceId, LAN_DESKTOP_SEND_INPUT_OPERATION_NAME);
    if (!d.ok) return d;
    const ev = validateInputEvent(r.body.event, LAN_DESKTOP_SEND_INPUT_OPERATION_NAME);
    if (!ev.ok) return ev;
    return {
      ok: true,
      body: {
        actor,
        event: ev.body,
        ...(d.body ? { deviceId: d.body } : {}),
      },
    };
  },
};

export const lanDesktopWatchFramesOperation: WebuiOperation<WebuiLanDesktopWatchFramesRequest> = {
  name: LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME,
  validate: (raw) => {
    if (raw === undefined || raw === null) return { ok: true, body: {} };
    const r = requireRecord(LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const d = optionalDeviceId(r.body.deviceId, LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME);
    if (!d.ok) return d;
    const fps = r.body.fps;
    if (
      fps !== undefined &&
      (typeof fps !== "number" ||
        !LAN_DESKTOP_ALLOWED_FPS.includes(fps as LanDesktopFps))
    ) {
      return invalidBody(
        `${LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME} fps must be one of 1, 3, 5, 10`,
      );
    }
    const quality = r.body.quality;
    if (
      quality !== undefined &&
      (typeof quality !== "number" || !Number.isFinite(quality) || quality < 25 || quality > 95)
    ) {
      return invalidBody(
        `${LAN_DESKTOP_WATCH_FRAMES_OPERATION_NAME} quality must be between 25 and 95`,
      );
    }
    return {
      ok: true,
      body: {
        ...(d.body ? { deviceId: d.body } : {}),
        ...(fps !== undefined ? { fps: fps as LanDesktopFps } : {}),
        ...(quality !== undefined ? { quality } : {}),
      },
    };
  },
};

const VALID_DESKTOP_TOOLS: readonly LanDesktopToolName[] = [
  "desktop_screenshot",
  "desktop_ui_tree",
  "desktop_click",
  "desktop_mouse",
  "desktop_type",
  "desktop_hotkey",
];

export const lanDesktopGetUiTreeOperation: WebuiOperation<WebuiLanDesktopGetUiTreeRequest> = {
  name: LAN_DESKTOP_GET_UI_TREE_OPERATION_NAME,
  validate: (raw) => {
    if (raw === undefined || raw === null) return { ok: true, body: {} };
    const r = requireRecord(LAN_DESKTOP_GET_UI_TREE_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const d = optionalDeviceId(r.body.deviceId, LAN_DESKTOP_GET_UI_TREE_OPERATION_NAME);
    if (!d.ok) return d;
    const maxControls = r.body.maxControls;
    if (
      maxControls !== undefined &&
      (typeof maxControls !== "number" || !Number.isFinite(maxControls) || maxControls < 1 || maxControls > 200)
    ) {
      return invalidBody(
        `${LAN_DESKTOP_GET_UI_TREE_OPERATION_NAME} maxControls must be between 1 and 200`,
      );
    }
    return {
      ok: true,
      body: {
        ...(d.body ? { deviceId: d.body } : {}),
        ...(maxControls !== undefined ? { maxControls: Math.round(maxControls) } : {}),
      },
    };
  },
};

export const lanDesktopInvokeToolOperation: WebuiOperation<WebuiLanDesktopInvokeToolRequest> = {
  name: LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME,
  validate: (raw) => {
    const r = requireRecord(LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME, raw);
    if (!r.ok) return r;
    const tool = r.body.tool;
    if (
      typeof tool !== "string" ||
      !VALID_DESKTOP_TOOLS.includes(tool as LanDesktopToolName)
    ) {
      return invalidBody(
        `${LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME} tool must be one of ${VALID_DESKTOP_TOOLS.join(", ")}`,
      );
    }
    const d = optionalDeviceId(r.body.deviceId, LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME);
    if (!d.ok) return d;
    if (r.body.args !== undefined && !isRecord(r.body.args)) {
      return invalidBody(`${LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME} args must be an object`);
    }
    if (
      r.body.approvedOverride !== undefined &&
      typeof r.body.approvedOverride !== "boolean"
    ) {
      return invalidBody(
        `${LAN_DESKTOP_INVOKE_TOOL_OPERATION_NAME} approvedOverride must be a boolean`,
      );
    }
    return {
      ok: true,
      body: {
        tool: tool as LanDesktopToolName,
        ...(d.body ? { deviceId: d.body } : {}),
        ...(r.body.args !== undefined ? { args: r.body.args } : {}),
        ...(r.body.approvedOverride !== undefined
          ? { approvedOverride: r.body.approvedOverride }
          : {}),
      },
    };
  },
};
