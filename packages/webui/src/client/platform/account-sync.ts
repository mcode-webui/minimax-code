// Browser-side hints for keeping the account directory fresh.
//
// These are acceleration/recency signals only: correctness comes from the
// service's `accounts.changed` event, the reconnect re-read and the
// `expectedRevision` guards on writes. A missing BroadcastChannel or a missed
// visibility event therefore degrades to "the next re-read settles it", never
// to a second source of truth.
//
// Kept in `platform/` because it touches browser globals; the account workflows
// receive it as an injected dependency.

export interface WebuiAccountBroadcast {
  readonly subscribe: (listener: (revision: number) => void) => () => void;
  readonly publish: (revision: number) => void;
}

export interface WebuiBrowserAccountSync {
  /** Fires when the document becomes visible again or the browser comes online. */
  readonly subscribeResume: (listener: () => void) => () => void;
  /** Cross-tab nudge carrying only the committed revision. */
  readonly broadcast?: WebuiAccountBroadcast;
}

declare const document:
  | {
      readonly visibilityState: string;
      addEventListener(type: "visibilitychange", listener: () => void): void;
      removeEventListener(type: "visibilitychange", listener: () => void): void;
    }
  | undefined;

declare const window:
  | {
      addEventListener(type: "online", listener: () => void): void;
      removeEventListener(type: "online", listener: () => void): void;
    }
  | undefined;

function createWebuiAccountBroadcast(
  channel: BroadcastChannel,
): WebuiAccountBroadcast {
  const listeners = new Set<(revision: number) => void>();
  channel.addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) return;
    const revision = (data as { readonly revision?: unknown }).revision;
    if (typeof revision !== "number" || !Number.isFinite(revision)) return;
    for (const listener of [...listeners]) listener(revision);
  });
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish: (revision) => {
      try {
        channel.postMessage({ revision });
      } catch {
        // Cross-tab acceleration is best effort; the service event remains authoritative.
      }
    },
  };
}

export function createWebuiBrowserAccountSync(): WebuiBrowserAccountSync {
  const subscribeResume = (listener: () => void): (() => void) => {
    const doc = typeof document === "undefined" ? undefined : document;
    const win = typeof window === "undefined" ? undefined : window;
    if (!doc && !win) return () => undefined;
    const onVisibility = () => {
      if (doc?.visibilityState === "visible") listener();
    };
    const onOnline = () => listener();
    doc?.addEventListener("visibilitychange", onVisibility);
    win?.addEventListener("online", onOnline);
    return () => {
      doc?.removeEventListener("visibilitychange", onVisibility);
      win?.removeEventListener("online", onOnline);
    };
  };

  let channel: BroadcastChannel | undefined;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("mavis-webui-accounts-v1");
    }
  } catch {
    channel = undefined;
  }

  if (!channel) return { subscribeResume };
  return { subscribeResume, broadcast: createWebuiAccountBroadcast(channel) };
}
