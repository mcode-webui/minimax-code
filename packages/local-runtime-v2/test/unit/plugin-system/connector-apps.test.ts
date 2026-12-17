// The Connector application reads: envelope tolerance, stated vs absent state.
//
// The page must be able to tell three things apart, and this file pins each:
// a list that carried no apps (empty account), a status the cloud omitted
// (`unknown`, not "connected"), and a malformed answer (a transport error the
// page shows as a failed read). The reads also have to keep the two shapes
// Desktop's renderer reads: `auth_type` with credential fields, and a status
// budget separate from the decoration's.

import { describe, expect, it } from 'vitest';

import { MARKETPLACE_VISIBILITY_DESKTOP_VERSION } from '@mavis/shared/marketplace-visibility';
import { ConnectorCloudClient } from '../../../src/service/plugin-system/app/cloud-client.js';
import { PluginSystemCloudTransport } from '../../../src/service/plugin-system/cloud-transport.js';
import { createCliManagementApplication } from '../../../src/application/cli-management-application.js';

interface Call {
  readonly method?: string;
  readonly path?: string;
  readonly query?: unknown;
  readonly auth?: string;
  readonly timeoutMs?: number;
}

function clientWith(
  answer: unknown | ((input: Call) => unknown),
  calls: Call[] = [],
): ConnectorCloudClient {
  return new ConnectorCloudClient({
    request: async (input: Call) => {
      calls.push(input);
      return typeof answer === 'function' ? (answer as (input: Call) => unknown)(input) : answer;
    },
  } as never);
}

describe('the declared desktop version on connector cloud requests', () => {
  it('sends the configured desktop release version on reads and writes instead of a dev host label', async () => {
    const queries: string[] = [];
    const transport = new PluginSystemCloudTransport({
      baseUrl: 'https://agent.example',
      appVersion: 'webui-dev',
      authContextGetter: () => ({ accessToken: 'test-token', realUserID: 'test-user' }),
      fetchImpl: async (input) => {
        const version = new URL(String(input)).searchParams.get('desktop_version');
        queries.push(version ?? 'missing');
        if (version !== MARKETPLACE_VISIBILITY_DESKTOP_VERSION) {
          return Response.json({ base_resp: { status_code: 1406010011 } });
        }
        return Response.json({ apps: [], tools: [] });
      },
    });
    const client = new ConnectorCloudClient(transport, {
      desktopVersion: MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
    });
    await expect(client.listConnected()).resolves.toEqual([]);
    await expect(client.listTools('github')).resolves.toEqual([]);
    await expect(client.disconnect('github')).rejects.toMatchObject({ code: 'CONNECTOR_REMAINS_CONNECTED' });
    expect(queries).toEqual([
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
      MARKETPLACE_VISIBILITY_DESKTOP_VERSION,
    ]);
  });
});

describe('the connected application list', () => {
  it('reads branding, status, connection and the sign-in method', async () => {
    const calls: Call[] = [];
    const client = clientWith(
      {
        apps: [
          {
            provider: 'github',
            display_name: 'GitHub',
            logo_url: 'https://example.invalid/gh.png',
            dark_logo_url: 'https://example.invalid/gh-dark.png',
            description: 'Code hosting',
            status: 'needs_reconnect',
            connection: { status: 'needs_reconnect', status_reason: 'token expired' },
            actions: { can_connect: true, connect_button_text: '重新连接' },
            auth_type: 'oauth_mcp',
            credential_fields: [{ name: 'token', label: 'Token', required: true }],
            permissions: ['repo:read'],
          },
        ],
      },
      calls,
    );
    await expect(client.listConnected()).resolves.toEqual([
      {
        provider: 'github',
        displayName: 'GitHub',
        logoUrl: 'https://example.invalid/gh.png',
        darkLogoUrl: 'https://example.invalid/gh-dark.png',
        description: 'Code hosting',
        status: 'needs_reconnect',
        connection: { status: 'needs_reconnect', statusReason: 'token expired' },
        actions: { canConnect: true, connectButtonText: '重新连接' },
        authType: 'oauth_mcp',
        credentialFields: [{ name: 'token', label: 'Token', required: true }],
        permissions: ['repo:read'],
      },
    ]);
    expect(calls[0]).toMatchObject({
      method: 'GET',
      path: '/minimax-cloud/api/v1/connectors/connected/list',
      auth: 'required',
    });
  });

  it('passes the search keyword through to the server', async () => {
    const calls: Call[] = [];
    const client = clientWith({ apps: [] }, calls);
    await client.listConnected({ keyword: 'git' });
    expect(calls[0]?.query).toEqual({ keyword: 'git' });
  });

  it('keeps an App row error_reason as statusReason when status_reason is absent', async () => {
    const client = clientWith((input) =>
      input.path?.endsWith('/connected/list')
        ? {
            apps: [
              {
                provider: 'github',
                status: 'error',
                error_reason: 'github_app_installation_required',
              },
              {
                provider: 'gitlab',
                status: 'error',
                status_reason: 'primary_reason',
                error_reason: 'secondary_reason',
              },
            ],
          }
        : {
            connector: {
              provider: 'github',
              status: 'error',
              errorReason: 'github_app_installation_required',
            },
          },
    );
    await expect(client.listConnected()).resolves.toEqual([
      {
        provider: 'github',
        status: 'error',
        statusReason: 'github_app_installation_required',
      },
      {
        provider: 'gitlab',
        status: 'error',
        statusReason: 'primary_reason',
      },
    ]);
    await expect(client.getDetail('github')).resolves.toMatchObject({
      provider: 'github',
      status: 'error',
      statusReason: 'github_app_installation_required',
    });
  });

  it('answers an empty list rather than a malformed one', async () => {
    const client = clientWith({});
    await expect(client.listConnected()).resolves.toEqual([]);
  });
});

describe('the status read', () => {
  it('keeps an unstated status as unknown instead of inventing a connection', async () => {
    const calls: Call[] = [];
    const client = clientWith({ connection: { connected_at_ms: 1 } }, calls);
    await expect(client.getStatus('github')).resolves.toMatchObject({
      status: 'unknown',
      connection: { connectedAtMs: 1 },
    });
    expect(calls[0]).toMatchObject({
      path: '/minimax-cloud/api/v1/connectors/github/status',
      auth: 'required',
    });
  });

  it('falls back to the connection view when only it states the status', async () => {
    const client = clientWith({ connection: { status: 'connected' } });
    await expect(client.getStatus('github')).resolves.toMatchObject({ status: 'connected' });
  });
});

describe('the detail read', () => {
  it('reads the cloud envelope {connector}, like Desktop module 39444', async () => {
    const calls: Call[] = [];
    const client = clientWith(
      {
        connector: {
          provider: 'gitlab',
          display_name: 'GitLab',
          auth_type: 'credential_mcp',
          credential: { inputs: [{ name: 'api_url', label: 'API URL' }] },
        },
      },
      calls,
    );
    await expect(client.getDetail('gitlab')).resolves.toMatchObject({
      provider: 'gitlab',
      displayName: 'GitLab',
      authType: 'credential_mcp',
      credentialFields: [{ name: 'api_url', label: 'API URL' }],
    });
    expect(calls[0]).toMatchObject({
      path: '/minimax-cloud/api/v1/connectors/gitlab',
      auth: 'required',
    });
  });

  it('keeps a nested {app} and a bare record readable for adapted hosts', async () => {
    await expect(
      clientWith({ app: { provider: 'notion' } }).getDetail('notion'),
    ).resolves.toMatchObject({ provider: 'notion' });
    await expect(clientWith({ provider: 'notion' }).getDetail('notion')).resolves.toMatchObject({
      provider: 'notion',
    });
  });

  it('refuses an answer with no provider, including an empty connector envelope', async () => {
    await expect(clientWith({ display_name: 'GitHub' }).getDetail('github')).rejects.toMatchObject({
      code: 'RESPONSE_INVALID',
    });
    await expect(clientWith({ connector: null }).getDetail('github')).rejects.toMatchObject({
      code: 'RESPONSE_INVALID',
    });
  });
});

describe('the CLI management wrapper', () => {
  function managementWith(client: ConnectorCloudClient) {
    return createCliManagementApplication({
      application: {
        plugins: {
          listConnectedConnectorApps: (input?: { readonly keyword?: string }) =>
            client.listConnected(input),
          getConnectorApp: (provider: string) => client.getDetail(provider),
          getConnectorAppStatus: (provider: string) => client.getStatus(provider),
          listConnectorAppTools: (
            provider: string,
            input?: { readonly includeDisabled?: boolean },
          ) => client.listTools(provider, input),
        },
      } as never,
      canvas: {} as never,
      mcp: {} as never,
    });
  }

  it('wraps the real {connector} detail answer as {app} for the browser', async () => {
    const client = clientWith({
      connector: { provider: 'github', display_name: 'GitHub', auth_type: 'oauth_mcp' },
    });
    const result = await managementWith(client).connectorApps({
      action: 'getDetail',
      input: { provider: 'github' },
    });
    expect(result).toEqual({
      app: { provider: 'github', displayName: 'GitHub', authType: 'oauth_mcp' },
    });
  });

  it('lets a failed tool read reject instead of answering an empty list', async () => {
    const client = clientWith(() => {
      throw new Error('tools failed');
    });
    await expect(
      managementWith(client).connectorApps({
        action: 'listTools',
        input: { provider: 'github' },
      }),
    ).rejects.toThrow('tools failed');
  });
});

describe('the tool read', () => {
  it('reads a tool schema given as an object as JSON', async () => {
    const client = clientWith({
      tools: [
        { name: 'search', description: 'Search', input_schema: { type: 'object' } },
        { provider_tool_name: 'fetch', input_schema_json: '{"type":"object"}' },
      ],
    });
    await expect(client.listTools('github')).resolves.toEqual([
      {
        name: 'search',
        description: 'Search',
        inputSchemaJson: '{"type":"object"}',
      },
      { name: 'fetch', inputSchemaJson: '{"type":"object"}' },
    ]);
  });

  it('answers no tools rather than a malformed read', async () => {
    const client = clientWith({});
    await expect(client.listTools('github')).resolves.toEqual([]);
  });
});
