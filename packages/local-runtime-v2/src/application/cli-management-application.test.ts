import { describe, expect, it, vi } from 'vitest';

import type { LocalRuntimeApplication } from './session/process-local-application-contract.js';
import { createCliManagementApplication } from './cli-management-application.js';

function applicationWith(overrides: Partial<Record<string, unknown>>): LocalRuntimeApplication {
  return overrides as unknown as LocalRuntimeApplication;
}

function management(application: LocalRuntimeApplication) {
  return createCliManagementApplication({
    application,
    canvas: {} as never,
    mcp: {} as never,
  });
}

describe('plugin marketplace input shapes', () => {
  it('forwards installed-list cursor and rejects a non-string cursor', async () => {
    const list = vi.fn(async () => ({ plugins: [], hasMore: false }));
    const app = management(applicationWith({ plugins: { listInstalledPlugins: list } }));
    await app.pluginManagement({ action: 'listInstalledPlugins', input: { limit: 100, cursor: 'next' } });
    expect(list).toHaveBeenCalledWith({ limit: 100, cursor: 'next' });
    await expect(app.pluginManagement({ action: 'listInstalledPlugins', input: { cursor: 42 } })).rejects.toThrow(/invalid for listInstalledPlugins/u);
    expect(list).toHaveBeenCalledTimes(1);
  });
  it('passes string sparse paths through to the marketplace facade', async () => {
    const add = vi.fn(async () => ({ marketplace: { name: 'team' }, alreadyAdded: false }));
    const app = management(
      applicationWith({ plugins: { addPluginMarketplace: add } }),
    );

    const result = await app.pluginManagement({
      action: "addPluginMarketplace",
      input: {
        source: "https://example.com/team.git",
        ref: "main",
        sparsePaths: ["plugins/team", "plugins/core"],
      },
    });

    expect(result).toEqual({ marketplace: { name: "team" }, alreadyAdded: false });
    expect(add).toHaveBeenCalledWith({
      source: "https://example.com/team.git",
      ref: "main",
      sparsePaths: ["plugins/team", "plugins/core"],
    });
  });

  it('rejects a sparse path list with a non-string member', async () => {
    const add = vi.fn();
    const app = management(applicationWith({ plugins: { addPluginMarketplace: add } }));

    await expect(
      app.pluginManagement({
        action: "addPluginMarketplace",
        input: { source: "https://example.com/team.git", sparsePaths: ["ok", 3] },
      }),
    ).rejects.toThrow(/invalid for addPluginMarketplace/u);
    expect(add).not.toHaveBeenCalled();
  });

  it('rejects a sparse paths value that is not an array', async () => {
    const add = vi.fn();
    const app = management(applicationWith({ plugins: { addPluginMarketplace: add } }));

    await expect(
      app.pluginManagement({
        action: "addPluginMarketplace",
        input: { source: "https://example.com/team.git", sparsePaths: "plugins/team" },
      }),
    ).rejects.toThrow(/invalid for addPluginMarketplace/u);
    expect(add).not.toHaveBeenCalled();
  });
});
