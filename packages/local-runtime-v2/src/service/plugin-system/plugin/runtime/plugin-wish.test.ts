import { describe, expect, it, vi } from 'vitest';

import { PluginSystemCloudTransport } from '../../cloud-transport.js';
import { submitPluginWish } from './plugin-wish.js';

function transportWith(
  fetchImpl: typeof fetch,
  authenticated = true,
): PluginSystemCloudTransport {
  return new PluginSystemCloudTransport({
    baseUrl: 'https://agent.example.invalid',
    fetchImpl,
    authContextGetter: () =>
      authenticated ? { accessToken: 'token', realUserID: 'user-1' } : undefined,
    appVersion: '3.1.24',
  });
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('plugin wish submission', () => {
  it('submits the Desktop plugin_wish ticket shape without common_param', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ ticket_id: 'ticket-1', status: 'open', created_at: '2026-12-14' }),
    );
    const transport = transportWith(fetchImpl as unknown as typeof fetch);

    const result = await submitPluginWish(transport, {
      description: '  每天汇总飞书群待办  ',
      appVersion: '3.1.24',
    });

    expect(result).toEqual({ ticketId: 'ticket-1', status: 'open', createdAt: '2026-12-14' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/minimax-cloud/api/v1/feedback/ticket');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      description: '【插件许愿】每天汇总飞书群待办',
      contact: '',
      task_context: { client_type: 2, os: 'web', client_version: '3.1.24' },
      screenshots: [],
      upload_diagnostic_log: false,
      diagnostic_log_status: 1,
    });
    expect(body).not.toHaveProperty('common_param');
    expect(body).not.toHaveProperty('category');
  });

  it('refuses an empty or over-long description before calling the cloud', async () => {
    const fetchImpl = vi.fn();
    const transport = transportWith(fetchImpl as unknown as typeof fetch);

    await expect(submitPluginWish(transport, { description: '   ' })).rejects.toMatchObject({
      code: 'PLUGIN_WISH_INVALID',
    });
    await expect(
      submitPluginWish(transport, { description: 'x'.repeat(2001) }),
    ).rejects.toMatchObject({ code: 'PLUGIN_WISH_INVALID' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports a missing login as PLUGIN_AUTH_REQUIRED', async () => {
    const transport = transportWith(vi.fn() as unknown as typeof fetch, false);

    await expect(submitPluginWish(transport, { description: 'wish' })).rejects.toMatchObject({
      code: 'PLUGIN_AUTH_REQUIRED',
    });
  });

  it('fails when the receipt has no ticket id', async () => {
    const transport = transportWith(
      vi.fn(async () => jsonResponse({ status: 'open' })) as unknown as typeof fetch,
    );

    await expect(submitPluginWish(transport, { description: 'wish' })).rejects.toMatchObject({
      code: 'PLUGIN_WISH_FAILED',
    });
  });
});
