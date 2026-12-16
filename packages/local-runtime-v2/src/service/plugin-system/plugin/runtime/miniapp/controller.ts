import {
  normalizeMiniAppPreparationError,
  type PendingPluginPublication,
  type PluginPublicationOptions,
  type PreparedPluginPublication,
} from '../../../publication.js';
import type {
  AvailableMiniAppDefinition,
  PluginSnapshotBuildInputs,
  PluginSnapshotBuildOptions,
  WorkspaceMiniAppInitializationResult,
} from '../../../contracts.js';
import { PluginSystemError } from '../../../errors.js';
import { deferred, ignoreFailure } from '../../../plugin-system-helpers.js';
import { PluginNameReservation } from '../../import/plugin-name-reservation.js';
import type { PluginPackageStorage } from '../package-storage.js';
import { buildPluginSnapshotFromInputs } from '../snapshot-inputs.js';
import type {
  PluginCapabilityReservations,
  PluginSnapshot,
  PluginSnapshotBuilder,
} from '../snapshot-builder.js';
import { activateAvailableMiniApp, type MiniAppActivationInput } from './activation.js';
import {
  listEnabledMiniAppDefinitions,
  listInstalledMiniAppDefinitions,
  listAcceptedMiniApps,
  miniAppCandidateFromPackage,
  sameMiniAppCandidate,
  type AcceptedMiniApp,
  type MiniAppDefinition,
  type PluginMiniAppCandidate,
} from './candidate.js';
import {
  attachSupervisedMiniAppPublication,
  isSupervisedBusyError,
  normalizeSupervisedPreparationError,
  type MiniAppPublicationAttachment,
  SupervisedMiniAppPublicationParticipant,
} from './publication.js';
import { projectColdMiniAppPublication, type MiniAppSnapshotBuildContext } from './projection.js';
import {
  createMiniAppPermissionSwitches,
  findMiniAppPermissionTarget,
  miniAppPermissionList,
  type MiniAppPermissionDenial,
  type MiniAppPermissionListResult,
  type MiniAppPermissionSwitches,
  type MiniAppPermissionTarget,
} from './permissions.js';
import type { MiniAppPermissionSource } from '../repository.js';
import { restartSupervisedMiniAppPublication, type MiniAppRestartInput } from './restart.js';
import { classifyMiniAppCandidateChange } from '../../../../miniapp/index.js';

interface PluginMiniAppPublicationHost {
  readonly currentSnapshot: PluginSnapshot;
  initialize(): Promise<void>;
  assertUsable(): void;
  runExclusive<T>(operation: () => Promise<T>): Promise<T>;
}

/** Owns the MiniApp-specific facade while PluginSystem retains the generic transaction. */
export class PluginMiniAppPublicationController {
  private participantValue: SupervisedMiniAppPublicationParticipant | undefined;
  private readonly buildContexts = new WeakMap<PluginSnapshot, MiniAppSnapshotBuildContext>();

  constructor(
    private readonly options: {
      readonly host: PluginMiniAppPublicationHost;
      readonly packageStorage: Pick<
        PluginPackageStorage,
        | 'initializeWorkspaceMiniApp'
        | 'materializeMiniAppRuntimePackage'
        | 'readLocalMiniAppPackageRoot'
        | 'scanLocalPackages'
        | 'stageWorkspaceMiniAppCandidate'
      >;
      readonly builder: PluginSnapshotBuilder;
      readonly isLocalEnabled: (root: string) => boolean;
      readonly recordReservations: (
        snapshot: PluginSnapshot,
        reservations: PluginCapabilityReservations,
      ) => void;
      readonly initializeStarted: () => boolean;
      readonly isDisposed: () => boolean;
      readonly getDesiredSnapshot: () => PluginSnapshot;
      readonly setDesiredSnapshot: (snapshot: PluginSnapshot) => void;
      readonly preparePublication: (
        snapshot: PluginSnapshot,
        options: PluginPublicationOptions,
      ) => Promise<PendingPluginPublication>;
      readonly queuePublication: (publication: PendingPluginPublication) => void;
      readonly readAvailableSnapshot: () => Promise<PluginSnapshot>;
      readonly readOfficialInstallations: () => Promise<
        readonly { readonly name: string; readonly installed: boolean }[]
      >;
      readonly readSnapshotBuildInputs: () => Promise<PluginSnapshotBuildInputs>;
      readonly recordLocalMutation: () => void;
      /** The persisted switches; writes stay here so a stored decision is one operation. */
      readonly miniAppPermissions: {
        listDisabledMiniAppPermissions(
          pluginId: string,
          source: MiniAppPermissionSource,
        ): ReadonlySet<string>;
        /** Present on the SQLite store: another runtime's writes become visible through it. */
        listMiniAppPermissionDenials?(): readonly MiniAppPermissionDenial[];
        setMiniAppPermissionEnabled(
          pluginId: string,
          source: MiniAppPermissionSource,
          permission: string,
          enabled: boolean,
        ): void;
        deleteMiniAppPermissions(pluginId: string, source: MiniAppPermissionSource): void;
      };
    },
  ) {
    this.nameReservation = new PluginNameReservation({
      readOfficialInstallations: options.readOfficialInstallations,
      readLocalPackages: () => options.packageStorage.scanLocalPackages(),
      isLocalEnabled: options.isLocalEnabled,
    });
    this.permissionSwitchesValue = createMiniAppPermissionSwitches({
      store: options.miniAppPermissions,
      snapshots: () => [options.host.currentSnapshot],
    });
    if (typeof options.miniAppPermissions.listMiniAppPermissionDenials === 'function') {
      this.permissionDenials = this.readPermissionDenials();
      this.permissionPoll = setInterval(() => this.pollPermissionChanges(), 250);
      this.permissionPoll.unref?.();
    }
  }

  private readonly nameReservation: PluginNameReservation;
  private readonly permissionSwitchesValue: MiniAppPermissionSwitches;
  private permissionDenials: Map<string, MiniAppPermissionDenial> | undefined;
  private permissionPoll: ReturnType<typeof setInterval> | undefined;

  /** The switches every gateway reads; a change published here reaches them all. */
  get permissionSwitches(): MiniAppPermissionSwitches {
    return this.permissionSwitchesValue;
  }

  get participant(): SupervisedMiniAppPublicationParticipant | undefined {
    return this.participantValue;
  }

  attach(input: MiniAppPublicationAttachment): void {
    this.participantValue = attachSupervisedMiniAppPublication({
      current: this.participantValue,
      initializeStarted: this.options.initializeStarted(),
      supervisor: input.supervisor,
    });
  }

  async restart(input: MiniAppRestartInput): Promise<void> {
    this.requireParticipant();
    const host = this.options.host;
    await restartSupervisedMiniAppPublication(input, {
      initialize: () => host.initialize(),
      assertUsable: () => host.assertUsable(),
      runExclusive: (operation) => host.runExclusive(operation),
      currentSnapshot: () => host.currentSnapshot,
      setDesiredSnapshot: this.options.setDesiredSnapshot,
      prepare: (snapshot, options) => this.prepareSnapshotPublication(snapshot, options),
    });
  }

  /**
   * Restarts an accepted official Mini App on the newest available package.
   *
   * `activate` already resolves the newest package; this method's job is to say
   * *no* when there is nothing to update, so a client can tell "updated" from
   * "was already current" instead of restarting a running app on the same files.
   */
  async applyUpdate(input: MiniAppRestartInput): Promise<void> {
    this.requireParticipant();
    input.signal?.throwIfAborted();
    const accepted = this.listAcceptedMiniApps().find(
      ({ candidate }) => candidate.pluginId === input.pluginId,
    );
    const available = (await this.listAvailableDefinitions()).find(
      ({ candidate }) => candidate.pluginId === input.pluginId,
    );
    if (!available) {
      throw new PluginSystemError(
        'MINIAPP_NOT_AVAILABLE',
        'Enabled MiniApp definition is not available',
      );
    }
    if (
      !accepted ||
      accepted.source !== 'official' ||
      available.source !== 'official' ||
      sameMiniAppCandidate(accepted.candidate, available.candidate)
    ) {
      throw new PluginSystemError('MINIAPP_NO_UPDATE', 'Mini App has no pending update');
    }
    await this.activate({
      pluginId: input.pluginId,
      ...(input.signal ? { signal: input.signal } : {}),
    });
  }

  listAcceptedMiniApps(): readonly AcceptedMiniApp[] {
    return listAcceptedMiniApps(this.options.host.currentSnapshot);
  }

  isAcceptedMiniAppRunning(pluginId: string): boolean {
    const accepted = this.listAcceptedMiniApps().find(
      ({ candidate }) => candidate.pluginId === pluginId,
    );
    return accepted
      ? (this.participantValue?.isAcceptedCandidateRunning(accepted.candidate) ?? false)
      : false;
  }

  /** One package's declared items with their stored switches. */
  async permissionList(pluginId: string): Promise<MiniAppPermissionListResult> {
    return this.permissionListFor(await this.requirePermissionTarget(pluginId));
  }

  /**
   * Stores one decision and tells the gateways.
   *
   * Only a declared item can be switched: an id the package never asked for is a client mistake, not
   * a permission to grant. Writing the stored value again changes nothing and publishes nothing,
   * because the gateways already hold it.
   */
  async setPermission(input: {
    readonly pluginId: string;
    readonly permission: string;
    readonly enabled: boolean;
  }): Promise<MiniAppPermissionListResult> {
    const target = await this.requirePermissionTarget(input.pluginId);
    if (!target.declared.includes(input.permission)) {
      throw new PluginSystemError(
        'MINIAPP_PERMISSION_UNKNOWN',
        'Mini App does not declare this permission',
      );
    }
    const disabled = this.options.miniAppPermissions.listDisabledMiniAppPermissions(
      target.pluginId,
      target.source,
    );
    const stored = !disabled.has(input.permission);
    if (stored !== input.enabled) {
      this.options.miniAppPermissions.setMiniAppPermissionEnabled(
        target.pluginId,
        target.source,
        input.permission,
        input.enabled,
      );
      this.recordPermissionDenial(
        {
          pluginId: target.pluginId,
          source: target.source,
          permission: input.permission,
        },
        input.enabled,
      );
      this.permissionSwitchesValue.publish({
        pluginId: target.pluginId,
        permission: input.permission,
        enabled: input.enabled,
      });
    }
    return this.permissionListFor(target);
  }

  /** Called after an explicit uninstall: a reinstalled package starts with every item enabled. */
  forgetPermissions(pluginId: string, source: MiniAppPermissionSource): void {
    this.options.miniAppPermissions.deleteMiniAppPermissions(pluginId, source);
    if (this.permissionDenials) {
      for (const [key, entry] of this.permissionDenials) {
        if (entry.pluginId === pluginId && entry.source === source) {
          this.permissionDenials.delete(key);
        }
      }
    }
  }

  private readPermissionDenials(): Map<string, MiniAppPermissionDenial> | undefined {
    const list = this.options.miniAppPermissions.listMiniAppPermissionDenials;
    if (typeof list !== 'function') return undefined;
    try {
      return new Map(
        list
          .call(this.options.miniAppPermissions)
          .map((entry) => [permissionDenialKey(entry), entry]),
      );
    } catch {
      return undefined;
    }
  }

  /**
   * Publishes permission decisions another runtime committed to the shared database.
   *
   * The in-process `publish` is synchronous; only a database reader sees a second runtime's write.
   * Comparing the whole denial set avoids replaying a decision this runtime already published
   * itself and emits one enable/disable change for each switch that actually moved.
   */
  private pollPermissionChanges(): void {
    const next = this.readPermissionDenials();
    if (!next) return;
    // A failed initial read leaves no baseline: publish every current denial so
    // calls admitted before recovery cannot outlive a concurrent revocation.
    const previous = this.permissionDenials ?? new Map<string, MiniAppPermissionDenial>();
    this.permissionDenials = next;
    const changes: MiniAppPermissionDenial[] = [];
    for (const [key, entry] of next) {
      if (!previous.has(key)) changes.push(entry);
    }
    for (const [key, entry] of previous) {
      if (!next.has(key)) changes.push(entry);
    }
    for (const entry of changes) {
      const denied = next.has(permissionDenialKey(entry));
      this.permissionSwitchesValue.publish({
        pluginId: entry.pluginId,
        permission: entry.permission,
        enabled: !denied,
      });
    }
  }

  private recordPermissionDenial(
    entry: MiniAppPermissionDenial,
    enabled: boolean,
  ): void {
    if (!this.permissionDenials) return;
    const key = permissionDenialKey(entry);
    if (enabled) this.permissionDenials.delete(key);
    else this.permissionDenials.set(key, entry);
  }

  private permissionListFor(target: MiniAppPermissionTarget): MiniAppPermissionListResult {
    return miniAppPermissionList({
      pluginId: target.pluginId,
      source: target.source,
      declared: target.declared,
      disabled: this.options.miniAppPermissions.listDisabledMiniAppPermissions(
        target.pluginId,
        target.source,
      ),
    });
  }

  private async requirePermissionTarget(pluginId: string): Promise<MiniAppPermissionTarget> {
    const snapshot = await this.options.readAvailableSnapshot();
    const target = findMiniAppPermissionTarget(snapshot, pluginId);
    if (!target) {
      throw new PluginSystemError('MINIAPP_NOT_FOUND', 'Mini App is not installed');
    }
    return target;
  }

  materializeRuntimePackage(input: {
    readonly sourceRoot: string;
    readonly targetRoot: string;
  }): Promise<void> {
    return this.options.packageStorage.materializeMiniAppRuntimePackage(input);
  }

  async initializeWorkspace(input: {
    readonly workspaceRoot: string;
    readonly pluginId: string;
    readonly signal?: AbortSignal;
  }): Promise<WorkspaceMiniAppInitializationResult> {
    const host = this.options.host;
    await host.initialize();
    host.assertUsable();
    return host.runExclusive(async () => {
      throwIfAborted(input.signal);
      await this.nameReservation.assertAvailable(input.pluginId, {
        allowEnabledMiniAppUpdate: true,
      });
      throwIfAborted(input.signal);
      return this.options.packageStorage.initializeWorkspaceMiniApp(input);
    });
  }

  async publishWorkspace(input: {
    readonly workspaceRoot: string;
    readonly pluginId: string;
    readonly sourcePath?: string;
    readonly signal?: AbortSignal;
  }): Promise<AcceptedMiniApp> {
    const host = this.options.host;
    await host.initialize();
    host.assertUsable();
    return host.runExclusive(async () => {
      throwIfAborted(input.signal);
      await this.nameReservation.assertAvailable(input.pluginId, {
        allowEnabledMiniAppUpdate: true,
      });
      throwIfAborted(input.signal);
      const transaction = await this.options.packageStorage.stageWorkspaceMiniAppCandidate(input);
      try {
        throwIfAborted(input.signal);
        await transaction.install();
        throwIfAborted(input.signal);
        const inputs = await this.options.readSnapshotBuildInputs();
        const installed = inputs.localPackages.find(({ plugin }) => plugin.name === input.pluginId);
        if (!installed?.plugin.miniapp || installed.contentDigest !== transaction.contentDigest) {
          throw new PluginSystemError(
            'MINIAPP_PREPARATION_FAILED',
            'installed MiniApp candidate identity changed',
            { reasonCode: 'CANDIDATE_CHANGED' },
          );
        }
        const next = this.buildPublicationSnapshot(inputs, {});
        const projection = next.localPlugins.find(({ name }) => name === input.pluginId);
        if (!projection?.enabled) {
          throw new PluginSystemError('PLUGIN_NOT_ENABLED', 'Mini App Plugin is disabled');
        }
        const completion = deferred<void>();
        await this.prepareSnapshotPublication(next, {
          completion,
          requiredMiniAppPluginId: input.pluginId,
          forceRuntimePublicationPluginId: input.pluginId,
          ...(input.signal ? { signal: input.signal } : {}),
          commit: async () => throwIfAborted(input.signal),
          rollback: transaction.rollback,
          finalize: transaction.finalize,
          cancel: transaction.rollback,
        });
        this.options.recordLocalMutation();
        const accepted = this.listAcceptedMiniApps().find(
          ({ candidate }) => candidate.pluginId === input.pluginId,
        );
        if (accepted) return accepted;
        throw new PluginSystemError(
          'MINIAPP_PREPARATION_FAILED',
          'Mini App publication was not accepted',
          { reasonCode: 'PUBLICATION_NOT_ACCEPTED' },
        );
      } catch (error) {
        await ignoreFailure(transaction.rollback());
        throw error;
      }
    });
  }

  async stop(input: { readonly pluginId: string; readonly signal?: AbortSignal }): Promise<void> {
    const participant = this.requireParticipant();
    const host = this.options.host;
    await host.initialize();
    host.assertUsable();
    await host.runExclusive(async () => {
      throwIfAborted(input.signal);
      const current = host.currentSnapshot;
      if (
        !this.listAcceptedMiniApps().some(({ candidate }) => candidate.pluginId === input.pluginId)
      ) {
        throw new PluginSystemError('MINIAPP_NOT_ACCEPTED', 'Mini App definition is not accepted');
      }
      const completion = deferred<void>();
      await participant.withStopRequest(input, () =>
        this.prepareSnapshotPublication(current, {
          completion,
          requiredMiniAppPluginId: input.pluginId,
          ...(input.signal ? { signal: input.signal } : {}),
        }),
      );
    });
  }

  private async listInstalledDefinitions(): Promise<
    readonly (MiniAppDefinition & { readonly enabled: boolean })[]
  > {
    await this.options.host.initialize();
    this.options.host.assertUsable();
    return this.options.host.runExclusive(async () =>
      listInstalledMiniAppDefinitions(await this.options.readAvailableSnapshot()),
    );
  }

  private async listAvailableDefinitions(): Promise<
    readonly (MiniAppDefinition & { readonly enabled: true })[]
  > {
    return (await this.listInstalledDefinitions()).filter(
      (definition): definition is MiniAppDefinition & { readonly enabled: true } =>
        definition.enabled,
    );
  }

  /**
   * The update flag each row carries.
   *
   * An accepted package whose available candidate differs is one the marketplace
   * already replaced on disk: the row can offer "update" because the runtime has
   * somewhere to go. A package this client never accepted is not an update — it
   * is simply installed — and an accepted one with no available candidate is
   * current.
   */
  private updateAvailableFor(
    candidate: PluginMiniAppCandidate,
    accepted: ReadonlyMap<
      string,
      { readonly candidate: PluginMiniAppCandidate; readonly source: 'official' | 'local' }
    >,
    eligible: boolean,
  ): { readonly updateAvailable?: true } {
    const current = accepted.get(candidate.pluginId);
    if (!current || current.source !== 'official' || !eligible) return {};
    // A running root only needs replacing when the process contract, client
    // assets or surface moved. A reuse-class change keeps serving the same root,
    // so offering "update" would restart it for nothing.
    return classifyMiniAppCandidateChange(current.candidate, candidate) === 'restart'
      ? { updateAvailable: true }
      : {};
  }

  private acceptedCandidates(): ReadonlyMap<
    string,
    { readonly candidate: PluginMiniAppCandidate; readonly source: 'official' | 'local' }
  > {
    return new Map(
      this.listAcceptedMiniApps().map(({ candidate, source }) => [
        candidate.pluginId,
        { candidate, source },
      ]),
    );
  }

  async listAvailableMiniApps(): Promise<readonly AvailableMiniAppDefinition[]> {
    const definitions = await this.listAvailableDefinitions();
    const accepted = this.acceptedCandidates();
    return definitions.map(({ candidate, enabled: _enabled, ...metadata }) => ({
      pluginId: candidate.pluginId,
      ...metadata,
      ...this.updateAvailableFor(
        candidate,
        accepted,
        metadata.source === 'official' && this.isAcceptedMiniAppRunning(candidate.pluginId),
      ),
    }));
  }

  async listInstalledMiniApps(): Promise<readonly AvailableMiniAppDefinition[]> {
    const definitions = await this.listInstalledDefinitions();
    const accepted = this.acceptedCandidates();
    return definitions.map(({ candidate, ...metadata }) => ({
      pluginId: candidate.pluginId,
      ...metadata,
      ...this.updateAvailableFor(
        candidate,
        accepted,
        metadata.source === 'official' && this.isAcceptedMiniAppRunning(candidate.pluginId),
      ),
    }));
  }

  async activate(input: MiniAppActivationInput): Promise<void> {
    const participant = this.requireParticipant();
    const host = this.options.host;
    await activateAvailableMiniApp(input, {
      initialize: () => host.initialize(),
      assertUsable: () => host.assertUsable(),
      runExclusive: (operation) => host.runExclusive(operation),
      readAvailableSnapshot: this.options.readAvailableSnapshot,
      isAcceptedCandidateRunning: (candidate) => participant.isAcceptedCandidateRunning(candidate),
      buildContext: (snapshot) => this.buildContext(snapshot),
      currentSnapshot: () => host.currentSnapshot,
      setDesiredSnapshot: this.options.setDesiredSnapshot,
      buildSnapshot: (snapshotInput, buildOptions) =>
        this.buildPublicationSnapshot(snapshotInput, buildOptions),
      prepare: (snapshot, publicationOptions) =>
        this.prepareSnapshotPublication(snapshot, publicationOptions),
    });
  }

  async prepareSnapshotPublication(
    candidate: PluginSnapshot,
    options: PluginPublicationOptions = {},
  ): Promise<void> {
    const previous = this.options.getDesiredSnapshot();
    this.options.setDesiredSnapshot(candidate);
    try {
      this.options.queuePublication(await this.options.preparePublication(candidate, options));
      await options.completion?.promise;
    } catch (error) {
      this.options.setDesiredSnapshot(
        this.recover(error, previous, candidate, this.options.getDesiredSnapshot()),
      );
      throw error;
    }
  }

  async verifyCandidate(candidate: PluginMiniAppCandidate): Promise<boolean> {
    if (this.options.isDisposed()) return false;
    try {
      const packageEntry = await this.options.packageStorage.readLocalMiniAppPackageRoot(
        candidate.packageRoot,
      );
      return (
        packageEntry.plugin.rootPath === candidate.packageRoot &&
        packageEntry.plugin.name === candidate.pluginId &&
        sameMiniAppCandidate(miniAppCandidateFromPackage(packageEntry), candidate)
      );
    } catch {
      return false;
    }
  }

  recover(
    error: unknown,
    previous: PluginSnapshot,
    candidate: PluginSnapshot,
    current: PluginSnapshot,
  ): PluginSnapshot {
    return SupervisedMiniAppPublicationParticipant.recover(error, previous, candidate, current);
  }

  projectAcceptedSnapshot(snapshot: PluginSnapshot, rosterSource?: PluginSnapshot): PluginSnapshot {
    return this.participantValue?.projectAcceptedSnapshot(snapshot, rosterSource) ?? snapshot;
  }

  /** Removes cold runtime contributions when this Host has no Supervisor participant. */
  projectOrdinaryPublication(snapshot: PluginSnapshot): PluginSnapshot {
    if (this.participantValue || listEnabledMiniAppDefinitions(snapshot).length === 0) {
      return snapshot;
    }
    const buildContext = this.buildContext(snapshot);
    if (!buildContext) {
      throw new PluginSystemError(
        'MINIAPP_CATALOG_STALE',
        'Mini App definition catalog cannot be projected for publication',
      );
    }
    return projectColdMiniAppPublication({
      snapshot,
      buildContext,
      buildSnapshot: (input, options) => this.buildPublicationSnapshot(input, options),
    });
  }

  buildPublicationSnapshot(
    input: PluginSnapshotBuildInputs,
    options: PluginSnapshotBuildOptions,
  ): PluginSnapshot {
    const snapshot = buildPluginSnapshotFromInputs({
      builder: this.options.builder,
      snapshotInputs: input,
      buildOptions: options,
      isLocalEnabled: this.options.isLocalEnabled,
    });
    this.recordBuildContext(snapshot, { input, options });
    this.options.recordReservations(snapshot, input.reservations);
    return snapshot;
  }

  recordBuildContext(snapshot: PluginSnapshot, context: MiniAppSnapshotBuildContext): void {
    this.buildContexts.set(snapshot, context);
    this.participantValue?.recordBuildContext(snapshot, context);
  }

  materializeBuildContext(snapshot: PluginSnapshot, fallback?: PluginSnapshot): void {
    const context =
      this.buildContext(snapshot) ?? (fallback ? this.buildContext(fallback) : undefined);
    if (context) this.recordBuildContext(snapshot, context);
  }

  inheritBuildContext(source: PluginSnapshot, target: PluginSnapshot): void {
    const context = this.buildContext(source);
    if (context) this.recordBuildContext(target, context);
  }

  private buildContext(snapshot: PluginSnapshot): MiniAppSnapshotBuildContext | undefined {
    return this.participantValue?.buildContext(snapshot) ?? this.buildContexts.get(snapshot);
  }

  private requireParticipant(): SupervisedMiniAppPublicationParticipant {
    if (this.participantValue) return this.participantValue;
    throw new PluginSystemError(
      'MINIAPP_PUBLICATION_NOT_ATTACHED',
      'Mini App publication participant is not attached',
    );
  }

  bindRestartCancellation(publication: PendingPluginPublication, removePending: () => void): void {
    publication.bindMiniAppRestartCancellation?.(removePending);
  }

  normalizePreparationError(
    error: unknown,
    prepared: PreparedPluginPublication | undefined,
  ): unknown {
    if (isSupervisedBusyError(error)) {
      return normalizeSupervisedPreparationError(error);
    }
    return normalizeMiniAppPreparationError(error, prepared?.participant);
  }

  async close(): Promise<void> {
    if (this.permissionPoll !== undefined) {
      clearInterval(this.permissionPoll);
      this.permissionPoll = undefined;
    }
    this.permissionDenials = undefined;
    await this.participantValue?.close();
  }
}

function permissionDenialKey(entry: {
  readonly pluginId: string;
  readonly source: MiniAppPermissionSource;
  readonly permission: string;
}): string {
  return `${entry.source}\0${entry.pluginId}\0${entry.permission}`;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  const error = new Error('Mini App action aborted');
  error.name = 'AbortError';
  throw error;
}
