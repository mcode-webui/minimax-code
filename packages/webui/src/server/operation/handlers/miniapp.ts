// Dedicated handlers: the Mini App surface.
//
// None of the five can be a plain binding. `openMiniApp` shapes its response —
// the client is handed the loopback proxy's URL, never the Mini App's own origin
// or the credential its guard demands — and `stopMiniApp` owns the other half of
// that proxy's lifetime. `listMiniApps` keeps their company rather than becoming a
// lone binding because they answer one capability: a host either has Mini Apps or
// it has none, and the refusal has to be the same message whichever of them is
// asked first. `watchMiniAppPresentation` adds the one thing the runtime cannot
// answer at all: the service's own record of which presentation is live.
//
// One listener per plugin, held in this closure. The proxy's port is derived from
// the plugin id, so a second listener for the same plugin would either fail to
// bind or serve the page from a second origin and silently discard the page's own
// storage. `open` therefore replaces the listener it finds, and `stop` closes it.
//
// One presentation lease per plugin, held in the same closure and for the same
// reason: it describes this service's presentations, not the runtime's state
// (`../../miniapp/presentation-lease.ts`).
import { randomUUID } from "node:crypto";

import { WebuiCapabilityUnavailableError } from "../../../shared/envelope.js";
import { MINIAPP_CAPABILITY_ABSENT } from "../../../runtime/port.js";
import { isConfirmedMissingSession } from "../../../shared/contracts/session.js";
import type { WebuiOperationPort } from "../bind-handlers.js";
import {
  callMiniAppToolOperation,
  listMiniAppsOperation,
  replyMiniAppToolApprovalOperation,
  watchMiniAppToolApprovalsOperation,
  listMiniAppPermissionsOperation,
  openMiniAppOperation,
  reportMiniAppSurfacesOperation,
  restartMiniAppOperation,
  setMiniAppPermissionOperation,
  stopMiniAppOperation,
  updateMiniAppOperation,
  watchMiniAppPermissionsOperation,
  watchMiniAppPresentationOperation,
  watchMiniAppPresenterOperation,
} from "../miniapp.js";
import {
  type MiniAppProxy,
  type MiniAppProxyStarter,
  type MiniAppProxyTarget,
} from "../../miniapp/proxy.js";
import {
  createMiniAppProxyRegistry,
  type MiniAppProxyRegistry,
} from "../../miniapp/proxy-registry.js";
import { createMiniAppPresentationLeases } from "../../miniapp/presentation-lease.js";
import {
  createMiniAppAgentConnections,
  type MiniAppAgentConnections,
} from "../../miniapp/agent-connections.js";
import { createMiniAppAgentPanels, type MiniAppAgentPanels } from "../../miniapp/agent-panels.js";
import { createMiniAppAgentRuns, type MiniAppAgentRuns } from "../../miniapp/agent-runs.js";
import { miniAppPageBridge } from "../../miniapp/bridge.js";
import type { MiniAppPresenterView } from "../../miniapp/presenter.js";
import type {
  WebuiMiniAppCatalogue,
  WebuiMiniAppPermissionList,
  WebuiMiniAppPresentationState,
  WebuiMiniAppSurfaceReport,
  WebuiMiniAppView,
} from "../../../shared/contracts/miniapp.js";
import {
  webuiMiniAppToolRefusalCode,
  type WebuiMiniAppToolValue,
} from "../../../shared/contracts/miniapp-tools.js";
import type {
  WebuiOperationContext,
  WebuiOperationHandler,
  WebuiOperationRegistryEntry,
  WebuiOperationValidation,
} from "../operation-contract.js";

type BodyOf<Descriptor> = Descriptor extends {
  readonly validate: (body: unknown) => WebuiOperationValidation<infer Body>;
}
  ? Body
  : never;

type DedicatedHandler<Descriptor> = WebuiOperationHandler<BodyOf<Descriptor>, unknown>;

/** The capability as one object, or the refusal that replaces it. */
interface MiniAppCapability {
  readonly list: NonNullable<WebuiOperationPort["listMiniApps"]>;
  readonly open: NonNullable<WebuiOperationPort["openMiniApp"]>;
  readonly stop: NonNullable<WebuiOperationPort["stopMiniApp"]>;
}

/**
 * The lifecycle members, or the same refusal.
 *
 * Separate from the trio because a host can serve the catalogue and the launch
 * while its runtime predates restart/update; only those two operations refuse.
 */
function requireMiniAppLifecycle(port: WebuiOperationPort): {
  readonly restart: NonNullable<WebuiOperationPort["restartMiniApp"]>;
  readonly update: NonNullable<WebuiOperationPort["updateMiniApp"]>;
} {
  const { restartMiniApp, updateMiniApp } = port;
  if (typeof restartMiniApp !== "function" || typeof updateMiniApp !== "function")
    throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
  return {
    restart: (input) => restartMiniApp.call(port, input),
    update: (input) => updateMiniApp.call(port, input),
  };
}

/** A document that has not refreshed its tab report for this long is treated as gone. */
const SURFACE_REPORT_TTL_MS = 60_000;

/**
 * The capability, or `capability_unavailable`.
 *
 * A host composed without the Mini App cell has no member here at all. Answering
 * that with an empty catalogue would tell the person the feature exists and has
 * nothing in it, which is the one answer that leads nowhere; the refusal names the
 * missing capability and carries the code a client can branch on.
 *
 * A member that is present but not callable counts as absent, because the three
 * are one capability: the runtime's facade composes all of them from the same
 * application cell, so a port with two of them is broken rather than partial, and
 * "this host cannot answer" is the honest thing to say about it.
 */
function requireMiniApps(port: WebuiOperationPort): MiniAppCapability {
  const { listMiniApps, openMiniApp, stopMiniApp } = port;
  if (
    typeof listMiniApps !== "function" ||
    typeof openMiniApp !== "function" ||
    typeof stopMiniApp !== "function"
  )
    throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
  // The port members are called with the port as receiver, exactly as
  // `executeBinding` does: a capability that reads `this` must see the object it
  // was taken from, not this wrapper.
  return { list: listMiniApps, open: openMiniApp, stop: stopMiniApp };
}

/**
 * The permission members, or the same refusal.
 *
 * Separate from the trio above because it is a separate cell in practice: a host
 * can serve Mini Apps while its runtime predates the permission read, and the
 * catalogue must keep working in that host.
 */
function requireMiniAppPermissions(port: WebuiOperationPort): {
  readonly listPermissions: NonNullable<WebuiOperationPort["listMiniAppPermissions"]>;
  readonly setPermission: NonNullable<WebuiOperationPort["setMiniAppPermission"]>;
} {
  const { listMiniAppPermissions, setMiniAppPermission } = port;
  if (typeof listMiniAppPermissions !== "function" || typeof setMiniAppPermission !== "function")
    throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
  // Called with the port as receiver, exactly as `executeBinding` does.
  return {
    listPermissions: (pluginId) => listMiniAppPermissions.call(port, pluginId),
    setPermission: (input) => setMiniAppPermission.call(port, input),
  };
}

/**
 * The tool channel, or the same refusal.
 *
 * Its own cell because a Host can compose the Mini App surface without the page
 * channel; only the tool operation refuses then.
 */
function requireMiniAppToolCall(port: WebuiOperationPort): NonNullable<
  WebuiOperationPort["miniAppToolCall"]
> {
  const call = port.miniAppToolCall;
  if (typeof call !== "function")
    throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
  // Called with the port as receiver, exactly as `executeBinding` does.
  return (request) => call.call(port, request);
}

/**
 * The prompt channel, or the same refusal.
 *
 * Its own cell because the channel can be composed without the tool channel: a host may
 * serve `callMiniAppTool` and still have no way to ask a person anything.
 */
function requireMiniAppToolApprovals(port: WebuiOperationPort): {
  readonly watch: NonNullable<WebuiOperationPort["watchMiniAppToolApprovals"]>;
  readonly reply: NonNullable<WebuiOperationPort["replyMiniAppToolApproval"]>;
} {
  const watch = port.watchMiniAppToolApprovals;
  const reply = port.replyMiniAppToolApproval;
  if (typeof watch !== "function" || typeof reply !== "function")
    throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
  return {
    watch: (onFrame, onFailure) => watch.call(port, onFrame, onFailure),
    reply: (input) => reply.call(port, input),
  };
}

export interface MiniAppHandlerOptions {
  /** The host-owned presenter whose open/close requests the browser must enact. */
  readonly presenter?: MiniAppPresenterView;
  /**
   * Registers one plugin on the shared Mini App listener. Defaults to the real proxy.
   *
   * A test substitutes a wrapper over the real one to observe which target a
   * launch produced and whether the previous registration was closed, without
   * owning the published port.
   */
  readonly startProxy?: MiniAppProxyStarter;
  /**
   * The registry those listeners live in.
   *
   * Passed when the host wants them closed at service shutdown — a leaked
   * listener holds a plugin's derived port, so the next start of that Mini App
   * fails to bind. With none, this handler owns a private registry.
   */
  readonly proxies?: MiniAppProxyRegistry;
  /**
   * The presentations this service is serving, shared with the agent handlers.
   *
   * A start records the launch's process generation here and a stop drops it; the
   * page bridge then refuses a call whose generation is not the live one. Passed in
   * rather than created per handler set because both halves must read one record —
   * with none, this handler keeps a private one, which is what a test gets.
   */
  readonly connections?: MiniAppAgentConnections;
  /**
   * The sessions the runtime was told are shown, and the turns this service is
   * following. A stop closes the first and cancels the second before it revokes the
   * generation, because after the revoke neither report can be delivered.
   */
  readonly panels?: MiniAppAgentPanels;
  readonly runs?: MiniAppAgentRuns;
}

export function createMiniAppHandlerEntries(
  port: WebuiOperationPort,
  options: MiniAppHandlerOptions = {},
): ReadonlyMap<string, WebuiOperationRegistryEntry> {
  /**
   * The listeners. A caller that wants them closed on shutdown passes the
   * registry it will close (`service.miniappProxies`); with none, this handler
   * keeps a private one, which is what a test or an embedded host gets.
   */
  const proxies =
    options.proxies ??
    createMiniAppProxyRegistry(options.startProxy ? { start: options.startProxy } : {});
  /**
   * The last call per plugin, so two calls cannot interleave.
   *
   * Run concurrently, a second `open` would find the derived port still bound by
   * the first and fail to bind — and a failed open stops the runtime, so the race
   * would shut down the app the first call had just started. Serialised per plugin
   * (not globally: two different Mini Apps have no reason to wait for each other)
   * the second call sees the first one's listener and replaces it.
   */
  const inFlight = new Map<string, Promise<void>>();
  /**
   * The latest surface snapshot each document reported.
   *
   * Keyed by the client's own id so one document's refresh never erases another
   * document's visible tab. A crashed document stops refreshing and drops out
   * after the TTL instead of protecting a backend forever.
   */
  const reportedSurfaces = new Map<
    string,
    {
      readonly updatedAtMs: number;
      readonly tabs: WebuiMiniAppSurfaceReport["tabs"];
    }
  >();

  function serialised<T>(pluginId: string, work: () => Promise<T>): Promise<T> {
    const tail = inFlight.get(pluginId) ?? Promise.resolve();
    const run = tail.then(work, work);
    // The tail must settle without rejecting: the next caller awaits it, and this
    // call's own failure already has a receiver.
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    inFlight.set(pluginId, settled);
    void settled.then(() => {
      if (inFlight.get(pluginId) === settled) inFlight.delete(pluginId);
    });
    return run;
  }

  /** Replaces the plugin's registration, dropping the old one first. */
  function replaceProxy(target: MiniAppProxyTarget, windowId: string): Promise<MiniAppProxy> {
    return proxies.start({
      target,
      // The page bridge is injected into the document the proxy serves, and it has
      // to be there before the page's own scripts run — the Mini App asks for
      // `window.mcode.miniapp` as it boots. It is that Mini App's own bridge:
      // it carries the name the proxy routes this Mini App's requests by, and the
      // stable window id the page recognises its own lease by.
      bridge: miniAppPageBridge(target.pluginId, windowId),
      // The page's speech route is served only when this host has the runtime
      // port for it; otherwise the route does not exist and the page fails closed.
      ...(typeof port.transcribeMiniAppSpeech === "function"
        ? {
            speech: {
              transcribe: (input: {
                readonly pluginId: string;
                readonly pcm: Uint8Array;
                readonly signal: AbortSignal;
                readonly onPartial: (text: string) => void;
              }) => port.transcribeMiniAppSpeech!.call(port, input),
            },
          }
        : {}),
    });
  }

  async function closeProxy(pluginId: string): Promise<void> {
    await proxies.close(pluginId);
  }

  /**
   * Which presentations are live, and how many each plugin has had.
   *
   * Per handler set, so per service: the record describes the documents this
   * service is serving, and two services (a restart, a test) have no business
   * sharing one.
   */
  const presentations = createMiniAppPresentationLeases();
  /**
   * The logical window id per plugin, as the page reads it through
   * `window.mcode.miniapp.window.id`.
   *
   * One id belongs to one Mini App surface: it is generated on the first open,
   * reused when the same running Mini App is opened again (a host page reload or
   * a view remount), and dropped when the runtime stops or a start fails. The
   * WebUI counterpart of Desktop's per-surface `surfaceId`; it is deliberately
   * unrelated to a session, launch or connection generation.
   */
  const windowIds = new Map<string, string>();
  function windowIdFor(pluginId: string): string {
    const existing = windowIds.get(pluginId);
    if (existing !== undefined) return existing;
    const created = randomUUID();
    windowIds.set(pluginId, created);
    return created;
  }
  /** Which generation of each plugin's page is the one being served. */
  const connections = options.connections ?? createMiniAppAgentConnections();
  const panels = options.panels ?? createMiniAppAgentPanels();
  const runs = options.runs ?? createMiniAppAgentRuns();

  /**
   * Whether the deep link's session is still there.
   *
   * `getSession` is the port's existing lookup, not a new capability: the
   * standalone presentation needs to say what its link named, and the session
   * business already answers that.
   *
   * Only a **confirmed absence** is `"ended"` — the runtime's own
   * `SESSION_NOT_FOUND`. Everything else is rethrown, because a host whose lookup
   * failed has said nothing about the person's session, and reporting that as
   * "ended" would turn an infrastructure failure into a fact about their data.
   * The stream still holds its presentation lease and reports an unresolved
   * session. That is distinct from a confirmed absence, and the standalone page
   * can keep rendering the plugin-scoped Mini App while saying lookup failed.
   */
  async function sessionStateOf(sessionId: string): Promise<"live" | "ended"> {
    const lookup = await port.getSession({ id: sessionId }).catch((error: unknown) => {
      if (isConfirmedMissingSession(error)) return undefined;
      throw error;
    });
    return lookup?.session ? "live" : "ended";
  }

  /**
   * The lease, held for as long as the caller's socket lives.
   *
   * One frame states the presentation; the stream then stays open, and the lease
   * is released when the stream is finished. Two things finish it and both reach
   * the same `finally`: the dispatcher breaks its pump when the connection's
   * signal aborts and then calls `return()`, and a consumer that stops reading
   * closes the socket, which aborts that same signal. Nothing here times out — a
   * tab is open until the person closes it.
   */
  async function* presentationSource(input: {
    readonly pluginId: string;
    readonly sessionId?: string;
    readonly signal?: AbortSignal;
  }): AsyncGenerator<WebuiMiniAppPresentationState> {
    const lease = presentations.acquire({
      pluginId: input.pluginId,
      sessionId: input.sessionId,
    });
    try {
      let session: WebuiMiniAppPresentationState["session"];
      try {
        session = input.sessionId === undefined ? "none" : await sessionStateOf(input.sessionId);
      } catch {
        // Session lookup is observational. Keep the presentation lease alive and
        // report that the session could not be confirmed instead of treating the
        // whole Mini App document as absent or falsely calling the session ended.
        session = "unresolved";
      }
      yield {
        pluginId: lease.pluginId,
        sessionId: lease.sessionId,
        presentationRevision: lease.presentationRevision,
        session,
      };
      // No signal means no connection lifetime to hold the lease for, so the
      // frame is the whole answer rather than a lease nobody can release.
      if (!input.signal) return;
      if (input.signal.aborted) return;
      await new Promise<void>((resolve) => {
        input.signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    } finally {
      presentations.release(lease);
    }
  }

  /**
   * The runtime's catalogue, with this service's presentation beside each row.
   *
   * The two fields are read from the lease record at the moment of the read, which
   * is what makes them a live fact: the inline view polls this operation, so a
   * standalone tab opening or closing changes the next answer.
   */
  const listMiniApps: DedicatedHandler<typeof listMiniAppsOperation> = async () => {
    const catalogue = await requireMiniApps(port).list.call(port);
    const miniApps = Array.isArray(catalogue?.miniApps) ? catalogue.miniApps : [];
    const body: WebuiMiniAppCatalogue = {
      miniApps: miniApps.map((row) => ({
        ...row,
        detached: presentations.detached(row.pluginId),
        presentationRevision: presentations.revision(row.pluginId),
      })),
    };
    return { body };
  };

  const watchMiniAppPresentation: DedicatedHandler<
    typeof watchMiniAppPresentationOperation
  > = async (context: WebuiOperationContext, body) => {
    // The lease presupposes the capability: presenting a Mini App a host cannot
    // list or stop is not a presentation, and the refusal must be the same one the
    // other three answer.
    requireMiniApps(port);
    return {
      stream: {
        ok: true,
        // The cast is the pattern the terminal watcher uses: the handler contract
        // admits the two data streams by name, while a watcher's frame type is its
        // own. The frame shape is declared on the descriptor
        // (`WebuiMiniAppPresentationStreamEnvelope`), which is where the client
        // reads it from.
        source: presentationSource({
          pluginId: body.pluginId,
          sessionId: body.sessionId,
          ...(context.signal ? { signal: context.signal } : {}),
        }) as unknown as AsyncIterable<Record<string, unknown>>,
      },
    };
  };

  const watchMiniAppPresenter: DedicatedHandler<typeof watchMiniAppPresenterOperation> = async (
    context: WebuiOperationContext,
  ) => {
    const presenter = options.presenter;
    if (!presenter) throw new Error("Mini App presenter is unavailable");
    const source = (async function* () {
      let wake: (() => void) | undefined;
      const queued = [] as ReturnType<MiniAppPresenterView["snapshot"]>[];
      const enqueue = (intent: NonNullable<ReturnType<MiniAppPresenterView["snapshot"]>>) => {
        queued.push(intent);
        wake?.();
      };
      const unsubscribe = presenter.subscribe(enqueue);
      const initial = presenter.snapshot();
      if (initial) queued.push(initial);
      try {
        while (!context.signal?.aborted) {
          const intent = queued.shift();
          if (intent) {
            yield intent;
            continue;
          }
          await new Promise<void>((resolve) => {
            const finish = (): void => {
              context.signal?.removeEventListener("abort", finish);
              wake = undefined;
              resolve();
            };
            wake = finish;
            context.signal?.addEventListener("abort", finish, { once: true });
          });
        }
      } finally {
        unsubscribe();
      }
    })();
    return { stream: { ok: true as const, source: source as AsyncIterable<Record<string, unknown>> } };
  };

  /**
   * The launch shared by `open`, `restart` and `update`: start if needed, replace
   * the proxy, and register the new generation.
   *
   * Callers already hold the plugin's slot, so this never serialises again — a
   * nested wait on the same key would deadlock.
   */
  /** Start (or find) the runtime generation this operation is about to frame. */
  const openLaunch = async (
    context: WebuiOperationContext,
    body: { readonly pluginId: string; readonly path?: string },
  ) =>
    requireMiniApps(port).open.call(port, {
      pluginId: body.pluginId,
      signal: context.signal,
    });

  /** Put the launch behind this service's proxy and register its generation. */
  const bindView = async (
    context: WebuiOperationContext,
    body: { readonly pluginId: string; readonly path?: string },
    launch: Awaited<ReturnType<typeof openLaunch>>,
    windowId: string,
  ): Promise<WebuiMiniAppView> => {
    const proxy = await replaceProxy({
      pluginId: launch.miniApp.pluginId,
      upstreamOrigin: launch.launch.origin,
      surfacePath: launch.launch.surfacePath,
      credential: launch.launch.credential,
      credentialHeader: launch.launch.credentialHeader,
      // The Agent may name the page inside the Mini App it wants. The proxy
      // resolves it against the Mini App's own origin, so the page the client
      // frames is the page the Mini App serves.
      ...(body.path !== undefined ? { path: body.path } : {}),
    }, windowId);
    // The response is the proxy's URL, the plugin it belongs to, and the
    // generation this start issued. The runtime's origin, surface path,
    // credential and process generation stay in this frame of reference.
    const binding = connections.register({
      pluginId: launch.miniApp.pluginId,
      runId: launch.launch.runId,
    });
    return {
      pluginId: launch.miniApp.pluginId,
      viewUrl: proxy.viewUrl,
      connection: binding.connection,
    };
  };

  const openMiniApp: DedicatedHandler<typeof openMiniAppOperation> = async (
    context: WebuiOperationContext,
    body,
  ) =>
    serialised(body.pluginId, async () => {
      // A refused start has no custody to release; only a generation that did
      // start and then could not be framed is stopped.
      const launch = await openLaunch(context, body);
      const windowId = windowIdFor(launch.miniApp.pluginId);
      try {
        return { body: await bindView(context, body, launch, windowId) };
      } catch (error) {
        // The start failed, so no window lives; the next successful open is a
        // new surface with a new id.
        windowIds.delete(launch.miniApp.pluginId);
        await requireMiniApps(port)
          .stop.call(port, { pluginId: body.pluginId, signal: context.signal })
          .catch(() => undefined);
        throw error;
      }
    });

  /**
   * Frame the replacement, or report that the update applied without a page.
   *
   * The mutation already committed: stopping the app here would turn a successful
   * update into a stopped one, which is the failure Desktop avoids. A page that
   * cannot be re-opened stays the person's to start, and the client says so.
   */
  const reopenAfterMutation = async (
    context: WebuiOperationContext,
    body: { readonly pluginId: string },
    failureCode: "update_failed" | "restart_failed",
  ) => {
    // Restart and update replace the runtime generation that hosted the old
    // surface, so its window id ends here; the re-opened page is a new surface
    // and gets a fresh id. A failed reopen leaves no id behind for a later open
    // to reuse.
    windowIds.delete(body.pluginId);
    // The launch itself still has to exist: a replacement that cannot start is a
    // failed update/restart, not a page this client merely failed to frame.
    let launch: Awaited<ReturnType<typeof openLaunch>>;
    try {
      launch = await openLaunch(context, body);
    } catch (error) {
      throw Object.assign(
        new Error(
          error instanceof Error ? error.message : "Mini App replacement did not start",
        ),
        { code: failureCode, cause: error },
      );
    }
    const windowId = windowIdFor(body.pluginId);
    try {
      return {
        body: { success: true as const, view: await bindView(context, body, launch, windowId) },
      };
    } catch {
      windowIds.delete(body.pluginId);
      // Commit happened and the app is running; only this service's page is
      // missing. Desktop leaves it to the person to start again.
      return { body: { success: true as const, reopenFailed: true as const } };
    }
  };

  /**
   * Restart and update both mutate the runtime and then need the new launch.
   *
   * The restart replaces the process generation, and the proxy holds the
   * generation's credential; reusing the old registration would leave a page
   * asking with a credential the replacement does not accept. Re-opening is
   * therefore part of the mutation, not a client follow-up.
   */
  const restartMiniApp: DedicatedHandler<typeof restartMiniAppOperation> = async (
    context: WebuiOperationContext,
    body,
  ) => {
    const lifecycle = requireMiniAppLifecycle(port);
    return serialised(body.pluginId, async () => {
      await lifecycle.restart({ pluginId: body.pluginId, signal: context.signal });
      return reopenAfterMutation(context, body, "restart_failed");
    });
  };

  const updateMiniApp: DedicatedHandler<typeof updateMiniAppOperation> = async (
    context: WebuiOperationContext,
    body,
  ) => {
    const lifecycle = requireMiniAppLifecycle(port);
    return serialised(body.pluginId, async () => {
      await lifecycle.update({ pluginId: body.pluginId, signal: context.signal });
      return reopenAfterMutation(context, body, "update_failed");
    });
  };

  const stopMiniApp: DedicatedHandler<typeof stopMiniAppOperation> = async (
    context: WebuiOperationContext,
    body,
  ) => {
    const miniApps = requireMiniApps(port);
    return serialised(body.pluginId, async () => {
      /**
       * The order is the point.
       *
       * 1. Close every panel this service told the runtime was on screen, while the
       *    generation that authorises the report is still current. A record left
       *    behind keeps a session's permission asks answerable, and after the revoke
       *    below the client could never withdraw it.
       * 2. Cancel the turns this client is following, so they settle as aborted
       *    instead of waiting for a stream the stop is about to close.
       * 3. Stop the runtime, close the listener, and only then revoke the
       *    generation: the page is gone with its listener, so nothing may act as
       *    this plugin any more and the next start is a new generation.
       */
      for (const panel of panels.forPlugin(body.pluginId)) {
        await port
          .panelClosedMiniAppAgentSession?.({
            sessionId: panel.sessionId,
            hostSessionId: panel.hostSessionId,
          })
          .catch(() => undefined);
      }
      runs.cancelPlugin(body.pluginId);
      await miniApps.stop.call(port, {
        pluginId: body.pluginId,
        signal: context.signal,
      });
      // The window ends with the runtime that hosted it; a later open starts a
      // new surface with a new id.
      windowIds.delete(body.pluginId);
      await closeProxy(body.pluginId);
      // Dropped only after the stop succeeded: a stop that threw leaves the listener
      // where it was for a retry, and a retry still has to know which panels to
      // close. The closes above are idempotent, so repeating them costs nothing.
      panels.take(body.pluginId);
      connections.revoke(body.pluginId);
      return { body: { success: true as const } };
    });
  };

  /**
   * The permission list and its writer.
   *
   * Both refuse with `capability_unavailable` when the host has no permission read,
   * and only these two do: a host that serves Mini Apps without it still shows a
   * catalogue.
   */
  const listMiniAppPermissions: DedicatedHandler<typeof listMiniAppPermissionsOperation> = async (
    _context,
    body,
  ) => {
    const { listPermissions } = requireMiniAppPermissions(port);
    return { body: await listPermissions(body.pluginId) };
  };

  const setMiniAppPermission: DedicatedHandler<typeof setMiniAppPermissionOperation> = async (
    _context,
    body,
  ) => {
    const { setPermission } = requireMiniAppPermissions(port);
    return { body: await setPermission(body) };
  };

  /**
   * One package's permission list as it changes on any client.
   *
   * A stream so the revocation reaches every open frame without polling: the
   * gateways read the switches per call, while a frame that this client shows
   * must also end its host subscriptions and rebuild its device allow list the
   * moment another client toggles one.
   */
  const watchMiniAppPermissions: DedicatedHandler<
    typeof watchMiniAppPermissionsOperation
  > = async (context: WebuiOperationContext, body) => {
    requireMiniAppPermissions(port);
    const watch = port.watchMiniAppPermissions;
    if (typeof watch !== "function")
      throw new WebuiCapabilityUnavailableError(MINIAPP_CAPABILITY_ABSENT);
    const source = (async function* () {
      const queued: WebuiMiniAppPermissionList[] = [];
      let wake: (() => void) | undefined;
      let failure: Error | undefined;
      const stop = watch.call(
        port,
        { pluginId: body.pluginId },
        (frame) => {
          queued.push(frame);
          wake?.();
        },
        (error) => {
          failure = error;
          wake?.();
        },
      );
      try {
        while (!context.signal?.aborted) {
          const frame = queued.shift();
          if (frame) {
            yield frame;
            continue;
          }
          if (failure) throw failure;
          await new Promise<void>((resolve) => {
            const finish = (): void => {
              context.signal?.removeEventListener("abort", finish);
              wake = undefined;
              resolve();
            };
            if (context.signal?.aborted) {
              finish();
              return;
            }
            wake = finish;
            context.signal?.addEventListener("abort", finish, { once: true });
          });
        }
      } finally {
        stop();
      }
    })();
    return {
      stream: {
        ok: true,
        source: source as unknown as AsyncIterable<Record<string, unknown>>,
      },
    };
  };

  /**
   * One page tool request.
   *
   * A refusal is a body, not an envelope error: the page compares `ok` and acts on the
   * code (`TOOL_NOT_PERMITTED`, `TOOL_APPROVAL_REQUIRED`), and an error raised here would
   * reach it through the transport with the difference already erased.
   */
  const callMiniAppTool: DedicatedHandler<typeof callMiniAppToolOperation> = async (
    _context,
    body,
  ) => {
    const call = requireMiniAppToolCall(port);
    try {
      return { body: { ok: true as const, value: (await call(body)) as WebuiMiniAppToolValue } };
    } catch (error) {
      return { body: { ok: false as const, code: webuiMiniAppToolRefusalCode(error) } };
    }
  };

  /**
   * The prompts waiting for a person.
   *
   * A stream rather than a read: a prompt appears while a call is already waiting, so the
   * client has to be told, and it has to still be connected when the answer is given. The
   * first frame is the list as it stands, so a client that connects late still renders it.
   */
  const watchMiniAppToolApprovals: DedicatedHandler<
    typeof watchMiniAppToolApprovalsOperation
  > = async (context: WebuiOperationContext) => {
    const { watch } = requireMiniAppToolApprovals(port);
    const source = (async function* () {
      const queued: Parameters<Parameters<typeof watch>[0]>[0][] = [];
      let wake: (() => void) | undefined;
      const stop = watch((frame) => {
        queued.push(frame);
        wake?.();
      });
      try {
        while (!context.signal?.aborted) {
          const frame = queued.shift();
          if (frame) {
            yield frame;
            continue;
          }
          await new Promise<void>((resolve) => {
            const finish = (): void => {
              context.signal?.removeEventListener("abort", finish);
              wake = undefined;
              resolve();
            };
            wake = finish;
            context.signal?.addEventListener("abort", finish, { once: true });
          });
        }
      } finally {
        stop();
      }
    })();
    return {
      stream: {
        ok: true,
        source: source as unknown as AsyncIterable<Record<string, unknown>>,
      },
    };
  };

  /** One answer. An id that is gone, or another package's, is the runtime's refusal. */
  const replyMiniAppToolApproval: DedicatedHandler<
    typeof replyMiniAppToolApprovalOperation
  > = async (_context, body) => {
    const { reply } = requireMiniAppToolApprovals(port);
    await reply(body);
    return { body: { success: true as const } };
  };

  /**
   * One document's visible/hidden Mini App tabs.
   *
   * The runtime gets the union of every fresh report. A host without the memory
   * report member still answers success: reporting is protection telemetry, not
   * a capability the client should treat as a failed action.
   */
  const reportMiniAppSurfaces: DedicatedHandler<
    typeof reportMiniAppSurfacesOperation
  > = async (_context, body) => {
    const now = Date.now();
    reportedSurfaces.set(body.clientId, { updatedAtMs: now, tabs: body.tabs });
    for (const [clientId, report] of reportedSurfaces) {
      if (now - report.updatedAtMs > SURFACE_REPORT_TTL_MS) reportedSurfaces.delete(clientId);
    }
    const tabs = [...reportedSurfaces.values()].flatMap((report) => report.tabs);
    await port.reportMiniAppSurfaces?.({ tabs });
    return { body: { success: true as const } };
  };

  return new Map([
    [
      watchMiniAppToolApprovalsOperation.name,
      {
        operation: watchMiniAppToolApprovalsOperation,
        handle: watchMiniAppToolApprovals as WebuiOperationHandler<unknown>,
      },
    ],
    [
      replyMiniAppToolApprovalOperation.name,
      {
        operation: replyMiniAppToolApprovalOperation,
        handle: replyMiniAppToolApproval as WebuiOperationHandler<unknown>,
      },
    ],
    [
      reportMiniAppSurfacesOperation.name,
      {
        operation: reportMiniAppSurfacesOperation,
        handle: reportMiniAppSurfaces as WebuiOperationHandler<unknown>,
      },
    ],
    [
      callMiniAppToolOperation.name,
      {
        operation: callMiniAppToolOperation,
        handle: callMiniAppTool as WebuiOperationHandler<unknown>,
      },
    ],
    [
      listMiniAppPermissionsOperation.name,
      {
        operation: listMiniAppPermissionsOperation,
        handle: listMiniAppPermissions as WebuiOperationHandler<unknown>,
      },
    ],
    [
      setMiniAppPermissionOperation.name,
      {
        operation: setMiniAppPermissionOperation,
        handle: setMiniAppPermission as WebuiOperationHandler<unknown>,
      },
    ],
    [
      watchMiniAppPermissionsOperation.name,
      {
        operation: watchMiniAppPermissionsOperation,
        handle: watchMiniAppPermissions as WebuiOperationHandler<unknown>,
      },
    ],
    [
      listMiniAppsOperation.name,
      {
        operation: listMiniAppsOperation,
        handle: listMiniApps as WebuiOperationHandler<unknown>,
      },
    ],
    [
      openMiniAppOperation.name,
      {
        operation: openMiniAppOperation,
        handle: openMiniApp as WebuiOperationHandler<unknown>,
      },
    ],
    [
      stopMiniAppOperation.name,
      {
        operation: stopMiniAppOperation,
        handle: stopMiniApp as WebuiOperationHandler<unknown>,
      },
    ],
    [
      restartMiniAppOperation.name,
      {
        operation: restartMiniAppOperation,
        handle: restartMiniApp as WebuiOperationHandler<unknown>,
      },
    ],
    [
      updateMiniAppOperation.name,
      {
        operation: updateMiniAppOperation,
        handle: updateMiniApp as WebuiOperationHandler<unknown>,
      },
    ],
    [
      watchMiniAppPresentationOperation.name,
      {
        operation: watchMiniAppPresentationOperation,
        handle: watchMiniAppPresentation as WebuiOperationHandler<unknown>,
      },
    ],
    [
      watchMiniAppPresenterOperation.name,
      {
        operation: watchMiniAppPresenterOperation,
        handle: watchMiniAppPresenter as WebuiOperationHandler<unknown>,
      },
    ],
  ]);
}
