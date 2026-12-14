// The Connector application reads: envelope tolerance, stated vs absent state.
//
// The page must be able to tell three things apart, and this file pins each:
// a list that carried no apps (empty account), a status the cloud omitted
// (`unknown`, not "connected"), and a malformed answer (a transport error the
// page shows as a failed read). The reads also have to keep the two shapes
// Desktop's renderer reads: `auth_type` with credential fields, and a status
// budget separate from the decoration's.

import { describe, expect, it } from 'vitest';

import { ConnectorCloudClient } from '../../../src/service/plugin-system/app/cloud-client.js';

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
  it('reads auth_type and falls back to credential.inputs for the field list', async () => {
    const client = clientWith({
      app: {
        provider: 'gitlab',
        display_name: 'GitLab',
        auth_type: 'credential_mcp',
        credential: { inputs: [{ name: 'api_url', label: 'API URL' }] },
      },
    });
    await expect(client.getDetail('gitlab')).resolves.toMatchObject({
      provider: 'gitlab',
      displayName: 'GitLab',
      authType: 'credential_mcp',
      credentialFields: [{ name: 'api_url', label: 'API URL' }],
    });
  });

  it('refuses an answer with no provider', async () => {
    const client = clientWith({ display_name: 'GitHub' });
    await expect(client.getDetail('github')).rejects.toMatchObject({
      code: 'RESPONSE_INVALID',
    });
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
