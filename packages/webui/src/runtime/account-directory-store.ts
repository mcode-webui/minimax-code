// The on-disk storage protocol for the WebUI account directory.
//
// The directory owner keeps credential lifecycle and account state; this
// module owns the two storage protocols it persists: the versioned registry
// under `webui/accounts/<env>/<region>/<client>/registry.json` and each
// WebUI slot's private `pending.json` candidate marker. Registry mutations take
// the cross-process auth lock plus an in-process queue, writes replace the
// file atomically with private permissions, and orphan cleanup inspects only
// slots owned by this directory.

import { watch as watchDirectory } from "node:fs";
import { readFile, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  atomicWritePrivateFile,
  CrossProcessAuthLock,
  prepareAuthDirectory,
} from "@mavis/oauth-core";

import type { WebuiAccountStatus } from "../shared/contracts/account.js";

export type WebuiAccountBuildEnv = "dev" | "test" | "staging" | "prod";
export type WebuiAccountRegion = "cn" | "en";

export const ACCOUNT_REGISTRY_SCHEMA_VERSION = 1 as const;
const SLOT_META_SCHEMA_VERSION = 1 as const;
const ACCOUNT_REF_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const SLOT_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

export interface StoredIdentity {
  readonly realUserID: string;
  readonly userEmail?: string;
  readonly userName?: string;
  readonly subUserName?: string;
}

export interface WebuiSlot {
  readonly kind: "webui";
  readonly slotId: string;
}

export interface SharedSlot {
  readonly kind: "shared";
}

export type AccountSlot = WebuiSlot | SharedSlot;

export interface StoredAccountRecord {
  readonly accountRef: string;
  readonly identityKey: string;
  readonly displayName: string;
  readonly avatarUrl?: string;
  readonly slot: AccountSlot;
  readonly authorizationRevision: string;
  readonly loginEpoch?: string;
  readonly status: WebuiAccountStatus;
  readonly statusReason?: string;
  readonly identity?: StoredIdentity;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly lastUsedAtMs?: number;
  readonly profileUpdatedAtMs?: number;
}

export interface DetachedSharedLogin {
  readonly identityKey: string;
  readonly loginEpoch?: string;
}

export interface RegistryDocument {
  readonly schemaVersion: typeof ACCOUNT_REGISTRY_SCHEMA_VERSION;
  readonly revision: number;
  readonly activeRef?: string;
  readonly accounts: readonly StoredAccountRecord[];
  readonly pendingCleanupSlotIds?: readonly string[];
  readonly detachedSharedLogin?: DetachedSharedLogin;
}

export type RegistryRead =
  | { readonly kind: "absent" }
  | { readonly kind: "ok"; readonly registry: RegistryDocument }
  | { readonly kind: "corrupt"; readonly detail: string };

export interface PendingSlotMetaInput {
  readonly slotId: string;
  readonly pid: number;
  readonly startedAtMs: number;
  readonly intent: "add" | "reauth";
  readonly accountRef?: string;
}

interface SlotMeta extends PendingSlotMetaInput {
  readonly schemaVersion: typeof SLOT_META_SCHEMA_VERSION;
}

export interface WebuiAccountDirectoryStoreOptions {
  readonly dataDir: string;
  readonly region: WebuiAccountRegion;
  readonly buildEnv: WebuiAccountBuildEnv;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function parseSlot(value: unknown): AccountSlot | undefined {
  if (!isRecord(value)) return undefined;
  if (value.kind === "shared") return { kind: "shared" };
  if (value.kind === "webui") {
    const slotId = optionalString(value.slotId);
    if (!slotId || !SLOT_ID_PATTERN.test(slotId)) return undefined;
    return { kind: "webui", slotId };
  }
  return undefined;
}

function parseIdentity(value: unknown): StoredIdentity | undefined {
  if (!isRecord(value)) return undefined;
  const realUserID = optionalString(value.realUserID);
  if (!realUserID) return undefined;
  const userEmail = optionalString(value.userEmail);
  const userName = optionalString(value.userName);
  const subUserName = optionalString(value.subUserName);
  return {
    realUserID,
    ...(userEmail ? { userEmail } : {}),
    ...(userName ? { userName } : {}),
    ...(subUserName ? { subUserName } : {}),
  };
}

function parseAccountRecord(value: unknown): StoredAccountRecord | undefined {
  if (!isRecord(value)) return undefined;
  const accountRef = optionalString(value.accountRef);
  const identityKey = optionalString(value.identityKey);
  const displayName = optionalString(value.displayName);
  const authorizationRevision = optionalString(value.authorizationRevision);
  const slot = parseSlot(value.slot);
  const status = value.status;
  const createdAtMs = finiteNumber(value.createdAtMs);
  const updatedAtMs = finiteNumber(value.updatedAtMs);
  if (
    !accountRef ||
    !ACCOUNT_REF_PATTERN.test(accountRef) ||
    !identityKey ||
    !displayName ||
    !authorizationRevision ||
    !slot ||
    (status !== "ready" && status !== "reauth" && status !== "unverified") ||
    createdAtMs === undefined ||
    updatedAtMs === undefined
  ) {
    return undefined;
  }
  const avatarUrl = optionalString(value.avatarUrl);
  const loginEpoch = optionalString(value.loginEpoch);
  const statusReason = optionalString(value.statusReason);
  const identity = parseIdentity(value.identity);
  const lastUsedAtMs = finiteNumber(value.lastUsedAtMs);
  const profileUpdatedAtMs = finiteNumber(value.profileUpdatedAtMs);
  return {
    accountRef,
    identityKey,
    displayName,
    ...(avatarUrl ? { avatarUrl } : {}),
    slot,
    authorizationRevision,
    ...(loginEpoch ? { loginEpoch } : {}),
    status,
    ...(statusReason ? { statusReason } : {}),
    ...(identity ? { identity } : {}),
    createdAtMs,
    updatedAtMs,
    ...(lastUsedAtMs !== undefined ? { lastUsedAtMs } : {}),
    ...(profileUpdatedAtMs !== undefined ? { profileUpdatedAtMs } : {}),
  };
}

function parseRegistry(raw: string): RegistryRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "corrupt", detail: "registry is not valid JSON" };
  }
  if (!isRecord(parsed)) {
    return { kind: "corrupt", detail: "registry is not an object" };
  }
  if (parsed.schemaVersion !== ACCOUNT_REGISTRY_SCHEMA_VERSION) {
    return {
      kind: "corrupt",
      detail: `unsupported registry schema version ${String(parsed.schemaVersion)}`,
    };
  }
  const revision = nonNegativeInteger(parsed.revision);
  if (revision === undefined) {
    return { kind: "corrupt", detail: "registry revision is invalid" };
  }
  if (!Array.isArray(parsed.accounts)) {
    return { kind: "corrupt", detail: "registry accounts is not an array" };
  }
  const accounts: StoredAccountRecord[] = [];
  const refs = new Set<string>();
  for (const rawAccount of parsed.accounts) {
    const record = parseAccountRecord(rawAccount);
    if (!record) {
      return { kind: "corrupt", detail: "registry contains an invalid account record" };
    }
    if (refs.has(record.accountRef)) {
      return { kind: "corrupt", detail: "registry contains duplicate account references" };
    }
    refs.add(record.accountRef);
    accounts.push(record);
  }
  const rawActive = parsed.activeRef;
  let activeRef: string | undefined;
  if (rawActive !== undefined) {
    if (typeof rawActive !== "string" || !refs.has(rawActive)) {
      return { kind: "corrupt", detail: "registry activeRef does not name an account" };
    }
    activeRef = rawActive;
  }
  const pendingCleanupSlotIds: string[] = [];
  if (parsed.pendingCleanupSlotIds !== undefined) {
    if (!Array.isArray(parsed.pendingCleanupSlotIds)) {
      return { kind: "corrupt", detail: "registry pending cleanup is invalid" };
    }
    for (const value of parsed.pendingCleanupSlotIds) {
      const slotId = optionalString(value);
      if (!slotId || !SLOT_ID_PATTERN.test(slotId)) {
        return { kind: "corrupt", detail: "registry pending cleanup slot id is invalid" };
      }
      pendingCleanupSlotIds.push(slotId);
    }
  }
  let detachedSharedLogin: DetachedSharedLogin | undefined;
  if (parsed.detachedSharedLogin !== undefined) {
    if (!isRecord(parsed.detachedSharedLogin)) {
      return { kind: "corrupt", detail: "registry detached shared login is invalid" };
    }
    const identityKey = optionalString(parsed.detachedSharedLogin.identityKey);
    if (!identityKey) {
      return { kind: "corrupt", detail: "registry detached shared login is invalid" };
    }
    const loginEpoch = optionalString(parsed.detachedSharedLogin.loginEpoch);
    detachedSharedLogin = {
      identityKey,
      ...(loginEpoch ? { loginEpoch } : {}),
    };
  }
  return {
    kind: "ok",
    registry: {
      schemaVersion: ACCOUNT_REGISTRY_SCHEMA_VERSION,
      revision,
      ...(activeRef ? { activeRef } : {}),
      accounts,
      ...(pendingCleanupSlotIds.length > 0 ? { pendingCleanupSlotIds } : {}),
      ...(detachedSharedLogin ? { detachedSharedLogin } : {}),
    },
  };
}

export function emptyRegistry(): RegistryDocument {
  return {
    schemaVersion: ACCOUNT_REGISTRY_SCHEMA_VERSION,
    revision: 0,
    accounts: [],
  };
}

function processAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function parseSlotMeta(raw: string): SlotMeta | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || parsed.schemaVersion !== SLOT_META_SCHEMA_VERSION) {
    return undefined;
  }
  const slotId = optionalString(parsed.slotId);
  const startedAtMs = finiteNumber(parsed.startedAtMs);
  const intent = parsed.intent;
  const accountRef = optionalString(parsed.accountRef);
  if (
    !slotId ||
    !SLOT_ID_PATTERN.test(slotId) ||
    typeof parsed.pid !== "number" ||
    !Number.isSafeInteger(parsed.pid) ||
    startedAtMs === undefined ||
    (intent !== "add" && intent !== "reauth")
  ) {
    return undefined;
  }
  return {
    schemaVersion: SLOT_META_SCHEMA_VERSION,
    slotId,
    pid: parsed.pid,
    startedAtMs,
    intent,
    ...(accountRef ? { accountRef } : {}),
  };
}

export class WebuiAccountDirectoryStore {
  private readonly webuiRoot: string;
  private readonly accountsBase: string;
  private readonly registryPath: string;
  private readonly registryLock: CrossProcessAuthLock;
  private mutationTail: Promise<void> = Promise.resolve();

  constructor(options: WebuiAccountDirectoryStoreOptions) {
    const dataDir = resolve(options.dataDir);
    this.webuiRoot = join(dataDir, "webui");
    this.accountsBase = join(
      this.webuiRoot,
      "accounts",
      options.buildEnv,
      options.region,
      "mcode-public",
    );
    this.registryPath = join(this.accountsBase, "registry.json");
    this.registryLock = new CrossProcessAuthLock(
      join(this.accountsBase, "registry.lock"),
      { root: this.webuiRoot, staleMs: 30_000, retries: 120 },
    );
  }

  async readRegistry(): Promise<RegistryRead> {
    let raw: string;
    try {
      raw = await readFile(this.registryPath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { kind: "absent" };
      }
      return { kind: "corrupt", detail: "registry file is unreadable" };
    }
    return parseRegistry(raw);
  }

  async writeRegistry(registry: RegistryDocument): Promise<void> {
    await prepareAuthDirectory(this.accountsBase, {
      root: this.webuiRoot,
      create: true,
    });
    await atomicWritePrivateFile(
      this.registryPath,
      `${JSON.stringify(registry, null, 2)}\n`,
      this.webuiRoot,
    );
  }

  async withMutation<T>(work: () => Promise<T>): Promise<T> {
    const run = this.mutationTail
      .catch(() => undefined)
      .then(async () => this.registryLock.withLock(work));
    this.mutationTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  slotDataDir(slotId: string): string {
    return join(this.accountsBase, "slots", slotId);
  }

  async prepareSlotDirectory(slotId: string): Promise<void> {
    await prepareAuthDirectory(this.slotDataDir(slotId), {
      root: this.webuiRoot,
      create: true,
    });
  }

  async writePendingSlot(input: PendingSlotMetaInput): Promise<void> {
    const meta: SlotMeta = { schemaVersion: SLOT_META_SCHEMA_VERSION, ...input };
    await atomicWritePrivateFile(
      join(this.slotDataDir(meta.slotId), "pending.json"),
      `${JSON.stringify(meta, null, 2)}\n`,
      this.webuiRoot,
    );
  }

  async removeSlotDirectory(slotId: string): Promise<void> {
    await rm(this.slotDataDir(slotId), {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 50,
    }).catch(() => undefined);
  }

  async cleanupSlotIds(slotIds: readonly string[] | undefined): Promise<void> {
    if (!slotIds || slotIds.length === 0) return;
    for (const slotId of uniqueStrings(slotIds)) {
      if (!SLOT_ID_PATTERN.test(slotId)) continue;
      await this.removeSlotDirectory(slotId);
    }
  }

  /**
   * Runs the directory's crash-recovery cleanup: removes explicitly pending
   * slot ids, removes owned slots whose recorded process is gone only when no
   * registry record references them or marks them pending, and drops stale
   * pending-cleanup entries in one registry mutation.
   */
  async recoverCleanup(registry: RegistryDocument): Promise<void> {
    await this.cleanupSlotIds(registry.pendingCleanupSlotIds);
    const slotsDir = join(this.accountsBase, "slots");
    let entries: string[];
    try {
      entries = await readdir(slotsDir);
    } catch {
      entries = [];
    }
    const referenced = new Set(
      registry.accounts.flatMap((entry) =>
        entry.slot.kind === "webui" ? [entry.slot.slotId] : [],
      ),
    );
    const pending = new Set(registry.pendingCleanupSlotIds ?? []);
    for (const slotId of entries) {
      if (!SLOT_ID_PATTERN.test(slotId)) continue;
      if (referenced.has(slotId)) continue;
      const meta = await this.readSlotMeta(slotId);
      if (!meta) continue;
      if (pending.has(slotId)) continue;
      if (meta.pid === process.pid || processAlive(meta.pid)) continue;
      await this.removeSlotDirectory(slotId);
    }
    const nextPending = (registry.pendingCleanupSlotIds ?? []).filter((slotId) =>
      referenced.has(slotId),
    );
    if (nextPending.length !== (registry.pendingCleanupSlotIds ?? []).length) {
      await this.withMutation(async () => {
        const current = await this.readRegistry();
        if (current.kind !== "ok") return;
        const still = (current.registry.pendingCleanupSlotIds ?? []).filter((slotId) =>
          referenced.has(slotId),
        );
        if (still.length === (current.registry.pendingCleanupSlotIds ?? []).length) return;
        const cleanNext: RegistryDocument = {
          schemaVersion: ACCOUNT_REGISTRY_SCHEMA_VERSION,
          revision: current.registry.revision,
          ...(current.registry.activeRef
            ? { activeRef: current.registry.activeRef }
            : {}),
          accounts: current.registry.accounts,
          ...(still.length > 0 ? { pendingCleanupSlotIds: still } : {}),
          ...(current.registry.detachedSharedLogin
            ? { detachedSharedLogin: current.registry.detachedSharedLogin }
            : {}),
        };
        await this.writeRegistry(cleanNext);
      });
    }
  }

  watchRegistry(onChange: () => void): () => void {
    try {
      const watcher = watchDirectory(this.accountsBase, (_event, filename) => {
        if (filename && String(filename) !== "registry.json") return;
        onChange();
      });
      watcher.on("error", () => undefined);
      watcher.unref?.();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        try {
          watcher.close();
        } catch {
          // Closing an already closed watcher is harmless.
        }
      };
    } catch {
      return () => undefined;
    }
  }

  private async readSlotMeta(slotId: string): Promise<SlotMeta | undefined> {
    try {
      const raw = await readFile(
        join(this.slotDataDir(slotId), "pending.json"),
        "utf8",
      );
      const meta = parseSlotMeta(raw);
      if (!meta || meta.slotId !== slotId) return undefined;
      return meta;
    } catch {
      return undefined;
    }
  }
}
