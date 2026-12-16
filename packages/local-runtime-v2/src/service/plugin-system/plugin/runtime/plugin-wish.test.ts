import { describe, expect, it, vi } from 'vitest';

import { PluginSystemCloudTransport } from '../../cloud-transport.js';
import { submitPluginWish, submitPluginFeedback } from './plugin-wish.js';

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


describe('plugin feedback submission', () => {
  const input = { pluginName: ' example ', description: ' problem ', contact: '  contact  ' };
  it('submits the distinct feedback payload and accepts success without ticket id', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ base_resp: { status_code: 0 } }));
    await expect(submitPluginFeedback(transportWith(fetchImpl as unknown as typeof fetch), input)).resolves.toEqual({ submitted: true });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ description: '【插件反馈：example】problem', contact: 'contact', screenshots: [], upload_diagnostic_log: false });
  });
  it('uploads selected image under a validated private policy before the ticket', async () => {
    const key = '00000000-0000-4000-8000-000000000001';
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
    const size = Buffer.from(png, 'base64').length;
    const fields = { key, 'Content-Type': 'image/png', 'x-oss-object-acl': 'private', 'x-oss-content-type': 'image/png', 'x-oss-forbid-overwrite': 'true', success_action_status: '204', 'x-oss-meta-mxa-size': String(size), 'x-oss-meta-mxa-purpose': 'FEEDBACK_ATTACHMENT', OSSAccessKeyId: 'synthetic', policy: 'synthetic', Signature: 'synthetic' };
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      if (String(url).includes('/uploads/prepare')) return jsonResponse({ object_key: key, upload_instruction: { method: 'POST', url: 'https://matrix-internal-cn.oss-cn-shanghai.aliyuncs.com/', form_fields: fields } });
      if (String(url).includes('aliyuncs.com')) return new Response(null, { status: 204 });
      return jsonResponse({ base_resp: { status_code: 0 } });
    }) as unknown as typeof fetch;
    await expect(submitPluginFeedback(transportWith(fake), { ...input, attachments: [{ name: 'synthetic.png', mime: 'image/png', content: png }] }, fake)).resolves.toEqual({ submitted: true });
    expect(calls).toHaveLength(3);
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ purpose: 6, size_bytes: size });
    expect(calls[1]!.init.redirect).toBe('error');
    expect(JSON.parse(String(calls[2]!.init.body))).toMatchObject({ screenshots: [{ object_key: key, file_name: 'synthetic.png', mime_type: 'image/png' }], upload_diagnostic_log: false });
  });
  it('does not submit a partial ticket when an attachment upload fails', async () => {
    const key = '00000000-0000-4000-8000-000000000001';
    const fields = { key, 'Content-Type': 'image/png', 'x-oss-object-acl': 'private', 'x-oss-content-type': 'image/png', 'x-oss-forbid-overwrite': 'true', success_action_status: '204', 'x-oss-meta-mxa-size': '3', 'x-oss-meta-mxa-purpose': 'FEEDBACK_ATTACHMENT', OSSAccessKeyId: 'synthetic', policy: 'synthetic', Signature: 'synthetic' };
    const fake = vi.fn(async (url: string | URL | Request) => String(url).includes('/uploads/prepare') ? jsonResponse({ object_key: key, upload_instruction: { method: 'POST', url: 'https://matrix-internal-cn.oss-cn-shanghai.aliyuncs.com/', form_fields: fields } }) : new Response(null, { status: 503 })) as unknown as typeof fetch;
    await expect(submitPluginFeedback(transportWith(fake), { ...input, attachments: [{ name: 'synthetic.png', mime: 'image/png', content: 'YWJj' }] }, fake)).rejects.toThrow();
    expect(fake).toHaveBeenCalledTimes(2);
  });
  it('does not upload or submit the ticket when the private policy is untrusted', async () => {
    const fake = vi.fn(async () => jsonResponse({ object_key: '00000000-0000-4000-8000-000000000001', upload_instruction: { method: 'POST', url: 'https://untrusted.invalid/', form_fields: {} } })) as unknown as typeof fetch;
    await expect(submitPluginFeedback(transportWith(fake), { ...input, attachments: [{ name: 'synthetic.png', mime: 'image/png', content: 'YWJj' }] }, fake)).rejects.toThrow();
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it('refuses more than six attachments without a cloud request', async () => {
    const fake = vi.fn() as unknown as typeof fetch;
    const image = { name: 'synthetic.png', mime: 'image/png', content: 'YWJj' };
    await expect(submitPluginFeedback(transportWith(fake), { ...input, attachments: Array(7).fill(image) }, fake)).rejects.toThrow();
    expect(fake).not.toHaveBeenCalled();
  });
  it('rejects invalid attachments before any external request', async () => {
    const fake = vi.fn() as unknown as typeof fetch;
    await expect(submitPluginFeedback(transportWith(fake), { ...input, attachments: [{ name: 'bad', mime: 'image/svg+xml', content: 'YWJj' }] }, fake)).rejects.toThrow();
    expect(fake).not.toHaveBeenCalled();
  });
  it.each([{ statusInfo: { code: 7 } }, { base_resp: { status_code: 7 } }])('rejects application error without false success', async (reply) => {
    const fetchImpl = vi.fn(async () => jsonResponse(reply));
    await expect(submitPluginFeedback(transportWith(fetchImpl as unknown as typeof fetch), input)).rejects.toThrow();
  });
  it('rejects invalid text without a request', async () => {
    const fetchImpl = vi.fn();
    await expect(submitPluginFeedback(transportWith(fetchImpl as unknown as typeof fetch), { ...input, description: '  ' })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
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
