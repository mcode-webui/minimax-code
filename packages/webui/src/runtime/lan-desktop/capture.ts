// On-demand JPEG frame capture broadcaster.
// Starts capturing on the first subscriber (0 -> 1) and stops immediately when
// the last subscriber leaves (1 -> 0). Keeps only the latest frame per subscriber
// so slow networks never cause unbounded memory growth.

import {
  LAN_DESKTOP_DEFAULT_FPS,
  LAN_DESKTOP_DEFAULT_QUALITY,
  type LanDesktopBrakeState,
  type LanDesktopFps,
  type LanDesktopFrame,
} from "../../shared/contracts/lan-desktop.js";
import type { LanDesktopNativeBackend } from "./win32-bridge.js";

interface Subscriber {
  readonly fps: LanDesktopFps;
  readonly quality: number;
  latest: LanDesktopFrame | undefined;
  closed: boolean;
  wake: (() => void) | undefined;
}

export interface LanDesktopCaptureBroadcasterOptions {
  readonly deviceId: string;
  readonly backend: LanDesktopNativeBackend;
  readonly getBrakeState: () => LanDesktopBrakeState;
}

function normalizeFps(value: number | undefined): LanDesktopFps {
  if (value === 1 || value === 3 || value === 5 || value === 10) return value;
  return LAN_DESKTOP_DEFAULT_FPS;
}

function normalizeQuality(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return LAN_DESKTOP_DEFAULT_QUALITY;
  }
  return Math.max(25, Math.min(95, Math.round(value)));
}

export class LanDesktopCaptureBroadcaster {
  private readonly subscribers = new Set<Subscriber>();
  private loopTimer: ReturnType<typeof setTimeout> | undefined;
  private capturing = false;
  private seq = 0;
  private currentFps: LanDesktopFps = LAN_DESKTOP_DEFAULT_FPS;
  private disposed = false;

  constructor(private readonly options: LanDesktopCaptureBroadcasterOptions) {}

  subscriberCount(): number {
    return this.subscribers.size;
  }

  activeFps(): LanDesktopFps {
    return this.currentFps;
  }

  private recomputeTarget(): { readonly fps: LanDesktopFps; readonly quality: number } {
    let fps: LanDesktopFps = 1;
    let quality = 25;
    for (const sub of this.subscribers) {
      if (sub.fps > fps) fps = sub.fps;
      if (sub.quality > quality) quality = sub.quality;
    }
    this.currentFps = this.subscribers.size > 0 ? fps : LAN_DESKTOP_DEFAULT_FPS;
    return { fps, quality };
  }

  private scheduleNext(): void {
    if (this.disposed || this.subscribers.size === 0 || this.loopTimer !== undefined) {
      return;
    }
    const { fps } = this.recomputeTarget();
    const intervalMs = Math.max(80, Math.round(1000 / fps));
    this.loopTimer = setTimeout(() => {
      this.loopTimer = undefined;
      void this.tick();
    }, intervalMs);
    this.loopTimer.unref?.();
  }

  private stopLoop(): void {
    if (this.loopTimer !== undefined) {
      clearTimeout(this.loopTimer);
      this.loopTimer = undefined;
    }
  }

  private async tick(): Promise<void> {
    if (this.disposed || this.subscribers.size === 0 || this.capturing) return;
    this.capturing = true;
    try {
      const { quality } = this.recomputeTarget();
      const frame = await this.captureOnce(quality);
      if (this.disposed || this.subscribers.size === 0) return;
      for (const sub of this.subscribers) {
        if (sub.closed) continue;
        sub.latest = frame;
        const wake = sub.wake;
        sub.wake = undefined;
        wake?.();
      }
    } catch {
      // Capture errors keep stream alive and retry on next interval unless unsubscribed.
    } finally {
      this.capturing = false;
      if (!this.disposed && this.subscribers.size > 0) {
        this.scheduleNext();
      }
    }
  }

  async captureOnce(quality: number = LAN_DESKTOP_DEFAULT_QUALITY): Promise<LanDesktopFrame> {
    const raw = await this.options.backend.captureJpeg(normalizeQuality(quality));
    this.seq += 1;
    return {
      deviceId: this.options.deviceId,
      seq: this.seq,
      capturedAt: Date.now(),
      width: raw.width,
      height: raw.height,
      mimeType: "image/jpeg",
      dataBase64: raw.dataBase64,
      brakeState: this.options.getBrakeState(),
    };
  }

  async *subscribe(
    options: { readonly fps?: LanDesktopFps; readonly quality?: number },
    signal: AbortSignal,
  ): AsyncIterable<LanDesktopFrame> {
    if (this.disposed || signal.aborted) return;
    const sub: Subscriber = {
      fps: normalizeFps(options.fps),
      quality: normalizeQuality(options.quality),
      latest: undefined,
      closed: false,
      wake: undefined,
    };
    const wasEmpty = this.subscribers.size === 0;
    this.subscribers.add(sub);
    this.recomputeTarget();

    const onAbort = (): void => {
      sub.closed = true;
      const wake = sub.wake;
      sub.wake = undefined;
      wake?.();
    };
    signal.addEventListener("abort", onAbort, { once: true });

    if (wasEmpty) {
      void this.tick();
    } else {
      this.scheduleNext();
    }

    try {
      while (!sub.closed && !signal.aborted && !this.disposed) {
        if (sub.latest) {
          const frame = sub.latest;
          sub.latest = undefined;
          yield frame;
          continue;
        }
        await new Promise<void>((resolve) => {
          sub.wake = resolve;
        });
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      sub.closed = true;
      this.subscribers.delete(sub);
      if (this.subscribers.size === 0) {
        this.stopLoop();
      } else {
        this.recomputeTarget();
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    for (const sub of this.subscribers) {
      sub.closed = true;
      const wake = sub.wake;
      sub.wake = undefined;
      wake?.();
    }
    this.subscribers.clear();
  }
}
