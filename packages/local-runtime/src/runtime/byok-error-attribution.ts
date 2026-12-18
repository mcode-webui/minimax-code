import type { StreamFn } from '@earendil-works/pi-agent-core';
import {
  streamSimple,
  type AssistantMessage,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
} from '@earendil-works/pi-ai';
import {
  BYOK_UPSTREAM_ERROR_SOURCE,
  formatByokErrorAttribution,
  isByokErrorAttribution,
  parseByokErrorAttribution,
} from '@mavis/shared/byok-error-attribution';
import { classifyLLMErrorToCode, LLM_ERROR_CODES } from '@mavis/shared/llm-error-classifier';
import { redactSecretText } from '@mavis/shared/logging/redact-log-secret';

const MAX_ERROR_MESSAGE_LENGTH = 1200;

export { BYOK_UPSTREAM_ERROR_SOURCE };

export interface ByokErrorStatus {
  errorCode: number;
  message: string;
  errorSource: typeof BYOK_UPSTREAM_ERROR_SOURCE;
  errorDetail: string;
  errorProviderId: string;
}

export function withByokErrorAttribution(input: {
  streamFn?: StreamFn;
  providerId: string;
}): StreamFn {
  const base = input.streamFn ?? streamSimple;
  return (async (model, context, options) => {
    try {
      const stream = await base(model, context, options);
      return wrapByokErrorStream(stream, input.providerId, options?.signal);
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      throw new Error(formatByokErrorMessage(err, input.providerId));
    }
  }) as StreamFn;
}

function wrapByokErrorStream(
  stream: AssistantMessageEventStream,
  providerId: string,
  signal?: AbortSignal,
): AssistantMessageEventStream {
  return {
    async *[Symbol.asyncIterator]() {
      try {
        for await (const event of stream) {
          yield attributeByokEvent(event, providerId);
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new Error(formatByokErrorMessage(err, providerId));
      }
    },
    async result() {
      try {
        return attributeByokAssistantMessage(await stream.result(), providerId);
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new Error(formatByokErrorMessage(err, providerId));
      }
    },
  } as unknown as AssistantMessageEventStream;
}

function attributeByokEvent(
  event: AssistantMessageEvent,
  providerId: string,
): AssistantMessageEvent {
  if (event.type !== 'error' || event.reason !== 'error') return event;
  return {
    ...event,
    error: attributeByokAssistantMessage(event.error, providerId),
  };
}

function attributeByokAssistantMessage(
  message: AssistantMessage,
  providerId: string,
): AssistantMessage {
  if (message.stopReason !== 'error' || !message.errorMessage) return message;
  return {
    ...message,
    errorMessage: formatByokErrorMessage(message.errorMessage, providerId),
  };
}

export function formatByokErrorMessage(raw: unknown, providerId: string): string {
  const rawMessage = errorText(raw);
  if (isByokErrorAttribution(rawMessage)) return rawMessage;
  const classified = classifyLLMErrorToCode(raw);
  const errorCode = classified?.status_code ?? LLM_ERROR_CODES.LLM_UPSTREAM_ERROR;
  const detail = redactByokErrorMessage(
    classified?.message ?? (rawMessage || 'LLM provider request failed'),
  );
  return formatByokErrorAttribution({ errorCode, providerId, detail });
}

export function parseByokErrorStatus(
  raw: unknown,
  fallbackErrorCode?: number,
): ByokErrorStatus | undefined {
  const attributed = parseByokErrorAttribution(errorText(raw));
  if (!attributed) return undefined;
  return {
    errorCode: attributed.errorCode ?? fallbackErrorCode ?? LLM_ERROR_CODES.LLM_UPSTREAM_ERROR,
    message: attributed.message,
    errorSource: BYOK_UPSTREAM_ERROR_SOURCE,
    errorDetail: attributed.errorDetail,
    errorProviderId: attributed.errorProviderId,
  };
}

export function redactByokErrorMessage(message: string): string {
  return redactSecretText(message).slice(0, MAX_ERROR_MESSAGE_LENGTH);
}

function errorText(raw: unknown): string {
  if (raw instanceof Error) return raw.message;
  return typeof raw === 'string' ? raw : '';
}
