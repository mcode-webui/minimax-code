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

export function buildConnectorOAuthReturnUrl(
  context: ConnectorOAuthContext,
  consoleBaseUrl: string | undefined,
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
    url = new URL('/connectors/oauth', base);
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
