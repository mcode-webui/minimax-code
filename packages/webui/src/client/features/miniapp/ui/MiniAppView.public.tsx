// The Mini App view the workspace panel frames, and the standalone page reuses.
//
// Published by the Mini App business because the state it renders is this
// business's: which view URL a Mini App is presented at, whether it is starting,
// why a view was cleared, and whether the same Mini App is already on screen in a
// browser tab of its own. The panel mounts it for its `miniapp` tab kind and stays
// the layout owner; it learns nothing about Mini Apps beyond the plugin id its tab
// carries.
//
// Four properties are worth stating, because all four were decisions:
//
//   * **The iframe is not sandboxed.** Isolation is origin separation (ADR 0020):
//     the document comes from the proxy's own loopback origin, so it runs in its
//     own process and cannot read this client's credential. A sandbox attribute
//     would instead deny the page the storage and runtime a Mini App is a
//     Mini App because of.
//   * **A stopped runtime is a rendered state, not an empty frame.** The view
//     remembers why it was cleared and offers one button to reopen it. Nothing
//     reopens on its own: a tab may be unattended, and a retry loop would restart
//     an application the person did not ask for.
//   * **One presentation is live at a time.** While a standalone tab holds the
//     lease, this view reports that and offers to switch to it — it does not frame
//     a second presentation and does not start anything. `detached` comes from the
//     service's record, not from this component's own guess.
//   * **The standalone page has no way back.** `surface="standalone"` renders the
//     same view without the move controls, because returning is closing the tab
//     and that releases the lease (ADR 0020). It also claims the browsing-context
//     name the inline control focuses.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import {
  IconExternalLink,
  IconPlayerPlay,
  IconPlayerStop,
  IconRefresh,
} from "@tabler/icons-react";

import {
  WEBUI_MINIAPP_BRIDGE_APPEND_REPLY,
  type WebuiMiniAppComposerResult,
} from "../../../../shared/contracts/miniapp.js";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import { useWebuiComposerStore } from "../../../bindings/composer-store.js";
import {
  useWebuiMiniAppWorkflows,
  useWebuiMiniAppWorkflowsState,
} from "../bindings/use-miniapp-workflows.js";
import { WEBUI_COMPOSER_HOME_KEY } from "../../composer/contracts/composer-state.js";
import {
  webuiMiniAppBridgeAppend,
  webuiMiniAppBridgeRequest,
  webuiMiniAppBridgeSenderAllowed,
} from "../application/miniapp-bridge.js";
import { createWebuiMiniAppAgentBridge } from "../application/miniapp-agent-bridge.js";
import { miniappFrameUrl } from "../../../platform/miniapp-frame-url.js";
import {
  createHostNotification,
  readHostNotificationPermission,
  requestHostNotificationPermission,
} from "../../../platform/browser-notifications.js";
import {
  WEBUI_MINIAPP_BRIDGE_TOOL_RESULT,
  type WebuiMiniAppToolApprovalPrompt,
} from "../../../../shared/contracts/miniapp-tools.js";
import { MiniAppToolApprovals } from "./MiniAppToolApprovals.public.js";
import { webuiMiniAppToolRequest } from "../application/miniapp-tool-bridge.js";
import { answerMiniAppWindowRequest, webuiMiniAppWindowRequest } from "../application/miniapp-window-bridge.js";
import {
  createWebuiMiniAppHostBridge,
  type WebuiMiniAppHostBridge,
  type WebuiMiniAppHostPermissionItem,
} from "../application/miniapp-host-bridge.js";
import {
  createWebuiMiniAppFileOpenBroker,
  type WebuiMiniAppFileOpenBroker,
} from "../application/miniapp-files-bridge.js";
import {
  createWebuiMiniAppNotificationsBridge,
  type WebuiMiniAppNotificationsBridge,
} from "../application/miniapp-notifications-bridge.js";
import { webuiMiniAppNotificationRequest } from "../../../../shared/contracts/miniapp-notifications.js";
import {
  webuiMiniAppHostRequest,
  webuiMiniAppTitleEvent,
} from "../../../../shared/contracts/miniapp-host.js";
import {
  webuiMiniAppFilesRequest,
} from "../../../../shared/contracts/miniapp-files.js";
import type {
  MiniAppHostOpenResponse,
  MiniAppHostOpenTarget,
  MiniAppHostPublishedState,
} from "@mavis/shared/miniapp-surface";
import type { MiniAppFileOpen } from "@mavis/shared/miniapp-surface";
import {
  MINIAPP_WINDOW_MIN_SIZE,
  WEBUI_MINIAPP_BRIDGE_WINDOW_STATE,
  applyMiniAppWindowPatch,
  initialMiniAppWindowState,
  miniAppWindowFrameLayout,
  type MiniAppWindowBox,
  type WebuiMiniAppWindowBounds,
} from "../../../../shared/contracts/miniapp-window.js";
import { sessionHash } from "../../../projection/common/router.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import { WebuiButton, WebuiIconButton } from "../../../ui/button.js";
import { WebuiSkeletonProjection } from "../../../ui/page.js";
import { FeedbackEmpty } from "../../../ui/feedback.js";
import {
  webuiMiniAppRefusalText,
  webuiMiniAppWindowName,
} from "../projection/miniapp-view.js";

/**
 * How often an open view asks the runtime whether it is still up.
 *
 * One read of a small catalogue. A Mini App can stop without this client asking,
 * and the alternative to asking is a frame that silently serves a dead page — the
 * case ADR 0020 calls out ("a stopped runtime clears the view and reports why").
 * The same read is what tells this view that a standalone tab took the
 * presentation, or gave it back.
 */

/** Which of ADR 0020's two presentations is mounting this view. */
export type WebuiMiniAppSurface = "inline" | "standalone";

/**
 * The area a floating box may occupy.
 *
 * The host page's viewport, not the screen: a browser tab cannot place anything outside
 * itself, so a page's window coordinates are this client's page coordinates. The
 * fallback is what a server render sees — a box that is never drawn needs no better.
 */
function pageBounds(): WebuiMiniAppWindowBounds {
  if (typeof window === "undefined") return { width: 1200, height: 800 };
  return {
    width: Math.max(MINIAPP_WINDOW_MIN_SIZE, window.innerWidth),
    height: Math.max(MINIAPP_WINDOW_MIN_SIZE, window.innerHeight),
  };
}

export interface MiniAppViewProps {
  readonly pluginId: string;
  /** The session whose composer a confirmed append writes to. */
  readonly sessionId?: string;
  /** The tab's own title, when the panel has one. */
  readonly title?: string;
  /**
   * The presentation this view is, `inline` by default.
   *
   * The only difference is the move controls: an inline view offers to open a
   * standalone one and to switch to it, while the standalone view offers neither.
   */
  readonly surface?: WebuiMiniAppSurface;
  /** Workspace toolbar target for the inline app actions; omitted by standalone views. */
  readonly toolbarTarget?: HTMLDivElement | null;
  /** Panel slot for the view controls and inline placeholder. The iframe stays in body. */
  readonly mountTarget?: HTMLElement | null;
  /** Keeps the panel owner informed when the page changes between inline and window. */
  readonly onWindowModeChange?: (pluginId: string, sessionId: string | undefined, windowed: boolean) => void;
  /** The Host navigation state this shell publishes; null/absent publishes none. */
  readonly hostNavigation?: MiniAppHostPublishedState["navigation"] | null;
  /** Enacts a page's user-activated navigation open. Absent answers host_unavailable. */
  readonly onHostOpen?: (target: MiniAppHostOpenTarget) => MiniAppHostOpenResponse | Promise<MiniAppHostOpenResponse>;
  /** One workspace file already routed to this Mini App's declared fileHandlers. */
  readonly pendingFileOpen?: {
    readonly revision: number;
    readonly pluginId: string;
    readonly sessionId?: string;
    readonly open: MiniAppFileOpen;
  };
  readonly onFileOpenConsumed?: (revision: number) => void;
}

export function MiniAppView({
  pluginId,
  sessionId,
  title,
  surface = "inline",
  toolbarTarget,
  mountTarget,
  onWindowModeChange,
  hostNavigation,
  onHostOpen,
  pendingFileOpen,
  onFileOpenConsumed,
}: MiniAppViewProps): ReactElement {
  const { dom } = useWebuiBrowserCapabilities();
  const workflows = useWebuiMiniAppWorkflows();
  const state = useWebuiMiniAppWorkflowsState();
  const composer = useWebuiComposerStore();
  const presentation = state.presentations[pluginId];
  const refusal = state.refusals[pluginId];
  const row = state.listing.rows.find(
    (candidate) => candidate.pluginId === pluginId,
  );
  const name = row?.name ?? pluginId;
  const standalone = surface === "standalone";
  /**
   * Whether another document is presenting this Mini App right now.
   *
   * Never true for the standalone surface: it is the document holding the lease,
   * so reporting itself as "open elsewhere" would be the one wrong answer.
   */
  const detached = !standalone && row?.detached === true;
  /**
   * Tell the Host which Mini App this document is showing.
   *
   * Only the mounted view is on screen (inline tab, floating window or the
   * standalone page), so the mounted view is the one fact that protects it from
   * being slept. Visibility changes and a heartbeat keep a live document fresh;
   * unmounting or hiding withdraws the claim.
   */
  useEffect(() => {
    if (!workflows) return;
    let hiddenAtMs: number | undefined;
    const report = (): void => {
      const hidden = dom.isPageHidden();
      if (hidden) {
        hiddenAtMs ??= Date.now();
        workflows.reportSurfaces([
          {
            pluginId,
            ...(sessionId !== undefined ? { sessionId } : {}),
            state: "hidden",
            hiddenAtMs,
          },
        ]);
      } else {
        hiddenAtMs = undefined;
        workflows.reportSurfaces([
          {
            pluginId,
            ...(sessionId !== undefined ? { sessionId } : {}),
            state: "visible",
          },
        ]);
      }
    };
    report();
    const stopVisibility = dom.listenForVisibilityChange(report);
    const heartbeat =
      typeof setInterval === "function" ? setInterval(report, 20_000) : undefined;
    return () => {
      if (heartbeat !== undefined) clearInterval(heartbeat);
      stopVisibility();
      workflows.reportSurfaces([]);
    };
  }, [dom, pluginId, sessionId, workflows]);
  /* The toasts report individual operations. A failed start separately
   * keeps an explicit recovery action in the view. */
  useWebuiToastError(
    presentation?.kind === "stopped" && !detached ? presentation.reason : undefined,
    { testId: "miniapp-view-stopped" },
  );
  useWebuiToastError(
    refusal
      ? webuiMiniAppRefusalText({
          code: refusal.code,
          message: refusal.message,
          rows: state.listing.rows,
        })
      : undefined,
    { testId: "miniapp-view-refusal" },
  );
  /**
   * The devices this frame may reach.
   *
   * The browser reads a frame's `allow` once, when the document is created, and
   * changing it on a loaded document does nothing — so the grant travels in the
   * frame's key too, and toggling a switch replaces the document instead of
   * leaving the old policy in force. An unknown switch grants nothing: a missing
   * answer is not a permission. Notifications are not a Permissions-Policy
   * feature this browser path can grant; the switch remains declarable, but no
   * `allow` entry is invented for it.
   */
  const deviceGrants = (["microphone", "camera"] as const).filter(
    (item) =>
      state.permissions[pluginId]?.items.some(
        (permission) => permission.id === `device:${item}` && permission.enabled,
      ) ?? false,
  );
  const deviceGrantKey = deviceGrants.length > 0 ? deviceGrants.join(".") : "no-device";
  const frameRef = useRef<HTMLIFrameElement>(null);
  const inlineFrameHostRef = useRef<HTMLDivElement>(null);
  const [inlineFrameBounds, setInlineFrameBounds] = useState<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  } | null>(null);
  // Keep one portal target for the iframe's full lifetime. Moving it between React
  // parents would reload the cross-origin document and discard the Mini App's state.
  const [framePortalTarget] = useState<HTMLElement | null>(() => dom.portalTarget());
  /**
   * The box this view draws the page in.
   *
   * `inline` is the panel's own frame; `window` is the same frame floating over the page
   * the person is looking at, because a browser tab has no window to hand a Mini App.
   * Only the geometry changes: the `key` on the frame does not, so a page that asks for
   * a window keeps its document and its state instead of reloading into one.
   */
  const [windowBox, setWindowBox] = useState<MiniAppWindowBox>(() =>
    initialMiniAppWindowState(pageBounds()),
  );
  /**
   * The box the message handler applies a patch to.
   *
   * Read through a ref so the listener is not torn down and rebuilt on every pointer
   * move the page asks for: dragging sends a patch per frame, and re-subscribing per
   * frame would make a fast drag drop messages.
   */
  const windowBoxRef = useRef(windowBox);
  windowBoxRef.current = windowBox;
  const frameLayout = miniAppWindowFrameLayout(windowBox);
  const frameStyle = windowBox.mode === "window"
    ? {
        ...frameLayout.style,
        zIndex: 140,
        ...(windowBox.transparent ? {
          background: "transparent",
          border: 0,
          borderRadius: 0,
          boxShadow: "none",
        } : {}),
      }
    : inlineFrameBounds
      ? {
          position: "fixed" as const,
          left: inlineFrameBounds.x,
          top: inlineFrameBounds.y,
          width: inlineFrameBounds.width,
          height: inlineFrameBounds.height,
          pointerEvents: "auto" as const,
          zIndex: 70,
        }
      : { display: "none" as const };
  /**
   * The bridge this view currently answers through, and how many documents it has
   * framed.
   *
   * A page can navigate itself, and that destroys the pending map inside the
   * document it was running in. The count is what tells the first load (this
   * view's own document arriving) from a later one (the page replacing itself).
   */
  const agentHostRef = useRef<ReturnType<
    typeof createWebuiMiniAppAgentBridge
  > | null>(null);
  const frameLoadsRef = useRef(0);
  /**
   * The revision of the frame this view is showing.
   *
   * A refresh remounts the frame at the same URL, so the revision is what tells
   * React to build a new document: the key has to change, or the browser keeps
   * the document it already has.
   */
  const [reloadRevision, setReloadRevision] = useState(0);
  /**
   * Latest values the Host and Files bridges read when a page asks.
   *
   * The bridges live for one framed document and must not be rebuilt on every
   * store notification, so mutable inputs travel through refs; the effects below
   * call the bridges' change hooks instead.
   */
  const composerRef = useRef(composer);
  composerRef.current = composer;
  const nameRef = useRef(name);
  nameRef.current = name;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;
  const hostNavigationRef = useRef<MiniAppHostPublishedState["navigation"] | null>(hostNavigation ?? null);
  hostNavigationRef.current = hostNavigation ?? null;
  const onHostOpenRef = useRef(onHostOpen);
  onHostOpenRef.current = onHostOpen;
  const onFileOpenConsumedRef = useRef(onFileOpenConsumed);
  onFileOpenConsumedRef.current = onFileOpenConsumed;
  const permissionItems = state.permissions[pluginId]?.items;
  const permissionItemsRef = useRef<readonly WebuiMiniAppHostPermissionItem[] | undefined>(permissionItems);
  permissionItemsRef.current = permissionItems;
  const deliveredFileRevisionRef = useRef<number>(0);
  const hostBridgeRef = useRef<WebuiMiniAppHostBridge | null>(null);
  const notificationsBridgeRef = useRef<WebuiMiniAppNotificationsBridge | null>(null);
  const filesBrokerRef = useRef<WebuiMiniAppFileOpenBroker | null>(null);
  const frameOrigin = (): string | undefined => {
    const current = presentationRef.current;
    if (current?.kind !== "open") return undefined;
    try {
      return new URL(miniappFrameUrl(current.viewUrl)).origin;
    } catch {
      return undefined;
    }
  };
  const postToFrame = (message: unknown): void => {
    const target = frameRef.current?.contentWindow;
    const origin = frameOrigin();
    if (!target || !origin) return;
    try {
      target.postMessage(message, origin);
    } catch {
      // The frame this answer belonged to is gone.
    }
  };
  const getFilesBroker = (): WebuiMiniAppFileOpenBroker => {
    filesBrokerRef.current ??= createWebuiMiniAppFileOpenBroker({
      send: (message) => postToFrame(message),
    });
    return filesBrokerRef.current;
  };
  const hostFrameIdentity = presentation?.kind === "open" && !detached
    ? `${presentation.viewUrl}:${presentation.connection ?? 0}:${row?.presentationRevision ?? 0}:${reloadRevision}:${deviceGrantKey}`
    : "closed";
  /**
   * The page bridge's Host channel.
   *
   * Host capability calls share the frame's sender check. The Host broker owns
   * authorization, subscription revisions and user-gesture/supersede rules; each
   * displayed frame gets a fresh broker so subscriptions die with its document.
   */
  useEffect(() => {
    if (hostFrameIdentity === "closed") return;
    const bridge = createWebuiMiniAppHostBridge({
      pluginId,
      readState: () =>
        presentationRef.current?.kind === "open" && !detached
          ? {
              ui: { theme: dom.readDocumentTheme(), language: dom.readDocumentLanguage() },
              navigation: hostNavigationRef.current,
            }
          : null,
      readVisible: () => !dom.isPageHidden(),
      readPermissions: () => permissionItemsRef.current,
      isUserActivated: () =>
        typeof navigator !== "undefined" &&
        (navigator as { userActivation?: { isActive?: boolean } }).userActivation?.isActive === true,
      appendDraft: (text) =>
        webuiMiniAppBridgeAppend({
          request: { requestId: "host-composer-append", text },
          ...(sessionIdRef.current !== undefined ? { sessionId: sessionIdRef.current } : {}),
          pluginName: nameRef.current,
          confirm: (question) => window.confirm(question),
          readDraft: () =>
            composerRef.current.readDraft(sessionIdRef.current ?? WEBUI_COMPOSER_HOME_KEY),
          writeDraft: (next) =>
            composerRef.current.setDraft(sessionIdRef.current ?? WEBUI_COMPOSER_HOME_KEY, next),
        }),
      open: (target) => {
        const handler = onHostOpenRef.current;
        if (!handler) return Promise.resolve({ success: false as const, code: "host_unavailable" as const });
        return Promise.resolve()
          .then(() => handler(target))
          .catch(() => ({ success: false as const, code: "result_unknown" as const }));
      },
      send: (message) => postToFrame(message),
    });
    hostBridgeRef.current = bridge;
    return () => {
      if (hostBridgeRef.current === bridge) hostBridgeRef.current = null;
      bridge.dispose();
    };
  }, [deviceGrantKey, detached, dom, hostFrameIdentity, pluginId]);
  useEffect(() => {
    if (hostFrameIdentity === "closed") return;
    const bridge = createWebuiMiniAppNotificationsBridge({
      readPermissions: () => permissionItemsRef.current,
      readBrowserPermission: readHostNotificationPermission,
      requestBrowserPermission: requestHostNotificationPermission,
      createNotification: createHostNotification,
      send: (message) => postToFrame(message),
    });
    notificationsBridgeRef.current = bridge;
    return () => {
      if (notificationsBridgeRef.current === bridge) notificationsBridgeRef.current = null;
      bridge.dispose();
    };
  }, [hostFrameIdentity]);
  const hostNavigationKey = hostNavigation ? JSON.stringify(hostNavigation) : "null";
  const permissionKey = permissionItems ? JSON.stringify(permissionItems) : "unknown";
  useEffect(() => {
    hostBridgeRef.current?.hostStateChanged();
  }, [hostFrameIdentity, hostNavigationKey]);
  useEffect(() => {
    hostBridgeRef.current?.permissionsChanged();
    notificationsBridgeRef.current?.permissionsChanged();
    hostBridgeRef.current?.hostStateChanged();
  }, [hostFrameIdentity, permissionKey]);
  useEffect(
    () => dom.subscribeDocumentTheme(() => hostBridgeRef.current?.hostStateChanged()),
    [dom],
  );
  useEffect(
    () =>
      dom.listenForVisibilityChange(() => {
        hostBridgeRef.current?.visibilityChanged();
        notificationsBridgeRef.current?.syncPermission();
      }),
    [dom],
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sync = (): void => notificationsBridgeRef.current?.syncPermission();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, []);
  /**
   * Page requests for Host and Files channels.
   *
   * The sender check is the same one the composer and tool channels use: only
   * the frame this view created, on the origin this view framed, is answered.
   */
  useEffect(() => {
    if (presentation?.kind !== "open" || detached) return;
    const viewUrl = miniappFrameUrl(presentation.viewUrl);
    const onMessage = (event: MessageEvent): void => {
      const frame = frameRef.current?.contentWindow;
      if (
        !frame ||
        !webuiMiniAppBridgeSenderAllowed({
          origin: event.origin,
          viewUrl,
          source: event.source,
          frame,
        })
      ) {
        return;
      }
      const hostRequest = webuiMiniAppHostRequest(event.data);
      if (hostRequest) {
        hostBridgeRef.current?.handleRequest(hostRequest);
        return;
      }
      const titleEvent = webuiMiniAppTitleEvent(event.data);
      if (titleEvent) {
        setPageTitle(titleEvent.title);
        return;
      }
      const notificationRequest = webuiMiniAppNotificationRequest(event.data);
      if (notificationRequest) {
        notificationsBridgeRef.current?.handleRequest(notificationRequest);
        return;
      }
      const filesRequest = webuiMiniAppFilesRequest(event.data);
      if (filesRequest) getFilesBroker().handleRequest(filesRequest);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [detached, presentation]);
  /**
   * A run/presentation change discards queued opens from the previous run.
   * A replacement document must not receive the previous document’s queue.
   */
  const fileRunIdentity = presentation?.kind === "open" && !detached
    ? `${presentation.viewUrl}:${presentation.connection ?? 0}`
    : "closed";
  useEffect(() => {
    filesBrokerRef.current?.runChanged();
  }, [fileRunIdentity]);
  const previousFileFrame = useRef(hostFrameIdentity);
  useEffect(() => {
    if (previousFileFrame.current !== "closed" && previousFileFrame.current !== hostFrameIdentity) {
      filesBrokerRef.current?.documentReplaced();
    }
    previousFileFrame.current = hostFrameIdentity;
  }, [hostFrameIdentity]);
  /**
   * A workspace file routed to this package's declared fileHandlers.
   *
   * It is delivered once the presentation is framed; the broker queues it until
   * the page document subscribes, so a file clicked before the page loads is not
   * lost and a page that has not subscribed yet cannot be handed it twice.
   */
  useEffect(() => {
    if (!pendingFileOpen || pendingFileOpen.pluginId !== pluginId) return;
    if (sessionId !== pendingFileOpen.sessionId) return;
    if (presentation?.kind !== "open" || detached) return;
    if (deliveredFileRevisionRef.current >= pendingFileOpen.revision) return;
    getFilesBroker().deliver(pendingFileOpen.open);
    deliveredFileRevisionRef.current = pendingFileOpen.revision;
    onFileOpenConsumedRef.current?.(pendingFileOpen.revision);
  }, [detached, pendingFileOpen, pluginId, presentation?.kind, sessionId]);
  useEffect(
    () => () => {
      filesBrokerRef.current?.dispose();
      filesBrokerRef.current = null;
    },
    [],
  );
  /**
   * The tool prompts this app's page is waiting on.
   *
   * Held here rather than in the workflows store: a prompt is a question about the view
   * that framed the page, and it stops existing when someone answers it or the call times
   * out. The workflows filter the stream to this `pluginId`, so another app's question
   * never reaches this panel.
   */
  const [toolPrompts, setToolPrompts] = useState<readonly WebuiMiniAppToolApprovalPrompt[]>([]);
  /**
   * The page's own document title, reported over the bridge.
   *
   * An iframe's title is not visible to the parent cross-origin, so the page
   * reports it; the standalone document title and the iframe's accessible name
   * then follow it. Native notifications are not available to this surface, so
   * this title is the attention cue that remains.
   */
  const [pageTitle, setPageTitle] = useState("");
  const presentationKey = presentation?.kind === "open" ? presentation.viewUrl : undefined;
  useEffect(() => {
    setPageTitle("");
  }, [pluginId, presentationKey]);
  const resolvedTitle = pageTitle || title || name;
  useEffect(() => {
    if (!standalone) return;
    dom.setDocumentTitle(resolvedTitle);
  }, [resolvedTitle, standalone, dom]);
  /**
   * Whether the load being reported is the one this view asked for.
   *
   * A refresh replaces the document, so the frame reports a load the way a
   * navigation does — but the two are not the same thing. A navigation the page
   * chose destroys the turn it opened, while a refresh the person asked for
   * leaves the turn running in the runtime, exactly as the shipped client's
   * refresh does.
   */
  const reloadPendingRef = useRef(false);
  /**
   * Reload the framed page.
   *
   * The shipped client reloads the page the Mini App is showing and keeps its
   * URL, its credential and the turn it is running. This browser has no native
   * tab to reload, so the frame is remounted at the same URL instead: the proxy
   * injects the credential on the way out, so the replacement document is served
   * exactly as the first one was.
   */
  const reload = useCallback(() => {
    filesBrokerRef.current?.documentReplaced();
    // A refresh keeps the turn running but replaces the document, so the old
    // document's watch streams must end; the replacement starts from no watch.
    agentHostRef.current?.handleDocumentReloaded();
    reloadPendingRef.current = true;
    setReloadRevision((revision) => revision + 1);
  }, []);

  /**
   * Present the Mini App here, or wait for the standalone tab that holds it.
   *
   * The view declares interest; the owner shares one catalogue read per
   * observation across waiting views and listing readers. It owns retries and
   * never restarts a refused or stopped Mini App without a person's command.
   *
   * The standalone surface never waits: it *is* the presentation, so the lease the
   * catalogue reports is its own.
   */
  useEffect(() => {
    return workflows?.acquirePresentation(pluginId, standalone);
  }, [pluginId, standalone, workflows]);

  /**
   * Claim the tab's browsing-context name, so the inline view can focus it.
   *
   * A tab opened by the inline control already has the name it was opened with; a
   * tab reached by a pasted deep link does not, and without this the inline view's
   * switch would open one more document instead of focusing this one.
   */
  useEffect(() => {
    if (!standalone) return;
    window.name = webuiMiniAppWindowName(pluginId);
  }, [pluginId, standalone]);

  /** Open the standalone page, or focus the tab that already holds it. */
  const standaloneHref =
    !standalone && sessionId !== undefined
      ? workflows?.standaloneUrl({ pluginId, sessionId })
      : undefined;

  const moveToStandalone = useCallback((): void => {
    if (!standaloneHref) return;
    // A named context is reused when it exists, which is what makes the switch a
    // switch: same URL, same name, and the browser focuses the document that is
    // already there rather than creating a second one.
    window.open(standaloneHref, webuiMiniAppWindowName(pluginId));
  }, [pluginId, standaloneHref]);

  const answer = useCallback(
    (
      target: Window,
      origin: string,
      reply: { requestId: string; result: WebuiMiniAppComposerResult },
    ) => {
      target.postMessage(
        {
          type: WEBUI_MINIAPP_BRIDGE_APPEND_REPLY,
          requestId: reply.requestId,
          result: reply.result,
        },
        origin,
      );
    },
    [],
  );

  /**
   * The page bridge's host half.
   *
   * A message is read only when it came from the frame this view created, on the
   * origin this view framed, and the answer goes back to that origin only. Every
   * other sender is ignored rather than answered: a page that is not this Mini App
   * has nothing this client would say to it.
   */
  useEffect(() => {
    if (presentation?.kind !== "open" || detached) return;
    const viewUrl = miniappFrameUrl(presentation.viewUrl);
    const onMessage = (event: MessageEvent): void => {
      const request = webuiMiniAppBridgeRequest(event.data);
      if (!request) return;
      const frame = frameRef.current?.contentWindow;
      if (
        !webuiMiniAppBridgeSenderAllowed({
          origin: event.origin,
          viewUrl,
          source: event.source,
          frame: frame ?? null,
        }) ||
        !frame
      ) {
        return;
      }
      const origin = event.origin;
      void webuiMiniAppBridgeAppend({
        request,
        ...(sessionId !== undefined ? { sessionId } : {}),
        pluginName: name,
        // The person's confirmation, not the page's claim: an untrusted document
        // may ask, and only a person may decide.
        confirm: (question) => window.confirm(question),
        readDraft: () =>
          composer.readDraft(sessionId ?? WEBUI_COMPOSER_HOME_KEY),
        writeDraft: (text) =>
          composer.setDraft(sessionId ?? WEBUI_COMPOSER_HOME_KEY, text),
      })
        .then((result) =>
          answer(frame, origin, { requestId: request.requestId, result }),
        )
        .catch(() =>
          answer(frame, origin, {
            requestId: request.requestId,
            result: { success: false, code: "result_unknown" },
          }),
        );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [answer, composer, detached, name, presentation, sessionId]);

  /**
   * The questions this page's `ask` is waiting on.
   *
   * A closed view has no question to ask: the subscription ends with the frame, and an
   * `ask` raised while nothing is framed is answered by the runtime's own timeout.
   */
  useEffect(() => {
    if (!workflows || presentation?.kind !== "open" || detached) return;
    return workflows.watchToolApprovals(pluginId, setToolPrompts);
  }, [detached, pluginId, presentation?.kind, workflows]);

  /**
   * The page's window channel.
   *
   * The page script asks where its box is, moves it, and subscribes to changes. This
   * answers with the box it actually has, on the origin the request came from and only
   * for the frame this view is showing — a page cannot move another Mini App's box.
   */
  useEffect(() => {
    if (presentation?.kind !== "open" || detached) return;
    const onMessage = (event: MessageEvent): void => {
      const frame = frameRef.current;
      if (!frame || event.source !== frame.contentWindow) return;
      const request = webuiMiniAppWindowRequest(event.data);
      if (!request) return;

      const outcome = answerMiniAppWindowRequest({
        box: windowBoxRef.current,
        bounds: pageBounds(),
        message: request,
      });

      if (request.method === "update") {
        setWindowBox(outcome.box);
        onWindowModeChange?.(pluginId, sessionId, outcome.box.mode === "window");
      }
      // The page asks for focus from a click handler, which is the only place a tab
      // lets a document take keyboard input.
      if (request.method === "focus") frame.focus();
      frame.contentWindow?.postMessage(
        {
          type: WEBUI_MINIAPP_BRIDGE_WINDOW_STATE,
          requestId: request.requestId,
          state: outcome.state,
          // The Desktop-native fields this patch named but a browser tab cannot
          // honour. The page reads this on its update result rather than being
          // led to believe an approximate box is the native behaviour.
          ignored: outcome.ignored,
        },
        event.origin,
      );
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [detached, onWindowModeChange, pluginId, presentation?.kind, sessionId]);

  /**
   * Pulls a floating box back when the page it floats over shrinks.
   *
   * An empty patch clamps: the box that hung off the edge of a wider viewport is moved
   * inside the narrower one, with its size kept.
   */
  useEffect(() => {
    const onResize = (): void =>
      setWindowBox((current) => applyMiniAppWindowPatch(current, {}, pageBounds()).state);

    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  /**
   * The inline frame is rendered into `body` too, so it has the same stable DOM parent
   * when it becomes a floating window. This placeholder keeps the panel's flex layout;
   * its measured rectangle places the portal frame back in the exact space it occupies.
   */
  useLayoutEffect(() => {
    const host = inlineFrameHostRef.current;
    if (!host) return;
    const measure = (): void => {
      if (windowBoxRef.current.mode === "window") return;
      const rect = host.getBoundingClientRect();
      setInlineFrameBounds((current) => {
        const next = { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
        if (
          current &&
          current.x === next.x &&
          current.y === next.y &&
          current.width === next.width &&
          current.height === next.height
        ) return current;
        return next;
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [detached, mountTarget, presentation?.kind, windowBox.mode]);

  /**
   * The page's tool channel.
   *
   * The same sender rules as the composer and agent channels: only the frame this view
   * created, on the origin this view framed, and the answer goes back to that origin. The
   * identity is this view's — `pluginId` comes from the tab, never from the message.
   */
  useEffect(() => {
    if (presentation?.kind !== "open" || detached) return;
    const viewUrl = miniappFrameUrl(presentation.viewUrl);
    const onMessage = (event: MessageEvent): void => {
      const request = webuiMiniAppToolRequest(event.data);
      if (!request) return;
      const frame = frameRef.current?.contentWindow;
      if (
        !frame ||
        !webuiMiniAppBridgeSenderAllowed({
          origin: event.origin,
          viewUrl,
          source: event.source,
          frame,
        })
      )
        return;
      const origin = event.origin;
      const answer = workflows
        ? workflows.toolCall({ pluginId, request })
        : Promise.resolve({ ok: false as const, code: "capability_unavailable" });
      void answer
        .then((result) =>
          frame.postMessage(
            { type: WEBUI_MINIAPP_BRIDGE_TOOL_RESULT, requestId: request.requestId, result },
            origin,
          ),
        )
        .catch(() =>
          frame.postMessage(
            {
              type: WEBUI_MINIAPP_BRIDGE_TOOL_RESULT,
              requestId: request.requestId,
              result: { ok: false, code: "tool_error" },
            },
            origin,
          ),
        );
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [detached, pluginId, presentation, workflows]);

  /**
   * The page's agent bridge.
   *
   * One host per framed document, created with the generation the service issued
   * for this start. A replacement frame gets a new host, and the old one's teardown
   * ends the turns it had open — that is the client's half of generation fencing,
   * while the service refuses any call whose generation it never issued.
   *
   * Selection runs through the `#session=` hash, the same anchor a rail link uses,
   * because ADR 0020 maps a page's `open` onto the rail rather than onto a second
   * conversation surface. Reporting it shown waits until the rail has actually
   * selected it: the runtime treats a shown session as answerable, so claiming it
   * early would make its permission asks wait on a panel that is not on screen.
   */
  useEffect(() => {
    if (!workflows || presentation?.kind !== "open" || detached) return;
    const viewUrl = miniappFrameUrl(presentation.viewUrl);
    const connection = presentation.connection;
    const hostSessionId = sessionId;
    const agentHost = createWebuiMiniAppAgentBridge({
      pluginId,
      hostSessionId,
      connection,
      viewUrl,
      post: (message) => {
        const target = frameRef.current?.contentWindow;
        if (!target) return;
        try {
          target.postMessage(message, new URL(viewUrl).origin);
        } catch {
          // The frame this answer belonged to is gone; nothing is delivered into a
          // replacement document.
        }
      },
      commands: {
        call: async (request) => {
          const response = await workflows.agentCall(request);
          if (response.ok && response.method === "open") {
            if (typeof window !== "undefined") {
              window.location.hash = sessionHash(response.sessionId);
            }
            // Shown means the rail selected it, not that this document asked. The
            // report waits for the selection to land; a selection that never
            // arrives reports nothing, so the runtime is never told a panel exists
            // that the person cannot see.
            if (await workflows.awaitSelection(response.sessionId)) {
              await workflows.reportShown({
                pluginId,
                sessionId: response.sessionId,
                hostSessionId: response.hostSessionId,
                connection,
              });
            }
          }
          return response;
        },
        watchTurn: (request, onFrame, onFailure) =>
          workflows.watchAgentTurn(request, onFrame, onFailure),
        watchObservations: (request, onFrame, onFailure) =>
          workflows.watchAgentObservations(request, onFrame, onFailure),
      },
    });
    agentHostRef.current = agentHost;
    frameLoadsRef.current = 0;
    // A new generation means a new frame, so a reload this view was waiting for
    // is no longer the load that is coming.
    reloadPendingRef.current = false;
    const onMessage = (event: MessageEvent): void => {
      agentHost.handleMessage(
        { data: event.data, origin: event.origin, source: event.source },
        frameRef.current?.contentWindow ?? null,
      );
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      agentHostRef.current = null;
      agentHost.close();
      // Nothing shows it any more, so the runtime stops counting it as answerable.
      workflows.releaseShown(pluginId);
    };
  }, [detached, pluginId, presentation, sessionId, workflows]);

  /**
   * Whether this view can offer the move at all.
   *
   * This inline action carries its workspace tab's session; the primary rail can
   * launch independently. The URL comes from the wire because it carries the
   * service token. A host that does not wire that URL is a
   * host where the standalone presentation does not exist, and the view then
   * simply does not offer it rather than offering a control that does nothing.
   */
  const canMove = !standalone && !detached && standaloneHref !== undefined;
  /**
   * Whether this view is framing a running Mini App.
   *
   * The runtime's own controls belong to it: the state it is in, the refresh that
   * reloads the page, and the stop that ends the run. A view that frames no page
   * — because another document holds the presentation — offers none of them.
   */
  const running = presentation?.kind === "open" && !detached;
  const stopped = presentation?.kind === "stopped" && !detached;
  const viewActions = running || stopped || canMove || detached ? (
    <div className="webui-miniapp-view-move" data-testid="miniapp-view-actions">
      {running ? <>
        <span className="webui-miniapp-view-badge" data-testid="miniapp-view-status">
          {row?.statusLabel ?? "运行中"}
        </span>
        <WebuiIconButton tone="bare" size="panel" label="刷新应用" title="刷新" data-testid="miniapp-refresh" onClick={reload}>
          <IconRefresh aria-hidden="true" size={20} stroke={1.7} />
        </WebuiIconButton>
        <WebuiIconButton tone="bare" size="panel" label="停止应用" title="停止" data-testid="miniapp-stop" onClick={() => void workflows?.stop(pluginId)}>
          <IconPlayerStop aria-hidden="true" size={20} stroke={1.7} />
        </WebuiIconButton>
      </> : null}
      {stopped ? <WebuiIconButton tone="bare" size="panel" label="重新打开应用" title="重新打开" data-testid="miniapp-reopen" onClick={() => void workflows?.open(pluginId)}>
        <IconPlayerPlay aria-hidden="true" size={20} stroke={1.7} />
      </WebuiIconButton> : null}
      {detached ? <WebuiIconButton tone="bare" size="panel" label="切换到该标签页" title="切换到该标签页" data-testid="miniapp-switch-standalone" onClick={moveToStandalone}>
        <IconExternalLink aria-hidden="true" size={20} stroke={1.7} />
      </WebuiIconButton> : null}
      {canMove ? <WebuiIconButton tone="bare" size="panel" label="在新标签页中打开" title="在新标签页中打开" data-testid="miniapp-open-standalone" onClick={moveToStandalone}>
        <IconExternalLink aria-hidden="true" size={20} stroke={1.7} />
      </WebuiIconButton> : null}
    </div>
  ) : null;
  const frameElement = presentation?.kind === "open" && !detached ? (
    <iframe
      // Keyed on the presentation revision so a lease that came and went
      // remounts the frame: the page's in-page state is gone either way
      // (ADR 0020), and a stale document would otherwise keep rendering from
      // an origin the service has already re-pointed.
      key={`${pluginId}:${row?.presentationRevision ?? 0}:${reloadRevision}:${deviceGrantKey}`}
      ref={frameRef}
      className={frameLayout.className}
      data-testid="miniapp-view-frame"
      // The same iframe stays in one portal for its lifetime. Moving to the page's
      // floating surface changes only its fixed geometry and does not reload the Mini App.
      style={frameStyle}
      allow={deviceGrants.length > 0 ? deviceGrants.join("; ") : undefined}
      title={resolvedTitle}
      src={miniappFrameUrl(presentation.viewUrl)}
      onLoad={() => {
        getFilesBroker().documentLoaded();
        notificationsBridgeRef.current?.syncPermission();
        frameLoadsRef.current += 1;
        if (reloadPendingRef.current) {
          reloadPendingRef.current = false;
          // The refresh already ended the replaced document's watches while
          // keeping its turns; a navigation instead replaces the document wholly.
          return;
        }
        if (frameLoadsRef.current > 1) {
          hostBridgeRef.current?.documentReplaced();
          agentHostRef.current?.handleDocumentReplaced();
          workflows?.releaseShown(pluginId);
        }
      }}
    />
  ) : null;

  const viewElement = (
    <WebuiSkeletonProjection>
      <div
        className="webui-miniapp-view"
        data-testid="miniapp-view"
        data-plugin-id={pluginId}
        data-state={presentation?.kind ?? "idle"}
        data-surface={surface}
        data-detached={detached ? "true" : "false"}
      >
        {presentation?.kind === "opening" && !detached ? (
          // 启动中是一个要被听到的状态，播报通道交给共享契约。
          <div className="webui-miniapp-view-state" data-testid="miniapp-view-opening">
            <FeedbackLiveRegion className="webui-miniapp-view-status">
              正在启动 {name}…
            </FeedbackLiveRegion>
          </div>
        ) : null}
        {presentation?.kind === "failed" && !detached ? (
          // The toast reports the attempt; this state remains until another
          // explicit open succeeds. Polling must never restart a failed app.
          <div className="webui-miniapp-view-state">
            <FeedbackEmpty
              testId="miniapp-view-start-failed"
              title="应用尚未打开"
              description={presentation.refusal.code === "OWNED_ELSEWHERE"
                ? "请先在其他客户端关闭该应用，再重试。"
                : webuiMiniAppRefusalText({ ...presentation.refusal, rows: state.listing.rows })}
              action={<WebuiButton
                variant="secondary"
                onClick={() => workflows?.open(pluginId)}
              >重试打开应用</WebuiButton>}
            />
          </div>
        ) : null}
        {detached ? (
          <div
            className="webui-miniapp-view-state webui-miniapp-view-detached"
            data-testid="miniapp-view-detached"
          >
            {/* 切换到独立标签页的事实要被听到，播报通道交给共享契约。 */}
            <FeedbackLiveRegion>
              已在独立的浏览器标签页中打开。
            </FeedbackLiveRegion>
          </div>
        ) : null}
        {presentation?.kind === "open" && !detached ? (
          <MiniAppToolApprovals
            prompts={toolPrompts}
            // The answer leaves this panel immediately: the prompt it settled is gone
            // whether or not the runtime's next frame has arrived, and a control that
            // stayed drawn would invite a second answer to a decision already made.
            onAnswer={(answer) => {
              setToolPrompts((current) =>
                current.filter((prompt) => prompt.requestId !== answer.requestId),
              );
              void workflows
                ?.answerToolApproval({ pluginId, ...answer })
                .catch(() => undefined);
            }}
          />
        ) : null}
        {frameElement && windowBox.mode !== "window" ? (
          <div
            ref={inlineFrameHostRef}
            className="webui-miniapp-view-frame-placeholder"
            aria-hidden="true"
          />
        ) : null}
        {toolbarTarget !== undefined
          ? toolbarTarget && viewActions ? createPortal(viewActions, toolbarTarget) : null
          : viewActions}
        {presentation === undefined && !refusal && state.unavailable ? (
          <div className="webui-miniapp-view-state">
            <FeedbackEmpty title={state.unavailable} />
          </div>
        ) : null}
      </div>
    </WebuiSkeletonProjection>
  );
  const persistentWindow = windowBox.mode === "window";

  return <>
    {mountTarget ? createPortal(viewElement, mountTarget) : mountTarget !== undefined || persistentWindow ? null : viewElement}
    {frameElement && (mountTarget === undefined || mountTarget !== null || persistentWindow)
      ? framePortalTarget
        ? createPortal(frameElement, framePortalTarget)
        : frameElement
      : null}
  </>;
}
