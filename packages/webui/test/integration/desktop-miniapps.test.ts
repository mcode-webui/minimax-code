// P6-1: the fixed 14-item Desktop Mini App matrix.
//
// The repository cannot ship the 14 cached Desktop packages (they are external
// packages with their own payloads), so this fixture fixes the packaged
// manifests and their classification. The test materialises each fixed
// manifest in a temporary package and runs the product's own manifest reader
// and permission expansion over it. Passing here proves the 14 packaged
// declarations parse and classify as recorded; it is NOT real-entry acceptance
// and does not claim any of the packages opened in a browser or connected to a
// real account, model, connector or external tool.

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";
import type { MiniAppSurfaceWindow } from "@mavis/shared/miniapp-surface";

import { readOptionalMiniAppContribution } from "../../../local-runtime-v2/src/service/plugin-system/plugin/package/miniapp/reader.js";
import { declaredMiniAppPermissions } from "../../../local-runtime-v2/src/service/plugin-system/plugin/runtime/miniapp/permissions.js";

interface FixtureEntry {
  readonly pluginId: string;
  readonly source: "official" | "local";
  readonly displayName?: string;
  readonly version: string;
  readonly packageJsonVersion?: string;
  readonly manifestSha256: string;
  readonly verdict: "adaptable" | "platform-limited";
  readonly dependencies: readonly string[];
  readonly entryVerification: string;
  readonly surfacePath: string;
  readonly window: MiniAppSurfaceWindow;
  readonly agentAccess: readonly string[];
  readonly hostConnectors: readonly string[];
  readonly mcpEndpoints: readonly string[];
  readonly declaredPermissions: readonly string[];
  readonly manifest: Record<string, unknown>;
  readonly platformLimit?: {
    readonly fields: readonly string[];
    readonly webuiPresentation: string;
    readonly preservedDesktopSemantics: boolean;
  };
  readonly versionConflict?: Record<string, string>;
}

interface Fixture {
  readonly schemaVersion: number;
  readonly counts: {
    readonly total: number;
    readonly official: number;
    readonly local: number;
    readonly adaptable: number;
    readonly platformLimited: number;
  };
  readonly entries: readonly FixtureEntry[];
  readonly excluded: readonly { readonly pluginId: string; readonly reason: string }[];
  readonly verificationBoundary: Record<string, unknown>;
}

const FIXTURE_PATH = fileURLToPath(
  new URL("../fixtures/desktop-miniapps.json", import.meta.url),
);

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function readFixture(): Promise<Fixture> {
  return JSON.parse(await readFile(FIXTURE_PATH, "utf8")) as Fixture;
}

/** Materialises one recorded manifest as the smallest package the reader accepts. */
async function readRecordedManifest(entry: FixtureEntry) {
  const root = await mkdtemp(join(tmpdir(), `miniapp-fixture-${entry.pluginId}-`));
  roots.push(root);
  const files: Record<string, string> = {
    "package.json": JSON.stringify({
      name: entry.pluginId,
      version: entry.packageJsonVersion ?? entry.version,
      mcode: { schemaVersion: 2, miniApp: "./miniapp/miniapp.json" },
    }),
    ".minimax-plugin/plugin.json": JSON.stringify({
      schemaVersion: 1,
      name: entry.pluginId,
      displayName: entry.displayName ?? entry.pluginId,
      version: entry.version,
      description: "fixture package",
      author: "fixture",
      category: "Other",
      icon: "icon.png",
      exampleQueries: [],
      apps: [],
      mcpServers: [],
      skills: [],
    }),
    "miniapp/miniapp.json": JSON.stringify(entry.manifest),
    "miniapp/client/index.html": "<!doctype html>\n",
    "miniapp/node/server.mjs": "export {};\n",
  };
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return readOptionalMiniAppContribution(root, entry.mcpEndpoints);
}

describe("P6-1: the 14 Desktop Mini App fixture", () => {
  it("fixes exactly 14 entries: 12 official cached packages and 2 local packages", async () => {
    const fixture = await readFixture();
    const ids = fixture.entries.map((entry) => entry.pluginId);

    expect(fixture.schemaVersion).toBe(1);
    expect(fixture.entries).toHaveLength(14);
    expect(new Set(ids).size).toBe(14);
    expect(new Set(fixture.entries.map((entry) => `${entry.source}:${entry.pluginId}`)).size).toBe(fixture.entries.length);
    expect(fixture.counts).toEqual({
      total: 14,
      official: 12,
      local: 2,
      adaptable: 13,
      platformLimited: 1,
    });
    expect(fixture.entries.filter((entry) => entry.source === "official")).toHaveLength(12);
    expect(fixture.entries.filter((entry) => entry.source === "local").map((entry) => entry.pluginId)).toEqual([
      "example-hello",
      "calculator",
    ]);
    expect(fixture.entries.filter((entry) => entry.verdict === "adaptable")).toHaveLength(13);
    expect(fixture.entries.filter((entry) => entry.verdict === "platform-limited").map((entry) => entry.pluginId)).toEqual([
      "minimax-pet",
    ]);

    // minimax-stocks has only a data directory and no package manifest: it is
    // explicitly excluded, not silently missing from the 14.
    expect(ids).not.toContain("minimax-stocks");
    expect(fixture.excluded).toContainEqual(
      expect.objectContaining({ pluginId: "minimax-stocks" }),
    );
    expect(fixture.excluded.find((item) => item.pluginId === "minimax-stocks")?.reason).toMatch(
      /no package manifest/iu,
    );
  });

  it("compares the plan's two separately named local plugins with the Mini App fixture", async () => {
    // Plan §13.33 names filmcraft and github-explore. This compares identity only;
    // their original plugin manifests are not in this repository and remain unverified.
    const fixture = await readFixture();
    const miniAppIds = new Set(fixture.entries.map((entry) => entry.pluginId));
    expect(["filmcraft", "github-explore"].filter((id) => miniAppIds.has(id))).toEqual([]);
  });

  it("parses every recorded manifest with the runtime reader and matches its capability row", async () => {
    const fixture = await readFixture();
    const expectedAgentAccess = (legacy: readonly string[]) =>
      legacy.map((value) =>
        value === "session.run" ? "agent.run" : value === "session.read" ? "session.read" : value,
      );

    for (const entry of fixture.entries) {
      const contribution = await readRecordedManifest(entry);
      expect(contribution, entry.pluginId).toBeDefined();
      if (!contribution) continue;

      const surface = entry.manifest.surface as {
        readonly path?: string;
        readonly window?: MiniAppSurfaceWindow;
      };
      expect(contribution.surface.path, entry.pluginId).toBe(entry.surfacePath);
      expect(contribution.surface.window ?? {}, entry.pluginId).toEqual(entry.window);
      expect(contribution.surface.path).toBe(surface.path);
      expect(contribution.agentAccess ?? [], entry.pluginId).toEqual(
        expectedAgentAccess(entry.agentAccess),
      );
      expect(contribution.hostConnectorAccess?.providers ?? [], entry.pluginId).toEqual(
        entry.hostConnectors,
      );
      expect(
        contribution.mcpEndpoints.map((endpoint) => endpoint.server),
        entry.pluginId,
      ).toEqual(entry.mcpEndpoints);
      expect(declaredMiniAppPermissions(contribution), entry.pluginId).toEqual(
        entry.declaredPermissions,
      );
      expect(entry.entryVerification, entry.pluginId).toBe("not-verified");
    }
  });

  it("records the pet platform limitation without claiming desktop-window semantics", async () => {
    const fixture = await readFixture();
    const pet = fixture.entries.find((entry) => entry.pluginId === "minimax-pet");
    expect(pet).toBeDefined();
    if (!pet) return;

    expect(pet.verdict).toBe("platform-limited");
    expect(pet.platformLimit).toEqual({
      fields: [
        "surface.window.frame=false",
        "transparent",
        "alwaysOnTop",
        "skipTaskbar",
        "clickThrough",
      ],
      webuiPresentation: "ordinary browser tab or in-page floating overlay",
      preservedDesktopSemantics: false,
    });
    expect(pet.window).toMatchObject({
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      clickThrough: true,
    });
    expect(pet.declaredPermissions).toEqual(["session:read"]);
    expect(pet.dependencies.join(" ")).toContain("not preserved");
  });

  it("resolves the self-drive version conflict from the plugin manifest and keeps the mismatch visible", async () => {
    const fixture = await readFixture();
    const entry = fixture.entries.find((item) => item.pluginId === "self-drive-route-planner");
    expect(entry).toBeDefined();
    if (!entry) return;

    // The Mini App manifest has no version field; the plugin manifest (and
    // runtime install state) is 0.8.4, while the cached package.json is 0.8.2.
    expect(entry.manifest).not.toHaveProperty("version");
    expect(entry.version).toBe("0.8.4");
    expect(entry.packageJsonVersion).toBe("0.8.2");
    expect(entry.versionConflict).toMatchObject({
      pluginManifestVersion: "0.8.4",
      packageJsonVersion: "0.8.2",
      runtimeInstallStateVersion: "0.8.4",
      originalInventoryVersion: "0.8.4",
    });
  });

  it("states the acceptance boundary: fixture checks are not real-entry or external-service acceptance", async () => {
    const fixture = await readFixture();
    expect(fixture.verificationBoundary).toMatchObject({
      fixtureOnly: expect.stringContaining("Manifest"),
      realEntryNotVerified: expect.stringContaining("not covered by this fixture"),
    });
    expect(fixture.verificationBoundary.externalDependencies).toEqual(
      expect.arrayContaining([
        expect.stringContaining("real connector accounts"),
        expect.stringContaining("Amap"),
        expect.stringContaining("WeChat DevTools"),
        expect.stringContaining("real model turns"),
        expect.stringContaining("OS native opening"),
      ]),
    );
    for (const entry of fixture.entries) {
      expect(entry.entryVerification).toBe("not-verified");
      expect(entry.dependencies.length).toBeGreaterThanOrEqual(0);
    }
  });
});
