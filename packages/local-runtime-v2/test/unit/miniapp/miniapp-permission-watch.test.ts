// One package's permission list as the runtime watches it.
//
// The WebUI stream is a thin converter over this boundary; what has to hold
// here is that the first frame is the current list, a change for the watched
// package pushes a fresh list, another package's change is ignored, and
// closing the watch unsubscribes from the runtime's switch publication.

import { describe, expect, it, vi } from 'vitest';

import { createProcessLocalMiniAppApplication } from '../../../src/application/session/process-local-miniapp-application.js';
import type { MiniAppSupervisor } from '../../../src/service/miniapp/index.js';
import type { MiniAppPluginControl } from '../../../src/service/plugin-system/index.js';

const supervisor = {
  inspect: () => [],
  launchCredential: () => undefined,
  ownerClient: async () => undefined,
  stopElsewhere: async () => ({ stopped: false }),
} as unknown as MiniAppSupervisor;

describe('the runtime Mini App permission watch', () => {
  it('pushes the current list and each change for that package, and stops on close', async () => {
    let items = [
      { id: 'host:navigation.read', enabled: true },
      { id: 'device:microphone', enabled: true },
    ];
    const listeners: Array<(change: { pluginId: string; permission: string; enabled: boolean }) => void> = [];
    const stopRuntime = vi.fn();
    const plugins = {
      listAvailableMiniApps: async () => [],
      listMiniAppPermissions: async (pluginId: string) => ({
        pluginId,
        source: 'official' as const,
        items,
      }),
      watchMiniAppPermissionChanges: (listener: (change: {
        pluginId: string;
        permission: string;
        enabled: boolean;
      }) => void) => {
        listeners.push(listener);
        return stopRuntime;
      },
    } as unknown as MiniAppPluginControl;
    const app = createProcessLocalMiniAppApplication(plugins, supervisor);
    const frames: unknown[] = [];
    const failures: Error[] = [];
    const stop = app!.watchPermissions(
      'demo',
      (list) => frames.push(list),
      (error) => failures.push(error),
    );

    await vi.waitFor(() => expect(frames).toHaveLength(1));
    expect(frames[0]).toMatchObject({
      pluginId: 'demo',
      items: [
        { id: 'host:navigation.read', enabled: true },
        { id: 'device:microphone', enabled: true },
      ],
    });

    // Another package's switch is not this watch's business.
    for (const listener of listeners) {
      listener({ pluginId: 'other', permission: 'device:microphone', enabled: false });
    }
    expect(frames).toHaveLength(1);

    items = [
      { id: 'host:navigation.read', enabled: true },
      { id: 'device:microphone', enabled: false },
    ];
    for (const listener of listeners) {
      listener({ pluginId: 'demo', permission: 'device:microphone', enabled: false });
    }
    await vi.waitFor(() => expect(frames).toHaveLength(2));
    expect(frames[1]).toMatchObject({
      items: [
        { id: 'host:navigation.read', enabled: true },
        { id: 'device:microphone', enabled: false },
      ],
    });
    expect(failures).toEqual([]);

    stop();
    expect(stopRuntime).toHaveBeenCalledTimes(1);
  });

  it('reports a permission list failure to the watcher', async () => {
    const plugins = {
      listAvailableMiniApps: async () => [],
      listMiniAppPermissions: async () => {
        throw new Error('permission read failed');
      },
      watchMiniAppPermissionChanges: () => () => undefined,
    } as unknown as MiniAppPluginControl;
    const app = createProcessLocalMiniAppApplication(plugins, supervisor);
    const failures: Error[] = [];
    const stop = app!.watchPermissions(
      'demo',
      () => undefined,
      (error) => failures.push(error),
    );
    await vi.waitFor(() => expect(failures).toHaveLength(1));
    expect(failures[0]?.message).toBe('permission read failed');
    stop();
  });
});
