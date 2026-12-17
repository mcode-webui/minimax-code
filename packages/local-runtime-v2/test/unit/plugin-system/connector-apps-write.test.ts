// The Connector write contract, pinned against Desktop 3.1.24:
//   - connect dispatches on auth_type: credential_mcp stops before any write,
//     oauth_mcp POSTs a server-built return_url, anything else is platform-managed.
//   - credentials are validated server-side (control characters, GitLab URL).
//   - disconnect is a DELETE; github/gitlab must report disconnected.
// Every assertion is on the request the cloud would receive, so a regression in
// path, method, body or return URL fails here.

import { readFileSync } from 'node:fs';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { ConnectorCloudClient } from '../../../src/service/plugin-system/app/cloud-client.js';
import {
  buildConnectorOAuthReturnUrl,
  connectorReturnOriginsForConsoleBase,
  ConnectorOAuthUrlError,
  PRODUCTION_CONNECTOR_RETURN_ORIGINS,
} from '../../../src/service/plugin-system/app/connector-oauth-url.js';

interface Call {
  readonly method?: string;
  readonly path?: string;
  readonly body?: Record<string, unknown>;
  readonly auth?: string;
}

function clientWith(
  answer: (input: Call) => unknown,
  calls: Call[] = [],
  consoleBaseUrl: string | null = 'https://agent.minimax.cn',
): ConnectorCloudClient {
  return new ConnectorCloudClient(
    {
      request: async (input: Call) => {
        calls.push(input);
        return answer(input);
      },
    } as never,
    { ...(consoleBaseUrl === null ? {} : { consoleBaseUrl }) },
  );
}

const detail = (authType: string) => ({
  connector: { provider: 'github', display_name: 'GitHub', auth_type: authType },
});

describe('the OAuth completion URL', () => {
  it('matches Desktop 36826: path, order and parameters', () => {
    const url = new URL(
      buildConnectorOAuthReturnUrl(
        {
          surface: 'web',
          origin: 'plugin',
          provider: 'github',
          appDisplayName: 'GitHub',
          pluginName: 'github',
          pluginDisplayName: 'GitHub 插件',
          clientRequestId: 'req-1',
        },
        'https://agent.minimax.cn',
      ),
    );
    expect(url.origin).toBe('https://agent.minimax.cn');
    expect(url.pathname).toBe('/connectors/oauth');
    expect([...url.searchParams.keys()]).toEqual([
      'phase',
      'surface',
      'origin',
      'provider',
      'app_display_name',
      'plugin_name',
      'plugin_display_name',
      'client_request_id',
    ]);
    expect(url.searchParams.get('phase')).toBe('complete');
    expect(url.searchParams.get('surface')).toBe('web');
    expect(url.searchParams.get('origin')).toBe('plugin');
    expect(url.searchParams.get('client_request_id')).toBe('req-1');
  });

  it.each(['https://evil.example', 'http://agent.minimax.cn', 'ftp://agent.minimax.cn', 'not-a-url', 'https://user:pass@agent.minimax.cn'])('refuses unapproved or invalid base %s before a write', async (base) => {
    const calls: Call[] = [];
    const client = clientWith(() => detail('oauth_mcp'), calls, base);
    await expect(client.connect({ provider: 'github', origin: 'management', appDisplayName: 'GitHub', clientRequestId: 'r' })).rejects.toMatchObject({ code: 'OAUTH_RETURN_URL_UNAVAILABLE' });
    expect(calls.some((call) => call.path?.endsWith('/connect'))).toBe(false);
  });
  it('accepts only a separately approved synthetic deployment origin', () => {
    const context = { surface: 'web' as const, origin: 'management' as const, provider: 'p', appDisplayName: 'P', clientRequestId: 'r' };
    expect(() => buildConnectorOAuthReturnUrl(context, 'https://fixture.invalid', [])).toThrow(ConnectorOAuthUrlError);
    expect(new URL(buildConnectorOAuthReturnUrl(context, 'https://fixture.invalid', ['https://fixture.invalid'])).origin).toBe('https://fixture.invalid');
  });

  it('derives a deployment origin policy from the configured console base while keeping production defaults', () => {
    const origins = connectorReturnOriginsForConsoleBase('https://fixture.invalid/console?x=1');
    expect(origins).toEqual(
      expect.arrayContaining([...PRODUCTION_CONNECTOR_RETURN_ORIGINS, 'https://fixture.invalid']),
    );
    expect(connectorReturnOriginsForConsoleBase('not-a-url')).toEqual([
      ...PRODUCTION_CONNECTOR_RETURN_ORIGINS,
    ]);
    const context = {
      surface: 'web' as const,
      origin: 'management' as const,
      provider: 'github',
      appDisplayName: 'GitHub',
      clientRequestId: 'r',
    };
    expect(buildConnectorOAuthReturnUrl(context, 'https://fixture.invalid', origins)).toBe(
      'https://fixture.invalid/connectors/oauth?phase=complete&surface=web&origin=management&provider=github&app_display_name=GitHub&client_request_id=r',
    );
  });

  it('omits plugin parameters for the management origin', () => {
    const url = new URL(
      buildConnectorOAuthReturnUrl(
        {
          surface: 'web',
          origin: 'management',
          provider: 'github',
          appDisplayName: 'GitHub',
          clientRequestId: 'req-1',
        },
        'https://agent.minimax.cn',
      ),
    );
    expect(url.searchParams.has('plugin_name')).toBe(false);
    expect(url.searchParams.get('origin')).toBe('management');
  });

  it('refuses a missing base or a plugin origin without a plugin name', () => {
    expect(() =>
      buildConnectorOAuthReturnUrl(
        { surface: 'web', origin: 'management', provider: 'github', appDisplayName: 'GitHub', clientRequestId: 'r' },
        undefined,
      ),
    ).toThrow(ConnectorOAuthUrlError);
    expect(() =>
      buildConnectorOAuthReturnUrl(
        { surface: 'web', origin: 'plugin', provider: 'github', appDisplayName: 'GitHub', clientRequestId: 'r' },
        'https://agent.minimax.cn',
      ),
    ).toThrow(ConnectorOAuthUrlError);
  });
});


describe('account writes without a local gate', () => {
  it('sends connect, credential submission and disconnect to the cloud by default', async () => {
    const calls: Call[] = [];
    const client = new ConnectorCloudClient(
      {
        request: async (input: Call) => {
          calls.push(input);
          if (input.method === 'DELETE') return { status: 'disconnected', revoked: true };
          if (input.path?.endsWith('/connect')) return { status: 'connected' };
          if (input.path?.endsWith('/github')) return detail('oauth_mcp');
          return detail('credential_mcp');
        },
      } as never,
      { consoleBaseUrl: 'https://agent.minimax.cn' },
    );
    await expect(
      client.connect({ provider: 'github', origin: 'management', appDisplayName: 'GitHub', clientRequestId: 'r' }),
    ).resolves.toMatchObject({ kind: 'oauth', status: 'connected' });
    await expect(
      client.connectWithCredentials({ provider: 'gitlab', clientRequestId: 'r', credentials: [{ name: 'TOKEN', value: 'synthetic' }] }),
    ).resolves.toMatchObject({ kind: 'credential', status: 'connected' });
    await expect(client.disconnect('github')).resolves.toMatchObject({ status: 'disconnected' });
    expect(calls.some((call) => call.method === 'POST' && call.path?.endsWith('/github/connect'))).toBe(true);
    expect(calls.some((call) => call.method === 'POST' && call.path?.endsWith('/gitlab/connect'))).toBe(true);
    expect(calls.some((call) => call.method === 'DELETE' && call.path?.endsWith('/github'))).toBe(true);
  });

  it('leaves no environment gate in the runtime wiring', () => {
    const forbidden = new Set([
      'MAVIS_CONNECTOR_ACCOUNT_WRITES',
      'allowAccountWrites',
      'allowOfficialUninstall',
      'assertAccountWriteAllowed',
      'OFFICIAL_PLUGIN_UNINSTALL_DISABLED',
    ]);
    const sources = [
      new URL('../../../src/service/plugin-system/initialize.ts', import.meta.url),
      new URL('../../../src/service/plugin-system/app/cloud-client.ts', import.meta.url),
      new URL('../../../src/service/plugin-system/plugin/runtime/desktop-facade.ts', import.meta.url),
    ];
    const hits: { file: string; line: number; text: string }[] = [];
    for (const url of sources) {
      const text = readFileSync(url, 'utf8');
      const file = ts.createSourceFile(
        url.pathname,
        text,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
      );
      const visit = (node: ts.Node): void => {
        if (
          (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
          forbidden.has(node.text)
        ) {
          const position = file.getLineAndCharacterOfPosition(node.getStart(file));
          hits.push({ file: url.pathname, line: position.line + 1, text: node.text });
        }
        ts.forEachChild(node, visit);
      };
      visit(file);
    }
    expect(hits).toEqual([]);
  });
});

describe('connect', () => {
  it('starts an OAuth provider with the server-built return_url and client_request_id', async () => {
    const calls: Call[] = [];
    const client = clientWith(
      (input) => {
        if (input.path?.endsWith('/connect')) {
          return { authorization_url: 'https://cloud.example.invalid/auth', status: 'connecting' };
        }
        return detail('oauth_mcp');
      },
      calls,
    );
    const outcome = await client.connect({
      provider: 'github',
      origin: 'management',
      appDisplayName: 'GitHub',
      clientRequestId: 'req-1',
    });
    expect(outcome).toMatchObject({
      kind: 'oauth',
      authorizationUrl: 'https://cloud.example.invalid/auth',
      status: 'connecting',
    });
    const start = calls.find((call) => call.path?.endsWith('/connect'));
    expect(start).toMatchObject({ method: 'POST', auth: 'required' });
    expect(start?.body).toEqual({
      client_request_id: 'req-1',
      return_url:
        'https://agent.minimax.cn/connectors/oauth?phase=complete&surface=web&origin=management&provider=github&app_display_name=GitHub&client_request_id=req-1',
    });
  });

  it('keeps status and error reasons on the connect outcome for the WebUI', async () => {
    const client = clientWith((input) =>
      input.path?.endsWith('/github')
        ? detail('oauth_mcp')
        : { status: 'error', error_reason: 'github_app_installation_required' },
    );
    const outcome = await client.connect({
      provider: 'github',
      origin: 'management',
      appDisplayName: 'GitHub',
      clientRequestId: 'req-reason',
    });
    expect(outcome).toMatchObject({
      kind: 'oauth',
      status: 'error',
      errorReason: 'github_app_installation_required',
    });
  });

  it('stops at credential_required without writing to the cloud', async () => {
    const calls: Call[] = [];
    const client = clientWith(() => detail('credential_mcp'), calls);
    const outcome = await client.connect({
      provider: 'github',
      origin: 'management',
      appDisplayName: 'GitHub',
      clientRequestId: 'req-1',
    });
    expect(outcome).toMatchObject({ kind: 'credential_required' });
    expect(outcome.connector?.authType).toBe('credential_mcp');
    expect(calls.some((call) => call.path?.endsWith('/connect'))).toBe(false);
  });

  it('starts a platform-managed provider without a return_url', async () => {
    const calls: Call[] = [];
    const client = clientWith(
      (input) => (input.path?.endsWith('/connect') ? { status: 'connected' } : detail('platform_managed')),
      calls,
    );
    const outcome = await client.connect({
      provider: 'github',
      origin: 'management',
      appDisplayName: 'GitHub',
      clientRequestId: 'req-2',
    });
    expect(outcome).toMatchObject({ kind: 'platform_managed', status: 'connected' });
    const start = calls.find((call) => call.path?.endsWith('/connect'));
    expect(start?.body).toEqual({ client_request_id: 'req-2' });
  });

  it('refuses an OAuth start when the console base is not configured', async () => {
    const calls: Call[] = [];
    const client = clientWith(() => detail('oauth_mcp'), calls, null);
    await expect(
      client.connect({
        provider: 'github',
        origin: 'management',
        appDisplayName: 'GitHub',
        clientRequestId: 'req-1',
      }),
    ).rejects.toMatchObject({ code: 'OAUTH_RETURN_URL_UNAVAILABLE' });
    expect(calls.some((call) => call.path?.endsWith('/connect'))).toBe(false);
  });
});

describe('credential submission', () => {
  it('normalises the GitLab API URL and posts the credential entries', async () => {
    const calls: Call[] = [];
    const client = clientWith(
      (input) =>
        input.path?.endsWith('/connect')
          ? { status: 'connected' }
          : { connector: { provider: 'gitlab', auth_type: 'credential_mcp' } },
      calls,
    );
    const outcome = await client.connectWithCredentials({
      provider: 'gitlab',
      clientRequestId: 'req-3',
      credentials: [
        { name: 'GITLAB_API_URL', value: 'https://gitlab.example.com/team/' },
        { name: 'TOKEN', value: 'synthetic' },
      ],
    });
    expect(outcome).toMatchObject({ kind: 'credential', status: 'connected' });
    const start = calls.find((call) => call.path?.endsWith('/connect'));
    expect(start?.body).toEqual({
      client_request_id: 'req-3',
      credentials: [
        { name: 'GITLAB_API_URL', value: 'https://gitlab.example.com/team/api/v4' },
        { name: 'TOKEN', value: 'synthetic' },
      ],
    });
  });

  it('refuses control characters and an invalid GitLab URL before writing', async () => {
    const calls: Call[] = [];
    const client = clientWith(() => ({ status: 'connected' }), calls);
    await expect(
      client.connectWithCredentials({
        provider: 'gitlab',
        clientRequestId: 'req-4',
        credentials: [{ name: 'TOKEN', value: 'bad\u0007value' }],
      }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_CREDENTIAL_INVALID' });
    await expect(
      client.connectWithCredentials({
        provider: 'gitlab',
        clientRequestId: 'req-4',
        credentials: [{ name: 'GITLAB_API_URL', value: 'http://gitlab.example.com' }],
      }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_CREDENTIAL_INVALID' });
    expect(calls).toHaveLength(0);
  });

  it('rejects a non-v4 API prefix and keeps an explicit /api/v4 suffix', async () => {
    const calls: Call[] = [];
    const client = clientWith(() => ({ status: 'connected' }), calls);
    await expect(
      client.connectWithCredentials({
        provider: 'gitlab',
        clientRequestId: 'req-5',
        credentials: [{ name: 'GITLAB_API_URL', value: 'https://gitlab.example.com/api/v3' }],
      }),
    ).rejects.toMatchObject({ code: 'CONNECTOR_CREDENTIAL_INVALID' });
    await client.connectWithCredentials({
      provider: 'gitlab',
      clientRequestId: 'req-6',
      credentials: [{ name: 'GITLAB_API_URL', value: 'https://gitlab.example.com/api/v4' }],
    });
    const body = calls.find((call) => call.path?.endsWith('/connect'))?.body;
    expect(body?.credentials).toEqual([
      { name: 'GITLAB_API_URL', value: 'https://gitlab.example.com/api/v4' },
    ]);
  });
});

describe('disconnect', () => {
  it('deletes the connection and keeps github/gitlab honouring the disconnected status', async () => {
    const calls: Call[] = [];
    const client = clientWith(
      (input) =>
        input.method === 'DELETE'
          ? { status: 'disconnected', revoked: false }
          : detail('oauth_mcp'),
      calls,
    );
    await expect(client.disconnect('github')).resolves.toMatchObject({
      status: 'disconnected',
      revoked: false,
    });
    expect(calls[0]).toMatchObject({
      method: 'DELETE',
      path: '/minimax-cloud/api/v1/connectors/github',
      auth: 'required',
    });
  });

  it('fails when github still reports a live connection', async () => {
    const client = clientWith(() => ({ status: 'connected' }));
    await expect(client.disconnect('github')).rejects.toMatchObject({
      code: 'CONNECTOR_REMAINS_CONNECTED',
    });
  });

  it('accepts another provider answer that is not disconnected', async () => {
    const client = clientWith(() => ({ status: 'disconnected' }));
    await expect(client.disconnect('notion')).resolves.toMatchObject({ status: 'disconnected' });
  });
});
