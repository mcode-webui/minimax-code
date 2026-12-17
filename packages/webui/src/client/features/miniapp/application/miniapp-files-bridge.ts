// The page bridge's Files channel, host side.
//
// One queue per framed Mini App presentation. A host-side open (a workspace file
// routed through the package's `fileHandlers`) is queued until the page document
// subscribes, then replayed in order; later opens stream while subscribed. A
// document end, reload or a new run discards the old document queue.

import {
  isMiniAppFileOpen,
  type MiniAppFileOpen,
} from "@mavis/shared/miniapp-surface";

import {
  WEBUI_MINIAPP_BRIDGE_FILES_EVENT,
  WEBUI_MINIAPP_BRIDGE_FILES_RESULT,
  type WebuiMiniAppFilesEvent,
  type WebuiMiniAppFilesReply,
  type WebuiMiniAppFilesRequest,
} from "../../../../shared/contracts/miniapp-files.js";

const MAX_PENDING_PER_PRESENTATION = 16;

export interface WebuiMiniAppFileOpenBrokerOptions {
  readonly send: (message: WebuiMiniAppFilesEvent | WebuiMiniAppFilesReply) => void;
  readonly maxPending?: number;
}

export interface WebuiMiniAppFileOpenBroker {
  /** Queues or streams one validated file open; invalid payloads are ignored. */
  readonly deliver: (open: MiniAppFileOpen) => void;
  readonly handleRequest: (request: WebuiMiniAppFilesRequest) => void;
  /** The page document was replaced, even if its URL did not change. */
  readonly documentReplaced: () => void;
  /** Mark a loaded document even when its startup message was missed. */
  readonly documentLoaded: () => void;
  /** A new process/run serves the presentation: every queued open belongs to the old run. */
  readonly runChanged: () => void;
  readonly dispose: () => void;
  readonly pendingCount: () => number;
  readonly isSubscribed: () => boolean;
}

export function createWebuiMiniAppFileOpenBroker(
  options: WebuiMiniAppFileOpenBrokerOptions,
): WebuiMiniAppFileOpenBroker {
  let disposed = false;
  let subscribed = false;
  let activeSubscriptionId: string | undefined;
  let documentId: string | undefined;
  const pending: MiniAppFileOpen[] = [];
  const maxPending = options.maxPending ?? MAX_PENDING_PER_PRESENTATION;

  const send = (message: WebuiMiniAppFilesEvent | WebuiMiniAppFilesReply): void => {
    if (disposed) return;
    try {
      options.send(message);
    } catch {
      // A frame torn down mid-delivery has no page left to show the file.
    }
  };

  const reset = (): void => {
    subscribed = false;
    activeSubscriptionId = undefined;
  };

  return {
    deliver(open) {
      if (disposed || !isMiniAppFileOpen(open)) return;
      if (subscribed) {
        send({ type: WEBUI_MINIAPP_BRIDGE_FILES_EVENT, open });
        return;
      }
      if (pending.length >= maxPending) pending.shift();
      pending.push(open);
    },
    handleRequest(request) {
      if (disposed) return;
      if (request.method === "document-start") {
        if (documentId !== undefined && documentId !== request.documentId) { reset(); pending.length = 0; }
        documentId = request.documentId;
        return;
      }
      const reply = (success: boolean, code?: string): void => {
        send({
          type: WEBUI_MINIAPP_BRIDGE_FILES_RESULT,
          requestId: request.requestId,
          result: success ? { success: true } : { success: false, code: code ?? "result_unknown" },
        } as WebuiMiniAppFilesReply);
      };
      if (request.method === "unsubscribe") {
        if (activeSubscriptionId === request.subscriptionId) reset();
        reply(true);
        return;
      }
      if (subscribed) {
        if (activeSubscriptionId === request.subscriptionId) {
          reply(true);
        } else {
          reply(false, "invalid_request");
        }
        return;
      }
      subscribed = true;
      activeSubscriptionId = request.subscriptionId;
      reply(true);
      for (const open of pending.splice(0)) {
        send({ type: WEBUI_MINIAPP_BRIDGE_FILES_EVENT, open });
      }
    },
    documentReplaced() {
      if (disposed) return;
      reset();
      documentId = undefined;
      pending.length = 0;
    },
    documentLoaded() {
      if (!disposed && documentId === undefined) documentId = "";
    },
    runChanged() {
      if (disposed) return;
      reset();
      documentId = undefined;
      pending.length = 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      reset();
      pending.length = 0;
    },
    pendingCount: () => pending.length,
    isSubscribed: () => subscribed,
  };
}
