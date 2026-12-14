import { describe, expect, it } from 'vitest';

import {
  GitRemote,
  isFullCommitSha,
  isSafeGitRef,
  normalizeRepositoryPath,
  splitRouteTail,
} from './git-remote.js';

describe('git remote parsing', () => {
  it('normalizes https clone URLs, browser pages and GitHub shorthand', () => {
    expect(GitRemote.parse('https://github.com/example/plugins.git')?.remote.identity()).toBe(
      'https://github.com/example/plugins',
    );
    expect(
      GitRemote.parse('https://github.com/example/plugins/tree/release/v2/plugins')?.route,
    ).toEqual({ kind: 'tree', tail: ['release', 'v2', 'plugins'] });
    expect(GitRemote.parse('example/plugins@main')).toMatchObject({
      ref: 'main',
      remote: { url: 'https://github.com/example/plugins.git' },
    });
  });

  it('accepts scp-like and ssh remotes without credentials', () => {
    expect(GitRemote.parse('git@example.com:team/plugins.git')).toMatchObject({
      remote: { transport: 'ssh', host: 'example.com', repositoryPath: 'team/plugins' },
    });
    expect(GitRemote.parse('https://user:secret@example.com/plugins.git')).toBeUndefined();
    expect(GitRemote.parse('https://user@example.com/plugins.git')).toBeUndefined();
    expect(GitRemote.parse('ext::sh -c touch% /tmp/pwn')).toBeUndefined();
  });

  it('refuses dot segments the URL parser would resolve', () => {
    expect(GitRemote.parse('https://example.com/a/../b.git')).toBeUndefined();
    expect(GitRemote.parse('https://example.com/a/./b.git')).toBeUndefined();
  });

  it('keeps observable git refs safe', () => {
    expect(isSafeGitRef('release/v2')).toBe(true);
    expect(isSafeGitRef('--upload-pack=evil')).toBe(false);
    expect(isSafeGitRef('main..evil')).toBe(false);
    expect(isFullCommitSha('a'.repeat(40))).toBe(true);
    expect(isFullCommitSha('a'.repeat(39))).toBe(false);
  });

  it('splits only routes settled from the common refs or a commit', () => {
    expect(splitRouteTail({ kind: 'tree', tail: ['main', 'plugins'] })).toEqual({
      ref: 'main',
      path: 'plugins',
    });
    expect(splitRouteTail({ kind: 'blob', tail: ['main', 'plugins', 'x.json'] })).toEqual({
      ref: 'main',
      path: 'plugins',
    });
    expect(splitRouteTail({ kind: 'tree', tail: ['release', 'v2', 'plugins'] })).toBeUndefined();
  });

  it('normalizes repository-relative directories', () => {
    expect(normalizeRepositoryPath('./a//b/')).toBe('a/b');
    expect(normalizeRepositoryPath('.')).toBe('');
    expect(normalizeRepositoryPath('../escape')).toBeUndefined();
    expect(normalizeRepositoryPath('/abs')).toBeUndefined();
    expect(normalizeRepositoryPath('C:/abs')).toBeUndefined();
  });
});
