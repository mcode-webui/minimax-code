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

const MINIAPP_ID_PATTERN = /^[a-zA-Z0-9_.:-]+$/;

function boundedText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function boundedId(value: unknown): value is string {
  return boundedText(value, 128) && MINIAPP_ID_PATTERN.test(value);
}

function isValidPluginId(value: unknown): value is string {
  return (
    boundedText(value, 80) &&
    /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/.test(value)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** One idea the Launchpad proposes from a recent conversation. */
export interface MiniAppIdea {
  readonly title: string;
  readonly subtitle: string;
  readonly requirements: string;
  readonly sourceSessionId: string;
  readonly sourceTitle: string;
}

export function isMiniAppIdea(value: unknown): value is MiniAppIdea {
  if (!isRecord(value)) return false;
  const idea = value as Record<string, unknown>;
  return (
    boundedText(idea.title, 60) &&
    boundedText(idea.subtitle, 100) &&
    boundedText(idea.requirements, 1200) &&
    boundedId(idea.sourceSessionId) &&
    boundedText(idea.sourceTitle, 500)
  );
}

const LAUNCHPAD_COMMAND_KEYS: Readonly<Record<string, readonly string[]>> = {
  list: ['action'],
  'suggestion-expose': ['action', 'requestId', 'sessionId', 'sourceMessageId', 'prepareOnly'],
  'suggestion-dismiss': ['action', 'requestId'],
  'suggestion-cancel': ['action', 'requestId'],
  'creation-ideas': ['action', 'language'],
  'creation-start': [
    'action',
    'requestId',
    'requirements',
    'sourceSessionId',
    'workspaceDir',
    'recommendationId',
    'sourceSummary',
  ],
  'creation-stop': ['action', 'creationId'],
  'creation-remove': ['action', 'creationId'],
  'creation-maintenance': ['action', 'pluginId', 'recover'],
  'creation-get': ['action', 'creationId', 'sessionId'],
};

export function isLaunchpadCommand(value: unknown): boolean {
  if (!isRecord(value) || typeof value.action !== 'string') return false;
  const keys = LAUNCHPAD_COMMAND_KEYS[value.action];
  if (!keys || Object.keys(value).some((key) => !keys.includes(key))) return false;
  if (value.action === 'suggestion-expose') {
    return (
      boundedId(value.requestId) &&
      boundedId(value.sessionId) &&
      boundedId(value.sourceMessageId) &&
      (value.prepareOnly === undefined || typeof value.prepareOnly === 'boolean')
    );
  }
  if (value.action === 'suggestion-dismiss' || value.action === 'suggestion-cancel') {
    return boundedId(value.requestId);
  }
  if (value.action === 'creation-ideas') {
    return value.language === 'zh' || value.language === 'en';
  }
  if (value.action === 'list') return Object.keys(value).length === 1;
  if (value.action === 'creation-start') {
    return (
      boundedId(value.requestId) &&
      (value.recommendationId === undefined || boundedId(value.recommendationId)) &&
      typeof value.requirements === 'string' &&
      value.requirements.length <= 12000 &&
      (value.workspaceDir === undefined ||
        (boundedText(value.workspaceDir, 4096) && !value.workspaceDir.includes('\0'))) &&
      (value.sourceSummary === undefined ||
        (boundedId(value.sourceSessionId) &&
          boundedText(value.sourceSummary, 12000))) &&
      (value.sourceSessionId === undefined || boundedId(value.sourceSessionId)) &&
      (value.requirements.trim().length > 0 || boundedId(value.sourceSessionId))
    );
  }
  if (value.action === 'creation-stop' || value.action === 'creation-remove') {
    return boundedId(value.creationId);
  }
  if (value.action === 'creation-get') {
    return (
      (boundedId(value.creationId) && value.sessionId === undefined) ||
      (boundedId(value.sessionId) && value.creationId === undefined)
    );
  }
  if (value.action === 'creation-maintenance') {
    return isValidPluginId(value.pluginId) && typeof value.recover === 'boolean';
  }
  return false;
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
  | { readonly ok: true; readonly ideas: readonly MiniAppIdea[] }
  | {
      readonly ok: true;
      readonly suggestion: { readonly requestId: string; readonly admitted: boolean };
    }
  | { readonly ok: false; readonly code: MiniAppLaunchpadErrorCode };

export type MiniAppSuggestionReviewResponse =
  | { readonly ok: true; readonly admitted: boolean }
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
