// The Node Mini App context's capabilities object: fixed per Host version, named
// by the same API paths the page probes, and answering only Node-surface names.

import { describe, expect, it } from 'vitest';

import {
  startMiniAppModule,
  type MiniAppRunnerInitMessage,
} from '../../../src/service/miniapp/process/node-runtime/host-runner.js';

const INIT: MiniAppRunnerInitMessage = {
  type: 'miniapp:init',
  protocolVersion: 1,
  pluginId: 'mesh.viewer',
  processGeneration: 'process-1',
  packageRoot: '/real/mesh.viewer',
  nodeEntry: 'dist/server.mjs',
  dataDir: '/data/mesh.viewer',
  listen: { host: '127.0.0.1', port: 51_234 },
  readiness: { startupToken: 'startup-token', nodeDigest: 'node-digest' },
  loopbackToken: 'loopback-token',
  hostConnectorPolicy: { kind: 'deny-all' },
  agentPolicy: { kind: 'deny-all' },
};

describe('the Node Mini App capabilities object', () => {
  it('answers the Node capability table and never a page-only name', async () => {
    let capabilities: { has(name: unknown): boolean } | undefined;
    const running = await startMiniAppModule(INIT, {
      resolveRealPath: async (target) => target,
      loadModule: async () => ({
        start: (context: { readonly capabilities: { has(name: unknown): boolean } }) => {
          capabilities = context.capabilities;
          return { async dispose() {} };
        },
      }),
    });
    try {
      expect(capabilities).toBeDefined();
      expect(Object.isFrozen(capabilities)).toBe(true);
      expect(capabilities!.has('agent.run')).toBe(true);
      expect(capabilities!.has('connector.list')).toBe(true);
      expect(capabilities!.has('hostConnector.call')).toBe(true);
      expect(capabilities!.has('tool.call')).toBe(true);
      expect(capabilities!.has('session.observe')).toBe(true);
      // Page-only names do not leak into the Node table.
      expect(capabilities!.has('host.ui.getState')).toBe(false);
      expect(capabilities!.has('files.subscribe')).toBe(false);
      expect(capabilities!.has('window.update')).toBe(false);
      expect(capabilities!.has(42)).toBe(false);
    } finally {
      await running.stop();
    }
  });
});
