import { describe, expect, it } from 'vitest';

import type { PluginSnapshot } from './plugin/runtime/snapshot-builder.js';
import { findLocalPlugin, findLocalPluginById } from './plugin-system-helpers.js';

function snapshotWithLocalPlugins(): Pick<PluginSnapshot, 'localPlugins'> {
  return {
    localPlugins: [
      {
        id: { name: 'review', marketplace: 'local' },
        name: 'review',
        rootPath: '/data/plugins/review',
      },
      {
        id: { name: 'review', marketplace: 'team-market' },
        name: 'review',
        rootPath: '/data/plugins/review@team-market',
      },
    ],
  } as unknown as Pick<PluginSnapshot, 'localPlugins'>;
}

describe('local Plugin selection', () => {
  it('selects a same-named Plugin by marketplace, never by the name alone', () => {
    const snapshot = snapshotWithLocalPlugins();

    expect(findLocalPluginById(snapshot, { name: 'review', marketplace: 'team-market' })).toMatchObject(
      { rootPath: '/data/plugins/review@team-market' },
    );
    expect(findLocalPluginById(snapshot, { name: 'review', marketplace: 'local' })).toMatchObject({
      rootPath: '/data/plugins/review',
    });
    // A missing marketplace copy is missing; it must not fall back to `local`.
    expect(findLocalPluginById(snapshot, { name: 'review', marketplace: 'other-market' })).toBeUndefined();
  });

  it('refuses an ambiguous bare name instead of picking one marketplace', () => {
    const snapshot = snapshotWithLocalPlugins() as unknown as PluginSnapshot;
    expect(() => findLocalPlugin(snapshot, 'review')).toThrowError(/specify its marketplace/u);
  });

  it('keeps the legacy name lookup while the name is unique', () => {
    const snapshot = {
      localPlugins: [
        {
          id: { name: 'solo', marketplace: 'local' },
          name: 'solo',
          rootPath: '/data/plugins/solo',
        },
      ],
    } as unknown as PluginSnapshot;
    expect(findLocalPlugin(snapshot, 'solo')).toMatchObject({ rootPath: '/data/plugins/solo' });
  });
});
