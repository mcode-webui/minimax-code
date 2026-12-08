/**
 * The turn's tool-discovery budget.
 *
 * A stdio server has to start its process before it can answer, and the servers
 * with the largest tool lists take the longest to get there. A cold remote
 * handshake takes 1–3.5 s and can be slower behind proxies or OAuth. The budget
 * decides whether a slow server reads as slow or as broken, so it is pinned
 * here: both transports get the Desktop's 30 seconds by default, a host
 * configured value wins over the environment, and
 * `MCODE_MCP_STDIO_DISCOVERY_TIMEOUT_MS` /
 * `MCODE_MCP_REMOTE_DISCOVERY_TIMEOUT_MS` win over the default.
 */
import { describe, expect, it } from 'vitest';

import {
  resolveTurnDiscoveryTimeoutMs,
  TURN_DISCOVERY_TIMEOUT_MS,
  TURN_STDIO_DISCOVERY_TIMEOUT_MS,
} from './local-mcp.service.js';

describe('the turn tool-discovery budget', () => {
  it('gives a stdio server the Desktop budget', () => {
    expect(TURN_STDIO_DISCOVERY_TIMEOUT_MS).toBe(30_000);
    expect(resolveTurnDiscoveryTimeoutMs({ transportType: 'stdio' })).toBe(30_000);
  });

  it('gives a remote server the same Desktop budget', () => {
    expect(TURN_DISCOVERY_TIMEOUT_MS).toBe(30_000);
    expect(resolveTurnDiscoveryTimeoutMs({ transportType: 'http' })).toBe(30_000);
    expect(resolveTurnDiscoveryTimeoutMs({ transportType: 'sse' })).toBe(30_000);
  });

  it('lets the environment budget a slow server', () => {
    const previousRemote = process.env.MCODE_MCP_REMOTE_DISCOVERY_TIMEOUT_MS;
    const previousStdio = process.env.MCODE_MCP_STDIO_DISCOVERY_TIMEOUT_MS;
    try {
      process.env.MCODE_MCP_REMOTE_DISCOVERY_TIMEOUT_MS = '45000';
      process.env.MCODE_MCP_STDIO_DISCOVERY_TIMEOUT_MS = '42000';
      expect(resolveTurnDiscoveryTimeoutMs({ transportType: 'http' })).toBe(45_000);
      expect(resolveTurnDiscoveryTimeoutMs({ transportType: 'stdio' })).toBe(42_000);
      // A host value still wins over the environment, for either transport.
      expect(
        resolveTurnDiscoveryTimeoutMs({ transportType: 'http', turnDiscoveryTimeoutMs: 7_000 }),
      ).toBe(7_000);
      expect(
        resolveTurnDiscoveryTimeoutMs({
          transportType: 'stdio',
          turnStdioDiscoveryTimeoutMs: 5_000,
          turnDiscoveryTimeoutMs: 7_000,
        }),
      ).toBe(5_000);
    } finally {
      if (previousRemote === undefined) delete process.env.MCODE_MCP_REMOTE_DISCOVERY_TIMEOUT_MS;
      else process.env.MCODE_MCP_REMOTE_DISCOVERY_TIMEOUT_MS = previousRemote;
      if (previousStdio === undefined) delete process.env.MCODE_MCP_STDIO_DISCOVERY_TIMEOUT_MS;
      else process.env.MCODE_MCP_STDIO_DISCOVERY_TIMEOUT_MS = previousStdio;
    }
  });

  it('lets a configured budget win', () => {
    expect(
      resolveTurnDiscoveryTimeoutMs({
        transportType: 'stdio',
        turnStdioDiscoveryTimeoutMs: 5_000,
      }),
    ).toBe(5_000);
    expect(
      resolveTurnDiscoveryTimeoutMs({
        transportType: 'stdio',
        turnDiscoveryTimeoutMs: 7_000,
      }),
    ).toBe(7_000);
    expect(
      resolveTurnDiscoveryTimeoutMs({
        transportType: 'http',
        turnDiscoveryTimeoutMs: 7_000,
      }),
    ).toBe(7_000);
  });
});
