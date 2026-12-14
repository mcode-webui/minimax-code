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

function candidate(digest: string) {
  return {
    pluginId: "fixture.miniapp",
    packageRoot: "/packages/fixture",
    packageDigest: digest,
    clientDigest: "client-digest",
    surfacePath: "/surface",
    lifecycle: "on-demand" as const,
    nodeDigest: "node-digest",
    nodeEntry: "node/index.mjs",
    mcpEndpoints: [],
    hostConnectorPolicy: { kind: "deny-all" as const },
    agentPolicy: { kind: "deny-all" as const },
  };
}

function snapshot(digest?: string) {
  return {
    officialPackages: digest
      ? [
          {
            plugin: {
              name: "fixture.miniapp",
              source: "OFFICIAL",
              rootPath: "/packages/fixture",
              displayName: "Fixture",
              miniapp: {
                contentDigest: digest,
                clientDigest: "client-digest",
                nodeDigest: "node-digest",
                surface: { path: "/surface" },
                runtime: { entry: "node/index.mjs", lifecycle: "on-demand" },
                mcpEndpoints: [],
              },
            },
          },
        ]
      : [],
    localPlugins: [],
  };
}

function controllerWith(accepted: string | undefined, available: string | undefined) {
  const host = {
    currentSnapshot: snapshot(accepted),
    initialize: async () => undefined,
    assertUsable: () => undefined,
    runExclusive: async <T>(operation: () => Promise<T>) => operation(),
  };
  const options = {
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
    readAvailableSnapshot: async () => snapshot(available),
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
    options as unknown as ConstructorParameters<typeof PluginMiniAppPublicationController>[0],
  );
  controller.attach({ supervisor: {} as never });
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

  it("marks the row as updatable only when the accepted candidate moved", async () => {
    const stale = await controllerWith("old-digest", "new-digest").listInstalledMiniApps();
    const current = await controllerWith("same-digest", "same-digest").listInstalledMiniApps();

    expect(stale).toEqual([
      {
        pluginId: "fixture.miniapp",
        source: "official",
        displayName: "Fixture",
        enabled: true,
        updateAvailable: true,
      },
    ]);
    expect(current[0]?.updateAvailable).toBeUndefined();
  });

  it("never calls a package this client never accepted an update", async () => {
    const rows = await controllerWith(undefined, "new-digest").listInstalledMiniApps();

    expect(rows).toHaveLength(1);
    expect(rows[0]?.updateAvailable).toBeUndefined();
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
