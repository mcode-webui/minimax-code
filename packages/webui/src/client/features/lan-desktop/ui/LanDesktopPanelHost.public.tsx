// Published virtual desktop panel for the right workspace "桌面 (Desktop)" tab.
// Streams JPEG frames on-demand while mounted, forwards mouse/wheel/keyboard/IME
// text input, and exposes auto-brake status + "暂停 AI" / "交回 AI" controls.

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  LAN_DESKTOP_ALLOWED_FPS,
  LAN_DESKTOP_DEFAULT_FPS,
  type LanDesktopBrakeState,
  type LanDesktopBrakeStatus,
  type LanDesktopFps,
  type LanDesktopFrame,
  type LanDesktopInputEvent,
  type LanDesktopModifier,
  type LanDesktopMouseButton,
} from "../../../../shared/contracts/lan-desktop.js";
import { useWebuiPortSlice } from "../../../bindings/port-slices-context.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiTextInput } from "../../../ui/field.js";
import { FeedbackEmpty } from "../../../ui/feedback.js";
import { WebuiInline } from "../../../ui/layout-primitives.js";
import { useWebuiToastError, useWebuiToastSuccess } from "../../../ui/toast.js";
import {
  createSerializedDesktopInputQueue,
  type SerializedDesktopInputQueue,
} from "../application/lan-desktop-owner.js";

const DRAG_MOVE_THROTTLE_MS = 50;

export interface LanDesktopPanelHostProps {
  readonly deviceId: string;
  readonly deviceName: string;
}

function brakeLabel(state: LanDesktopBrakeState): string {
  switch (state) {
    case "AI_ACTIVE":
      return "AI 操控中";
    case "PAUSED_BY_HUMAN":
      return "人工接管 · 已刹车";
    case "IDLE":
    default:
      return "空闲";
  }
}

function resolveMouseButton(button: number): LanDesktopMouseButton {
  if (button === 2) return "right";
  if (button === 1) return "middle";
  return "left";
}

export function LanDesktopPanelHost({
  deviceId,
  deviceName,
}: LanDesktopPanelHostProps): ReactElement {
  const slice = useWebuiPortSlice("lanDesktop");
  const [fps, setFps] = useState<LanDesktopFps>(LAN_DESKTOP_DEFAULT_FPS);
  const [frame, setFrame] = useState<LanDesktopFrame>();
  const [status, setStatus] = useState<LanDesktopBrakeStatus>();
  const [streamError, setStreamError] = useState<string>();
  const [textDraft, setTextDraft] = useState("");
  const [toastSuccess, setToastSuccess] = useState<string>();
  const [toastError, setToastError] = useState<string>();
  const imgRef = useRef<HTMLImageElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const activeButtonRef = useRef<LanDesktopMouseButton | null>(null);
  const lastMoveSentAtRef = useRef<number>(0);
  const lastPointRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const inputQueueRef = useRef<SerializedDesktopInputQueue | null>(null);

  useWebuiToastSuccess(toastSuccess, { testId: "lan-desktop-toast-success" });
  useWebuiToastError(toastError, { testId: "lan-desktop-toast-error" });

  const brakeState: LanDesktopBrakeState =
    status?.state ?? frame?.brakeState ?? "IDLE";

  useEffect(() => {
    if (!slice?.lanDesktopGetStatus) return;
    let active = true;
    void slice
      .lanDesktopGetStatus({ deviceId })
      .then((next) => {
        if (active) setStatus(next);
      })
      .catch((error: unknown) => {
        if (active) {
          setStreamError(
            error instanceof Error ? error.message : "读取桌面状态失败",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [slice, deviceId]);

  useEffect(() => {
    const watch = slice?.lanDesktopWatchFrames;
    if (!watch) return;
    setStreamError(undefined);
    const stop = watch(
      { deviceId, fps, quality: 70 },
      (nextFrame) => {
        setFrame(nextFrame);
        setStatus((prev) =>
          prev && prev.state === nextFrame.brakeState
            ? prev
            : prev
              ? { ...prev, state: nextFrame.brakeState }
              : prev,
        );
      },
      (error) => {
        setStreamError(error.message);
      },
    );
    return () => stop();
  }, [slice, deviceId, fps]);

  useEffect(() => {
    const sendInput = slice?.lanDesktopSendInput;
    if (!sendInput) {
      inputQueueRef.current = null;
      return;
    }
    let active = true;
    const queue = createSerializedDesktopInputQueue(async (event) => {
      try {
        const res = await sendInput({ deviceId, actor: "human", event });
        if (!active) return;
        setStatus((prev) =>
          prev ? { ...prev, state: res.brakeState } : prev,
        );
        if (!res.ok && res.message) {
          setToastError(undefined);
          setToastError(res.message);
        }
      } catch (error: unknown) {
        if (!active) return;
        setToastError(
          error instanceof Error ? error.message : "发送桌面输入失败",
        );
      }
    });
    inputQueueRef.current = queue;

    const releaseActiveButton = (): void => {
      const button = activeButtonRef.current;
      if (!button) return;
      activeButtonRef.current = null;
      const pt = lastPointRef.current ?? { x: 500, y: 500 };
      queue.enqueue({
        kind: "mouse_up",
        x: pt.x,
        y: pt.y,
        button,
      });
    };

    const handleBlur = (): void => {
      releaseActiveButton();
    };
    window.addEventListener("blur", handleBlur);
    return () => {
      active = false;
      window.removeEventListener("blur", handleBlur);
      queue.clearPending();
      releaseActiveButton();
      if (inputQueueRef.current === queue) {
        inputQueueRef.current = null;
      }
    };
  }, [slice, deviceId]);

  const sendHumanEvent = (event: LanDesktopInputEvent): void => {
    inputQueueRef.current?.enqueue(event);
  };

  const toNormalized = (
    clientX: number,
    clientY: number,
  ): { readonly x: number; readonly y: number } | undefined => {
    const el = imgRef.current;
    if (!el) return undefined;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return undefined;
    const x = Math.max(0, Math.min(1000, Math.round(((clientX - rect.left) / rect.width) * 1000)));
    const y = Math.max(0, Math.min(1000, Math.round(((clientY - rect.top) / rect.height) * 1000)));
    return { x, y };
  };

  const handleMouseDown = (event: ReactMouseEvent<HTMLImageElement>): void => {
    event.preventDefault();
    viewportRef.current?.focus();
    const pt = toNormalized(event.clientX, event.clientY);
    if (!pt) return;
    lastPointRef.current = pt;
    const prevButton = activeButtonRef.current;
    if (prevButton) {
      sendHumanEvent({
        kind: "mouse_up",
        x: pt.x,
        y: pt.y,
        button: prevButton,
      });
    }
    const button = resolveMouseButton(event.button);
    activeButtonRef.current = button;
    lastMoveSentAtRef.current = Date.now();
    sendHumanEvent({
      kind: "mouse_down",
      x: pt.x,
      y: pt.y,
      button,
    });
  };

  const handleMouseMove = (event: ReactMouseEvent<HTMLImageElement>): void => {
    if (!activeButtonRef.current) return;
    const now = Date.now();
    if (now - lastMoveSentAtRef.current < DRAG_MOVE_THROTTLE_MS) return;
    const pt = toNormalized(event.clientX, event.clientY);
    if (!pt) return;
    lastPointRef.current = pt;
    lastMoveSentAtRef.current = now;
    sendHumanEvent({
      kind: "move",
      x: pt.x,
      y: pt.y,
    });
  };

  const handleMouseUp = (event: ReactMouseEvent<HTMLImageElement>): void => {
    const button = activeButtonRef.current;
    if (!button) return;
    event.preventDefault();
    activeButtonRef.current = null;
    const pt = toNormalized(event.clientX, event.clientY);
    if (!pt) return;
    lastPointRef.current = pt;
    sendHumanEvent({
      kind: "mouse_up",
      x: pt.x,
      y: pt.y,
      button,
    });
  };

  const handleWheel = (event: ReactWheelEvent<HTMLImageElement>): void => {
    const pt = toNormalized(event.clientX, event.clientY);
    if (!pt) return;
    sendHumanEvent({
      kind: "wheel",
      x: pt.x,
      y: pt.y,
      deltaX: Math.round(-event.deltaX),
      deltaY: Math.round(-event.deltaY),
    });
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (
      event.key === "Shift" ||
      event.key === "Control" ||
      event.key === "Alt" ||
      event.key === "Meta"
    ) {
      return;
    }
    const modifiers: LanDesktopModifier[] = [];
    if (event.ctrlKey) modifiers.push("ctrl");
    if (event.altKey) modifiers.push("alt");
    if (event.shiftKey) modifiers.push("shift");
    if (event.metaKey) modifiers.push("meta");
    if (event.key.length === 1 && modifiers.length === 0) {
      event.preventDefault();
      sendHumanEvent({ kind: "text", text: event.key });
      return;
    }
    event.preventDefault();
    sendHumanEvent({
      kind: "key",
      key: event.key,
      ...(modifiers.length > 0 ? { modifiers } : {}),
    });
  };

  const handleBrakeAction = (action: "pause" | "resume"): void => {
    if (!slice?.lanDesktopSetBrake) return;
    setToastSuccess(undefined);
    setToastError(undefined);
    void slice
      .lanDesktopSetBrake({ deviceId, action })
      .then((next) => {
        setStatus(next);
        setToastSuccess(
          action === "pause"
            ? "已暂停 AI 操控，进入人工接管模式"
            : "已将桌面控制权交回 AI",
        );
      })
      .catch((error: unknown) => {
        setToastError(
          error instanceof Error ? error.message : "切换控制状态失败",
        );
      });
  };

  const submitText = (): void => {
    if (!textDraft) return;
    const text = textDraft;
    setTextDraft("");
    sendHumanEvent({ kind: "text", text });
  };

  if (!slice?.lanDesktopWatchFrames) {
    return <FeedbackEmpty title="当前宿主未启用虚拟桌面能力。" />;
  }

  return (
    <div
      className="webui-lan-desktop-root"
      data-testid="lan-desktop-panel"
      data-device-id={deviceId}
      data-brake-state={brakeState}
    >
      <div className="webui-lan-desktop-toolbar">
        <WebuiInline gap="small" align="center">
          <span className="webui-lan-mesh-row-name">{deviceName || deviceId}</span>
          <span
            className={`webui-lan-desktop-state-pill is-${brakeState.toLowerCase()}`}
            data-testid="lan-desktop-brake-state"
          >
            {brakeLabel(brakeState)}
          </span>
        </WebuiInline>
        <WebuiInline gap="small" align="center">
          <div className="webui-lan-desktop-fps-group" role="group" aria-label="帧率">
            {LAN_DESKTOP_ALLOWED_FPS.map((candidate) => (
              <WebuiButton
                key={candidate}
                variant="segmented"
                size="compact"
                aria-pressed={fps === candidate}
                data-testid={`lan-desktop-fps-${candidate}`}
                onClick={() => setFps(candidate)}
              >
                {candidate} FPS
              </WebuiButton>
            ))}
          </div>
          {brakeState === "PAUSED_BY_HUMAN" ? (
            <WebuiButton
              variant="surface-quiet"
              size="compact"
              data-testid="lan-desktop-resume-ai"
              onClick={() => handleBrakeAction("resume")}
            >
              交回 AI
            </WebuiButton>
          ) : (
            <WebuiButton
              variant="quiet-action"
              size="compact"
              data-testid="lan-desktop-pause-ai"
              onClick={() => handleBrakeAction("pause")}
            >
              暂停 AI
            </WebuiButton>
          )}
        </WebuiInline>
      </div>

      <div
        ref={viewportRef}
        className="webui-lan-desktop-viewport"
        tabIndex={0}
        onKeyDown={handleKeyDown}
        data-testid="lan-desktop-viewport"
      >
        {frame ? (
          <img
            ref={imgRef}
            className="webui-lan-desktop-image"
            src={`data:${frame.mimeType};base64,${frame.dataBase64}`}
            alt={`${deviceName || deviceId} 远程桌面画面`}
            draggable={false}
            data-testid="lan-desktop-frame"
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={handleMouseUp}
            onContextMenu={(e) => {
              e.preventDefault();
            }}
            onWheel={handleWheel}
          />
        ) : (
          <FeedbackEmpty
            title={streamError ? "桌面画面连接异常" : "正在连接桌面画面…"}
            description={
              streamError ??
              status?.unsupportedReason ??
              "点击画面将自动触发人工接管刹车，随时可点击「交回 AI」恢复。"
            }
          />
        )}
      </div>

      <div className="webui-lan-desktop-input-bar">
        <WebuiTextInput
          className="min-w-0 flex-1"
          value={textDraft}
          aria-label="向桌面输入文本（支持中文）"
          placeholder="在此输入中文或文本并发送到当前光标处…"
          data-testid="lan-desktop-text-input"
          onChange={(event) => setTextDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submitText();
            }
          }}
        />
        <WebuiButton
          variant="surface-quiet"
          size="compact"
          disabled={!textDraft}
          data-testid="lan-desktop-text-send"
          onClick={submitText}
        >
          发送文本
        </WebuiButton>
      </div>
    </div>
  );
}
