// Plugin wishlist submission (Desktop's `plugin_wish` feedback variant).
//
// Desktop submits the wish as a feedback ticket: the description is prefixed
// with 【插件许愿】, the web client identifies itself as client_type 2 / web,
// and no screenshots or diagnostic log are attached. The cloud gateway accepts
// the same signed request as the other plugin cloud calls, minus the plugin
// `common_param` envelope.

import type { PluginSystemCloudTransport } from '../../cloud-transport.js';
import { PluginSystemCloudTransportError } from '../../cloud-transport.js';
import { PluginSystemError } from '../../errors.js';

const FEEDBACK_TICKET_PATH = '/minimax-cloud/api/v1/feedback/ticket';
const WISH_PREFIX = '【插件许愿】';
const MAX_DESCRIPTION_LENGTH = 2_000;
// `FEEDBACK_DIAGNOSTIC_LOG_STATUS.NOT_REQUIRED`
const DIAGNOSTIC_LOG_NOT_REQUIRED = 1;

export interface PluginWishResult {
  readonly ticketId: string;
  readonly status?: string;
  readonly createdAt?: string;
}

export async function submitPluginWish(
  transport: Pick<PluginSystemCloudTransport, 'request'>,
  input: { readonly description: string; readonly appVersion?: string },
): Promise<PluginWishResult> {
  const text = input.description.trim();
  if (text.length === 0 || text.length > MAX_DESCRIPTION_LENGTH) {
    throw new PluginSystemError(
      'PLUGIN_WISH_INVALID',
      'Plugin wish description must be between 1 and 2000 characters',
    );
  }
  let payload: unknown;
  try {
    payload = await transport.request({
      method: 'POST',
      path: FEEDBACK_TICKET_PATH,
      auth: 'required',
      includeCommonParam: false,
      body: {
        description: `${WISH_PREFIX}${text}`,
        contact: '',
        task_context: {
          client_type: 2,
          os: 'web',
          ...(input.appVersion ? { client_version: input.appVersion } : {}),
        },
        screenshots: [],
        upload_diagnostic_log: false,
        diagnostic_log_status: DIAGNOSTIC_LOG_NOT_REQUIRED,
      },
    });
  } catch (error) {
    if (error instanceof PluginSystemCloudTransportError && error.code === 'AUTH_REQUIRED') {
      throw new PluginSystemError('PLUGIN_AUTH_REQUIRED', 'Plugin wish submission requires login');
    }
    throw error;
  }
  return readReceipt(payload);
}

// This feedback variant accepts a successful response without ticket_id.
export async function submitPluginFeedback(
  transport: Pick<PluginSystemCloudTransport, 'request'>,
  input: { readonly pluginName: string; readonly description: string; readonly contact: string; readonly appVersion?: string },
): Promise<{ readonly submitted: true }> {
  const name = input.pluginName.trim();
  const description = input.description.trim();
  if (!name || !description || description.length > 1000) throw new PluginSystemError('PLUGIN_FEEDBACK_INVALID', 'Invalid plugin feedback');
  let payload: unknown;
  try {
    payload = await transport.request({
      method: 'POST', path: FEEDBACK_TICKET_PATH, auth: 'required', includeCommonParam: false,
      body: { description: `【插件反馈：${name}】${description}`, contact: input.contact.trim(),
        task_context: { client_type: 2, os: 'web', ...(input.appVersion ? { client_version: input.appVersion } : {}) },
        screenshots: [], upload_diagnostic_log: false, diagnostic_log_status: DIAGNOSTIC_LOG_NOT_REQUIRED },
    });
  } catch (error) {
    if (error instanceof PluginSystemCloudTransportError && error.code === 'AUTH_REQUIRED')
      throw new PluginSystemError('PLUGIN_AUTH_REQUIRED', 'Plugin feedback requires login');
    throw error;
  }
  if (!isRecord(payload) || (isRecord(payload.statusInfo) && payload.statusInfo.code !== 0))
    throw new PluginSystemError('PLUGIN_FEEDBACK_FAILED', 'Feedback ticket was rejected');
  return { submitted: true };
}

function readReceipt(payload: unknown): PluginWishResult {
  const record = isRecord(payload) ? payload : undefined;
  const ticketId = record?.ticket_id ?? record?.ticketId;
  if (typeof ticketId !== 'string' || ticketId.trim().length === 0) {
    throw new PluginSystemError(
      'PLUGIN_WISH_FAILED',
      'Feedback ticket response did not include a ticket id',
    );
  }
  return {
    ticketId: ticketId.trim(),
    ...(typeof record?.status === 'string' ? { status: record.status } : {}),
    ...(typeof record?.created_at === 'string' ? { createdAt: record.created_at } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
