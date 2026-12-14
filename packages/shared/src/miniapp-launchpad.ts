// The Launchpad's creation record, as the runtime stores it and the renderer
// reads it.
//
// A creation is an ordinary Session building an ordinary Mini App package; this
// module carries only the identity and status both sides must agree on. The
// status is a closed union because the Launchpad decides whether a record may be
// stopped, removed or shown as finished from it, and an unlisted value would
// silently become one of those decisions.

export const MINIAPP_CREATION_STATUSES = [
  'building',
  'waiting',
  'ready',
  'failed',
  'interrupted',
] as const;

export type MiniAppCreationStatus = (typeof MINIAPP_CREATION_STATUSES)[number];

/** Statuses a creation can settle in. It may settle more than once: `interrupted`, then `ready`. */
const MINIAPP_CREATION_END_STATUSES: readonly MiniAppCreationStatus[] = [
  'ready',
  'failed',
  'interrupted',
];

export function isMiniAppCreationStatus(value: unknown): value is MiniAppCreationStatus {
  return MINIAPP_CREATION_STATUSES.some((status) => status === value);
}

export function isMiniAppCreationEndStatus(value: unknown): value is MiniAppCreationStatus {
  return MINIAPP_CREATION_END_STATUSES.some((status) => status === value);
}

/** One record as the Launchpad lists it: bounded title, no private requirements body. */
export interface MiniAppCreationSummary {
  readonly id: string;
  readonly pluginId: string;
  readonly title: string;
  readonly status: MiniAppCreationStatus;
  readonly createdAt: number;
  readonly sessionId?: string;
  readonly sourceSessionId?: string;
  readonly recommendationId?: string;
}

/** One record in full, for the detail read and the creation that just ran. */
export interface MiniAppCreation {
  readonly id: string;
  readonly pluginId: string;
  readonly requirements: string;
  readonly status: MiniAppCreationStatus;
  readonly createdAt: number;
  readonly sessionId?: string;
  readonly sourceSessionId?: string;
  readonly recommendationId?: string;
  readonly sourceSummary?: string;
  readonly sourceTitle?: string;
  readonly sourceCapturedAt?: number;
  readonly workspaceDir?: string;
  readonly error?: string;
}

/** The body of a Launchpad list read. */
export interface MiniAppLaunchpadState {
  readonly creations: readonly MiniAppCreationSummary[];
}

export const LAUNCHPAD_ERROR_CODES = [
  'invalid_request',
  'unavailable',
  'failed',
  'busy',
  'source_empty',
  'source_too_large',
  'review_needs_turn',
  'maintenance_archived',
  'maintenance_missing',
  'maintenance_unavailable',
  'building_limit',
  'unfinished_limit',
] as const;

export type MiniAppLaunchpadErrorCode = (typeof LAUNCHPAD_ERROR_CODES)[number];

export function isLaunchpadErrorCode(value: unknown): value is MiniAppLaunchpadErrorCode {
  return LAUNCHPAD_ERROR_CODES.some((code) => code === value);
}

export type MiniAppLaunchpadResponse =
  | { readonly ok: true; readonly state: MiniAppLaunchpadState }
  | { readonly ok: true; readonly creation: MiniAppCreation }
  | { readonly ok: true; readonly success: true }
  | { readonly ok: false; readonly code: MiniAppLaunchpadErrorCode };

/**
 * The title the list shows.
 *
 * Requirements are the person's own words; the source title is what a suggestion
 * was captured from; the plugin id is the identity that always exists. Truncated
 * because the record is a list row, not a transcript.
 */
export function miniAppCreationSummary(item: {
  readonly id: string;
  readonly pluginId: string;
  readonly status: MiniAppCreationStatus;
  readonly createdAt: number;
  readonly requirements?: string;
  readonly sourceTitle?: string;
  readonly sessionId?: string;
  readonly sourceSessionId?: string;
  readonly recommendationId?: string;
}): MiniAppCreationSummary {
  const title = (item.requirements || item.sourceTitle || item.pluginId).slice(0, 160);
  return {
    id: item.id,
    pluginId: item.pluginId,
    title,
    status: item.status,
    createdAt: item.createdAt,
    ...(item.sessionId ? { sessionId: item.sessionId } : {}),
    ...(item.sourceSessionId ? { sourceSessionId: item.sourceSessionId } : {}),
    ...(item.recommendationId ? { recommendationId: item.recommendationId } : {}),
  };
}

/** Sources and app-owned conversations are not new ideas. */
export function miniAppLinkedSessionIds(state: {
  readonly creations?: readonly Pick<MiniAppCreation, 'sessionId' | 'sourceSessionId'>[];
}): readonly string[] {
  return [
    ...new Set(
      (state.creations ?? [])
        .flatMap((item) => [item.sourceSessionId, item.sessionId])
        .filter((id): id is string => Boolean(id)),
    ),
  ];
}

/** One finished creation, as the observation sink receives it. */
export interface MiniAppCreationObservation {
  readonly creationId: string;
  readonly pluginId: string;
  readonly status: MiniAppCreationStatus;
  readonly at: number;
}

export const MINIAPP_CREATION_OBSERVATION_KEYS = [
  'creationId',
  'pluginId',
  'status',
  'at',
] as const;

/** Every hop that forwards an observation admits only this bounded shape. */
export function parseMiniAppCreationObservation(
  value: unknown,
): MiniAppCreationObservation | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (
    typeof record.creationId !== 'string' ||
    record.creationId.length === 0 ||
    typeof record.pluginId !== 'string' ||
    record.pluginId.length === 0 ||
    !isMiniAppCreationEndStatus(record.status) ||
    typeof record.at !== 'number' ||
    !Number.isSafeInteger(record.at) ||
    record.at < 0
  )
    return undefined;
  return {
    creationId: record.creationId,
    pluginId: record.pluginId,
    status: record.status,
    at: record.at,
  };
}
