// Dynamic Agent extension exposing LAN device discovery and the 6 atomic
// lan-desktop GUI tools. Registers zero tools and zero prompt guidance when
// the LAN Hive feature flag is disabled.

import { defineRuntimeTool, type AgentExtension } from "@mavis/agent-runtime";
import {
  createLocalTurnToolCatalogInput,
  filterLocalTurnCapabilityInventory,
} from "@mavis/harness";
import { Type } from "@sinclair/typebox";
import type {
  LanDesktopGuiToolName,
  LanDesktopToolAdapter,
  LanDesktopToolInvokeResult,
} from "../../local/lan-desktop-host-contract.js";

function toErrorResult(toolName: string, payload: Record<string, unknown>) {
  const text = JSON.stringify(payload);
  return {
    tool_name: toolName,
    text,
    content: [{ type: "text" as const, text }],
    details: payload,
    isError: true,
  };
}

function toJsonResult(toolName: string, payload: unknown) {
  const text = JSON.stringify(payload);
  return {
    tool_name: toolName,
    text,
    content: [{ type: "text" as const, text }],
    details: { result: payload },
  };
}

function formatGuiFailure(res: LanDesktopToolInvokeResult) {
  return toErrorResult(res.tool, {
    ok: false,
    tool: res.tool,
    deviceId: res.deviceId,
    ...(res.status !== undefined ? { status: res.status } : {}),
    code: res.code ?? "DESKTOP_TOOL_ERROR",
    message: res.message ?? `Desktop tool ${res.tool} failed.`,
    ...(res.sensitiveHit ? { sensitiveHit: res.sensitiveHit } : {}),
  });
}

function extractDeviceId(input: Record<string, unknown>): {
  readonly deviceId?: string;
  readonly args: Record<string, unknown>;
} {
  const { deviceId, ...rest } = input;
  return {
    ...(typeof deviceId === "string" && deviceId.trim().length > 0
      ? { deviceId: deviceId.trim() }
      : {}),
    args: rest,
  };
}

async function runGuiTool(
  adapter: LanDesktopToolAdapter,
  tool: LanDesktopGuiToolName,
  rawInput: Record<string, unknown>,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  if (!adapter.isEnabled()) {
    return toErrorResult(tool, {
      ok: false,
      code: "LAN_HIVE_DISABLED",
      message: "LAN Hive / virtual desktop is disabled on this host.",
    });
  }
  const { deviceId, args } = extractDeviceId(rawInput);
  try {
    const res = await adapter.invokeTool({
      ...(deviceId ? { deviceId } : {}),
      tool,
      args,
    });
    if (!res.ok) return formatGuiFailure(res);
    return toJsonResult(tool, res);
  } catch (error) {
    return toErrorResult(tool, {
      ok: false,
      tool,
      code:
        typeof error === "object" && error !== null && "code" in error
          ? String(error.code)
          : "DESKTOP_TOOL_ERROR",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

function buildScreenshotTool(
  adapter: LanDesktopToolAdapter,
  supportsImage: boolean,
) {
  return defineRuntimeTool({
    name: "desktop_screenshot",
    description:
      "Capture a JPEG screenshot of the local host or a paired LAN device desktop for visual inspection. Omit deviceId for the local host.",
    schema: Type.Object(
      {
        deviceId: Type.Optional(
          Type.String({
            description:
              "Target deviceId from desktop_list_devices. Omit for the local machine.",
          }),
        ),
        quality: Type.Optional(
          Type.Number({
            description: "JPEG quality (1-100). Defaults to 70.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
    source: "builtin",
    execute: async (_context, input, signal) => {
      signal?.throwIfAborted();
      if (!adapter.isEnabled()) {
        return toErrorResult("desktop_screenshot", {
          ok: false,
          code: "LAN_HIVE_DISABLED",
          message: "LAN Hive / virtual desktop is disabled on this host.",
        });
      }
      const { deviceId, args } = extractDeviceId(input);
      try {
        const res = await adapter.invokeTool({
          ...(deviceId ? { deviceId } : {}),
          tool: "desktop_screenshot",
          args,
        });
        if (!res.ok) return formatGuiFailure(res);

        const frame =
          res.data && typeof res.data === "object"
            ? (res.data as Record<string, unknown>)
            : undefined;
        const dataBase64 =
          typeof frame?.dataBase64 === "string" ? frame.dataBase64 : "";
        const mimeType =
          typeof frame?.mimeType === "string" && frame.mimeType
            ? frame.mimeType
            : "image/jpeg";
        const meta = {
          ok: true,
          tool: res.tool,
          deviceId: res.deviceId,
          width: frame?.width,
          height: frame?.height,
          seq: frame?.seq,
          capturedAt: frame?.capturedAt,
          brakeState: frame?.brakeState,
          mimeType,
          hasImageData: dataBase64.length > 0,
        };
        if (supportsImage && dataBase64.length > 0) {
          const text = JSON.stringify(meta);
          return {
            tool_name: "desktop_screenshot",
            text,
            content: [
              { type: "text" as const, text },
              { type: "image" as const, data: dataBase64, mimeType },
            ],
            details: { result: meta },
          };
        }
        const fallback = {
          ...meta,
          note: "Current model does not accept image blocks (or frame had no image data). Use desktop_ui_tree to inspect foreground controls.",
        };
        return toJsonResult("desktop_screenshot", fallback);
      } catch (error) {
        return toErrorResult("desktop_screenshot", {
          ok: false,
          tool: "desktop_screenshot",
          code:
            typeof error === "object" && error !== null && "code" in error
              ? String(error.code)
              : "SCREENSHOT_FAILED",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  });
}

export function createLanDesktopToolsExtension(
  adapter: LanDesktopToolAdapter,
): AgentExtension {
  const listDevicesTool = defineRuntimeTool({
    name: "desktop_list_devices",
    description:
      "List the local machine and discovered/paired same-account LAN devices available for virtual desktop control.",
    schema: Type.Object({}, { additionalProperties: false }),
    source: "builtin",
    execute: async (_context, _input, signal) => {
      signal?.throwIfAborted();
      if (!adapter.isEnabled()) {
        return toErrorResult("desktop_list_devices", {
          ok: false,
          code: "LAN_HIVE_DISABLED",
          message: "LAN Hive / virtual desktop is disabled on this host.",
        });
      }
      try {
        const result = await adapter.listDevices();
        return toJsonResult("desktop_list_devices", result);
      } catch (error) {
        return toErrorResult("desktop_list_devices", {
          ok: false,
          code:
            typeof error === "object" && error !== null && "code" in error
              ? String(error.code)
              : "LIST_DEVICES_FAILED",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    },
  });

  const screenshotWithImage = buildScreenshotTool(adapter, true);
  const screenshotTextOnly = buildScreenshotTool(adapter, false);

  const uiTreeTool = defineRuntimeTool({
    name: "desktop_ui_tree",
    description:
      "Read the foreground window interactive control tree (names, types, bounds, center coordinates, IsPassword flags) via Windows UI Automation.",
    schema: Type.Object(
      {
        deviceId: Type.Optional(
          Type.String({
            description:
              "Target deviceId from desktop_list_devices. Omit for the local machine.",
          }),
        ),
        maxControls: Type.Optional(
          Type.Number({
            description: "Maximum number of controls to return. Defaults to 80.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
    source: "builtin",
    execute: (_context, input, signal) =>
      runGuiTool(adapter, "desktop_ui_tree", input, signal),
  });

  const clickTool = defineRuntimeTool({
    name: "desktop_click",
    description:
      "Click or double-click at coordinates on the local or paired LAN desktop. Default coordSpace is normalized (0..1000). Respects auto-brake (409) and sensitive redlines (423).",
    schema: Type.Object(
      {
        deviceId: Type.Optional(Type.String()),
        x: Type.Number({
          description: "X coordinate (0..1000 when normalized, or pixels when physical).",
        }),
        y: Type.Number({
          description: "Y coordinate (0..1000 when normalized, or pixels when physical).",
        }),
        button: Type.Optional(
          Type.String({ enum: ["left", "right", "middle"] }),
        ),
        clicks: Type.Optional(Type.Number({ description: "1 for single click, 2 for double click." })),
        coordSpace: Type.Optional(
          Type.String({ enum: ["normalized", "physical"] }),
        ),
      },
      { additionalProperties: false },
    ),
    source: "builtin",
    execute: (_context, input, signal) =>
      runGuiTool(adapter, "desktop_click", input, signal),
  });

  const mouseTool = defineRuntimeTool({
    name: "desktop_mouse",
    description:
      "Move, press, release, drag, or scroll the mouse on the local or paired LAN desktop. Default coordSpace is normalized (0..1000).",
    schema: Type.Object(
      {
        deviceId: Type.Optional(Type.String()),
        action: Type.String({
          enum: ["move", "mouse_down", "mouse_up", "drag", "wheel"],
        }),
        x: Type.Optional(Type.Number()),
        y: Type.Optional(Type.Number()),
        fromX: Type.Optional(Type.Number()),
        fromY: Type.Optional(Type.Number()),
        toX: Type.Optional(Type.Number()),
        toY: Type.Optional(Type.Number()),
        deltaX: Type.Optional(Type.Number()),
        deltaY: Type.Optional(Type.Number()),
        button: Type.Optional(
          Type.String({ enum: ["left", "right", "middle"] }),
        ),
        coordSpace: Type.Optional(
          Type.String({ enum: ["normalized", "physical"] }),
        ),
      },
      { additionalProperties: false },
    ),
    source: "builtin",
    execute: (_context, input, signal) =>
      runGuiTool(adapter, "desktop_mouse", input, signal),
  });

  const typeTool = defineRuntimeTool({
    name: "desktop_type",
    description:
      "Type Unicode or Chinese text safely on the local or paired LAN desktop via clipboard backup, write, Ctrl+V, and restore. Respects auto-brake (409) and sensitive redlines (423).",
    schema: Type.Object(
      {
        deviceId: Type.Optional(Type.String()),
        text: Type.String({ description: "Text to type into the focused control." }),
      },
      { additionalProperties: false },
    ),
    source: "builtin",
    execute: (_context, input, signal) =>
      runGuiTool(adapter, "desktop_type", input, signal),
  });

  const hotkeyTool = defineRuntimeTool({
    name: "desktop_hotkey",
    description:
      "Send a key press or shortcut combination (e.g., key='s', modifiers=['ctrl']) to the local or paired LAN desktop. Respects auto-brake (409) and sensitive redlines (423).",
    schema: Type.Object(
      {
        deviceId: Type.Optional(Type.String()),
        key: Type.String({ description: "Primary key name, e.g. Enter, Tab, s, Escape." }),
        modifiers: Type.Optional(
          Type.Array(Type.String({ enum: ["ctrl", "alt", "shift", "meta"] })),
        ),
      },
      { additionalProperties: false },
    ),
    source: "builtin",
    execute: (_context, input, signal) =>
      runGuiTool(adapter, "desktop_hotkey", input, signal),
  });

  const mutatingTools = [clickTool, mouseTool, typeTool, hotkeyTool];

  return {
    id: "lan-desktop-tools",
    description: "LAN Hive device discovery and guarded virtual desktop GUI tools.",
    init(api) {
      api.registerTool((context) => {
        if (!adapter.isEnabled()) return null;
        const facts = createLocalTurnToolCatalogInput(context);
        const supportsImage = facts.modelCapabilities?.support_image !== false;
        const readOnlyTools = [
          listDevicesTool,
          supportsImage ? screenshotWithImage : screenshotTextOnly,
          uiTreeTool,
        ];
        const readOnlyOnly = Boolean(
          facts.agentProfile?.trustedBuiltin &&
            ["explore", "verifier"].includes(facts.agentProfile.canonicalRole ?? ""),
        );
        const candidates = readOnlyOnly
          ? readOnlyTools
          : [...readOnlyTools, ...mutatingTools];
        const admitted = filterLocalTurnCapabilityInventory({
          sources: {
            nativeTools: candidates,
            mcpEntries: [],
            threadGoalTools: [],
            cuRuntimeAvailable: false,
          },
          modelCapabilities: facts.modelCapabilities,
          agentProfile: facts.agentProfile,
        }).nativeTools;
        return admitted.length > 0 ? admitted : null;
      });
      api.contributeSystemPrompt(() => {
        if (!adapter.isEnabled()) return null;
        return [
          "LAN Virtual Desktop tools are enabled.",
          "- Call `desktop_list_devices` to inspect local and paired LAN `deviceId` values. Omit `deviceId` to target the local machine.",
          "- Inspect screen state with `desktop_screenshot` and `desktop_ui_tree` before acting. Default coordinates are normalized `0..1000`.",
          "- If any tool returns `409 HUMAN_TAKEOVER_CONFLICT` or `423 SENSITIVE_ACTION_INTERCEPTED`, stop further mutating desktop calls immediately and inform the user so they can review the approval queue or take over.",
        ].join("\n");
      });
    },
  };
}
