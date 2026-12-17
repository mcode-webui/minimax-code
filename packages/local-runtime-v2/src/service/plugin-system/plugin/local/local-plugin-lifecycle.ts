import { realpath } from 'node:fs/promises';
import path from 'node:path';

import {
  LOCAL_PLUGIN_MARKETPLACE,
  samePluginId,
  type PluginId,
} from '@mavis/shared';

import type {
  PluginSnapshotBuildInputs,
  PluginSnapshotBuildOptions,
} from '../../contracts.js';
import { PluginSystemError } from '../../errors.js';
import type { PluginPublicationOptions } from '../../publication.js';
import {
  deferred,
  findInstalledLocalPlugin,
  findLocalPlugin,
  ignoreFailure,
  runAllFinally,
  type LocalPluginSelector,
} from '../../plugin-system-helpers.js';
import type { PluginPackageStorage } from '../runtime/package-storage.js';
import type { SqlitePluginRepository } from '../runtime/repository.js';
import type { PluginSnapshot } from '../runtime/snapshot-builder.js';
import type { ReadPluginPackage } from '../package/types.js';
import { PluginLinkRegistry, type PluginLinkRecord } from './plugin-links.js';
import { assertInstallablePluginId, installDirectoryName } from './install-directory.js';
import {
  assertInstallableLocalPackage,
  assertLinkableLocalPackage,
} from './local-plugin-install.js';

export interface LocalPreparedPackage {
  readonly stagingRoot: string;
  readonly plugin: ReadPluginPackage;
  discard(): Promise<void>;
}

export interface LocalPackageHook {
  commit?(rootPath: string): Promise<void> | void;
  rollback?(): Promise<void> | void;
}

export interface AcceptLocalPackageOptions {
  readonly id: PluginId;
  readonly replacing?: boolean;
  readonly hook?: LocalPackageHook;
}

export interface LocalInstalledPlugin {
  readonly id: PluginId;
  readonly ownership: 'owned' | 'linked';
  readonly rootPath: string;
  readonly manifestName: string;
  readonly version?: string;
  readonly contentDigest: string;
  readonly enabled?: boolean;
  readonly unavailableReason?: 'SOURCE_MISSING';
}

export interface LocalLinkInput {
  readonly id: PluginId;
  readonly rootPath: string;
  readonly manifest?: Record<string, unknown>;
}

export interface LocalPluginLifecycleHost {
  readonly dataDir: string;
  readonly repository: Pick<
    SqlitePluginRepository,
    'isLocalPluginEnabled' | 'setLocalPluginEnabled'
  >;
  readonly packageStorage: Pick<
    PluginPackageStorage,
    'links' | 'stageAcceptedLocalRoot' | 'acceptImportedLocalRoot'
  >;
  admit(): Promise<void>;
  runExclusive<T>(operation: () => Promise<T>): Promise<T>;
  readInputs(): Promise<PluginSnapshotBuildInputs>;
  project(inputs: PluginSnapshotBuildInputs): PluginSnapshot;
  buildPublication(
    inputs: PluginSnapshotBuildInputs,
    buildOptions: PluginSnapshotBuildOptions,
  ): PluginSnapshot;
  publish(next: PluginSnapshot, options: PluginPublicationOptions): Promise<void>;
  readProjection(): Promise<Pick<PluginSnapshot, 'localPlugins'>>;
  recordMutation(): void;
  recordLocalRemoval?(name: string): void;
  linksChanged(): void;
  pluginRemoved(id: PluginId): void;
  pluginDeactivated?(pluginName: string): void;
}

/**
 * LOCAL Plugin mutations addressed by PluginId, ported from Desktop's
 * `plugin/local/local-plugin-lifecycle`. Each one runs in the PluginSystem
 * operation queue and commits or rolls back with one snapshot publication.
 * Owned roots live below `${dataDir}/plugins`; linked roots are registered
 * folders that are only ever read.
 */
export class LocalPluginLifecycle {
  constructor(private readonly host: LocalPluginLifecycleHost) {}

  async setEnabled(
    selector: LocalPluginSelector,
    enabled: boolean,
  ): Promise<{ readonly installExists: boolean; readonly enabled: boolean }> {
    await this.host.admit();
    return this.host.runExclusive(async () => {
      const inputs = await this.host.readInputs();
      const target = findLocalPlugin(this.host.project(inputs), selector);
      if (!target) {
        throw new PluginSystemError('PLUGIN_NOT_FOUND', 'local Plugin is not installed');
      }
      const { rootPath } = target;
      const prior = this.host.repository.isLocalPluginEnabled(rootPath);
      const next = this.host.buildPublication(inputs, {
        localEnabledOverrides: new Map([[rootPath, enabled]]),
      });
      await this.host.publish(next, {
        completion: deferred(),
        commit: async () => this.host.repository.setLocalPluginEnabled(rootPath, enabled),
        rollback: async () => this.host.repository.setLocalPluginEnabled(rootPath, prior),
      });
      this.host.recordMutation();
      if (!enabled) this.host.pluginDeactivated?.(target.name);
      return { installExists: true, enabled };
    });
  }

  async uninstallLocal(
    selector: LocalPluginSelector,
  ): Promise<{ readonly installExists: boolean; readonly enabled: boolean }> {
    await this.remove(selector);
    return { installExists: false, enabled: false };
  }

  uninstall(id: PluginId): Promise<boolean> {
    return this.remove({ name: id.name, marketplace: id.marketplace });
  }

  async acceptOwned(
    prepared: LocalPreparedPackage,
    options: AcceptLocalPackageOptions,
  ): Promise<LocalInstalledPlugin> {
    return (await this.acceptPreparedPackage(prepared, options)).installed;
  }

  /** Accepts a verified Work Share staging root as `<name>@local`; failure restores the replaced copy. */
  async acceptSharedPackage(input: {
    readonly stagingRoot: string;
    readonly plugin: ReadPluginPackage;
    readonly overwrite: boolean;
    readonly commit?: (rootPath: string) => Promise<void> | void;
    readonly rollback?: () => Promise<void> | void;
  }): Promise<ReadPluginPackage> {
    const accepted = await this.acceptPreparedPackage(
      {
        stagingRoot: input.stagingRoot,
        plugin: input.plugin,
        discard: async () => undefined,
      },
      {
        id: { name: input.plugin.name, marketplace: LOCAL_PLUGIN_MARKETPLACE },
        replacing: input.overwrite,
        ...(input.commit || input.rollback
          ? {
              hook: {
                ...(input.commit ? { commit: input.commit } : {}),
                ...(input.rollback ? { rollback: input.rollback } : {}),
              },
            }
          : {}),
      },
    );
    return accepted.plugin;
  }

  /**
   * Accepts a staged package as an owned root and publishes it. With
   * `replacing`, the installed copy of the same PluginId is staged out and the
   * new package takes its directory and enabled state in the same publication;
   * a failure restores both and rolls `hook` back. Always discards the staging
   * container.
   */
  async acceptPreparedPackage(
    prepared: LocalPreparedPackage,
    options: AcceptLocalPackageOptions,
  ): Promise<{ readonly installed: LocalInstalledPlugin; readonly plugin: ReadPluginPackage }> {
    try {
      assertInstallablePluginId(options.id);
      assertInstallableLocalPackage(prepared.plugin);
      await this.host.admit();
      return await this.host.runExclusive(() => this.acceptExclusive(prepared, options));
    } finally {
      await ignoreFailure(prepared.discard());
    }
  }

  async link(input: LocalLinkInput): Promise<LocalInstalledPlugin> {
    assertInstallablePluginId(input.id);
    await this.host.admit();
    return this.host.runExclusive(async () => {
      const rootPath = await canonicalLinkRoot(input.rootPath, this.host.dataDir);
      await assertLinkableLocalPackage(rootPath, this.host.dataDir, input.manifest);
      const links = this.host.packageStorage.links;
      const records = await links.read();
      const current = this.host.project(await this.host.readInputs());
      if (
        findInstalledLocalPlugin(current, input.id) ||
        records.some(
          (record) => samePluginId(record.id, input.id) || record.rootPath === rootPath,
        )
      ) {
        throw new PluginSystemError('PLUGIN_ALREADY_EXISTS', 'Plugin is already installed');
      }
      const record: PluginLinkRecord = {
        id: input.id,
        rootPath,
        ...(input.manifest ? { manifest: input.manifest } : {}),
      };
      await links.write([...records, record]);
      try {
        const nextInputs = await this.host.readInputs();
        const linked = nextInputs.localPackages.find(
          (entry) =>
            entry.plugin.rootPath === rootPath &&
            entry.unavailableReason === undefined &&
            samePluginId(entry.id ?? localId(entry.plugin.name), input.id),
        );
        if (!linked) {
          throw new PluginSystemError('PLUGIN_IMPORT_INVALID', 'Linked Plugin was not readable');
        }
        await this.host.publish(this.host.buildPublication(nextInputs, {}), {
          completion: deferred(),
          commit: async () => this.host.repository.setLocalPluginEnabled(rootPath, true),
          rollback: () => links.write(records),
        });
        this.host.recordMutation();
        return installedFromInput({ ...linked, id: input.id, ownership: 'linked' }, true);
      } catch (error) {
        await ignoreFailure(links.write(records));
        throw error;
      } finally {
        this.host.linksChanged();
      }
    });
  }

  async listInstalled(): Promise<readonly LocalInstalledPlugin[]> {
    const snapshot = await this.host.readProjection();
    return snapshot.localPlugins.map(installedLocalPlugin);
  }

  /** Returns whether a Plugin or a stale link registration was removed. */
  async remove(selector: LocalPluginSelector): Promise<boolean> {
    await this.host.admit();
    return this.host.runExclusive(async () => {
      const inputs = await this.host.readInputs();
      const target = findLocalPlugin(this.host.project(inputs), selector);
      if (target) {
        await this.publishRemoval(inputs, target);
        this.host.pluginRemoved(target.id);
        this.host.pluginDeactivated?.(target.name);
        return true;
      }
      if (typeof selector === 'string' || selector.marketplace === undefined) return false;
      const id = { name: selector.name, marketplace: selector.marketplace };
      const forgotten = await this.forgetLink(id);
      if (forgotten) this.host.pluginRemoved(id);
      return forgotten;
    });
  }

  private async publishRemoval(
    inputs: PluginSnapshotBuildInputs,
    target: PluginSnapshot['localPlugins'][number],
  ): Promise<void> {
    const { rootPath } = target;
    const prior = this.host.repository.isLocalPluginEnabled(rootPath);
    const removal =
      target.ownership === 'linked'
        ? await this.linkRemoval(target.id)
        : this.ownedRemoval(rootPath);
    const next = this.host.buildPublication(inputs, {
      excludedLocalRoots: new Set([rootPath]),
    });
    try {
      await this.host.publish(next, {
        completion: deferred(),
        commit: async () => {
          await removal.commit();
          this.host.repository.setLocalPluginEnabled(rootPath, true);
        },
        rollback: async () => {
          try {
            this.host.repository.setLocalPluginEnabled(rootPath, prior);
          } finally {
            await removal.rollback();
          }
        },
        finalize: removal.finalize,
      });
      this.host.recordMutation();
      if (target.id.marketplace === LOCAL_PLUGIN_MARKETPLACE) {
        recordShareProvenanceRemoval(this.host, target.id.name);
      }
    } finally {
      if (target.ownership === 'linked') this.host.linksChanged();
    }
  }

  /** Owned roots move to the uninstall quarantine and are deleted after publication. */
  private ownedRemoval(rootPath: string): {
    readonly commit: () => Promise<void>;
    readonly rollback: () => Promise<void>;
    readonly finalize: () => Promise<void>;
  } {
    let staged: Awaited<ReturnType<PluginPackageStorage['stageAcceptedLocalRoot']>> | undefined;
    return {
      commit: async () => {
        staged = await this.host.packageStorage.stageAcceptedLocalRoot(rootPath);
      },
      rollback: async () => staged?.restore(),
      finalize: async () => staged?.discard(),
    };
  }

  /** Linked roots only lose their registration; their folder is never touched. */
  private async linkRemoval(id: PluginId): Promise<{
    readonly commit: () => Promise<void>;
    readonly rollback: () => Promise<void>;
    readonly finalize: () => Promise<void>;
  }> {
    const links = this.host.packageStorage.links;
    const previous = await links.read();
    return {
      commit: () =>
        links.write(previous.filter((record) => !samePluginId(record.id, id))),
      rollback: () => links.write(previous),
      finalize: async () => undefined,
    };
  }

  /** A registration whose folder never produced a readable Plugin is not in the snapshot. */
  private async forgetLink(id: PluginId): Promise<boolean> {
    const links = this.host.packageStorage.links;
    const records = await links.read();
    const remaining = records.filter((record) => !samePluginId(record.id, id));
    if (remaining.length === records.length) return false;
    await links.write(remaining);
    this.host.recordMutation();
    this.host.linksChanged();
    return true;
  }

  private async acceptExclusive(
    prepared: LocalPreparedPackage,
    options: AcceptLocalPackageOptions,
  ): Promise<{ readonly installed: LocalInstalledPlugin; readonly plugin: ReadPluginPackage }> {
    const { id, hook } = options;
    const replaced = await this.replacementTarget(id, options.replacing === true);
    const enabled = replaced
      ? this.host.repository.isLocalPluginEnabled(replaced.rootPath)
      : true;
    const moves = new PackageMoves(this.host.packageStorage);
    try {
      const rootPath = await moves.moveIntoPlace(
        prepared.stagingRoot,
        replaced ? path.basename(replaced.rootPath) : installDirectoryName(id),
        replaced?.rootPath,
      );
      const nextInputs = await this.host.readInputs();
      const imported = nextInputs.localPackages.find(
        (entry) => entry.plugin.rootPath === rootPath,
      );
      if (
        !imported ||
        !samePluginId(imported.id ?? localId(imported.plugin.name), id)
      ) {
        throw new PluginSystemError(
          'PLUGIN_IMPORT_INVALID',
          'Imported Plugin was not readable',
        );
      }
      await this.host.publish(
        this.host.buildPublication(nextInputs, {
          localEnabledOverrides: new Map([[rootPath, enabled]]),
        }),
        {
          completion: deferred(),
          commit: async () => {
            this.host.repository.setLocalPluginEnabled(rootPath, enabled);
            await hook?.commit?.(rootPath);
          },
          rollback: () =>
            runAllFinally([
              async () => {
                await hook?.rollback?.();
              },
              () => moves.restore(),
            ]),
          finalize: () => moves.discardReplaced(),
        },
      );
      this.host.recordMutation();
      return {
        installed: installedFromInput({ ...imported, id, ownership: 'owned' }, enabled),
        plugin: imported.plugin,
      };
    } catch (error) {
      await ignoreFailure(moves.restore());
      throw error;
    }
  }

  /** The installed copy a replacement swaps out; a fresh install must not collide. */
  private async replacementTarget(
    id: PluginId,
    replacing: boolean,
  ): Promise<PluginSnapshot['localPlugins'][number] | undefined> {
    const current = this.host.project(await this.host.readInputs());
    const existing = findInstalledLocalPlugin(current, id);
    if (!replacing) {
      if (existing || (await this.isLinked(id))) {
        throw new PluginSystemError('PLUGIN_ALREADY_EXISTS', 'Plugin is already installed');
      }
      return undefined;
    }
    if (!existing) {
      throw new PluginSystemError('PLUGIN_NOT_FOUND', 'local Plugin is not installed');
    }
    if (existing.ownership === 'linked') {
      throw new PluginSystemError(
        'PLUGIN_UPDATE_UNSUPPORTED',
        'linked Plugins load in place',
      );
    }
    return existing;
  }

  private async isLinked(id: PluginId): Promise<boolean> {
    return (await this.host.packageStorage.links.read()).some((record) =>
      samePluginId(record.id, id),
    );
  }
}

/**
 * Directory moves of one acceptance: the replaced copy goes to the uninstall
 * quarantine, then the staged package takes the target directory. `restore`
 * undoes both in reverse order and is safe to call more than once.
 */
class PackageMoves {
  private staged: Awaited<ReturnType<PluginPackageStorage['stageAcceptedLocalRoot']>> | undefined;
  private accepted:
    | Awaited<ReturnType<PluginPackageStorage['acceptImportedLocalRoot']>>
    | undefined;

  constructor(
    private readonly storage: Pick<
      PluginPackageStorage,
      'stageAcceptedLocalRoot' | 'acceptImportedLocalRoot'
    >,
  ) {}

  async moveIntoPlace(
    stagingRoot: string,
    directoryName: string,
    replacedRoot: string | undefined,
  ): Promise<string> {
    if (replacedRoot) {
      this.staged = await this.storage.stageAcceptedLocalRoot(replacedRoot);
    }
    this.accepted = await this.storage.acceptImportedLocalRoot(stagingRoot, directoryName);
    return this.accepted.rootPath;
  }

  restore(): Promise<void> {
    return runAllFinally([() => this.accepted?.restore(), () => this.staged?.restore()]);
  }

  async discardReplaced(): Promise<void> {
    await this.staged?.discard();
  }
}

/** Installer view of a projected local Plugin. */
export function installedLocalPlugin(
  plugin: PluginSnapshot['localPlugins'][number],
): LocalInstalledPlugin {
  return {
    id: plugin.id,
    ownership: plugin.ownership,
    rootPath: plugin.rootPath,
    manifestName: plugin.name,
    ...(plugin.version ? { version: plugin.version } : {}),
    contentDigest: plugin.contentDigest,
    enabled: plugin.enabled,
    ...(plugin.unavailableReason === 'SOURCE_MISSING'
      ? { unavailableReason: plugin.unavailableReason }
      : {}),
  };
}

function installedFromInput(
  entry: PluginSnapshotBuildInputs['localPackages'][number],
  enabled: boolean,
): LocalInstalledPlugin {
  const id = entry.id ?? localId(entry.plugin.name);
  return {
    id,
    ownership: entry.ownership ?? 'owned',
    rootPath: entry.plugin.rootPath,
    manifestName: entry.plugin.name,
    ...(entry.plugin.version ? { version: entry.plugin.version } : {}),
    contentDigest: entry.contentDigest,
    enabled,
  };
}

function localId(name: string): PluginId {
  return { name, marketplace: LOCAL_PLUGIN_MARKETPLACE };
}

/** A linked root is an existing absolute folder outside the owned Plugin directory. */
async function canonicalLinkRoot(rootPath: string, dataDir: string): Promise<string> {
  if (!path.isAbsolute(rootPath)) {
    throw new PluginSystemError('PLUGIN_LINK_INVALID', 'linked Plugin folder must be absolute');
  }
  let canonical: string;
  try {
    canonical = await realpath(rootPath);
  } catch {
    throw new PluginSystemError('PLUGIN_SOURCE_MISSING', 'linked Plugin folder does not exist');
  }
  const ownedRoot = path.join(dataDir, 'plugins');
  let canonicalOwnedRoot = path.resolve(ownedRoot);
  try {
    canonicalOwnedRoot = await realpath(ownedRoot);
  } catch {
    // Not created yet: the resolved path is the future owned root.
  }
  if (overlaps(canonicalOwnedRoot, canonical)) {
    throw new PluginSystemError(
      'PLUGIN_LINK_INVALID',
      'linked Plugin folder overlaps the installed Plugin directory',
    );
  }
  return canonical;
}

function overlaps(left: string, right: string): boolean {
  const inside = (root: string, candidate: string): boolean => {
    const relative = path.relative(root, candidate);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  };
  return inside(left, right) || inside(right, left);
}

/**
 * Share provenance is display-only and the removal is already committed, so a
 * failed cleanup is ignored instead of turning a finished uninstall into an error.
 */
function recordShareProvenanceRemoval(host: LocalPluginLifecycleHost, name: string): void {
  try {
    host.recordLocalRemoval?.(name);
  } catch {
    // Provenance cleanup is best effort after a committed uninstall.
  }
}
