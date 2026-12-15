/**
 * Host observation and navigation for Mini App pages.
 *
 * The page asks for UI preferences and the Host's navigation state, and may
 * open a small allowlist of Host destinations after a user gesture. Only the
 * whitelisted fields cross this boundary.
 */

export const MINIAPP_HOST_ERROR_CODES = Object.freeze([
  'invalid_request',
  'not_permitted',
  'permission_denied',
  'host_unavailable',
  'unsupported_source',
  'unsupported_target',
  'target_unavailable',
  'result_unknown',
] as const);

export type MiniAppHostErrorCode = (typeof MINIAPP_HOST_ERROR_CODES)[number];

/** Manifest `hostAccess` entries. UI preferences and user-activated opens need no observation grant. */
export const MINIAPP_HOST_ACCESS_ITEMS = Object.freeze(['navigation.read'] as const);

export type MiniAppHostAccessItem = (typeof MINIAPP_HOST_ACCESS_ITEMS)[number];

export function isMiniAppHostAccess(value: unknown): value is MiniAppHostAccessItem {
  return (
    typeof value === 'string' &&
    (MINIAPP_HOST_ACCESS_ITEMS as readonly string[]).includes(value)
  );
}

export function isMiniAppHostErrorCode(value: unknown): value is MiniAppHostErrorCode {
  return (
    typeof value === 'string' &&
    (MINIAPP_HOST_ERROR_CODES as readonly string[]).includes(value)
  );
}

export interface MiniAppHostUIState {
  readonly theme: 'light' | 'dark';
  readonly language: string;
}

export type MiniAppHostView = 'home' | 'conversation' | 'plugins' | 'schedule' | 'other';

export interface MiniAppHostNavigationState {
  readonly key: string;
  readonly view: MiniAppHostView;
  readonly overlay: { readonly type: 'settings' } | null;
}

export interface MiniAppHostPublishedState {
  readonly ui: MiniAppHostUIState;
  readonly navigation: {
    readonly context: string;
    readonly view: MiniAppHostView;
    readonly overlay: { readonly type: 'settings' } | null;
  } | null;
}

export type MiniAppHostOpenTarget =
  | { readonly id: 'home' | 'plugins' | 'schedule' }
  | { readonly id: 'settings'; readonly section?: 'appearance' | 'language' }
  | { readonly id: 'session'; readonly sessionId: string; readonly source: 'local' };

export type MiniAppHostOpenResult =
  | { readonly status: 'opened' }
  | { readonly status: 'cancelled'; readonly reason: 'user_cancelled' | 'superseded' };

export type MiniAppHostStateResponse<T> =
  | { readonly success: true; readonly state: T }
  | { readonly success: false; readonly code: MiniAppHostErrorCode };

export type MiniAppHostOpenResponse =
  | { readonly success: true; readonly result: MiniAppHostOpenResult }
  | { readonly success: false; readonly code: MiniAppHostErrorCode };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const VIEWS: readonly MiniAppHostView[] = ['home', 'conversation', 'plugins', 'schedule', 'other'];

function parseView(value: unknown): MiniAppHostView | null {
  return typeof value === 'string' && (VIEWS as readonly string[]).includes(value)
    ? (value as MiniAppHostView)
    : null;
}

function readOverlay(
  value: unknown,
): { readonly type: 'settings' } | null | undefined {
  if (value === null) return null;
  return isRecord(value) && value.type === 'settings' ? { type: 'settings' } : undefined;
}

/** Rebuilds the public allowlist so extra Host or page metadata cannot cross the boundary. */
export function parseMiniAppHostUIState(value: unknown): MiniAppHostUIState | null {
  if (!isRecord(value)) return null;
  const { theme, language } = value;
  return (theme === 'light' || theme === 'dark') &&
    typeof language === 'string' &&
    language.length > 0 &&
    language.length <= 64 &&
    /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/u.test(language)
    ? { theme, language }
    : null;
}

export function parseMiniAppHostNavigationState(
  value: unknown,
): MiniAppHostNavigationState | null {
  if (!isRecord(value)) return null;
  const { key } = value;
  const view = parseView(value.view);
  const overlay = readOverlay(value.overlay);
  return typeof key === 'string' &&
    key.length > 0 &&
    key.length <= 256 &&
    view &&
    overlay !== undefined
    ? { key, view, overlay }
    : null;
}

export function parseMiniAppHostPublishedState(value: unknown): MiniAppHostPublishedState | null {
  if (!isRecord(value)) return null;
  const ui = parseMiniAppHostUIState(value.ui);
  if (ui && value.navigation === null) return { ui, navigation: null };
  if (!isRecord(value.navigation)) return null;
  const { context } = value.navigation;
  const view = parseView(value.navigation.view);
  const overlay = readOverlay(value.navigation.overlay);
  return ui &&
    typeof context === 'string' &&
    context.length > 0 &&
    context.length <= 8192 &&
    view &&
    overlay !== undefined
    ? { ui, navigation: { context, view, overlay } }
    : null;
}

/** Reject paths, URLs and cross-Runtime fallbacks; keep source errors separate from malformed input. */
export function readMiniAppHostOpenTarget(
  value: unknown,
):
  | { readonly success: true; readonly target: MiniAppHostOpenTarget }
  | { readonly success: false; readonly code: MiniAppHostErrorCode } {
  if (!isRecord(value) || typeof value.id !== 'string') {
    return { success: false, code: 'invalid_request' };
  }
  const exact = (keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key));
  if (value.id === 'home' || value.id === 'plugins' || value.id === 'schedule') {
    return exact(['id'])
      ? { success: true, target: { id: value.id } }
      : { success: false, code: 'invalid_request' };
  }
  if (value.id === 'settings') {
    if (!exact(['id', 'section'])) return { success: false, code: 'invalid_request' };
    if (value.section === undefined) return { success: true, target: { id: 'settings' } };
    return value.section === 'appearance' || value.section === 'language'
      ? { success: true, target: { id: 'settings', section: value.section } }
      : { success: false, code: 'unsupported_target' };
  }
  if (value.id === 'session') {
    if (
      !exact(['id', 'sessionId', 'source']) ||
      typeof value.sessionId !== 'string' ||
      !value.sessionId.trim() ||
      value.sessionId.length > 256 ||
      /[\u0000-\u001f\u007f]/u.test(value.sessionId)
    ) {
      return { success: false, code: 'invalid_request' };
    }
    if (typeof value.source !== 'string') return { success: false, code: 'invalid_request' };
    if (value.source !== 'local') return { success: false, code: 'unsupported_source' };
    return {
      success: true,
      target: { id: 'session', sessionId: value.sessionId, source: 'local' },
    };
  }
  return { success: false, code: 'unsupported_target' };
}

export function parseMiniAppHostOpenTarget(value: unknown): MiniAppHostOpenTarget | null {
  const read = readMiniAppHostOpenTarget(value);
  return read.success ? read.target : null;
}

export function parseMiniAppHostOpenResult(value: unknown): MiniAppHostOpenResult | null {
  if (!isRecord(value)) return null;
  if (value.status === 'opened') return { status: 'opened' };
  return value.status === 'cancelled' &&
    (value.reason === 'user_cancelled' || value.reason === 'superseded')
    ? { status: 'cancelled', reason: value.reason }
    : null;
}

function parseFailure(value: unknown): { readonly success: false; readonly code: MiniAppHostErrorCode } | null {
  return isRecord(value) && value.success === false && isMiniAppHostErrorCode(value.code)
    ? { success: false, code: value.code }
    : null;
}

export function parseMiniAppHostUIResponse(value: unknown): MiniAppHostStateResponse<MiniAppHostUIState> | null {
  if (!isRecord(value)) return null;
  if (value.success === true) {
    const state = parseMiniAppHostUIState(value.state);
    if (state) return { success: true, state };
  }
  return parseFailure(value);
}

export function parseMiniAppHostNavigationResponse(
  value: unknown,
): MiniAppHostStateResponse<MiniAppHostNavigationState> | null {
  if (!isRecord(value)) return null;
  if (value.success === true) {
    const state = parseMiniAppHostNavigationState(value.state);
    if (state) return { success: true, state };
  }
  return parseFailure(value);
}

export function parseMiniAppHostOpenResponse(value: unknown): MiniAppHostOpenResponse | null {
  if (!isRecord(value)) return null;
  if (value.success === true) {
    const result = parseMiniAppHostOpenResult(value.result);
    if (result) return { success: true, result };
  }
  return parseFailure(value);
}
