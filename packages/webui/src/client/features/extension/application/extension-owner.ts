import type {
  WebuiExtensionRequest,
  WebuiExtensionResponse,
  WebuiExtensionView,
} from "../../../../shared/contracts/extension.js";
import type { ExtensionPort } from "../contracts/extension-port.js";

export interface WebuiExtensionFailure {
  readonly code: string;
  readonly message: string;
}

export interface WebuiExtensionState {
  readonly status: "idle" | "loading" | "ready" | "error";
  readonly sessionId?: string;
  readonly band: WebuiExtensionView["band"];
  readonly panes: WebuiExtensionView["panes"];
  readonly commands: WebuiExtensionView["commands"];
  readonly error?: WebuiExtensionFailure;
}

const EMPTY: WebuiExtensionState = {
  status: "idle",
  band: null,
  panes: [],
  commands: [],
};

function failure(error: unknown): WebuiExtensionFailure {
  if (typeof error === "object" && error !== null) {
    const record = error as { code?: unknown; message?: unknown };
    if (typeof record.code === "string" && typeof record.message === "string") {
      return { code: record.code, message: record.message };
    }
    if (typeof record.message === "string") {
      return { code: "EXTENSION_ERROR", message: record.message };
    }
  }
  return { code: "EXTENSION_ERROR", message: String(error) };
}

export function webuiExtensionErrorText(error: WebuiExtensionFailure): string {
  switch (error.code) {
    case "EXTENSION_PREVIEW_NOT_ACTIVE":
      return "扩展预览已停止，刷新页面或重新预览后再试。";
    case "EXTENSION_HANDLE_UNKNOWN":
      return "这个扩展按钮已经失效，请重新预览扩展。";
    case "EXTENSION_HANDLER_FAILED":
      return "扩展按钮执行失败，请检查扩展代码后重新预览。";
    case "capability_unavailable":
      return "当前连接未提供扩展服务。";
    default:
      return error.message || "扩展操作失败，请重试。";
  }
}

/** Framework-free state owner for extension bands and side-panel views. */
export function createWebuiExtensionOwner(deps: {
  readonly port: Pick<ExtensionPort, "extension">;
}) {
  let state: WebuiExtensionState = EMPTY;
  const listeners = new Set<() => void>();
  let sequence = 0;

  const publish = (next: WebuiExtensionState): void => {
    state = next;
    for (const listener of listeners) listener();
  };

  const call = async (
    request: WebuiExtensionRequest,
  ): Promise<WebuiExtensionResponse> => {
    const invoke = deps.port.extension;
    if (typeof invoke !== "function") {
      throw Object.assign(new Error("runtime host does not expose plugin extensions"), {
        code: "capability_unavailable",
      });
    }
    return await invoke.call(deps.port, request);
  };

  const apply = (sessionId: string, response: WebuiExtensionResponse): void => {
    publish({
      status: "ready",
      sessionId,
      band: response.band,
      panes: response.panes,
      commands: response.commands ?? [],
    });
  };

  return {
    getSnapshot: (): WebuiExtensionState => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async read(sessionId: string | undefined): Promise<void> {
      if (!sessionId) {
        sequence += 1;
        if (state.sessionId !== undefined || state.status !== "idle") publish(EMPTY);
        return;
      }
      const current = ++sequence;
      if (state.sessionId !== sessionId) {
        publish({ status: "loading", sessionId, band: null, panes: [], commands: [] });
      }
      try {
        const response = await call({ action: "read", sessionId });
        if (current !== sequence) return;
        apply(sessionId, response);
      } catch (error) {
        if (current !== sequence) return;
        publish({
          status: "error",
          sessionId,
          band: null,
          panes: [],
          commands: [],
          error: failure(error),
        });
      }
    },
    async press(
      sessionId: string,
      pluginId: string,
      handle: number,
      options?: {
        readonly renderSeq?: number;
        readonly value?: string | boolean;
        readonly gesture?: "press" | "input" | "select" | "change";
      },
    ): Promise<void> {
      try {
        const response = await call({
          action: "press",
          sessionId,
          pluginId,
          handle,
          ...(options?.renderSeq === undefined ? {} : { renderSeq: options.renderSeq }),
          ...(options?.value === undefined ? {} : { value: options.value }),
          ...(options?.gesture === undefined ? {} : { gesture: options.gesture }),
        });
        apply(sessionId, response);
      } catch (error) {
        publish({ ...state, error: failure(error) });
      }
    },
    async runCommand(
      sessionId: string,
      name: string,
      args?: string,
    ): Promise<string | undefined> {
      try {
        const response = await call({
          action: "command",
          sessionId,
          name,
          ...(args === undefined ? {} : { args }),
        });
        apply(sessionId, response);
        return response.commandText;
      } catch (error) {
        publish({ ...state, error: failure(error) });
        throw error;
      }
    },
    async closePane(sessionId: string, pluginId: string, paneId: string): Promise<void> {
      try {
        const response = await call({ action: "closePane", sessionId, pluginId, paneId });
        apply(sessionId, response);
      } catch (error) {
        publish({ ...state, error: failure(error) });
      }
    },
  };
}
