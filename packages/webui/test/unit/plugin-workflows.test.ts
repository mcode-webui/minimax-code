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
import { readWebuiAgentPinEntry } from "../../src/client/features/plugins/contracts/plugin-rows.js";

describe("agent pin entry projection", () => {
  it("reads the agent identity and display fields from a catalogue row", () => {
    expect(
      readWebuiAgentPinEntry({
        name: "worker",
        displayName: "Worker",
        agentRole: "worker",
        rootSessionId: "root-1",
        defaultWorkspaceDir: "/w/one",
        avatar: "data:image/png;base64,AAAA",
      }),
    ).toEqual({
      id: "worker",
      name: "worker",
      displayName: "Worker",
      agentRole: "worker",
      rootSessionId: "root-1",
      defaultWorkspaceDir: "/w/one",
      avatar: "data:image/png;base64,AAAA",
    });
    expect(readWebuiAgentPinEntry({ displayName: "Only Display" })).toBeUndefined();
  });
});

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

describe("installed plugin pagination", () => {
  it("collects more than twenty pages without silently dropping the tail", async () => {
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async ({ action, input }) => {
      if (action !== "listInstalledPlugins") return { plugins: [] };
      const page = input?.cursor ? Number(input.cursor) : 0;
      return { plugins: [{ name: `plugin-${page}` }], hasMore: page < 24,
        ...(page < 24 ? { nextCursor: String(page + 1) } : {}) };
    } } });
    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    expect(workflows.getSnapshot().listing.rows).toHaveLength(25);
    expect(workflows.getSnapshot().listing.rows.at(-1)?.name).toBe("plugin-24");
  });
  it("collects every installed page in the personal list", async () => {
    const cursors: unknown[] = [];
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async ({ action, input }) => {
      if (action !== "listInstalledPlugins") return { plugins: [] };
      cursors.push(input?.cursor);
      return input?.cursor ? { plugins: [{ name: "second" }], hasMore: false } : { plugins: [{ name: "first" }], hasMore: true, nextCursor: "next" };
    } } });
    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    expect(workflows.getSnapshot().listing.rows.map((row) => row.name)).toEqual(["first", "second"]);
    expect(cursors).toEqual([undefined, "next"]);
  });
  it.each(["missing", "repeat", "failure"])("surfaces %s continuation errors", async (kind) => {
    let calls = 0;
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async ({ action }) => {
      if (action !== "listInstalledPlugins") return { plugins: [] };
      calls++;
      if (kind === "failure" && calls === 2) throw new Error("second page failed");
      return { plugins: [{ name: "first" }], hasMore: true, ...(kind === "missing" ? {} : { nextCursor: "same" }) };
    } } });
    await workflows.loadListing({ ...initialWebuiPluginSelection, view: "personal" });
    expect(workflows.getSnapshot().listing.error).toContain(kind === "failure" ? "second page failed" : "invalid cursor");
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

  it("distinguishes an empty marketplace from a failed marketplace read", async () => {
    let fail = false;
    const workflows = createWebuiPluginWorkflows({ port: { pluginManagement: async ({ action }) => {
      if (action === "listMarketplacePlugins" && fail) throw new Error("synthetic market unavailable");
      return { plugins: [] };
    } } });
    await workflows.loadListing(initialWebuiPluginSelection);
    expect(workflows.getSnapshot().listing.rows).toEqual([]);
    expect(workflows.getSnapshot().listing.error).toBeUndefined();
    fail = true;
    await workflows.loadListing({ ...initialWebuiPluginSelection, query: "missing" });
    expect(workflows.getSnapshot().listing.error).toContain("synthetic market unavailable");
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

describe("marketplace sources are the plugin port's commands", () => {
  it("sends every source command through the same typed port and reloads after a write", async () => {
    const calls: { action: string; input?: unknown }[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          calls.push({ action: request.action, input: request.input });
          if (request.action === "listPluginMarketplaces") {
            return Promise.resolve({ marketplaces: [{ name: "team-tools" }] });
          }
          if (request.action === "refreshPlugins") return Promise.resolve(undefined);
          return Promise.resolve({ plugins: [] });
        },
      },
    });

    const listed = await workflows.listPluginMarketplaces();
    await workflows.addPluginMarketplace({ source: "https://example.com/tools.git", ref: "main" });
    await workflows.refreshPluginMarketplaces({ marketplaceName: "team-tools" });
    await workflows.setPluginMarketplaceAutoUpdate({
      marketplaceName: "team-tools",
      autoUpdate: true,
    });
    await workflows.removePluginMarketplace({ marketplaceName: "team-tools" });
    await workflows.refreshPlugins();

    expect(listed).toEqual({ marketplaces: [{ name: "team-tools" }] });
    const sent = calls
      .filter((entry) => !["listMarketplacePlugins", "listInstalledPlugins"].includes(entry.action))
      .map((entry) => entry.action);
    expect(sent).toEqual([
      "listPluginMarketplaces",
      "addPluginMarketplace",
      "refreshPluginMarketplaces",
      "setPluginMarketplaceAutoUpdate",
      "removePluginMarketplace",
      "refreshPlugins",
    ]);
    expect(calls.find((entry) => entry.action === "addPluginMarketplace")?.input).toEqual({
      source: "https://example.com/tools.git",
      ref: "main",
    });
    expect(workflows.getSnapshot().revision).toBe(5);
  });
});

describe("MCP authorization is a plugin manager command", () => {
  it("merges the auth state into the MCP listing and sends the authorization commands", async () => {
    const calls: string[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: (request) => {
          calls.push(request.action);
          if (request.action === "listMcpServers") {
            return Promise.resolve({ servers: [{ name: "remote", enabled: true }] });
          }
          if (request.action === "listMcpAuthStates") {
            return Promise.resolve({
              states: [
                {
                  target: { kind: "user", serverName: "remote" },
                  authState: "needs_auth",
                  reason: "auth_required",
                },
              ],
            });
          }
          if (request.action === "startMcpAuth") {
            return Promise.resolve({
              status: "pending",
              attemptId: "attempt-1",
              authUrl: "https://auth.example.com/authorize",
              requiresConfirmation: false,
            });
          }
          if (request.action === "completeMcpAuth") {
            return Promise.resolve({
              state: {
                target: { kind: "user", serverName: "remote" },
                authState: "authorized",
              },
            });
          }
          if (request.action === "cancelMcpAuth") return Promise.resolve({ cancelled: true });
          return Promise.resolve({ plugins: [] });
        },
      },
    });

    await workflows.loadListing({ ...initialWebuiPluginSelection, area: "mcp" });
    const row = workflows.getSnapshot().listing.rows[0]!;
    expect(row).toMatchObject({ name: "remote", authState: "needs_auth", authReason: "auth_required" });

    const started = await workflows.startMcpAuth({
      target: { kind: "user", serverName: "remote" },
    });
    expect(started).toMatchObject({ status: "pending", attemptId: "attempt-1" });

    await workflows.completeMcpAuth({
      attemptId: "attempt-1",
      callbackUrl: "http://127.0.0.1:8765/callback?code=x",
    });
    await workflows.cancelMcpAuth({ attemptId: "attempt-1" });

    expect(calls.filter((action) => action.startsWith("start") || action.startsWith("complete") || action.startsWith("cancel"))).toEqual([
      "startMcpAuth",
      "completeMcpAuth",
      "cancelMcpAuth",
    ]);
  });
});

describe("marketplace identity in installed-row intents", () => {
  it("passes the marketplace through enable, disable and uninstall intents", async () => {
    const inputs: { action: string; input?: unknown }[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: async (request) => {
          inputs.push({ action: request.action, input: request.input });
          if (request.action === "listMarketplacePlugins") return { plugins: [] };
          return { plugins: [] };
        },
      },
    });

    await workflows.runIntent({
      kind: "enablePlugin",
      pluginName: "review",
      marketplace: "team-tools",
    });
    await workflows.runIntent({
      kind: "disablePlugin",
      pluginName: "review",
      marketplace: "team-tools",
    });
    await workflows.runIntent({
      kind: "uninstallPlugin",
      pluginName: "review",
      marketplace: "team-tools",
    });

    const sent = inputs.filter((item) =>
      ["enablePlugin", "disablePlugin", "uninstallPlugin"].includes(item.action),
    );
    expect(sent.map((item) => item.action)).toEqual([
      "enablePlugin",
      "disablePlugin",
      "uninstallPlugin",
    ]);
    for (const item of sent) {
      expect(item.input).toMatchObject({ pluginName: "review", marketplace: "team-tools" });
    }
  });
});

describe("MCP authorization disconnect", () => {
  it("sends clearMcpAuth for a user server and reloads the listing", async () => {
    const calls: string[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: async (request) => {
          calls.push(request.action);
          if (request.action === "clearMcpAuth") {
            return {
              state: { target: { kind: "user", serverName: "remote" }, authState: "needs_auth" },
              revoked: true,
            };
          }
          return { plugins: [], servers: [] };
        },
      },
    });

    await workflows.runIntent({ kind: "clearMcpAuth", pluginName: "remote" });

    expect(calls).toContain("clearMcpAuth");
    expect(calls).toContain("listMarketplacePlugins");
  });
});

describe("plugin wish submission", () => {
  it("sends submitPluginWish with the description", async () => {
    const calls: { action: string; input?: unknown }[] = [];
    const workflows = createWebuiPluginWorkflows({
      port: {
        pluginManagement: async (request) => {
          calls.push({ action: request.action, input: request.input });
          return { ticketId: "ticket-1" };
        },
      },
    });

    await workflows.submitPluginWish({ description: "每天汇总飞书待办" });

    expect(calls).toEqual([
      { action: "submitPluginWish", input: { description: "每天汇总飞书待办" } },
    ]);
  });
});
