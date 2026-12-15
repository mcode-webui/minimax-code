import { MINIAPP_LOOPBACK_TOKEN_HEADER } from '@mavis/shared/miniapp-surface';
import { describe, expect, it, vi } from 'vitest';

import type { PluginSnapshotMcpServer } from '../plugin/runtime/snapshot-builder.js';
import { PluginMcpRuntime, type PluginMcpPool } from './runtime.js';

const HOST_LOOPBACK_CREDENTIAL = 'host-issued-loopback-credential';

function managedMiniAppServer(pluginName = 'cutline'): PluginSnapshotMcpServer {
  return {
    pluginName,
    source: 'OFFICIAL',
    packageContentDigest: 'sha256-tree-v1:cutline',
    server: {
      name: pluginName,
      description: 'Cutline editing tools',
      resolvedServer: {
        name: pluginName,
        transport: { type: 'http', url: 'http://127.0.0.1:41234/mcp/cutline' },
        enabled: true,
        timeout: 900_000,
      },
      declaredTools: [],
      configJson: '{}',
    },
    managedIdentity: {
      kind: 'miniapp',
      endpointId: pluginName,
      miniAppGeneration: 'miniapp-generation-1',
      processGeneration: 'process-generation-1',
    },
  };
}

function ordinaryPluginServer(pluginName = 'notes'): PluginSnapshotMcpServer {
  return {
    pluginName,
    source: 'OFFICIAL',
    packageContentDigest: 'sha256-tree-v1:notes',
    server: {
      name: pluginName,
      description: 'Notes tools',
      resolvedServer: {
        name: pluginName,
        transport: { type: 'stdio', command: 'node', args: ['notes-mcp.mjs'] },
        enabled: true,
      },
      declaredTools: [],
      configJson: '{}',
    },
  };
}

function recordingPool(tools: { name: string }[] = [{ name: 'fablecut_status' }]) {
  const listTools = vi.fn(async () =>
    tools.map((tool) => ({
      name: tool.name,
      description: 'Synthetic tool',
      inputSchema: { type: 'object' as const, properties: {} },
    })),
  );
  const callTool = vi.fn(async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
  const pool: PluginMcpPool = {
    listTools,
    callTool,
    disconnect: vi.fn(async () => undefined),
    shutdown: vi.fn(async () => undefined),
  };
  return { pool, listTools, callTool };
}

function hostCredentialResolver() {
  return vi.fn(() => ({
    headers: { [MINIAPP_LOOPBACK_TOKEN_HEADER]: HOST_LOOPBACK_CREDENTIAL },
  }));
}

describe('The Host reaches a Mini App managed MCP server with its own loopback credential', () => {
  it('presents the credential when it lists the managed server tools', async () => {
    const { pool, listTools } = recordingPool();
    const runtime = new PluginMcpRuntime({
      pool,
      resolveMiniAppTokenOverrides: hostCredentialResolver(),
    });

    const result = await runtime.reconcile([managedMiniAppServer()], {
      inventoryMode: 'discover-managed',
    });

    expect(result.failedServerCount).toBe(0);
    expect(result.runtimeTools.map((tool) => tool.def.name)).toEqual([
      'mcp__cutline__fablecut_status',
    ]);
    expect(listTools).toHaveBeenCalledTimes(1);
    const overrides = listTools.mock.calls[0]?.[1];
    expect(overrides?.headers?.[MINIAPP_LOOPBACK_TOKEN_HEADER]).toBe(HOST_LOOPBACK_CREDENTIAL);
  });

  it('presents the credential when it calls a managed server tool', async () => {
    const { pool, callTool } = recordingPool();
    const runtime = new PluginMcpRuntime({
      pool,
      resolveMiniAppTokenOverrides: hostCredentialResolver(),
    });
    const result = await runtime.reconcile([managedMiniAppServer()], {
      inventoryMode: 'discover-managed',
    });

    const tool = result.runtimeTools[0]!;
    await tool.impl.execute({ sessionId: 's', turnId: 't' }, {});

    expect(callTool).toHaveBeenCalledTimes(1);
    const overrides = callTool.mock.calls[0]?.[3];
    expect(overrides?.headers?.[MINIAPP_LOOPBACK_TOKEN_HEADER]).toBe(HOST_LOOPBACK_CREDENTIAL);
  });

  it('never asks for a Mini App credential on behalf of an ordinary plugin server', async () => {
    const { pool, listTools } = recordingPool();
    const resolveMiniAppTokenOverrides = hostCredentialResolver();
    const runtime = new PluginMcpRuntime({ pool, resolveMiniAppTokenOverrides });

    await runtime.reconcile([ordinaryPluginServer()], { inventoryMode: 'discover' });

    expect(resolveMiniAppTokenOverrides).not.toHaveBeenCalled();
    expect(listTools).toHaveBeenCalledTimes(1);
    expect(listTools.mock.calls[0]?.[1]).toBeUndefined();
  });
});

describe('The page channel reads the servers this Host serves', () => {
  it('names the served servers, once each', async () => {
    const { pool } = recordingPool();
    const runtime = new PluginMcpRuntime({ pool });

    await runtime.reconcile([ordinaryPluginServer('notes'), ordinaryPluginServer('docs')], {
      inventoryMode: 'discover',
    });

    expect(runtime.pageServers()).toEqual(['notes', 'docs']);
  });

  it('lists one server tool with its description and no credential of its own', async () => {
    const { pool } = recordingPool();
    const runtime = new PluginMcpRuntime({ pool });

    await runtime.reconcile([ordinaryPluginServer()], { inventoryMode: 'discover' });

    expect(await runtime.listPageTools('notes')).toEqual([
      { name: 'fablecut_status', description: 'Synthetic tool' },
    ]);
  });

  it('answers nothing for a server it does not serve', async () => {
    const { pool } = recordingPool();
    const runtime = new PluginMcpRuntime({ pool });

    await runtime.reconcile([ordinaryPluginServer()], { inventoryMode: 'discover' });

    expect(await runtime.listPageTools('gone')).toEqual([]);
  });

  it('calls a page tool through the same pool, with the managed credential', async () => {
    const { pool, callTool } = recordingPool();
    const runtime = new PluginMcpRuntime({
      pool,
      resolveMiniAppTokenOverrides: hostCredentialResolver(),
    });
    await runtime.reconcile([managedMiniAppServer()], { inventoryMode: 'discover-managed' });

    const result = await runtime.callPageTool({
      serverName: 'cutline',
      name: 'fablecut_status',
      arguments: { scene: 1 },
    });

    expect(result).toEqual({ content: [{ type: 'text', text: 'ok' }] });
    expect(callTool).toHaveBeenCalledTimes(1);
    const call = callTool.mock.calls[0] as unknown[] | undefined;
    expect(call?.[1]).toBe('fablecut_status');
    expect(call?.[2]).toEqual({ scene: 1 });
    const overrides = call?.[3] as { headers?: Record<string, string> } | undefined;
    expect(overrides?.headers?.[MINIAPP_LOOPBACK_TOKEN_HEADER]).toBe(HOST_LOOPBACK_CREDENTIAL);
  });
});

describe('Plugin extensions reach bundled installed MCP servers by identity', () => {
  it('lists and calls one package server under its plugin identity', async () => {
    const { pool, callTool } = recordingPool();
    const runtime = new PluginMcpRuntime({ pool });
    await runtime.reconcile(
      [
        {
          ...ordinaryPluginServer('demo-tools'),
          pluginId: { name: 'demo-tools', marketplace: 'official' },
          server: {
            ...ordinaryPluginServer('demo-tools').server,
            name: 'demo',
          },
        },
      ],
      { inventoryMode: 'discover' },
    );
    expect(runtime.extensionServers({ pluginId: 'demo-tools' })).toEqual([
      {
        pluginName: 'demo-tools',
        source: 'OFFICIAL',
        server: 'demo',
        packageContentDigest: 'sha256-tree-v1:notes',
      },
    ]);
    const result = await runtime.callExtensionTool({
      pluginName: 'demo-tools',
      server: 'demo',
      tool: 'echo',
      args: { text: 'hi' },
    });
    expect(result).toEqual({ content: [{ type: 'text', text: 'ok' }] });
    expect(callTool).toHaveBeenCalledWith(
      JSON.stringify(['plugin', 'OFFICIAL', 'demo-tools', 'demo']),
      'echo',
      { text: 'hi' },
      undefined,
      undefined,
    );
  });

  it('refuses a server that belongs to no such plugin', async () => {
    const { pool } = recordingPool();
    const runtime = new PluginMcpRuntime({ pool });
    await runtime.reconcile([ordinaryPluginServer('notes')], { inventoryMode: 'discover' });
    await expect(
      runtime.callExtensionTool({
        pluginName: 'other',
        server: 'notes',
        tool: 'echo',
        args: {},
      }),
    ).rejects.toMatchObject({ code: 'MCP_SERVER_NOT_FOUND' });
  });
});
