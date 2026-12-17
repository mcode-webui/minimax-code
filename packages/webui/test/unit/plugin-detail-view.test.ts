// The plugin detail projection, applied to both sources.
//
// Two rules are load-bearing here and both are pinned below:
//
//  1. The primary action is "安装" whether or not an App is connected, and the
//     action is unavailable while busy or when marketplace policy forbids it. The reference
//     detail shows a pending App beside an enabled install button; a projection
//     that gated installing on App connection would make an installable plugin
//     look blocked.
//  2. A state the answer does not carry is absent, never invented. An App row
//     whose catalogue entry is missing shows the neutral pending label and no
//     connect action, and a section with no rows does not render at all.

import { describe, expect, it } from "vitest";

import {
  projectWebuiPluginDetail,
  withWebuiPluginAppStatuses,
} from "../../src/client/features/plugins/projection/plugin-detail-view.js";

/** The cloud shape: snake_case wire names, showcase, dependencies, update flag. */
const official = {
  plugin: {
    summary: {
      name: "github",
      display_name: "GitHub",
      author: "MiniMax",
      description: "读取 GitHub Issue、通过 MCP 提交修复并管理 PR。",
      icon_url: "https://example.invalid/github.png",
      version: "1.4.0",
      marketplace: "official",
      install_exists: false,
      enabled: false,
      update_available: true,
      capabilities: { app_count: 1, mcp_server_count: 1, skill_count: 1 },
    },
    apps: [
      {
        provider: "github",
        display_name: "GitHub",
        status: "disconnected",
        connection: { status: "disconnected" },
      },
      { provider: "unknown-provider" },
    ],
    mcp_servers: [
      { name: "github", transport: "http", config_json: "{}" },
    ],
    skills: [{ name: "github-workflow", description: "PR flow", content: "# body" }],
    example_queries: ["分析这次失败的 Actions 日志"],
    showcase_config: {
      items: [
        {
          id: "case-1",
          text: "分析这次失败的 GitHub Actions 日志",
          query: "分析这次失败的 GitHub Actions 日志",
        },
        // A case with no prompt cannot be offered, so it is dropped.
        { id: "case-2", text: "", query: "" },
      ],
    },
    agents: [{ name: "reviewer", description: "reviews", content: "# agent" }],
    dependencies: ["minimax-bot"],
    post_install: { type: "openSettings", label: "打开设置", settings_page: "browser" },
  },
};

describe("the official detail projection", () => {
  it("reads the sections the cloud sends", () => {
    const view = projectWebuiPluginDetail(official);
    expect(view).toBeDefined();
    expect(view?.name).toBe("github");
    expect(view?.displayName).toBe("GitHub");
    expect(view?.authorLine).toBe("开发者 MiniMax");
    expect(view?.showcase.map((item) => item.id)).toEqual(["case-1"]);
    expect(view?.skills.map((skill) => skill.name)).toEqual(["github-workflow"]);
    expect(view?.mcpServers.map((server) => server.transport)).toEqual(["http"]);
    expect(view?.agents.map((agent) => agent.name)).toEqual(["reviewer"]);
    expect(view?.dependencies).toEqual(["minimax-bot"]);
    expect(view?.postInstall).toEqual({ label: "打开设置", settingsPage: "browser" });
    expect(view?.updateAvailable).toBe(true);
  });

  it("disables installation for a marketplace policy refusal without hiding details", () => {
    const view = projectWebuiPluginDetail({ plugin: { ...official.plugin, summary: { ...official.plugin.summary, unavailableReason: "NOT_AVAILABLE" } } });
    expect(view?.skills).toHaveLength(1);
    expect(view?.canInstall).toBe(false);
  });

  it("keeps the install action available while an App is merely pending", () => {
    // The reference detail's whole point: 待连接 beside an enabled 安装.
    const view = projectWebuiPluginDetail(official);
    expect(view?.installLabel).toBe("安装");
    expect(view?.canInstall).toBe(true);
    // A reported disconnected App reads 待连接; an App nothing reported reads as
    // unknown, because "we were not told" is not "we checked and you are out".
    const pending = view?.apps.find((app) => app.provider === "unknown-provider");
    expect(pending?.status).toBeUndefined();
    expect(pending?.statusLabel).toBe("状态未知");
    expect(pending?.hasConnection).toBe(false);
    expect(view?.apps.find((app) => app.provider === "github")?.statusLabel).toBe("待连接");
  });

  it("reads Desktop's 未连接 for a reconnecting or failed App", () => {
    const view = projectWebuiPluginDetail({
      plugin: {
        ...official.plugin,
        apps: [
          { provider: "reconnect", status: "needs_reconnect" },
          { provider: "failed", status: "error" },
        ],
      },
    });
    expect(view?.apps.map((app) => app.statusLabel)).toEqual(["未连接", "未连接"]);
  });

  it("prefers top-level App status and falls back to the nested connection without inventing one", () => {
    const view = projectWebuiPluginDetail({ plugin: { ...official.plugin, apps: [
      { provider: "top", status: "connected" },
      { provider: "nested", connection: { status: "disconnected" } },
      { provider: "conflict", status: "connected", connection: { status: "disconnected" } },
      { provider: "unknown" },
    ] } });
    expect(view?.apps.map((app) => app.statusLabel)).toEqual(["已连接", "待连接", "已连接", "状态未知"]);
    expect(view?.canInstall).toBe(true);
  });

  it("keeps a waiting reason over a generic status and merges the Connector owner's fresher row", () => {
    const view = projectWebuiPluginDetail({
      plugin: {
        ...official.plugin,
        apps: [
          { provider: "github", status: "error", status_reason: "github_app_installation_required" },
          { provider: "gitlab", status: "disconnected" },
        ],
      },
    });
    expect(view?.apps.find((app) => app.provider === "github")?.statusLabel).toBe("需安装 GitHub App");
    const merged = withWebuiPluginAppStatuses(view, (provider) =>
      provider === "gitlab" ? { status: "connected" } : undefined,
    );
    expect(merged?.apps.find((app) => app.provider === "gitlab")).toMatchObject({
      status: "connected",
      statusLabel: "已连接",
    });
  });

  it("syncs App actions and drops the stale server hint when the owner's status wins", () => {
    const view = projectWebuiPluginDetail({
      plugin: {
        summary: { name: "official" },
        apps: [
          {
            provider: "github",
            display_name: "GitHub",
            status: "disconnected",
            actions: {
              canConnect: true,
              canDisconnect: false,
              connectButtonText: "连接",
              disabledReason: "旧的服务端提示",
            },
          },
        ],
        skills: [],
        mcpServers: [],
      },
    });
    const connected = withWebuiPluginAppStatuses(view, (provider) =>
      provider === "github" ? { status: "connected" } : undefined,
    );
    expect(connected?.apps[0]).toMatchObject({
      status: "connected",
      statusLabel: "已连接",
      actions: {
        canConnect: false,
        canDisconnect: true,
        connectButtonText: "连接",
      },
    });
    expect(connected?.apps[0]?.actions?.disabledReason).toBeUndefined();
    const disconnected = withWebuiPluginAppStatuses(connected, (provider) =>
      provider === "github" ? { status: "disconnected" } : undefined,
    );
    expect(disconnected?.apps[0]?.actions).toMatchObject({
      canConnect: true,
      canDisconnect: false,
    });
  });

  it("preserves true, false and absent local modification states", () => {
    const readState = (state: unknown) => projectWebuiPluginDetail({ plugin: { ...official.plugin, summary: { ...official.plugin.summary, ...(state === undefined ? {} : { hasLocalChanges: state }) } } })?.hasLocalChanges;
    expect(readState(true)).toBe(true);
    expect(readState(false)).toBe(false);
    expect(readState(undefined)).toBeUndefined();
  });

  it("keeps the primary label for the uninstalled case only", () => {
    // Once installed the primary action is 试用 and reinstalling is the header
    // menu's item, so a "重新安装" label here would be a second install path.
    const view = projectWebuiPluginDetail({
      plugin: {
        ...official.plugin,
        summary: { ...official.plugin.summary, install_exists: true, enabled: true },
      },
    });
    expect(view?.installLabel).toBe("安装");
    expect(view?.installExists).toBe(true);
    expect(view?.enabled).toBe(true);
  });

  it("reads the details the section list needs", () => {
    const view = projectWebuiPluginDetail({
      plugin: {
        ...official.plugin,
        summary: {
          ...official.plugin.summary,
          capabilities: { app_count: 1, mcp_server_count: 1, skill_count: 1, hook_count: 2 },
        },
        miniapp: { plugin_id: "notes-sync" },
      },
    });
    expect(view?.hookCount).toBe(2);
    expect(view?.exampleQueries).toEqual(["分析这次失败的 Actions 日志"]);
    // Mini App permissions exist only for a plugin that ships one.
    expect(view?.miniapp).toEqual({ pluginId: "notes-sync" });
  });

  it("has no Mini App section for a plugin without one", () => {
    expect(projectWebuiPluginDetail(official)?.miniapp).toBeUndefined();
  });

  it("takes the action away only while the surface is busy", () => {
    const view = projectWebuiPluginDetail(official, { busy: true });
    expect(view?.canInstall).toBe(false);
    expect(view?.installLabel).toBe("安装");
  });

  it("answers no detail rather than an empty one", () => {
    expect(projectWebuiPluginDetail(undefined)).toBeUndefined();
    expect(projectWebuiPluginDetail({})).toBeUndefined();
    expect(projectWebuiPluginDetail(null)).toBeUndefined();
  });

  it("retains showcase media, pages and references while dropping unsafe URLs", () => {
    const view = projectWebuiPluginDetail({ plugin: { ...official.plugin, showcase_config: { items: [{ id: "x", text: "Example", query: "Do it", media: { type: "video", url: "https://example.invalid/a.mp4", poster_url: "https://example.invalid/poster.png", page_urls: ["https://example.invalid/1.png", "javascript:alert(1)"] }, reference_images: [{ url: "https://example.invalid/ref.png" }], reference_files: [{ url: "https://example.invalid/file.pdf", file_name: "file.pdf", mime_type: "application/pdf", size_bytes: 123 }] }] } } });
    expect(view?.showcase[0]).toMatchObject({ mediaUrl: "https://example.invalid/a.mp4", posterUrl: "https://example.invalid/poster.png", pageUrls: ["https://example.invalid/1.png"], referenceImages: [{ url: "https://example.invalid/ref.png" }], referenceFiles: [{ url: "https://example.invalid/file.pdf", fileName: "file.pdf", mimeType: "application/pdf", sizeBytes: 123 }] });
  });

  it("drops a showcase case that would render as a blank pill", () => {
    const view = projectWebuiPluginDetail(official);
    expect(view?.showcase).toHaveLength(1);
    expect(view?.showcase[0]?.text).not.toBe("");
  });
});

describe("the local package detail projection", () => {
  const local = {
    plugin: {
      summary: {
        name: "workspace-tools",
        displayName: "Workspace Tools",
        description: "本地包",
        capabilities: { appCount: 1, mcpServerCount: 0, skillCount: 0 },
        installExists: true,
        enabled: true,
      },
      apps: [{ provider: "github" }],
      mcpServers: [],
      skills: [],
      exampleQueries: [],
      postInstall: { type: "openUrl", label: "打开文档", url: "https://example.invalid/docs" },
    },
  };

  it("reads a package's post-install action and its declared App", () => {
    const view = projectWebuiPluginDetail(local);
    expect(view?.postInstall).toEqual({
      label: "打开文档",
      url: "https://example.invalid/docs",
    });
    expect(view?.apps.map((app) => app.provider)).toEqual(["github"]);
    // A package carries no showcase; the section is absent, not empty-and-shown.
    expect(view?.showcase).toEqual([]);
    expect(view?.installLabel).toBe("安装");
  });
});
