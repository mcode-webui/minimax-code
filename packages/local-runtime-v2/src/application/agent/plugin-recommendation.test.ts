import { describe, expect, it, vi } from 'vitest';

import type { PluginMarketplaceDetail } from '@mavis/protocol/local';
import { getPluginPreparationReadiness, pluginAppConnectionStatus } from '@mavis/shared/questionnaire';

import { createPluginRecommendationExtension } from './plugin-recommendation.js';

type Tool = {
  readonly def: { readonly name: string };
  readonly impl: {
    execute: (
      context: unknown,
      args: unknown,
      signal?: AbortSignal,
    ) => Promise<{ readonly text?: string }>;
  };
};

function detail(pluginName: string, overrides: Partial<PluginMarketplaceDetail['summary']> = {}): PluginMarketplaceDetail {
  return {
    summary: {
      name: pluginName,
      displayName: pluginName,
      description: 'description',
      capabilities: { skillCount: 0, mcpServerCount: 0, agentCount: 0, hookCount: 0, appCount: 0 },
      installExists: false,
      enabled: false,
      ...overrides,
    },
    apps: [],
    mcpServers: [],
    skills: [],
  } as PluginMarketplaceDetail;
}

function harness(options: {
  readonly recommendation?: {
    readonly enabled?: boolean;
    readonly dismissedPlugins?: readonly string[];
  };
  readonly plugin?: PluginMarketplaceDetail;
  readonly preparations?: readonly {
    readonly requestId: string;
    readonly pluginName: string;
    readonly status: 'pending' | 'answered' | 'dismissed' | 'expired' | 'superseded';
    readonly createdAt?: number;
    readonly expiresAt?: number;
  }[];
  readonly searchPlugin?: Record<string, unknown>;
}) {
  const tools: Tool[] = [];
  const beginPluginPreparation = vi.fn(async () => ({
    requestId: 'ask_plugin_1',
    schemaVersion: 2 as const,
    stepCount: 1,
    record: {} as never,
  }));
  const extension = createPluginRecommendationExtension({
    plugins: () => ({
      listMarketplacePlugins: async () => ({
        plugins: [
          {
            name: 'feishu',
            displayName: '飞书',
            description: '飞书插件',
            capabilities: { skillCount: 1, mcpServerCount: 0, agentCount: 0, hookCount: 0, appCount: 1 },
            installExists: false,
            enabled: false,
            ...options.searchPlugin,
          },
        ],
      }),
      getMarketplacePlugin: async (request: { pluginName: string }) => ({
        plugin: options.plugin ?? detail(request.pluginName),
      }),
    }),
    questionnaires: () => ({
      listPluginPreparations: async () =>
        options.preparations ?? [],
      beginPluginPreparation,
    }),
    config: () => ({ pluginRecommendation: options.recommendation ?? { enabled: true } }),
  } as never);
  extension.init({
    registerTool: ((contribution: unknown) => {
      const tool =
        typeof contribution === 'function'
          ? (contribution as (context: unknown) => Tool | null)({})
          : (contribution as Tool);
      if (tool) tools.push(tool);
    }) as never,
    contributeSystemPrompt: (() => undefined) as never,
  });
  return { tools, beginPluginPreparation };
}

const context = { sessionId: 'session-1', turnId: 'turn-1', toolCallId: 'call-1', agentName: 'mavis' };

describe('plugin recommendation extension', () => {
  it('creates a preparation card for a recommendable official plugin', async () => {
    const { tools, beginPluginPreparation } = harness({});
    const request = tools.find((tool) => tool.def.name === 'request_plugin');
    expect(request).toBeDefined();

    const result = await request!.impl.execute(context, {
      plugin_name: 'feishu',
      reason: '汇总飞书群待办',
      required_apps: ['feishu'],
    });

    expect(JSON.parse(String(result.text))).toMatchObject({
      card: 'created',
      plugin_name: 'feishu',
      readiness: 'needs-install',
    });
    expect(beginPluginPreparation).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        agentName: 'mavis',
        pluginName: 'feishu',
        reason: '汇总飞书群待办',
        requiredApps: ['feishu'],
      }),
    );
  });

  it('does not re-offer a dismissed plugin', async () => {
    const { tools, beginPluginPreparation } = harness({
      recommendation: { enabled: true, dismissedPlugins: ['feishu'] },
    });
    const request = tools.find((tool) => tool.def.name === 'request_plugin');

    const result = await request!.impl.execute(context, {
      plugin_name: 'feishu',
      reason: '汇总飞书群待办',
    });

    expect(JSON.parse(String(result.text))).toMatchObject({ card: 'not_created', reason: 'dismissed' });
    expect(beginPluginPreparation).not.toHaveBeenCalled();
  });

  it('does not create a card when the plugin is already ready', async () => {
    const { tools, beginPluginPreparation } = harness({
      plugin: detail('feishu', { installExists: true, enabled: true }),
    });
    const request = tools.find((tool) => tool.def.name === 'request_plugin');

    const result = await request!.impl.execute(context, {
      plugin_name: 'feishu',
      reason: '汇总飞书群待办',
    });

    expect(JSON.parse(String(result.text))).toMatchObject({ card: 'not_needed', readiness: 'ready' });
    expect(beginPluginPreparation).not.toHaveBeenCalled();
  });

  it('does not register recommendation tools while the setting is off', () => {
    const { tools } = harness({ recommendation: { enabled: false } });
    expect(tools).toHaveLength(0);
  });
});

describe("plugin recommendation per-turn cap", () => {
  it("offers at most two distinct cards per turn and resets on the next turn", async () => {
    const { tools, beginPluginPreparation } = harness({});
    const request = tools.find((tool) => tool.def.name === "request_plugin")!;
    const call = (turnId: string, pluginName: string) =>
      request.impl.execute({ ...context, turnId }, { plugin_name: pluginName, reason: "r" });

    await call("turn-1", "feishu");
    await call("turn-1", "notion");
    const third = await call("turn-1", "github");

    expect(JSON.parse(String(third.text))).toMatchObject({
      card: "not_created",
      reason: "turn_limit",
    });
    expect(beginPluginPreparation).toHaveBeenCalledTimes(2);

    await call("turn-2", "github");
    expect(beginPluginPreparation).toHaveBeenCalledTimes(3);
  });
});


describe("plugin recommendation app readiness", () => {
  it("uses nested connection status in both required-app and all-app readiness, preserving top-level precedence", () => {
    const plugin = detail("feishu", { installExists: true, enabled: true, capabilities: { appCount: 2, skillCount: 0, mcpServerCount: 0 } });
    plugin.apps = [{ provider: "first", connection: { status: "connected" } }, { provider: "second", status: "connected" }];
    expect(getPluginPreparationReadiness(plugin)).toBe("ready");
    expect(getPluginPreparationReadiness(plugin, ["first"])).toBe("ready");
    expect(getPluginPreparationReadiness(plugin, ["missing"])).toBe("needs-app-connection");
    expect(getPluginPreparationReadiness({ ...plugin, apps: [plugin.apps[0]!] })).toBe("needs-app-connection");
    expect(pluginAppConnectionStatus({ status: "disconnected", connection: { status: "connected" } })).toBe("disconnected");
    expect(pluginAppConnectionStatus({ connection: { status: "connected" } })).toBe("connected");
    expect(pluginAppConnectionStatus({})).toBeUndefined();
    expect(getPluginPreparationReadiness({ ...plugin, apps: [{ provider: "first", status: "disconnected", connection: { status: "connected" } }] }, ["first"])).toBe("needs-app-connection");
    expect(getPluginPreparationReadiness({ ...plugin, summary: { ...plugin.summary, enabled: false } })).toBe("needs-enable");
    expect(getPluginPreparationReadiness({ ...plugin, summary: { ...plugin.summary, installExists: false } })).toBe("needs-install");
  });

  it("does not create a recommendation for an app connected through nested connection status", async () => {
    const plugin = detail("feishu", { installExists: true, enabled: true, capabilities: { appCount: 1, skillCount: 0, mcpServerCount: 0 } });
    plugin.apps = [{ provider: "feishu", connection: { status: "connected" } }];
    const { tools, beginPluginPreparation } = harness({ plugin });
    const request = tools.find((tool) => tool.def.name === "request_plugin")!;
    const result = await request.impl.execute(context, { plugin_name: "feishu", reason: "r", required_apps: ["feishu"] });
    expect(JSON.parse(String(result.text))).toMatchObject({ card: "not_needed", readiness: "ready" });
    expect(beginPluginPreparation).not.toHaveBeenCalled();
  });

  it("creates a card when a required app is not connected", async () => {
    const plugin = detail("feishu", { installExists: true, enabled: true });
    plugin.apps = [{ provider: "feishu", status: "needs_auth" } as never];
    const { tools, beginPluginPreparation } = harness({ plugin });
    const request = tools.find((tool) => tool.def.name === "request_plugin")!;

    const result = await request.impl.execute(context, {
      plugin_name: "feishu",
      reason: "r",
      required_apps: ["feishu"],
    });

    expect(JSON.parse(String(result.text))).toMatchObject({
      card: "created",
      readiness: "needs-app-connection",
    });
    expect(beginPluginPreparation).toHaveBeenCalledTimes(1);
  });

  it("does not create a card when every required app is connected", async () => {
    const plugin = detail("feishu", { installExists: true, enabled: true });
    plugin.apps = [{ provider: "feishu", status: "connected" } as never];
    const { tools, beginPluginPreparation } = harness({ plugin });
    const request = tools.find((tool) => tool.def.name === "request_plugin")!;

    const result = await request.impl.execute(context, {
      plugin_name: "feishu",
      reason: "r",
      required_apps: ["feishu"],
    });

    expect(JSON.parse(String(result.text))).toMatchObject({
      card: "not_needed",
      readiness: "ready",
    });
    expect(beginPluginPreparation).not.toHaveBeenCalled();
  });
});

describe("plugin recommendation search", () => {
  it("marks an installed but disabled plugin as recommendable", async () => {
    const { tools } = harness({
      searchPlugin: { installExists: true, enabled: false },
    });
    const search = tools.find((tool) => tool.def.name === "search_plugins")!;
    const result = await search.impl.execute(context, { query: "feishu" });

    expect(JSON.parse(String(result.text))).toMatchObject({
      plugins: [
        {
          plugin_name: "feishu",
          installed: true,
          enabled: false,
          recommendable: true,
        },
      ],
    });
  });
});

describe("plugin recommendation conversation state", () => {
  it("does not re-offer a plugin declined in this conversation unless the user asks again", async () => {
    const { tools, beginPluginPreparation } = harness({
      preparations: [
        {
          requestId: "ask_old",
          pluginName: "feishu",
          status: "dismissed",
          createdAt: Date.now() - 1_000,
        },
      ],
    });
    const request = tools.find((tool) => tool.def.name === "request_plugin")!;

    const declined = await request.impl.execute(context, {
      plugin_name: "feishu",
      reason: "r",
    });
    expect(JSON.parse(String(declined.text))).toMatchObject({
      card: "not_created",
      reason: "declined",
    });
    expect(beginPluginPreparation).not.toHaveBeenCalled();

    const retried = await request.impl.execute(context, {
      plugin_name: "feishu",
      reason: "r",
      user_requested: true,
    });
    expect(JSON.parse(String(retried.text))).toMatchObject({
      card: "created",
      plugin_name: "feishu",
    });
    expect(beginPluginPreparation).toHaveBeenCalledTimes(1);
  });

  it("reuses a still-pending card instead of creating a duplicate", async () => {
    const { tools, beginPluginPreparation } = harness({
      preparations: [
        {
          requestId: "ask_open",
          pluginName: "feishu",
          status: "pending",
          createdAt: Date.now() - 1_000,
          expiresAt: Date.now() + 60_000,
        },
      ],
    });
    const request = tools.find((tool) => tool.def.name === "request_plugin")!;

    const result = await request.impl.execute(context, {
      plugin_name: "feishu",
      reason: "r",
    });
    expect(JSON.parse(String(result.text))).toMatchObject({
      card: "pending",
      plugin_name: "feishu",
      request_id: "ask_open",
    });
    expect(beginPluginPreparation).not.toHaveBeenCalled();
  });

  it("does not let user_requested override a global dismissal", async () => {
    const { tools, beginPluginPreparation } = harness({
      recommendation: { enabled: true, dismissedPlugins: ["feishu"] },
    });
    const request = tools.find((tool) => tool.def.name === "request_plugin")!;

    const result = await request.impl.execute(context, {
      plugin_name: "feishu",
      reason: "r",
      user_requested: true,
    });
    expect(JSON.parse(String(result.text))).toMatchObject({
      card: "not_created",
      reason: "dismissed",
    });
    expect(beginPluginPreparation).not.toHaveBeenCalled();
  });
});
