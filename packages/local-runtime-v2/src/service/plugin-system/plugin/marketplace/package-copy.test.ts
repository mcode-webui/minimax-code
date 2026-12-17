import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  copyMarketplacePackage,
  validateMarketplacePackage,
} from './package-copy.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'marketplace-copy-'));
  roots.push(root);
  return root;
}

async function packageRoot(files: Record<string, string>): Promise<string> {
  const root = await tempRoot();
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, ...relative.split('/'));
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

describe('marketplace package materialization', () => {
  it('validates and copies a regular tree, skipping .git', async () => {
    const source = await packageRoot({
      'plugin.json': '{}',
      'skills/a/SKILL.md': 'a',
      '.git/config': 'ignored',
    });
    const target = await tempRoot();

    await validateMarketplacePackage(source, 'agent-plugin');
    await copyMarketplacePackage(source, join(target, 'package'));

    const { readFile, access } = await import('node:fs/promises');
    expect(await readFile(join(target, 'package', 'skills/a/SKILL.md'), 'utf8')).toBe('a');
    await expect(access(join(target, 'package', '.git'))).rejects.toThrow();
  });

  it('refuses a symlink instead of following it', async () => {
    const source = await packageRoot({ 'plugin.json': '{}' });
    const outside = await tempRoot();
    await writeFile(join(outside, 'secret'), 'host secret');
    await symlink(join(outside, 'secret'), join(source, 'leak'));

    await expect(validateMarketplacePackage(source, 'agent-plugin')).rejects.toMatchObject({
      code: 'SYMLINK_NOT_ALLOWED',
    });
    const target = await tempRoot();
    await expect(
      copyMarketplacePackage(source, join(target, 'package')),
    ).rejects.toMatchObject({ code: 'SYMLINK_NOT_ALLOWED' });
    // The staging root may exist, but nothing from the package was copied.
    const { readdir } = await import('node:fs/promises');
    expect(await readdir(join(target, 'package'))).toEqual([]);
  });

  it('refuses a directory symlink and a hardlink', async () => {
    const source = await packageRoot({ 'plugin.json': '{}' });
    const outside = await tempRoot();
    await writeFile(join(outside, 'secret'), 'host secret');
    await symlink(outside, join(source, 'linked-dir'));

    await expect(validateMarketplacePackage(source, 'agent-plugin')).rejects.toMatchObject({
      code: 'SYMLINK_NOT_ALLOWED',
    });

    const hardlinkSource = await packageRoot({ 'plugin.json': '{}', 'shared.txt': 'x' });
    const { link } = await import('node:fs/promises');
    await link(join(hardlinkSource, 'shared.txt'), join(hardlinkSource, 'copy.txt'));
    await expect(
      validateMarketplacePackage(hardlinkSource, 'agent-plugin'),
    ).rejects.toMatchObject({ code: 'HARDLINK_NOT_ALLOWED' });
  });

  it('refuses a special file', async () => {
    const source = await packageRoot({ 'plugin.json': '{}' });
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    await promisify(execFile)('mkfifo', [join(source, 'pipe')]);

    await expect(validateMarketplacePackage(source, 'agent-plugin')).rejects.toMatchObject({
      code: 'SPECIAL_ENTRY_NOT_ALLOWED',
    });
  });

  it('enforces file and total limits while copying', async () => {
    const source = await packageRoot({ 'big.txt': '0123456789' });
    const target = await tempRoot();
    await expect(
      copyMarketplacePackage(source, join(target, 'package'), {
        maxFiles: 10,
        maxEntryCount: 10,
        maxFileBytes: 4,
        maxTotalBytes: 100,
      }),
    ).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });

    await expect(
      copyMarketplacePackage(source, join(target, 'package-2'), {
        maxFiles: 10,
        maxEntryCount: 10,
        maxFileBytes: 100,
        maxTotalBytes: 4,
      }),
    ).rejects.toMatchObject({ code: 'PACKAGE_TOO_LARGE' });
  });
});
