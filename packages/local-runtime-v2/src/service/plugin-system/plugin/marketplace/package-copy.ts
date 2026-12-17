// Safe materialization of a marketplace entry into the install staging area.
//
// A catalog entry is untrusted input: its tree may contain symlinks that point
// at host files, hardlinks to inodes outside the package, FIFOs, or enough bytes
// to fill the disk. The package readers validate the manifest, not the tree, so
// this module validates the whole tree and copies only regular files it opened
// with O_NOFOLLOW.

import { constants as fsConstants } from 'node:fs';
import { lstat, mkdir, open, opendir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { PluginSystemError } from '../../errors.js';
import {
  computePluginDirectoryDigest,
  PLUGIN_PACKAGE_V1_LIMITS,
  type PluginPackagePathPolicy,
} from '../package/package-contract.js';

const SKIPPED_DIRECTORY = '.git';

export interface MarketplacePackageLimits {
  readonly maxFiles: number;
  readonly maxEntryCount: number;
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
}

const DEFAULT_LIMITS: MarketplacePackageLimits = {
  maxFiles: PLUGIN_PACKAGE_V1_LIMITS.maxFiles,
  maxEntryCount: PLUGIN_PACKAGE_V1_LIMITS.maxArchiveEntries,
  maxFileBytes: PLUGIN_PACKAGE_V1_LIMITS.maxFileBytes,
  maxTotalBytes: PLUGIN_PACKAGE_V1_LIMITS.maxTotalBytes,
};

function skipGit(relativePath: string): boolean {
  return relativePath === SKIPPED_DIRECTORY || relativePath.startsWith(`${SKIPPED_DIRECTORY}/`);
}

/**
 * Validates every entry before anything is copied: no symlink, no hardlink, no
 * special file, bounded count and bytes, and the path policy of the manifest
 * format. The digest result is discarded; the validation is the point.
 */
export async function validateMarketplacePackage(
  sourceRoot: string,
  policy: PluginPackagePathPolicy,
): Promise<void> {
  await computePluginDirectoryDigest(sourceRoot, {
    pathPolicy: policy,
    rejectHardlinks: true,
    exclude: skipGit,
  });
}

/** Copies a validated tree without ever following a link. */
export async function copyMarketplacePackage(
  sourceRoot: string,
  targetRoot: string,
  limits: MarketplacePackageLimits = DEFAULT_LIMITS,
): Promise<void> {
  let entries = 0;
  let files = 0;
  let totalBytes = 0;
  const walk = async (relativeDirectory: string): Promise<void> => {
    const sourceDirectory = relativeDirectory
      ? path.join(sourceRoot, ...relativeDirectory.split('/'))
      : sourceRoot;
    const handle = await opendir(sourceDirectory);
    for await (const child of handle) {
      const relativePath = relativeDirectory
        ? `${relativeDirectory}/${child.name}`
        : child.name;
      if (skipGit(relativePath)) continue;
      entries += 1;
      if (entries > limits.maxEntryCount) {
        throw copyError('TOO_MANY_ENTRIES', 'marketplace package has too many entries');
      }
      const source = path.join(sourceRoot, ...relativePath.split('/'));
      const target = path.join(targetRoot, ...relativePath.split('/'));
      const stat = await lstat(source);
      if (stat.isSymbolicLink()) {
        throw copyError('SYMLINK_NOT_ALLOWED', `${relativePath} is a symlink`);
      }
      if (stat.isDirectory()) {
        await mkdir(target, { recursive: true });
        await walk(relativePath);
        continue;
      }
      if (!stat.isFile()) {
        throw copyError('SPECIAL_ENTRY_NOT_ALLOWED', `${relativePath} has an unsupported kind`);
      }
      if (stat.nlink > 1) {
        throw copyError('HARDLINK_NOT_ALLOWED', `${relativePath} is a hardlink`);
      }
      if (stat.size > limits.maxFileBytes) {
        throw copyError('FILE_TOO_LARGE', `${relativePath} exceeds the file size limit`);
      }
      files += 1;
      if (files > limits.maxFiles) {
        throw copyError('TOO_MANY_FILES', 'marketplace package has too many files');
      }
      totalBytes += stat.size;
      if (totalBytes > limits.maxTotalBytes) {
        throw copyError('PACKAGE_TOO_LARGE', 'marketplace package exceeds the size limit');
      }
      // Open the real file, re-check it through the handle, then copy those
      // bytes: a path swapped after lstat cannot redirect the read.
      const fileHandle = await open(source, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0));
      try {
        const opened = await fileHandle.stat();
        if (!opened.isFile() || opened.nlink > 1 || opened.size > limits.maxFileBytes) {
          throw copyError('UNSAFE_ENTRY', `${relativePath} changed while being copied`);
        }
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, await fileHandle.readFile(), { mode: 0o600 });
      } finally {
        await fileHandle.close();
      }
    }
  };
  await mkdir(targetRoot, { recursive: true });
  await walk('');
}


function copyError(code: string, message: string): PluginSystemError {
  return new PluginSystemError(code, message);
}
