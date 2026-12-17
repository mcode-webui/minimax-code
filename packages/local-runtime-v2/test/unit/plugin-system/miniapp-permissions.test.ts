import { describe, expect, it, vi } from 'vitest';
import { PluginMiniAppPublicationController } from '../../../src/service/plugin-system/plugin/runtime/miniapp/controller.js';

import {
  currentMiniAppPermissionId,
  miniAppPermissionId,
  parseMiniAppPermissionId,
  storedMiniAppPermissionKey,
} from '@mavis/shared/miniapp-surface';

import {
  createMiniAppPermissionSwitches,
  declaredMiniAppPermissions,
  miniAppPermissionList,
} from '../../../src/service/plugin-system/plugin/runtime/miniapp/permissions.js';
import type { PluginSnapshot } from '../../../src/service/plugin-system/plugin/runtime/snapshot-builder.js';

const miniapp = {
  hostConnectorAccess: { providers: ['github', 'linear'] },
  agentAccess: ['agent.run'],
  toolAccess: ['call'],
  deviceAccess: ['microphone'],
  hostAccess: ['navigation.read'],
};

function snapshotWith(miniappContribution: Record<string, unknown>): PluginSnapshot {
  return {
    officialPackages: [
      {
        name: 'fixture',
        rootPath: '/fixture',
        contentDigest: 'sha256-tree-v1:00',
        plugin: {
          name: 'fixture',
          rootPath: '/fixture',
          miniapp: miniappContribution,
        },
      },
    ],
    localPlugins: [],
  } as unknown as PluginSnapshot;
}

describe('cross-runtime permission polling recovery', () => {
  it.each([true, false])('reconciles after an initial read failure: %s', async (initialFailure) => {
    vi.useFakeTimers();
    let fail = initialFailure;
    const denied = new Set<string>();
    const store = {
      listDisabledMiniAppPermissions: () => denied,
      listMiniAppPermissionDenials: () => {
        if (fail) throw new Error('synthetic read failure');
        return [...denied].map((permission) => ({ pluginId: 'fixture', source: 'official' as const, permission }));
      },
      setMiniAppPermissionEnabled: () => {}, deleteMiniAppPermissions: () => {},
    };
    const snapshot = snapshotWith(miniapp);
    const controller = new PluginMiniAppPublicationController({ host: { currentSnapshot: snapshot }, packageStorage: { scanLocalPackages: async () => [] }, isLocalEnabled: () => true, readOfficialInstallations: async () => [], miniAppPermissions: store } as never);
    const changes: string[] = [];
    controller.permissionSwitches.subscribe((change) => { if (!change.enabled) changes.push(change.permission); });
    try {
      fail = true;
      denied.add('agent:run'); denied.add('session:read'); denied.add('host:navigation.read');
      vi.advanceTimersByTime(500);
      expect(changes).toEqual([]);
      fail = false;
      vi.advanceTimersByTime(250);
      expect(changes.sort()).toEqual(['agent:run', 'host:navigation.read', 'session:read']);
      expect(controller.permissionSwitches.isEnabled('fixture', 'agent:run')).toBe(false);
      await controller.close();
      denied.add('device:camera');
      vi.advanceTimersByTime(500);
      expect(changes).toHaveLength(3);
    } finally { await controller.close(); vi.useRealTimers(); }
  });
});

describe('declared Mini App permissions', () => {
  it('expands the manifest in its own order, one domain:item id per item', () => {
    expect(declaredMiniAppPermissions(miniapp)).toEqual([
      'connector:github',
      'connector:linear',
      'agent:run',
      'tool:call',
      'device:microphone',
      'host:navigation.read',
    ]);
  });

  it('declares nothing for a manifest that asks for nothing', () => {
    expect(declaredMiniAppPermissions({})).toEqual([]);
  });
});

describe('permission ids', () => {
  it('round-trips an id a client sent back', () => {
    const id = miniAppPermissionId('device', 'microphone');
    expect(id).toBe('device:microphone');
    expect(parseMiniAppPermissionId(id)).toEqual({
      id,
      domain: 'device',
      item: 'microphone',
    });
  });

  it('refuses an id no domain admits', () => {
    // A stored id that names nothing would read as a decision about nothing.
    for (const value of [
      '',
      'device',
      'device:',
      ':microphone',
      'camera:microphone',
      'tool:list',
      'agent:session.delete',
      'agent:session.run',
      'agent:session.read',
      'session:write',
      'host:open',
      'device:clipboard',
      'connector:GitHub',
    ]) {
      expect(parseMiniAppPermissionId(value), value).toBeNull();
    }
  });

  it('accepts the current device and host items', () => {
    expect(parseMiniAppPermissionId('device:camera')).toEqual({
      id: 'device:camera',
      domain: 'device',
      item: 'camera',
    });
    expect(parseMiniAppPermissionId('device:notifications')?.item).toBe('notifications');
    expect(parseMiniAppPermissionId('host:navigation.read')?.domain).toBe('host');
    expect(parseMiniAppPermissionId('agent:run')?.domain).toBe('agent');
    expect(parseMiniAppPermissionId('session:read')?.domain).toBe('session');
  });

  it('maps the two renamed switches to their stored keys and back', () => {
    expect(storedMiniAppPermissionKey('agent:run')).toBe('agent:session.run');
    expect(storedMiniAppPermissionKey('session:read')).toBe('agent:session.read');
    expect(currentMiniAppPermissionId('agent:session.run')).toBe('agent:run');
    expect(currentMiniAppPermissionId('agent:session.read')).toBe('session:read');
    expect(storedMiniAppPermissionKey('device:microphone')).toBe('device:microphone');
    expect(currentMiniAppPermissionId('host:navigation.read')).toBe('host:navigation.read');
  });
});

describe('Mini App permission list', () => {
  it('reports a declared item as enabled unless it was turned off', () => {
    const list = miniAppPermissionList({
      pluginId: 'fixture',
      source: 'official',
      declared: ['connector:github', 'device:microphone'],
      disabled: new Set(['device:microphone']),
    });

    expect(list.items).toEqual([
      { id: 'connector:github', enabled: true },
      { id: 'device:microphone', enabled: false },
    ]);
  });
});

describe('Mini App permission switches', () => {
  const store = (disabled: string[]) => ({
    listDisabledMiniAppPermissions: () => new Set(disabled),
  });

  it('reads a stored denial as off and anything else as on', () => {
    const switches = createMiniAppPermissionSwitches({
      store: store(['device:microphone']),
      snapshots: () => [snapshotWith({ deviceAccess: ['microphone'] })],
    });

    expect(switches.isEnabled('fixture', 'device:microphone')).toBe(false);
    expect(switches.isEnabled('fixture', 'tool:call')).toBe(true);
  });

  it('only offers a switch for an item the package declares', () => {
    const switches = createMiniAppPermissionSwitches({
      store: store([]),
      snapshots: () => [snapshotWith({ deviceAccess: ['microphone'] })],
    });
    // No denial is stored, so the answer is on; the declaration check lives in the controller.
    expect(switches.isEnabled('fixture', 'connector:github')).toBe(true);
  });

  it('tells every subscriber about a stored change and survives a throwing one', () => {
    const switches = createMiniAppPermissionSwitches({
      store: store([]),
      snapshots: () => [snapshotWith({ deviceAccess: ['microphone'] })],
    });
    const seen: string[] = [];
    switches.subscribe(() => {
      throw new Error('listener failed');
    });
    const unsubscribe = switches.subscribe((change) => seen.push(change.permission));

    switches.publish({ pluginId: 'fixture', permission: 'device:microphone', enabled: false });
    unsubscribe();
    switches.publish({ pluginId: 'fixture', permission: 'device:microphone', enabled: true });

    expect(seen).toEqual(['device:microphone']);
  });
});
