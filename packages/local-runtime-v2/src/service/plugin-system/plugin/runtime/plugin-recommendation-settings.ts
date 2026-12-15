// The durable side of a Plugin recommendation card's "don't recommend again".
//
// Desktop stores the canonical plugin names in `pluginRecommendation`.
// `dismissedPlugins` in config.yaml and caps the list. The runtime writes the
// same field through the config updater so every reader (including the next
// turn's extension) sees it without a restart.

import { getConfig, isPluginRecommendationPluginName } from '@mavis/config';
import { PLUGIN_RECOMMENDATION_DISMISSED_MAX } from '@mavis/config';
import { updateLocalConfigFile } from '@mavis/local-runtime';

export interface PluginRecommendationSettings {
  readonly enabled?: boolean;
  readonly dismissedPlugins?: readonly string[];
}

export interface PluginRecommendationSettingsView {
  readonly enabled: boolean;
  readonly dismissedPlugins: readonly string[];
}

export function readPluginRecommendationSettings(): PluginRecommendationSettingsView {
  const current = (getConfig() as { readonly pluginRecommendation?: PluginRecommendationSettings })
    .pluginRecommendation;
  return {
    enabled: current?.enabled !== false,
    dismissedPlugins: [...(current?.dismissedPlugins ?? [])],
  };
}

export async function setPluginRecommendationSettings(input: {
  readonly enabled?: boolean;
  readonly resetDismissed?: boolean;
}): Promise<PluginRecommendationSettingsView> {
  const current = readPluginRecommendationSettings();
  const next: PluginRecommendationSettingsView = {
    enabled: input.enabled ?? current.enabled,
    dismissedPlugins: input.resetDismissed ? [] : [...current.dismissedPlugins],
  };
  await updateLocalConfigFile(
    {
      pluginRecommendation: {
        enabled: next.enabled,
        dismissedPlugins: [...next.dismissedPlugins],
      },
    },
    new Set(['pluginRecommendation']),
  );
  return next;
}

export async function dismissPluginRecommendation(
  pluginName: string,
): Promise<readonly string[]> {
  const current = (getConfig() as { readonly pluginRecommendation?: PluginRecommendationSettings })
    .pluginRecommendation;
  const name = pluginName.trim();
  if (!isPluginRecommendationPluginName(name)) {
    throw new Error('Plugin recommendation name is invalid');
  }
  const dismissed = [
    ...new Set([...(current?.dismissedPlugins ?? []).filter(isPluginRecommendationPluginName), name]),
  ].slice(0, PLUGIN_RECOMMENDATION_DISMISSED_MAX);
  await updateLocalConfigFile(
    {
      pluginRecommendation: {
        enabled: current?.enabled !== false,
        dismissedPlugins: dismissed,
      },
    },
    new Set(['pluginRecommendation']),
  );
  return dismissed;
}
