// Wires the harness layer to the WebUI service.
//
// The harness port's `version()` reads the version that the runtime host was
// started with (`appVersion`). The host itself is owned by the runtime
// package, not by the WebUI, so this module is a thin adapter: it accepts
// a host, extracts the version, and exposes the close hook on the harness
// port so the service can shut down the host in the order step 13 of the
// assembly checklist requires.
//
// The host shape is structural so the WebUI does not need to bundle the
// whole harness layer to type-check; the runtime assembly passes the host
// directly at process start.
import { WEBUI_PROTOCOL_VERSION } from "../../shared/envelope.js";
import type { WebuiVersionInfo } from "../../shared/contracts/version.js";

import type { WebuiBrowserPort, WebuiHarnessPort } from "../port.js";
import type { WebuiRuntimeHostHandle } from "./host-contract.js";
import { createSessionsAdapter } from "./sessions.js";
import { createExecutionAdapter } from "./execution.js";
import { createInteractionsAdapter } from "./interactions.js";
import { createWorkspaceAdapter } from "./workspace.js";
import { createSettingsAdapter } from "./settings.js";
import { createModelsPluginsAdapter } from "./models-plugins.js";
import { createMiniAppAdapter } from "./miniapp.js";
import { createMiniAppLaunchpadAdapter } from "./miniapp-launchpad.js";
import { createMiniAppAgentAdapter } from "./miniapp-agent.js";
import { createAccountAdapter } from "./account.js";
import { createCronAdapter } from "./cron.js";
import { createSshAdapter } from "./ssh.js";
import { createRemoteControlAdapter } from "./remote-control.js";
import { createLanHiveHarnessAdapter } from "./lan-hive.js";
import { createChannelAdapter } from "./channel.js";
import { createDesignAdapter } from "./design.js";
import { createSpaceAdapter } from "./space.js";
import { createExtensionAdapter } from "./extension.js";
import { runWebuiCommand } from "../commands/runner.js";
import { importWebuiSessionTransfer } from "../session-transfer.js";

/**
 * What the harness port needs beyond the host.
 *
 * The session-ended hook is the edge a session's end needs: the runtime has
 * no per-session lifecycle signal, and the composition root is the only place
 * that holds both the harness port and the browser service, so it is the
 * place that can wire the two together.
 */
export interface CreateHarnessPortOptions {
  readonly browserPort?: Pick<WebuiBrowserPort, "getAuthorization" | "setAuthorization">;
  /**
   * Called when a session has ended — deleted, archived, or transferred away.
   *
   * The composition root hands this to the browser service, so a session that
   * ends leaves no page behind in the isolated Chromium.
   */
  readonly onSessionEnded?: (sessionId: string) => void | Promise<void>;
}

export function createHarnessPortFromHost(
  handle: WebuiRuntimeHostHandle,
  options: CreateHarnessPortOptions = {},
): WebuiHarnessPort {
  const host = handle;
  // Filled in below, once the port exists: the manifest is a fact about what was
  // actually wired, so it cannot be written before the thing it describes. The
  // getter reads the binding, so the caller always sees the completed fact.
  let version: WebuiVersionInfo = {
    version: host.appVersion ?? "unknown",
    protocolVersion: WEBUI_PROTOCOL_VERSION,
    ...(host.dataDir ? { dataDir: host.dataDir } : {}),
    // The account scope travels with the handshake: the browser needs it to
    // name the account's own legal documents.
    ...(host.runtimeScope
      ? {
          region: host.runtimeScope.region,
          buildEnv: host.runtimeScope.buildEnv,
        }
      : {}),
  };
  /** One host release and outcome, shared by concurrent close callers. */
  let closePromise: Promise<void> | undefined;
  const resourceDisposers: (() => Promise<void>)[] = [];
  const uiRequestBroker = host.uiRequestBroker;
  const port: Omit<WebuiHarnessPort, "runCommand" | "importSessionTransferWorkflow"> = {
    version() {
      return version;
    },
    ...(uiRequestBroker
      ? {
          replyUiRequest: async (request) => {
            const reason = uiRequestBroker.reply(request.requestId, request.reply);
            return { accepted: reason === "accepted", reason };
          },
        }
      : {}),
    async invalidateAuth() {
      host.invalidateAuth?.();
    },
    ...createSessionsAdapter(host, options),
    ...createExecutionAdapter(host),
    ...createInteractionsAdapter(host),
    ...createWorkspaceAdapter(host),
    ...createDesignAdapter(host),
    ...createSpaceAdapter(host),
    ...createExtensionAdapter(host),
    ...createSettingsAdapter(host),
    ...createModelsPluginsAdapter(host),
    ...createMiniAppAdapter(host),
    ...createMiniAppLaunchpadAdapter(host),
    ...createMiniAppAgentAdapter(host),
    ...createAccountAdapter(host),
    ...createCronAdapter(host),
    ...createSshAdapter(host),
    ...createRemoteControlAdapter(host, options.browserPort, host.registerShutdownResource ?? ((dispose) => resourceDisposers.push(dispose))),
    ...createLanHiveHarnessAdapter(host, host.registerShutdownResource ?? ((dispose) => resourceDisposers.push(dispose))),
    ...createChannelAdapter(host),
    close() {
      closePromise ??= Promise.resolve().then(async () => {
        const failures: unknown[] = [];
        for (const dispose of resourceDisposers) {
          try { await dispose(); } catch (error) { failures.push(error); }
        }
        try { await host.apiHost.close(); } catch (error) { failures.push(error); }
        if (failures.length === 1) throw failures[0];
        if (failures.length > 1) throw new AggregateError(failures, "WebUI harness shutdown failed");
      });
      return closePromise;
    },
  };
  const harnessPort: WebuiHarnessPort = {
    ...port,
    // The slash-command interpreter is runtime logic that reads several port
    // capabilities. Exposing it as a port method is what keeps the server on
    // `runtime-port` instead of importing the runtime implementation beside it.
    runCommand: (request) => runWebuiCommand(port, request),
    importSessionTransferWorkflow: (input) => importWebuiSessionTransfer(port, input),
    /**
     * Which optional host services are behind this harness, as of this call.
     *
     * The same lookups the call sites make (`requireHostSlot(host.beginAccountLogin, ...)`):
     * answered here so the handshake can report what a call would find, and answered per call
     * so a host that gains or loses a service does not need a rebuilt manifest.
     */
    readHostPrerequisites: () => ({
      accountLogin: host.beginAccountLogin !== undefined,
      accountSignin: host.getSigninPanel !== undefined,
      accountUsage: host.getUsageQuota !== undefined,
      accountSignOut: host.signOutAccount !== undefined,
      canvasDocuments: host.cliService?.readCanvas !== undefined,
      canvasWrites: host.cliService?.applyCanvas !== undefined,
    }),
  };

  // Availability is not decided here. This object says what the harness *can* forward and
  // which host services stand behind it; whether an operation was registered and bound is a
  // fact about the service, and the service derives the handshake's answer from its registry
  // and these facts (`server/service.ts`). A wrapper around a host service that is not there
  // forwards happily, and advertising a family from its mere presence is how a surface gets
  // offered for a call that cannot work.
  return harnessPort;
}
