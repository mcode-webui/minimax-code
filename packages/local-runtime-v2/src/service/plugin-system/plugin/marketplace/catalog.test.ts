import { describe, expect, it } from 'vitest';

import { parseCatalog } from './catalog.js';

describe('plugin marketplace catalog', () => {
  it('reads catalog metadata, categories, git sources and dependency order', () => {
    const { catalog, diagnostics } = parseCatalog({
      name: 'team-tools',
      metadata: { displayName: 'Team Tools', description: 'Shared plugins', pluginRoot: './plugins' },
      plugins: [
        {
          name: 'review',
          source: './review',
          category: 'coding',
          dependencies: ['core', { name: 'core' }, 'lint'],
        },
        {
          name: 'remote',
          source: { source: 'github', repo: 'example/remote', ref: 'main', path: 'packages/remote' },
          category: 'Design',
        },
        {
          name: 'pinned',
          source: { source: 'url', url: 'https://example.com/pinned.git', sha: 'A'.repeat(40) },
        },
      ],
    });

    expect(diagnostics).toEqual([]);
    expect(catalog.name).toBe('team-tools');
    expect(catalog.displayName).toBe('Team Tools');
    expect(catalog.entries.map((entry) => entry.name)).toEqual(['review', 'remote', 'pinned']);
    expect(catalog.entries[0]).toMatchObject({
      source: { kind: 'relative', path: 'plugins/review', fallbackPath: 'review' },
      category: 'Code',
      dependencies: ['core', 'lint'],
    });
    expect(catalog.entries[1]).toMatchObject({
      source: {
        kind: 'git',
        ref: 'main',
        subPath: 'packages/remote',
      },
      category: 'Design & Sites',
    });
    expect(catalog.entries[2]?.source).toMatchObject({ kind: 'git', sha: 'a'.repeat(40) });
  });

  it('degrades a bad entry instead of the whole catalog', () => {
    const { catalog, diagnostics } = parseCatalog({
      name: 'mixed',
      plugins: [
        { name: 'good', source: './good' },
        { name: '../escape', source: './escape' },
        { name: 'duplicate', source: './duplicate' },
        { name: 'DUPLICATE', source: './duplicate-again' },
        { name: 'bad-source', source: 42 },
      ],
    });

    expect(catalog.entries.map((entry) => entry.name)).toEqual(['good', 'duplicate', 'bad-source']);
    expect(diagnostics).toEqual([
      { code: 'ENTRY_INVALID', index: 1 },
      { code: 'ENTRY_DUPLICATE', index: 3 },
      { code: 'ENTRY_SOURCE_INVALID', index: 4 },
    ]);
  });

  it('marks an explicitly unavailable entry', () => {
    const { catalog } = parseCatalog({
      name: 'policy',
      plugins: [
        {
          name: 'blocked',
          source: './blocked',
          policy: { installation: 'NOT_AVAILABLE' },
        },
      ],
    });

    expect(catalog.entries[0]?.unavailableReason).toBe('NOT_AVAILABLE');
  });

  it('rejects a catalog that is not an object or has no name', () => {
    expect(() => parseCatalog('[]')).toThrowError(/JSON object/u);
    expect(() => parseCatalog({ plugins: [] })).toThrowError(/no name/u);
    expect(() => parseCatalog({ name: 'no-plugins' })).toThrowError(/no plugin list/u);
  });
});
