/**
 * `applyUpdate` decides between three outcomes before any publication runs:
 * no available package, nothing newer, and a real replacement. Only the third
 * may restart anything, which is why `activate` is the observable here.
 *
 * The controller is constructed over a host whose two snapshots are the whole
 * fixture: the accepted state and what the marketplace now offers. Everything
 * `applyUpdate` does not read is a stub, so a failure names the branch under
 * test rather than an unrelated collaborator.
 */
import { describe, expect, it } from "vitest";

import { PluginMiniAppPublicationController } from "../../../src/service/plugin-system/plugin/runtime/miniapp/controller.js";

function snapshot(
  digest?: string,
  clientDigest = "client-digest",
  source: "official" | "local" = "official",
  agentAccess: readonly string[] = [],
) {
  const plugin = {
    name: "fixture.miniapp",
    source: source === "official" ? "OFFICIAL" : "LOCAL",
    rootPath: "/packages/fixture",
    displayName: "Fixture",
    miniapp: {
      contentDigest: digest,
      clientDigest,
      nodeDigest: "node-digest",
      surface: { path: "/surface" },
      runtime: { entry: "node/index.mjs", lifecycle: "on-demand" },
      mcpEndpoints: [],
      ...(agentAccess.length > 0
        ? { agentAccess: [...agentAccess], agentConcurrency: 4 }
        : {}),
    },
  };
  return digest
    ? source === "official"
      ? { officialPackages: [{ plugin }], localPlugins: [] }
      : { officialPackages: [], localPlugins: [{ plugin, enabled: true }] }
    : { officialPackages: [], localPlugins: [] };
}

function controllerWith(
  accepted: string | undefined,
  available: string | undefined,
  options: {
    readonly acceptedClientDigest?: string;
    readonly availableClientDigest?: string;
    readonly source?: "official" | "local";
    readonly running?: boolean;
    readonly acceptedAgentAccess?: readonly string[];
    readonly availableAgentAccess?: readonly string[];
  } = {},
) {
  const source = options.source ?? "official";
  const host = {
    currentSnapshot: snapshot(
      accepted,
      options.acceptedClientDigest,
      source,
      options.acceptedAgentAccess,
    ),
    initialize: async () => undefined,
    assertUsable: () => undefined,
    runExclusive: async <T>(operation: () => Promise<T>) => operation(),
  };
  const opts = {
    host,
    packageStorage: {
      scanLocalPackages: async () => [],
      initializeWorkspaceMiniApp: async () => undefined,
      materializeMiniAppRuntimePackage: async () => undefined,
      readLocalMiniAppPackageRoot: async () => undefined,
      stageWorkspaceMiniAppCandidate: async () => undefined,
    },
    builder: {},
    isLocalEnabled: () => true,
    recordReservations: () => undefined,
    initializeStarted: () => false,
    isDisposed: () => false,
    getDesiredSnapshot: () => host.currentSnapshot,
    setDesiredSnapshot: () => undefined,
    preparePublication: async () => {
      throw new Error("publication must not run in this test");
    },
    queuePublication: () => undefined,
    readAvailableSnapshot: async () =>
      snapshot(available, options.availableClientDigest, source, options.availableAgentAccess),
    readOfficialInstallations: async () => [],
    readSnapshotBuildInputs: async () => ({}),
    recordLocalMutation: () => undefined,
    miniAppPermissions: {
      listDisabledMiniAppPermissions: () => new Set<string>(),
      setMiniAppPermissionEnabled: () => undefined,
      deleteMiniAppPermissions: () => undefined,
    },
  };
  const controller = new PluginMiniAppPublicationController(
    opts as unknown as ConstructorParameters<typeof PluginMiniAppPublicationController>[0],
  );
  controller.attach({ supervisor: {} as never });
  // The participant's running check reads publication state this fixture does
  // not build; the flag's eligibility is what these cases exercise.
  controller.isAcceptedMiniAppRunning = () => options.running === true;
  return controller;
}

describe("applyUpdate", () => {
  it("refuses when the package is no longer available", async () => {
    const controller = controllerWith("old-digest", undefined);

    const failure = await controller.applyUpdate({ pluginId: "fixture.miniapp" }).catch(
      (error: unknown) => error,
    );

    expect((failure as { readonly code?: unknown }).code).toBe("MINIAPP_NOT_AVAILABLE");
  });

  it("refuses when the accepted package is already the available one", async () => {
    const controller = controllerWith("same-digest", "same-digest");

    const failure = await controller.applyUpdate({ pluginId: "fixture.miniapp" }).catch(
      (error: unknown) => error,
    );

    expect((failure as { readonly code?: unknown }).code).toBe("MINIAPP_NO_UPDATE");
  });

  it("marks the row as updatable when a running official root must restart", async () => {
    const rows = await controllerWith("old-digest", "new-digest", {
      acceptedClientDigest: "client-1",
      availableClientDigest: "client-2",
      running: true,
    }).listInstalledMiniApps();

    expect(rows).toEqual([
      {
        pluginId: "fixture.miniapp",
        source: "official",
        displayName: "Fixture",
        enabled: true,
        updateAvailable: true,
      },
    ]);
  });

  it("treats an agent-policy change as a restart", async () => {
    // The running root baked in its grants at start; adding one needs a new root,
    // so the row must offer the update even though the content digest is stable.
    const rows = await controllerWith("same-digest", "same-digest", {
      acceptedAgentAccess: [],
      availableAgentAccess: ["session.run"],
      running: true,
    }).listInstalledMiniApps();

    expect(rows[0]?.updateAvailable).toBe(true);
  });

  it("does not call a reuse-class content change an update", async () => {
    // Only the package digest moved: the running root keeps serving it, so a
    // restart would be busywork and the row must not offer one.
    const rows = await controllerWith("old-digest", "new-digest", {
      running: true,
    }).listInstalledMiniApps();

    expect(rows[0]?.updateAvailable).toBeUndefined();
  });

  it("offers no update for a stopped app, a local package, or one never accepted", async () => {
    const stopped = await controllerWith("old-digest", "new-digest", {
      acceptedClientDigest: "client-1",
      availableClientDigest: "client-2",
      running: false,
    }).listInstalledMiniApps();
    const local = await controllerWith("old-digest", "new-digest", {
      acceptedClientDigest: "client-1",
      availableClientDigest: "client-2",
      source: "local",
      running: true,
    }).listInstalledMiniApps();
    const neverAccepted = await controllerWith(undefined, "new-digest", {
      availableClientDigest: "client-2",
      running: true,
    }).listInstalledMiniApps();

    expect(stopped[0]?.updateAvailable).toBeUndefined();
    expect(local[0]?.updateAvailable).toBeUndefined();
    expect(neverAccepted[0]?.updateAvailable).toBeUndefined();
  });

  it("refuses to apply an update to a local package", async () => {
    const controller = controllerWith("old-digest", "new-digest", {
      acceptedClientDigest: "client-1",
      availableClientDigest: "client-2",
      source: "local",
    });

    const failure = await controller.applyUpdate({ pluginId: "fixture.miniapp" }).catch(
      (error: unknown) => error,
    );

    expect((failure as { readonly code?: unknown }).code).toBe("MINIAPP_NO_UPDATE");
  });

  it("activates the newest package when the candidate differs", async () => {
    const controller = controllerWith("old-digest", "new-digest");
    const activated: string[] = [];
    controller.activate = async (input) => {
      activated.push(input.pluginId);
    };

    await controller.applyUpdate({ pluginId: "fixture.miniapp" });

    expect(activated).toEqual(["fixture.miniapp"]);
  });
});
