import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { PluginSnapshotBuildInputs, PluginSnapshotBuildOptions } from "../../../src/service/plugin-system/contracts.js";
import { PluginSystemError } from "../../../src/service/plugin-system/errors.js";
import { LocalPluginLifecycle, type LocalPluginLifecycleHost } from "../../../src/service/plugin-system/plugin/local/local-plugin-lifecycle.js";
import { PluginLinkRegistry } from "../../../src/service/plugin-system/plugin/local/plugin-links.js";
import { readImportedPluginPackage } from "../../../src/service/plugin-system/plugin/package/package-readers.js";
import type { PluginSnapshot } from "../../../src/service/plugin-system/plugin/runtime/snapshot-builder.js";
import { PluginPackageStorage } from "../../../src/service/plugin-system/plugin/runtime/package-storage.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "plugin-local-lifecycle-"));
  roots.push(root);
  return root;
}

async function writePlugin(root: string, name: string): Promise<void> {
  await mkdir(path.join(root, ".minimax-plugin"), { recursive: true });
  await mkdir(path.join(root, "skills", "notes"), { recursive: true });
  await writeFile(
    path.join(root, ".minimax-plugin", "plugin.json"),
    JSON.stringify({
      schemaVersion: 1,
      name,
      version: "1.0.0",
      description: "Synthetic local package",
      author: "Test",
      icon: "icon.png",
      category: "Other",
      exampleQueries: [],
      apps: [],
      mcpServers: [],
      skills: ["skills/notes/SKILL.md"],
    }),
  );
  await writeFile(path.join(root, "icon.png"), "icon");
  await writeFile(
    path.join(root, "skills", "notes", "SKILL.md"),
    "---\nname: notes\ndescription: Synthetic notes\n---\n\nSynthetic content\n",
  );
}

function makeHost(dataDir: string) {
  const enabled = new Map<string, boolean>();
  const storage = new PluginPackageStorage({
    dataDir,
    officialCacheRoot: path.join(dataDir, "official-cache"),
    repository: {} as never,
    metrics: { localScan: () => undefined },
  });
  let state: PluginSnapshot = { localPlugins: [] } as unknown as PluginSnapshot;
  const removed: string[] = [];
  const deactivated: string[] = [];
  let linkChanges = 0;

  const projectEntry = (entry: PluginSnapshotBuildInputs["localPackages"][number], isEnabled: boolean) => {
    const id = entry.id ?? { name: entry.plugin.name, marketplace: "local" };
    return {
      id,
      ownership: entry.ownership ?? "owned",
      name: entry.plugin.name,
      ...(entry.plugin.displayName ? { displayName: entry.plugin.displayName } : {}),
      ...(entry.plugin.version ? { version: entry.plugin.version } : {}),
      ...(entry.plugin.description ? { description: entry.plugin.description } : {}),
      ...(entry.plugin.author ? { author: entry.plugin.author } : {}),
      rootPath: entry.plugin.rootPath,
      contentDigest: entry.contentDigest,
      source: entry.plugin.source,
      enabled: isEnabled,
      ...(entry.unavailableReason ? { unavailableReason: entry.unavailableReason } : {}),
      plugin: entry.plugin,
    };
  };

  const projection = (
    inputs: PluginSnapshotBuildInputs,
    options: PluginSnapshotBuildOptions = {},
  ): PluginSnapshot => ({
    localPlugins: inputs.localPackages
      .filter((entry) => !options.excludedLocalRoots?.has(entry.plugin.rootPath))
      .map((entry) =>
        projectEntry(
          entry,
          options.localEnabledOverrides?.get(entry.plugin.rootPath) ??
            enabled.get(entry.plugin.rootPath) ??
            true,
        ),
      ),
  }) as unknown as PluginSnapshot;

  const host: LocalPluginLifecycleHost = {
    dataDir,
    repository: {
      isLocalPluginEnabled: (rootPath) => enabled.get(rootPath) ?? true,
      setLocalPluginEnabled: (rootPath, value) => {
        enabled.set(rootPath, value);
      },
    },
    packageStorage: storage,
    admit: async () => undefined,
    runExclusive: (operation) => operation(),
    readInputs: async () => ({
      officialPackages: [],
      localPackages: await storage.scanLocalPackages(),
      reservations: { skillNames: [], mcpServerNames: [], toolNames: [] },
    }),
    project: (inputs) => projection(inputs),
    buildPublication: (inputs, options) => projection(inputs, options),
    publish: async (next, options) => {
      try {
        await options.commit?.();
        await options.finalize?.();
        state = next;
        options.completion?.resolve();
      } catch (error) {
        await options.rollback?.();
        options.completion?.reject(error);
        throw error;
      }
    },
    readProjection: async () => state,
    recordMutation: () => undefined,
    linksChanged: () => {
      linkChanges += 1;
    },
    pluginRemoved: (id) => {
      removed.push(id.name);
    },
    pluginDeactivated: (name) => {
      deactivated.push(name);
    },
  };
  return { host, storage, state: () => state, removed, deactivated, linkChanges: () => linkChanges };
}

describe("local plugin lifecycle", () => {
  it("links an external package in place, toggles it, and unregisters without touching the folder", async () => {
    const root = await tempRoot();
    const dataDir = path.join(root, "data");
    const external = path.join(root, "external-linked");
    await writePlugin(external, "linked-plugin");
    const fixture = makeHost(dataDir);
    const lifecycle = new LocalPluginLifecycle(fixture.host);

    const installed = await lifecycle.link({
      id: { name: "linked-plugin", marketplace: "local" },
      rootPath: external,
    });
    expect(installed).toMatchObject({
      id: { name: "linked-plugin", marketplace: "local" },
      ownership: "linked",
      rootPath: external,
      enabled: true,
    });
    expect(fixture.linkChanges()).toBe(1);
    expect((await lifecycle.listInstalled()).map((plugin) => [plugin.id.name, plugin.ownership, plugin.enabled])).toEqual([
      ["linked-plugin", "linked", true],
    ]);
    const links = await new PluginLinkRegistry(dataDir).read();
    expect(links).toEqual([{ id: { name: "linked-plugin", marketplace: "local" }, rootPath: external }]);

    await lifecycle.setEnabled({ name: "linked-plugin", marketplace: "local" }, false);
    expect((await lifecycle.listInstalled())[0]?.enabled).toBe(false);
    expect(fixture.deactivated).toEqual(["linked-plugin"]);

    await lifecycle.setEnabled({ name: "linked-plugin", marketplace: "local" }, true);
    const removed = await lifecycle.uninstall({ name: "linked-plugin", marketplace: "local" });
    expect(removed).toBe(true);
    expect(await lifecycle.listInstalled()).toEqual([]);
    expect(await new PluginLinkRegistry(dataDir).read()).toEqual([]);
    await access(external);
    await expect(access(path.join(dataDir, "plugins", "linked-plugin"))).rejects.toThrow();
    expect(fixture.removed).toEqual(["linked-plugin"]);
  });

  it("installs an owned package from its staging root and removes it on uninstall", async () => {
    const root = await tempRoot();
    const dataDir = path.join(root, "data");
    const staging = path.join(dataDir, "v2", "plugin-import", "owned-stage");
    await writePlugin(staging, "owned-plugin");
    const plugin = await readImportedPluginPackage(staging, { dataDir, createPluginData: false });
    const fixture = makeHost(dataDir);
    const lifecycle = new LocalPluginLifecycle(fixture.host);
    let discarded = 0;

    const accepted = await lifecycle.acceptPreparedPackage(
      { stagingRoot: staging, plugin, discard: async () => { discarded += 1; } },
      { id: { name: "owned-plugin", marketplace: "local" } },
    );
    expect(discarded).toBe(1);
    expect(accepted.installed).toMatchObject({
      id: { name: "owned-plugin", marketplace: "local" },
      ownership: "owned",
      enabled: true,
      contentDigest: accepted.installed.contentDigest,
    });
    const installedRoot = path.join(dataDir, "plugins", "owned-plugin");
    expect(accepted.installed.rootPath).toBe(installedRoot);
    await access(path.join(installedRoot, ".minimax-plugin", "plugin.json"));
    expect(await lifecycle.listInstalled()).toContainEqual(
      expect.objectContaining({ ownership: "owned", rootPath: installedRoot, enabled: true }),
    );

    await lifecycle.setEnabled("owned-plugin", false);
    expect((await lifecycle.listInstalled()).find((item) => item.manifestName === "owned-plugin")?.enabled).toBe(false);

    expect(await lifecycle.uninstall({ name: "owned-plugin", marketplace: "local" })).toBe(true);
    await expect(access(installedRoot)).rejects.toThrow();
    expect(fixture.removed).toEqual(["owned-plugin"]);
  });

  it("refuses duplicate links and folders inside the owned plugins directory", async () => {
    const root = await tempRoot();
    const dataDir = path.join(root, "data");
    const external = path.join(root, "external-linked");
    await writePlugin(external, "linked-plugin");
    const fixture = makeHost(dataDir);
    const lifecycle = new LocalPluginLifecycle(fixture.host);
    await lifecycle.link({ id: { name: "linked-plugin", marketplace: "local" }, rootPath: external });
    await expect(
      lifecycle.link({ id: { name: "linked-plugin", marketplace: "local" }, rootPath: external }),
    ).rejects.toMatchObject({ code: "PLUGIN_ALREADY_EXISTS" });

    const ownedInside = path.join(dataDir, "plugins", "inside-plugin");
    await writePlugin(ownedInside, "inside-plugin");
    await expect(
      lifecycle.link({ id: { name: "inside-plugin", marketplace: "local" }, rootPath: ownedInside }),
    ).rejects.toMatchObject({ code: "PLUGIN_LINK_INVALID" });
    await expect(
      lifecycle.link({ id: { name: "relative", marketplace: "local" }, rootPath: "relative/path" }),
    ).rejects.toBeInstanceOf(PluginSystemError);
    // Registry reads ignore malformed rows instead of failing the scan.
    const registry = new PluginLinkRegistry(dataDir);
    await registry.write([{ id: { name: "linked-plugin", marketplace: "local" }, rootPath: external }]);
    const text = await readFile(registry.filePath, "utf8");
    await writeFile(registry.filePath, `[{"id":{"name":"bad","marketplace":"local"},"rootPath":"relative"}, ${text.slice(1)}`);
    expect(await registry.read()).toEqual([
      { id: { name: "linked-plugin", marketplace: "local" }, rootPath: external },
    ]);
  });
});
