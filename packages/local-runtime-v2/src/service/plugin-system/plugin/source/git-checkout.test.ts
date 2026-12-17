import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveContainedSubPath } from './git-checkout.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('checkout subPath containment', () => {
  it('accepts a real nested directory and the root itself', async () => {
    const root = await mkdtemp(join(tmpdir(), 'checkout-subpath-'));
    roots.push(root);
    await mkdir(join(root, 'plugins', 'review'), { recursive: true });
    await writeFile(join(root, 'plugins', 'review', 'plugin.json'), '{}');

    expect(await resolveContainedSubPath(root, undefined)).toBe(root);
    expect(await resolveContainedSubPath(root, 'plugins/review')).toBe(
      join(root, 'plugins', 'review'),
    );
  });

  it('refuses a symlink directory escaping the checkout', async () => {
    const root = await mkdtemp(join(tmpdir(), 'checkout-subpath-'));
    const outside = await mkdtemp(join(tmpdir(), 'checkout-outside-'));
    roots.push(root, outside);
    await writeFile(join(outside, 'secret'), 'host secret');
    await symlink(outside, join(root, 'plugins'));

    await expect(resolveContainedSubPath(root, 'plugins')).rejects.toMatchObject({
      category: 'PATH_NOT_FOUND',
    });
    await expect(resolveContainedSubPath(root, 'plugins/sub')).rejects.toMatchObject({
      category: 'PATH_NOT_FOUND',
    });
  });

  it('refuses traversal and missing paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'checkout-subpath-'));
    roots.push(root);

    await expect(resolveContainedSubPath(root, '../escape')).rejects.toMatchObject({
      category: 'PATH_NOT_FOUND',
    });
    await expect(resolveContainedSubPath(root, 'missing/dir')).rejects.toMatchObject({
      category: 'PATH_NOT_FOUND',
    });
  });
});
