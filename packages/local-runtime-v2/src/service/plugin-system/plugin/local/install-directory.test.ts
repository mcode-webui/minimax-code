import { describe, expect, it } from 'vitest';

import {
  installDirectoryName,
  isInstallablePluginId,
  pluginIdFromInstallDirectory,
} from './install-directory.js';

describe('local Plugin install identity', () => {
  it('reads a user marketplace from the <name>@<marketplace> directory', () => {
    expect(pluginIdFromInstallDirectory('team-tools', 'team-tools')).toEqual({
      name: 'team-tools',
      marketplace: 'local',
    });
    expect(pluginIdFromInstallDirectory('review@team-market', 'review')).toEqual({
      name: 'review',
      marketplace: 'team-market',
    });
    // A built-in marketplace name never comes from a directory.
    expect(pluginIdFromInstallDirectory('review@local', 'review')).toEqual({
      name: 'review',
      marketplace: 'local',
    });
    expect(pluginIdFromInstallDirectory('review@official', 'review')).toEqual({
      name: 'review',
      marketplace: 'local',
    });
  });

  it('round-trips a PluginId to the directory that holds it', () => {
    expect(installDirectoryName({ name: 'review', marketplace: 'local' })).toBe('review');
    expect(installDirectoryName({ name: 'review', marketplace: 'team-market' })).toBe(
      'review@team-market',
    );
  });

  it('refuses an official id for local install and accepts a user marketplace id', () => {
    expect(isInstallablePluginId({ name: 'review', marketplace: 'official' })).toBe(false);
    expect(isInstallablePluginId({ name: 'review', marketplace: 'local' })).toBe(true);
    expect(isInstallablePluginId({ name: 'review', marketplace: 'team-market' })).toBe(true);
    expect(isInstallablePluginId({ name: '../review', marketplace: 'team-market' })).toBe(false);
  });
});
