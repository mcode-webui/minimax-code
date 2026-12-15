// Credential submission validation, ported from Desktop 3.1.24.
//
// Desktop's connect module (`82739` module 7650 + module 66460) rejects control
// characters in any field value and, for GitLab's `GITLAB_API_URL` field,
// normalises the base URL to `.../api/v4` with an https-only rule. Doing this
// on the server matters for the WebUI: the browser never holds the credential
// semantics either, and a bad value is refused before it reaches the cloud.

import type { ConnectorCredentialEntry } from '@mavis/protocol/local';

export class ConnectorCredentialError extends Error {
  constructor(
    readonly code: 'CONNECTOR_CREDENTIAL_INVALID',
    message: string,
  ) {
    super(message);
    this.name = 'ConnectorCredentialError';
  }
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/u;
const GITLAB_PATH = /^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/u;

/** The one provider-specific field Desktop normalises (`66460` RQ). */
export function isGitLabApiUrlField(provider: string, name: string): boolean {
  return provider === 'gitlab' && name === 'GITLAB_API_URL';
}

/**
 * Desktop's `j7` normaliser: an https URL with no query, fragment or userinfo,
 * whose path is plain path segments; a trailing slash is dropped, an
 * `/api/v4` suffix is kept, another `/api/vN` prefix is refused, and anything
 * else gains `/api/v4`.
 */
export function normalizeGitLabApiUrl(value: string): string | undefined {
  if (!value.startsWith('https://') || /[\s\\?#]/u.test(value)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) {
    return undefined;
  }
  const slash = value.indexOf('/', 8);
  const origin = slash === -1 ? value : value.slice(0, slash);
  const path = slash === -1 ? '/' : value.slice(slash);
  if (origin.includes('@') || path !== parsed.pathname || !GITLAB_PATH.test(path)) return undefined;
  const trimmed = path.replace(/\/$/u, '');
  if (trimmed.endsWith('/api/v4')) return value;
  if (/\/api\/v\d+(?:\/|$)/u.test(trimmed)) return undefined;
  return `${origin}${trimmed}/api/v4`;
}

/**
 * Validate and normalise one credential submission.
 *
 * Values are never logged or echoed; the error names the field only.
 */
export function normalizeConnectorCredentials(
  provider: string,
  credentials: readonly ConnectorCredentialEntry[],
): readonly ConnectorCredentialEntry[] {
  return credentials.map((entry) => {
    if (CONTROL_CHARACTERS.test(entry.value)) {
      throw new ConnectorCredentialError(
        'CONNECTOR_CREDENTIAL_INVALID',
        `Credential field ${entry.name} contains control characters`,
      );
    }
    if (isGitLabApiUrlField(provider, entry.name)) {
      const normalized = normalizeGitLabApiUrl(entry.value);
      if (normalized === undefined) {
        throw new ConnectorCredentialError('CONNECTOR_CREDENTIAL_INVALID', 'Invalid GitLab API URL');
      }
      return { name: entry.name, value: normalized };
    }
    return { name: entry.name, value: entry.value };
  });
}
