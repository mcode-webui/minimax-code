// The OAuth completion page the cloud redirects the person back to.
//
// Desktop builds this URL in its renderer (`36826` module `mP`): the cloud
// console origin plus `/connectors/oauth` with the completion parameters. In
// the WebUI the browser never composes a cloud URL (ADR 0004/0031 keeps cloud
// credentials and origins server-side), so the runtime builds the same URL from
// its configured console base and returns only the cloud-issued
// `authorization_url` to the browser.
//
// Parameter names and order follow Desktop:
//   phase=complete, surface, origin, provider, app_display_name,
//   [plugin_name, plugin_display_name], client_request_id

export type ConnectorOAuthOrigin = 'management' | 'plugin';
/** Desktop sends `desktop` from the Electron app and `web` otherwise; the WebUI is `web`. */
export type ConnectorOAuthSurface = 'web' | 'desktop';

export interface ConnectorOAuthContext {
  readonly surface: ConnectorOAuthSurface;
  readonly origin: ConnectorOAuthOrigin;
  readonly provider: string;
  readonly appDisplayName: string;
  readonly pluginName?: string;
  readonly pluginDisplayName?: string;
  readonly clientRequestId: string;
}

export class ConnectorOAuthUrlError extends Error {
  constructor(readonly code: 'OAUTH_RETURN_URL_UNAVAILABLE' | 'OAUTH_CONTEXT_INVALID') {
    super(code);
    this.name = 'ConnectorOAuthUrlError';
  }
}

const CLIENT_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/u;

// Deployment policy, independent of NEXT_PUBLIC_DOMAIN_URL. Non-production
// deployments must explicitly supply their own reviewed origin set.
export const PRODUCTION_CONNECTOR_RETURN_ORIGINS: readonly string[] = [
  'https://agent.minimax.cn',
  'https://agent.minimax.io',
];

/**
 * The deployment's return-origin policy: the production origins plus the
 * configured console origin when it is a valid HTTP(S) base without
 * credentials. A custom deployment would otherwise refuse its own return URL.
 */
export function connectorReturnOriginsForConsoleBase(
  consoleBaseUrl: string,
): readonly string[] {
  const origins = new Set(PRODUCTION_CONNECTOR_RETURN_ORIGINS);
  try {
    const configured = new URL(consoleBaseUrl);
    if (
      !configured.username &&
      !configured.password &&
      (configured.protocol === 'http:' || configured.protocol === 'https:')
    ) {
      origins.add(configured.origin);
    }
  } catch {
    // An invalid configured base is already refused by the URL builder itself.
  }
  return [...origins];
}

export function buildConnectorOAuthReturnUrl(
  context: ConnectorOAuthContext,
  consoleBaseUrl: string | undefined,
  allowedOrigins: readonly string[] = PRODUCTION_CONNECTOR_RETURN_ORIGINS,
): string {
  const base = consoleBaseUrl?.trim();
  if (!base || !/^https?:\/\//u.test(base)) throw new ConnectorOAuthUrlError('OAUTH_RETURN_URL_UNAVAILABLE');
  const provider = context.provider.trim();
  const appDisplayName = context.appDisplayName.trim();
  if (!provider) throw new ConnectorOAuthUrlError('OAUTH_CONTEXT_INVALID');
  if (context.origin === 'plugin' && !context.pluginName?.trim()) {
    throw new ConnectorOAuthUrlError('OAUTH_CONTEXT_INVALID');
  }
  if (!CLIENT_REQUEST_ID.test(context.clientRequestId)) {
    throw new ConnectorOAuthUrlError('OAUTH_CONTEXT_INVALID');
  }
  let url: URL;
  try {
    const configured = new URL(base);
    if (configured.username || configured.password || !['http:', 'https:'].includes(configured.protocol)) throw new Error('invalid base');
    url = new URL('/connectors/oauth', configured);
    if (!allowedOrigins.includes(url.origin)) throw new Error('origin not allowed');
  } catch {
    throw new ConnectorOAuthUrlError('OAUTH_RETURN_URL_UNAVAILABLE');
  }
  url.searchParams.set('phase', 'complete');
  url.searchParams.set('surface', context.surface);
  url.searchParams.set('origin', context.origin);
  url.searchParams.set('provider', provider);
  url.searchParams.set('app_display_name', appDisplayName || provider);
  if (context.origin === 'plugin' && context.pluginName?.trim()) {
    url.searchParams.set('plugin_name', context.pluginName.trim());
    url.searchParams.set(
      'plugin_display_name',
      context.pluginDisplayName?.trim() || context.pluginName.trim(),
    );
  }
  url.searchParams.set('client_request_id', context.clientRequestId);
  return url.toString();
}
