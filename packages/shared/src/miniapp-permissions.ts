import { isMiniAppHostAccess } from './miniapp-host.js';

/**
 * The permission domain: the switches a Mini App manifest can declare, the ids the Host stores
 * them under, and the list contract the UI reads.
 *
 * One vocabulary, three layers. A manifest names a group and an item (`permissions.agent:
 * ["run"]`); the Host stores the switch as `<group>:<item>` (`agent:run`); the process contract
 * carries the same capability dotted (`agent.run`). The group always names the API namespace the
 * grant opens, so `agent` covers `context.agent` and `session` covers `context.session`.
 *
 * The older `agentAccess` / `toolAccess` / `deviceAccess` / `hostAccess` / `hostConnectorAccess`
 * fields are spellings of the same switches, translated once in the manifest reader.
 */

/** The Agent-side capabilities a policy can allow, named `<namespace>.<action>`. */
export const MINIAPP_AGENT_CAPABILITIES = Object.freeze(['agent.run', 'session.read'] as const);

export type MiniAppAgentCapability = (typeof MINIAPP_AGENT_CAPABILITIES)[number];

export function isMiniAppAgentCapability(value: unknown): value is MiniAppAgentCapability {
  return (
    typeof value === 'string' &&
    (MINIAPP_AGENT_CAPABILITIES as readonly string[]).includes(value)
  );
}

/** The user switch behind each Agent capability; the only place the two spellings meet. */
export const MINIAPP_SWITCH_BY_CAPABILITY = Object.freeze({
  'agent.run': 'agent:run',
  'session.read': 'session:read',
} as const);

/** The capability a `permissions.<group>` group grants when it declares any item. */
export const MINIAPP_CAPABILITY_BY_GROUP = Object.freeze({
  agent: 'agent.run',
  session: 'session.read',
} as const);

/** Legacy `agentAccess` values, as published Hosts accepted them. */
export const MINIAPP_LEGACY_AGENT_ACCESS = Object.freeze(['session.run', 'session.read'] as const);

export type MiniAppLegacyAgentAccess = (typeof MINIAPP_LEGACY_AGENT_ACCESS)[number];

export function isMiniAppLegacyAgentAccess(value: unknown): value is MiniAppLegacyAgentAccess {
  return (
    typeof value === 'string' &&
    (MINIAPP_LEGACY_AGENT_ACCESS as readonly string[]).includes(value)
  );
}

/** `session.run` was the old name of `agent.run`; `session.read` kept its meaning. */
export const MINIAPP_CAPABILITY_BY_LEGACY_AGENT_ACCESS = Object.freeze({
  'session.run': 'agent.run',
  'session.read': 'session.read',
} as const);

/** `permissions.agent` takes `run`, which means the `agent.run` capability. */
export const MINIAPP_AGENT_GRANTS = Object.freeze(['run'] as const);

export function isMiniAppAgentGrant(value: unknown): value is (typeof MINIAPP_AGENT_GRANTS)[number] {
  return typeof value === 'string' && (MINIAPP_AGENT_GRANTS as readonly string[]).includes(value);
}

/** `permissions.session` takes `read`, which means the `session.read` capability. */
export const MINIAPP_SESSION_GRANTS = Object.freeze(['read'] as const);

export function isMiniAppSessionGrant(
  value: unknown,
): value is (typeof MINIAPP_SESSION_GRANTS)[number] {
  return (
    typeof value === 'string' && (MINIAPP_SESSION_GRANTS as readonly string[]).includes(value)
  );
}

/** `deviceAccess` entries: each is one Chromium permission the page may hold. */
export const MINIAPP_DEVICE_ACCESS_ITEMS = Object.freeze([
  'microphone',
  'camera',
  'notifications',
] as const);

export type MiniAppDeviceAccessItem = (typeof MINIAPP_DEVICE_ACCESS_ITEMS)[number];

export function isMiniAppDeviceAccessItem(value: unknown): value is MiniAppDeviceAccessItem {
  return (
    typeof value === 'string' &&
    (MINIAPP_DEVICE_ACCESS_ITEMS as readonly string[]).includes(value)
  );
}

/** The manifest groups, in the order the settings panel shows them. */
export const MINIAPP_PERMISSION_DOMAINS = Object.freeze([
  'agent',
  'session',
  'tool',
  'device',
  'host',
  'connector',
] as const);

export type MiniAppPermissionDomain = (typeof MINIAPP_PERMISSION_DOMAINS)[number];

const MINIAPP_CONNECTOR_PROVIDER = /^[a-z0-9_-]{1,64}$/u;

/** Builds the id of one declared item; the single place the `<domain>:<item>` shape is written. */
export function miniAppPermissionId(domain: MiniAppPermissionDomain, item: string): string {
  return `${domain}:${item}`;
}

/** Whether `item` may appear in the `permissions.<group>` list of `domain`. */
export function isMiniAppPermissionItem(domain: MiniAppPermissionDomain, item: string): boolean {
  switch (domain) {
    case 'connector':
      return MINIAPP_CONNECTOR_PROVIDER.test(item);
    case 'agent':
      return isMiniAppAgentGrant(item);
    case 'session':
      return isMiniAppSessionGrant(item);
    case 'tool':
      return item === 'call';
    case 'device':
      return isMiniAppDeviceAccessItem(item);
    case 'host':
      return isMiniAppHostAccess(item);
    default:
      return false;
  }
}

export interface ParsedMiniAppPermissionId {
  readonly id: string;
  readonly domain: MiniAppPermissionDomain;
  readonly item: string;
}

export function parseMiniAppPermissionId(value: unknown): ParsedMiniAppPermissionId | null {
  if (typeof value !== 'string') return null;
  const separator = value.indexOf(':');
  if (separator <= 0) return null;
  const domain = value.slice(0, separator);
  const item = value.slice(separator + 1);
  return (MINIAPP_PERMISSION_DOMAINS as readonly string[]).includes(domain) &&
    isMiniAppPermissionItem(domain as MiniAppPermissionDomain, item)
    ? { id: value, domain: domain as MiniAppPermissionDomain, item }
    : null;
}

/** 先查 `declared`；传输、代际、手势、过期引用、隐藏页面等非权限状态的拒绝不进这里。 */
export function miniAppPermissionVerdict(state: {
  readonly declared: boolean;
  readonly enabled: boolean;
}): 'NOT_PERMITTED' | 'PERMISSION_DENIED' | null {
  if (!state.declared) return 'NOT_PERMITTED';
  return state.enabled ? null : 'PERMISSION_DENIED';
}

/**
 * The stored key of each switch whose public id changed. The key is what an older Host reads, so
 * it never changes; only the id the UI and the manifest speak changes.
 */
export const MINIAPP_STORED_PERMISSION_KEY = Object.freeze({
  'agent:run': 'agent:session.run',
  'session:read': 'agent:session.read',
} as const);

const MINIAPP_PERMISSION_ID_BY_STORED_KEY = new Map<string, string>(
  Object.entries(MINIAPP_STORED_PERMISSION_KEY).map(([id, stored]) => [stored, id]),
);

/** The row key a switch is stored under: the key an older Host reads. */
export function storedMiniAppPermissionKey(id: string): string {
  return (MINIAPP_STORED_PERMISSION_KEY as Readonly<Record<string, string>>)[id] ?? id;
}

/** The public id a stored row means; the exact inverse of `storedMiniAppPermissionKey`. */
export function currentMiniAppPermissionId(stored: string): string {
  return MINIAPP_PERMISSION_ID_BY_STORED_KEY.get(stored) ?? stored;
}

const MINIAPP_PERMISSION_MAX_ITEMS = 256;

export interface MiniAppPermissionList {
  readonly pluginId: string;
  readonly source: 'local' | 'official';
  readonly items: readonly { readonly id: string; readonly enabled: boolean }[];
}

/** Rebuilds a permission list from contract fields only; any invalid entry rejects the whole list. */
export function parseMiniAppPermissionList(value: unknown): MiniAppPermissionList | null {
  if (!isPlainRecord(value)) return null;
  const { pluginId, source, items } = value;
  if (typeof pluginId !== 'string' || !pluginId || pluginId.length > 256) return null;
  if (source !== 'local' && source !== 'official') return null;
  if (!Array.isArray(items) || items.length > MINIAPP_PERMISSION_MAX_ITEMS) return null;
  const seen = new Set<string>();
  const parsed: { id: string; enabled: boolean }[] = [];
  for (const entry of items) {
    if (!isPlainRecord(entry) || typeof entry.enabled !== 'boolean') return null;
    const permission = parseMiniAppPermissionId(entry.id);
    if (!permission || seen.has(permission.id)) return null;
    seen.add(permission.id);
    parsed.push({ id: permission.id, enabled: entry.enabled });
  }
  return { pluginId, source, items: parsed };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
