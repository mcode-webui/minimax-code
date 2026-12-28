// Auto-brake state machine for safe human-AI desktop coexistence.
// Polls local cursor displacement at 100ms while AI_ACTIVE; >35px unexpected
// movement or any human web desktop input immediately trips PAUSED_BY_HUMAN
// and rejects AI input with 409 HUMAN_TAKEOVER_CONFLICT until resumeAi().

import type { LanDesktopBrakeState } from "../../shared/contracts/lan-desktop.js";

export class LanDesktopBrakeConflictError extends Error {
  readonly status = 409;
  readonly code = "HUMAN_TAKEOVER_CONFLICT";

  constructor(message: string = "检测到人工接管，AI 已自动刹车；请点击「交回 AI」后再继续。") {
    super(message);
    this.name = "LanDesktopBrakeConflictError";
  }
}

export interface LanDesktopBrakeSnapshot {
  readonly state: LanDesktopBrakeState;
  readonly reason?: string;
  readonly updatedAt: number;
}

export interface LanDesktopBrakeGuardOptions {
  readonly getCursorPos: () => Promise<{ readonly x: number; readonly y: number }>;
  readonly displacementThresholdPx?: number;
  readonly pollIntervalMs?: number;
  readonly onStateChange?: (snapshot: LanDesktopBrakeSnapshot) => void;
}

export class LanDesktopBrakeGuard {
  private state: LanDesktopBrakeState = "IDLE";
  private reason: string | undefined;
  private updatedAt = Date.now();
  private expectedCursor: { x: number; y: number } | undefined;
  private pollTimer: ReturnType<typeof setInterval> | undefined;
  private polling = false;
  private aiInputInFlight = 0;
  private aiCursorEpoch = 0;
  private readonly thresholdPx: number;
  private readonly pollIntervalMs: number;
  private readonly getCursorPos: () => Promise<{ readonly x: number; readonly y: number }>;
  private readonly onStateChange?: (snapshot: LanDesktopBrakeSnapshot) => void;

  constructor(options: LanDesktopBrakeGuardOptions) {
    this.getCursorPos = options.getCursorPos;
    this.thresholdPx = options.displacementThresholdPx ?? 35;
    this.pollIntervalMs = options.pollIntervalMs ?? 100;
    this.onStateChange = options.onStateChange;
  }

  getSnapshot(): LanDesktopBrakeSnapshot {
    return {
      state: this.state,
      ...(this.reason ? { reason: this.reason } : {}),
      updatedAt: this.updatedAt,
    };
  }

  private transition(state: LanDesktopBrakeState, reason?: string): void {
    const changed = this.state !== state || this.reason !== reason;
    this.state = state;
    this.reason = reason;
    this.updatedAt = Date.now();
    if (state !== "AI_ACTIVE") {
      this.stopPolling();
    }
    if (changed) {
      this.onStateChange?.(this.getSnapshot());
    }
  }

  private startPolling(): void {
    if (this.pollTimer !== undefined) return;
    this.pollTimer = setInterval(() => {
      void this.checkCursorDisplacement();
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  private stopPolling(): void {
    if (this.pollTimer !== undefined) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  async checkCursorDisplacement(): Promise<boolean> {
    if (this.state !== "AI_ACTIVE" || this.polling || this.aiInputInFlight > 0) {
      return false;
    }
    const epoch = this.aiCursorEpoch;
    this.polling = true;
    try {
      const pos = await this.getCursorPos();
      if (
        this.state !== "AI_ACTIVE" ||
        this.aiInputInFlight > 0 ||
        this.aiCursorEpoch !== epoch
      ) {
        return false;
      }
      if (!this.expectedCursor) {
        this.expectedCursor = { x: pos.x, y: pos.y };
        return false;
      }
      const dist = Math.hypot(
        pos.x - this.expectedCursor.x,
        pos.y - this.expectedCursor.y,
      );
      if (dist > this.thresholdPx) {
        this.transition(
          "PAUSED_BY_HUMAN",
          `检测到本地鼠标人工移动 (${Math.round(dist)}px > ${this.thresholdPx}px)，AI 已自动刹车`,
        );
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      this.polling = false;
    }
  }

  async beginAiSession(reason?: string): Promise<void> {
    if (this.state === "PAUSED_BY_HUMAN") {
      throw new LanDesktopBrakeConflictError(this.reason);
    }
    try {
      const pos = await this.getCursorPos();
      this.expectedCursor = { x: pos.x, y: pos.y };
    } catch {
      this.expectedCursor = undefined;
    }
    this.transition("AI_ACTIVE", reason ?? "AI 正在操控桌面");
    this.startPolling();
  }

  recordAiCursorTarget(x: number, y: number): void {
    this.expectedCursor = { x, y };
  }

  async runAiCursorAction<T>(
    target: { readonly x: number; readonly y: number },
    action: () => Promise<T>,
  ): Promise<T> {
    await this.assertAiAllowed();
    this.aiInputInFlight += 1;
    this.aiCursorEpoch += 1;
    let succeeded = false;
    try {
      const result = await action();
      succeeded = true;
      return result;
    } finally {
      this.aiInputInFlight = Math.max(0, this.aiInputInFlight - 1);
      this.aiCursorEpoch += 1;
      if (succeeded && this.state === "AI_ACTIVE") {
        this.expectedCursor = { x: target.x, y: target.y };
      }
    }
  }

  async assertAiAllowed(): Promise<void> {
    if (this.state === "PAUSED_BY_HUMAN") {
      throw new LanDesktopBrakeConflictError(this.reason);
    }
    if (this.state === "IDLE") {
      await this.beginAiSession();
    }
  }

  onHumanWebInput(reason?: string): void {
    this.transition(
      "PAUSED_BY_HUMAN",
      reason ?? "检测到网页桌面人工接管，AI 已自动刹车",
    );
  }

  pauseByHuman(reason?: string): void {
    this.transition("PAUSED_BY_HUMAN", reason ?? "已人工暂停 AI 桌面操控");
  }

  resumeAi(): void {
    this.expectedCursor = undefined;
    this.transition("IDLE", "已交回 AI，等待下一次桌面指令");
  }

  stop(): void {
    this.stopPolling();
  }

  dispose(): void {
    this.stopPolling();
  }
}
