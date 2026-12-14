/** Started or restored this recently: still foreground, so it cannot be put back to sleep at once. */
export const MINIAPP_START_GRACE_MS = 60_000;
/** A Mini App stays `active` this long after the last Host request it sent ended. */
export const MINIAPP_ACTIVITY_GRACE_MS = 10 * 60_000;

export type MiniAppMemoryTier = 'normal' | 'active' | 'foreground';

export interface MiniAppTierInput {
  readonly nowMs: number;
  readonly runningPluginIds: readonly string[];
  readonly phaseOf: (pluginId: string) => string | undefined;
  readonly isStarting: (pluginId: string) => boolean;
  readonly startedAtMs: (pluginId: string) => number | undefined;
  readonly heldForTurn: (pluginId: string) => boolean;
  readonly activity: (pluginId: string) => {
    readonly inFlight: number;
    readonly lastEndedAtMs?: number;
  };
  readonly recordedAttentionMs: (pluginId: string) => number | undefined;
  readonly tabs: readonly {
    readonly pluginId: string;
    readonly state: 'visible' | 'hidden';
    readonly hiddenAtMs?: number;
    readonly sessionId?: string;
  }[];
}

export interface MiniAppTierEntry {
  readonly pluginId: string;
  readonly tier: MiniAppMemoryTier;
  readonly protection?: 'visible' | 'in_use' | 'transition' | 'active';
  readonly lastAttendedAtMs?: number;
  readonly startedAtMs?: number;
}

/** Latest user attention: recorded events, a visible tab (now), or a tab's hidden time. */
export function miniAppLastAttendedAt(
  pluginId: string,
  input: Pick<MiniAppTierInput, 'nowMs' | 'tabs' | 'recordedAttentionMs'>,
): number | undefined {
  let latest = input.recordedAttentionMs(pluginId);
  for (const tab of input.tabs) {
    if (tab.pluginId !== pluginId) continue;
    const attendedAt = tab.state === 'visible' ? input.nowMs : tab.hiddenAtMs;
    if (attendedAt !== undefined && (latest === undefined || attendedAt > latest)) latest = attendedAt;
  }
  return latest;
}

/** Highest tier each running plugin meets; only Host-observed state decides it. */
export function classifyMiniAppTiers(input: MiniAppTierInput): readonly MiniAppTierEntry[] {
  return [...new Set(input.runningPluginIds)].map((pluginId) => {
    const lastAttendedAtMs = miniAppLastAttendedAt(pluginId, input);
    const startedAtMs = input.startedAtMs(pluginId);
    const protection = protectionOf(pluginId, input, startedAtMs);
    return {
      pluginId,
      tier: tierOf(protection),
      ...(protection ? { protection } : {}),
      ...(lastAttendedAtMs !== undefined ? { lastAttendedAtMs } : {}),
      ...(startedAtMs !== undefined ? { startedAtMs } : {}),
    };
  });
}

function protectionOf(
  pluginId: string,
  input: MiniAppTierInput,
  startedAtMs: number | undefined,
): MiniAppTierEntry['protection'] | undefined {
  if (input.tabs.some((tab) => tab.pluginId === pluginId && tab.state === 'visible')) return 'visible';
  if (input.heldForTurn(pluginId)) return 'in_use';
  if (isInTransition(pluginId, input, startedAtMs)) return 'transition';
  if (isActive(input.activity(pluginId), input.nowMs)) return 'active';
  return undefined;
}

function isActive(
  reading: { readonly inFlight: number; readonly lastEndedAtMs?: number },
  nowMs: number,
): boolean {
  return (
    reading.inFlight > 0 ||
    (reading.lastEndedAtMs !== undefined &&
      nowMs - reading.lastEndedAtMs < MINIAPP_ACTIVITY_GRACE_MS)
  );
}

function isInTransition(
  pluginId: string,
  input: MiniAppTierInput,
  startedAtMs: number | undefined,
): boolean {
  return (
    input.isStarting(pluginId) ||
    input.phaseOf(pluginId) !== 'active' ||
    (startedAtMs !== undefined && input.nowMs - startedAtMs < MINIAPP_START_GRACE_MS)
  );
}

function tierOf(protection: MiniAppTierEntry['protection'] | undefined): MiniAppMemoryTier {
  switch (protection) {
    case undefined:
      return 'normal';
    case 'active':
      return 'active';
    default:
      return 'foreground';
  }
}

/** Least recently attended first; never attended sorts first; ties: earlier start first. */
export function compareMiniAppAttention(left: MiniAppTierEntry, right: MiniAppTierEntry): number {
  return (
    compareEarliestFirst(left.lastAttendedAtMs, right.lastAttendedAtMs) ||
    compareEarliestFirst(left.startedAtMs, right.startedAtMs) ||
    (left.pluginId < right.pluginId ? -1 : 1)
  );
}

function compareEarliestFirst(left: number | undefined, right: number | undefined): number {
  const leftMs = left ?? Number.NEGATIVE_INFINITY;
  const rightMs = right ?? Number.NEGATIVE_INFINITY;
  if (leftMs === rightMs) return 0;
  return leftMs < rightMs ? -1 : 1;
}

/** Who may sleep whole to free a slot for a user's open: the `normal` tier only. */
export function admissionEvictionCandidates(
  tiers: readonly MiniAppTierEntry[],
): readonly MiniAppTierEntry[] {
  return tiers.filter((entry) => entry.tier === 'normal').sort(compareMiniAppAttention);
}

/**
 * Whole apps the pressure loop may sleep at `pressure`.
 *
 * Moderate reclaims only inactive pages in Desktop. This Host has no per-page
 * unit to sleep, so moderate reclaims no whole app; critical reclaims `normal`
 * first, then `active`, matching Desktop's app units.
 */
export function pressureReclaimCandidates(
  input: { readonly pressure: 'normal' | 'moderate' | 'critical' },
  tiers: readonly MiniAppTierEntry[],
): readonly MiniAppTierEntry[] {
  if (input.pressure !== 'critical') return [];
  return tiers
    .filter((entry) => entry.tier === 'normal' || entry.tier === 'active')
    .sort(compareMiniAppAttention);
}

/** The page key hidden-page reclaim would use; kept for parity and future page units. */
export function pageKey(page: { readonly sessionId?: string; readonly pluginId: string }): string {
  return `${page.sessionId ?? ''}\u0000${page.pluginId}`;
}
