// Unit tests for the plugin workflow owner.
//
// The owner is framework-free, so these run the real decision logic the plugin
// manager delegates to: that a superseded listing answer is dropped rather than
// applied over a newer selection, and that a mutation reloads exactly the
// listing it affects.

import { describe, expect, it, vi } from "vitest";

import { MARKETPLACE_VISIBILITY_DESKTOP_VERSION } from "@mavis/shared/marketplace-visibility";
import { MarketplaceCategory } from "@mavis/protocol/local";

import {
  createWebuiPluginWorkflows,
  initialWebuiPluginSelection,
} from "../../src/client/features/plugins/application/plugin-workflows.js";
import type { WebuiPluginIntent } from "../../src/client/features/plugins/contracts/plugin-actions.js";

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("B15 marketplace and manageable-skill continuation", () => {
  it("stops acquiring pages when the selected listing was superseded", async () => {
    let finish!: (value: unknown) => void;
    let skillCalls = 0;
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async ({ action }) => {
      if (action !== "listManageableSkills") return { plugins: [] };
      skillCalls += 1;
      return new Promise((resolve) => { finish = resolve; });
    } } });
    const first = workflows.loadListing({ ...initialWebuiPluginSelection, area: "skills", view: "personal" });
    await workflows.loadListing(initialWebuiPluginSelection);
    finish({ skills: [], hasMore: true, nextCursor: "next" }); await first;
    expect(skillCalls).toBe(1);
    expect(workflows.getSnapshot().listing.selection.area).toBe("plugins");
    expect(workflows.getSnapshot().listing.error).toBeUndefined();
  });
  it.each(["plugins", "skills"] as const)("collects all %s pages", async (area) => {
    const calls: Array<string | undefined> = [];
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async ({ action, input }) => {
      if (action === "listInstalledPlugins") return { plugins: [] };
      const cursor = input?.cursor as string | undefined; calls.push(cursor);
      return { [area]: [{ name: cursor ? "two" : "one" }], hasMore: !cursor, ...(!cursor ? { nextCursor: "next" } : {}) };
    } } });
    await workflows.loadListing({ ...initialWebuiPluginSelection, area, view: area === "skills" ? "personal" : "market" });
    expect(workflows.getSnapshot().listing.rows.map((r) => r.name)).toEqual(["one", "two"]);
    expect(calls).toEqual([undefined, "next"]);
  });
  it.each(["plugins", "skills"] as const)("refuses missing/repeating %s cursors", async (area) => {
    for (const nextCursor of [undefined, "same"]) {
      let calls = 0;
      const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async ({ action }) => {
        if (action === "listInstalledPlugins") return { plugins: [] };
        calls += 1;
        if (calls > 3) throw new Error("unbounded paging");
        return { [area]: [], hasMore: true, nextCursor };
      } } });
      await workflows.loadListing({ ...initialWebuiPluginSelection, area, view: area === "skills" ? "personal" : "market" });
      expect(workflows.getSnapshot().listing.error).toContain("returned an invalid cursor");
      expect(calls).toBe(nextCursor ? 2 : 1);
    }
  });
});

describe("the plugin listing has one owner", () => {
  it("drops a listing answer for a selection the owner has left", async () => {
    let resolveFirst: (value: unknown) => void = () => undefined;
    let call = 0;
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          if (request.action !== "listInstalledPlugins") return Promise.resolve({ plugins: [] });
          call += 1;
          if (call === 1) {
            return new Promise((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve({ plugins: [{ name: "second" }] });
        },
      },
    });

    void workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal", query: "b" });
    resolveFirst({ plugins: [{ name: "first" }] });
    await flush();

    expect(workflows.getSnapshot().listing.rows.map((row) => row.name)).toEqual(["second"]);
  });

  it("shows the first selection skeleton and reuses loaded catalogue selections", async () => {
    let resolveSkills: (value: unknown) => void = () => undefined;
    const skills = createWebuiPluginWorkflows({
      port: { pluginManagement: (request) => request.action === "listSkillHub"
        ? new Promise((resolve) => { resolveSkills = resolve; })
        : Promise.resolve({ plugins: [] }) },
    });
    await skills.loadListing(initialWebuiPluginSelection);
    const pending = skills.loadListing({ ...initialWebuiPluginSelection, area: "skills" });
    expect(skills.getSnapshot().listing.loading).toBe(true);
    resolveSkills({ skills: [] });
    await pending;

    const cachedSelection = skills.loadListing(initialWebuiPluginSelection);
    expect(skills.getSnapshot().listing.loading).toBe(false);
    await cachedSelection;
  });

  it("records a missing capability as one error, not a silent empty", async () => {
    const workflows = createWebuiPluginWorkflows({ port: {} });
    await workflows.loadListing(initialWebuiPluginSelection);
    expect(workflows.getSnapshot().listing.error).toBe(
      "Plugin management is not connected to the runtime",
    );
  });

  it("merges marketplace rows with installed state for the market view", async () => {
    const workflows = createWebuiPluginFold();
    await workflows.loadListing(initialWebuiPluginSelection);
    const rows = workflows.getSnapshot().listing.rows;
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.name === "installed")?.installed).toBe(true);
    expect(workflows.getSnapshot().listing.pluginTotal).toBe(2);
  });

  it("keeps market tag definitions and filters Mini Apps without sending a category enum", async () => {
    const requests: { action: string; input?: Record<string, unknown> }[] = [];
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async (request) => {
      requests.push(request);
      return request.action === "listMarketplacePlugins"
        ? { plugins: [{ name: "board", tags: [{ key: "miniapp", displayName: "Mini App" }] }, { name: "other" }],
            tagDefinitions: [{ key: "miniapp", displayName: "Mini App" }], pluginTotal: 2 }
        : { plugins: [] };
    } } });
    await workflows.loadListing({ ...initialWebuiPluginSelection, category: "tag:miniapp" });
    expect(workflows.getSnapshot().listing.tagDefinitions).toEqual([{ key: "miniapp", displayName: "Mini App" }]);
    expect(workflows.getSnapshot().listing.rows.map((row) => row.name)).toEqual(["board"]);
    expect(requests.find((request) => request.action === "listMarketplacePlugins")?.input?.category).toBeUndefined();
  });

  it("maps marketplace categories to their protocol enum values", async () => {
    const requests: { action: string; input?: Record<string, unknown> }[] = [];
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async (request) => {
      requests.push(request);
      return request.action === "listMarketplacePlugins" ? { plugins: [] } : { plugins: [] };
    } } });
    await workflows.loadListing({ ...initialWebuiPluginSelection, category: "studio" });
    expect(requests.find((request) => request.action === "listMarketplacePlugins")?.input?.category)
      .toBe(MarketplaceCategory.STUDIO);
    requests.length = 0;
    await workflows.loadListing({ ...initialWebuiPluginSelection, category: "tools" });
    expect(requests.find((request) => request.action === "listMarketplacePlugins")?.input?.category)
      .toBe(MarketplaceCategory.TOOLS);
  });

  it("loads later marketplace pages before filtering by tag", async () => {
    const cursors: unknown[] = [];
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async (request) => {
      if (request.action !== "listMarketplacePlugins") return { plugins: [] };
      cursors.push(request.input?.cursor);
      return request.input?.cursor
        ? { plugins: [{ name: "second", tags: [{ key: "miniapp", displayName: "Mini App" }] }], hasMore: false }
        : { plugins: [{ name: "first" }], hasMore: true, nextCursor: "page-2", pluginTotal: 2,
            tagDefinitions: [{ key: "miniapp", displayName: "Mini App" }] };
    } } });
    await workflows.loadListing({ ...initialWebuiPluginSelection, category: "tag:miniapp" });
    expect(cursors).toEqual([undefined, "page-2"]);
    expect(workflows.getSnapshot().listing.rows.map((row) => row.name)).toEqual(["second"]);
  });
});

function createWebuiPluginFold() {
  return createWebuiPluginWorkflows({
    port: {
      pluginManagement: (request) => {
        if (request.action === "listMarketplacePlugins") {
          return Promise.resolve({
            plugins: [{ name: "installed" }, { name: "free" }],
            pluginTotal: 2,
          });
        }
        return Promise.resolve({ plugins: [{ name: "installed", source: 1 }] });
      },
    },
  });
}

describe("a plugin mutation invalidates exactly what it affects", () => {
  it("reloads the listing and bumps the revision after a mutation", async () => {
    let installed = false;
    const reloads: string[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          if (request.action === "listInstalledPlugins") {
            reloads.push("list");
            return Promise.resolve({ plugins: installed ? [{ name: "p" }] : [] });
          }
          installed = true;
          return Promise.resolve({ ok: true });
        },
      },
    });

    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    expect(workflows.getSnapshot().listing.rows).toHaveLength(0);
    const before = workflows.getSnapshot().revision;

    await workflows.installPlugin({ pluginName: "p" });
    expect(workflows.getSnapshot().revision).toBe(before + 1);
    expect(workflows.getSnapshot().listing.rows).toHaveLength(1);
    expect(reloads.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the current rows visible while a post-mutation refresh runs", async () => {
    let resolveRefresh: (value: unknown) => void = () => undefined;
    let listCalls = 0;
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          if (request.action === "listInstalledPlugins") {
            listCalls += 1;
            if (listCalls === 1) return Promise.resolve({ plugins: [{ name: "existing" }] });
            return new Promise((resolve) => { resolveRefresh = resolve; });
          }
          if (request.action === "listMarketplacePlugins") return Promise.resolve({ plugins: [] });
          return Promise.resolve({ ok: true });
        },
      },
    });

    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    const mutation = workflows.installPlugin({ pluginName: "new" });
    await flush();
    expect(workflows.getSnapshot().listing.loading).toBe(false);
    expect(workflows.getSnapshot().listing.rows.map((row) => row.name)).toEqual(["existing"]);
    resolveRefresh({ plugins: [{ name: "existing" }, { name: "new" }] });
    await mutation;
    expect(workflows.getSnapshot().listing.rows.map((row) => row.name)).toEqual(["existing", "new"]);
  });

  it("says what the cloud refused when it refuses the declared client version", async () => {
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: () =>
          Promise.reject(
            Object.assign(new Error("Plugin System Cloud rejected the declared client version"), {
              code: "CLIENT_VERSION_REJECTED",
            }),
          ),
      },
    });

    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "market" });
    await expect(workflows.installPlugin({ pluginName: "p" })).rejects.toThrow();

    // The refusal is said in words, and it names the version the cloud
    // answered for: that is the one a person can act on.
    for (const error of [
      workflows.getSnapshot().listing.error,
      workflows.getSnapshot().mutationError,
    ]) {
      expect(error).toContain("市场拒绝了当前声明的客户端版本");
      expect(error).toContain(MARKETPLACE_VISIBILITY_DESKTOP_VERSION);
    }
  });

  it("sends the named action for a named command", async () => {
    const actions: string[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          actions.push(request.action);
          return Promise.resolve({});
        },
      },
    });

    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    await workflows.setSkillEnabled({ skillName: "s", enabled: false });
    expect(actions).toContain("setSkillEnabled");
  });

  it("forwards every supported UI intent to its named command with the declared fields", async () => {
    const requests: { action: string; input?: Record<string, unknown> }[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          requests.push(request);
          return Promise.resolve({});
        },
      },
    });
    const intents: readonly WebuiPluginIntent[] = [
      { kind: "installPlugin", pluginName: "p", source: 1 },
      { kind: "uninstallPlugin", pluginName: "p", source: 2 },
      { kind: "enablePlugin", pluginName: "p", source: 3 },
      { kind: "disablePlugin", pluginName: "p", source: 4 },
      {
        kind: "importGithubPlugin",
        source: { repositoryUrl: "https://github.com/o/r", commitSha: "abc" },
      },
      {
        kind: "installSkill",
        url: "https://example.invalid/skill",
        displayName: "Skill",
        publisherSourceType: 7,
        isFromGit: true,
        creatorInfo: { name: "Publisher" },
      },
      { kind: "createSkill", name: "s", description: "d", content: "c" },
      { kind: "setSkillEnabled", skillName: "s", enabled: false, locationUri: "file:///s" },
      { kind: "deleteSkill", skillName: "s", locationUri: "file:///s" },
      { kind: "createMcpServer", name: "m", config: { command: "run" }, enabled: false },
      { kind: "updateMcpServer", name: "m", config: { command: "run2" } },
      { kind: "deleteMcpServer", name: "m" },
      { kind: "setMcpServerEnabled", name: "m", enabled: true },
      { kind: "testMcpServer", name: "m" },
      { kind: "createAgent", name: "a", displayName: "Agent", initialDefinition: { name: "a", description: "d", systemPrompt: "p" } },
      { kind: "updateAgent", name: "a", systemPrompt: "updated" },
      { kind: "deleteAgent", name: "a" },
    ];

    for (const intent of intents) await workflows.runIntent(intent);

    expect(
      requests
        .filter((request) => !request.action.startsWith("list"))
        .map(({ action, input }) => ({ action, input })),
    ).toEqual([
      { action: "installPlugin", input: { pluginName: "p", source: 1 } },
      { action: "uninstallPlugin", input: { pluginName: "p", source: 2 } },
      { action: "enablePlugin", input: { pluginName: "p", source: 3 } },
      { action: "disablePlugin", input: { pluginName: "p", source: 4 } },
      { action: "importGithubPlugin", input: { source: { repositoryUrl: "https://github.com/o/r", commitSha: "abc" } } },
      { action: "installSkill", input: { url: "https://example.invalid/skill", displayName: "Skill", publisherSourceType: 7, isFromGit: true, creatorInfo: { name: "Publisher" } } },
      { action: "createSkill", input: { name: "s", description: "d", content: "c" } },
      { action: "setSkillEnabled", input: { skillName: "s", enabled: false, locationUri: "file:///s" } },
      { action: "deleteSkill", input: { skillName: "s", locationUri: "file:///s" } },
      { action: "createMcpServer", input: { name: "m", config: { command: "run" }, enabled: false } },
      { action: "updateMcpServer", input: { name: "m", config: { command: "run2" } } },
      { action: "deleteMcpServer", input: { name: "m" } },
      { action: "setMcpServerEnabled", input: { name: "m", enabled: true } },
      { action: "testMcpServer", input: { name: "m" } },
      { action: "createAgent", input: { name: "a", displayName: "Agent", initialDefinition: { name: "a", description: "d", systemPrompt: "p" } } },
      { action: "updateAgent", input: { name: "a", systemPrompt: "updated" } },
      { action: "deleteAgent", input: { name: "a" } },
    ]);
  });

  it("surfaces a mutation failure to the caller without a phantom reload", async () => {
    const reload = vi.fn(() => Promise.resolve({}));
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) =>
          request.action === "deleteAgent"
            ? Promise.reject(new Error("in use"))
            : reload(),
      },
    });

    await workflows.loadListing(initialWebuiPluginSelection);
    await expect(workflows.runIntent({ kind: "deleteAgent", name: "a" })).rejects.toThrow("in use");
    // One owner records the failure, so no call site keeps its own copy.
    expect(workflows.getSnapshot().mutationError).toBe("in use");
    expect(workflows.getSnapshot().mutating).toBe(false);
  });

  it("clears the recorded failure when the next mutation starts", async () => {
    let fail = true;
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          if (request.action === "deleteAgent") {
            return fail ? Promise.reject(new Error("in use")) : Promise.resolve({});
          }
          return Promise.resolve({ plugins: [] });
        },
      },
    });

    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    await expect(workflows.deleteAgent({ name: "a" })).rejects.toThrow("in use");
    expect(workflows.getSnapshot().mutationError).toBe("in use");
    fail = false;
    await workflows.deleteAgent({ name: "a" });
    expect(workflows.getSnapshot().mutationError).toBeUndefined();
  });
});

describe("B17 the plugin detail read", () => {
  it("serves one request per entry and shares a read already in flight", async () => {
    let detailCalls = 0;
    let finish!: (value: unknown) => void;
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: ({ action }) => {
          if (action !== "getMarketplacePlugin") return Promise.resolve({ plugins: [] });
          detailCalls += 1;
          return new Promise((resolve) => {
            finish = resolve;
          });
        },
      },
    });

    const first = workflows.getMarketplacePlugin({ pluginName: "github" });
    const second = workflows.getMarketplacePlugin({ pluginName: "github" });
    expect(detailCalls).toBe(1);
    finish({ plugin: { summary: { name: "github" } } });
    await expect(first).resolves.toMatchObject({ plugin: { summary: { name: "github" } } });
    await second;

    // A different source is a different entry, even with the same name.
    void workflows.getMarketplacePlugin({ pluginName: "github", source: 2 });
    expect(detailCalls).toBe(2);
  });

  it("does not cache a failed read, so a retry re-asks the source", async () => {
    let fail = true;
    let detailCalls = 0;
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: ({ action }) => {
          if (action !== "getMarketplacePlugin") return Promise.resolve({ plugins: [] });
          detailCalls += 1;
          return fail ? Promise.reject(new Error("offline")) : Promise.resolve({ plugin: {} });
        },
      },
    });

    await expect(workflows.getMarketplacePlugin({ pluginName: "github" })).rejects.toThrow("offline");
    fail = false;
    await expect(workflows.getMarketplacePlugin({ pluginName: "github" })).resolves.toEqual({
      plugin: {},
    });
    expect(detailCalls).toBe(2);
  });

  it("drops the cached detail once a mutation changed what it said", async () => {
    // The defect this pins: the detail answered "not installed" before the
    // install, and a permanent cache kept saying so — the label never changed and
    // the install button could install the same plugin again.
    let installed = false;
    let detailCalls = 0;
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: ({ action }) => {
          if (action === "installPlugin") {
            installed = true;
            return Promise.resolve({ installExists: true, enabled: true });
          }
          if (action === "getMarketplacePlugin") {
            detailCalls += 1;
            return Promise.resolve({
              plugin: { summary: { name: "github", install_exists: installed } },
            });
          }
          return Promise.resolve({ plugins: [] });
        },
      },
    });

    await workflows.loadListing(initialWebuiPluginSelection);
    const before = await workflows.getMarketplacePlugin({ pluginName: "github" });
    expect((before as { plugin: { summary: { install_exists: boolean } } }).plugin.summary.install_exists).toBe(false);
    await workflows.installPlugin({ pluginName: "github" });
    const after = await workflows.getMarketplacePlugin({ pluginName: "github" });
    expect((after as { plugin: { summary: { install_exists: boolean } } }).plugin.summary.install_exists).toBe(true);
    expect(detailCalls).toBe(2);
  });

  it("reads a skill package body only when asked", async () => {
    let reads = 0;
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: () => Promise.resolve({ plugins: [] }),
        readSkillPackageContent: ({ sourceUrl }) => {
          reads += 1;
          if (sourceUrl.endsWith("bad.zip")) return Promise.reject(new Error("SKILL_MD_MISSING"));
          return Promise.resolve({ content: "# body" });
        },
      },
    });

    await expect(workflows.readSkillPackageContent("https://example.invalid/good.zip")).resolves.toBe(
      "# body",
    );
    await expect(workflows.readSkillPackageContent("https://example.invalid/bad.zip")).rejects.toThrow(
      "SKILL_MD_MISSING",
    );
    expect(reads).toBe(2);
  });
});
