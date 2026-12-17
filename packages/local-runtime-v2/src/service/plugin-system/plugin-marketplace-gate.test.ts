import { describe, expect, it } from 'vitest';

import { isPluginMarketplaceEnabled } from './initialize.js';

describe('user marketplace availability', () => {
  it('requires the release flag and refuses an official-only plugin policy', () => {
    expect(isPluginMarketplaceEnabled(undefined)).toBe(false);
    expect(isPluginMarketplaceEnabled({})).toBe(false);
    expect(isPluginMarketplaceEnabled({ beta: { pluginMarketplaces: false } })).toBe(false);
    // A host that cannot state its plugin policy must not gain a marketplace.
    expect(isPluginMarketplaceEnabled({ beta: { pluginMarketplaces: true } })).toBe(false);
    expect(
      isPluginMarketplaceEnabled({
        beta: { pluginMarketplaces: true },
        plugins: { forbidden: [], onlyOfficial: true },
      }),
    ).toBe(false);
    expect(
      isPluginMarketplaceEnabled({
        beta: { pluginMarketplaces: true },
        plugins: { forbidden: [], onlyOfficial: false },
      }),
    ).toBe(true);
    // `plugins` without onlyOfficial: the default (official and third-party).
    expect(
      isPluginMarketplaceEnabled({
        beta: { pluginMarketplaces: true },
        plugins: { forbidden: [] },
      }),
    ).toBe(true);
  });
});
