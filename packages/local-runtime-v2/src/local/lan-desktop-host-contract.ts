// Public host contract for LAN Virtual Desktop Agent tools.
// Consumed by `@mavis/local-runtime-v2` and injected by the WebUI runtime host
// so conversations can discover LAN devices and call the 6 GUI tools directly
// when the LAN Hive switch is enabled.

export type LanDesktopAgentToolName =
  | "desktop_list_devices"
  | "desktop_screenshot"
  | "desktop_ui_tree"
  | "desktop_click"
  | "desktop_mouse"
  | "desktop_type"
  | "desktop_hotkey";

export type LanDesktopGuiToolName = Exclude<
  LanDesktopAgentToolName,
  "desktop_list_devices"
>;

export interface LanDesktopToolSensitiveHit {
  readonly category: string;
  readonly reason: string;
  readonly matchedText?: string;
  readonly windowTitle?: string;
  readonly controlName?: string;
  readonly approvalId?: string;
}

export interface LanDesktopToolInvokeResult {
  readonly ok: boolean;
  readonly tool: LanDesktopGuiToolName;
  readonly deviceId: string;
  readonly data?: unknown;
  readonly code?: string;
  readonly status?: number;
  readonly message?: string;
  readonly sensitiveHit?: LanDesktopToolSensitiveHit;
}

export interface LanDesktopToolAdapter {
  /** Checked dynamically on every Turn; returns false when LAN Hive is disabled. */
  isEnabled(): boolean;
  /** Lists local and discovered/paired LAN devices for target selection. */
  listDevices(): Promise<unknown>;
  /** Runs one of the 6 atomic GUI tools locally or over encrypted LAN peer RPC. */
  invokeTool(input: {
    readonly deviceId?: string;
    readonly tool: LanDesktopGuiToolName;
    readonly args?: Record<string, unknown>;
  }): Promise<LanDesktopToolInvokeResult>;
}
