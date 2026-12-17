import type { MiniAppSpeechResult } from '@mavis/shared/miniapp-speech';

import type { MiniAppSpeechCloudPort } from './contracts.js';
import { MiniAppSpeechFailure } from './contracts.js';
import { consumeAmadeusAsrSse } from './sse.js';
import { pcm16LeToWav } from './wav.js';

const SESSION_TOKEN_PATH = '/matrix/api/v1/asr/session_token';
const TRANSCRIBE_PATH = '/matrix/asr/audio/transcribe';
const TOKEN_TIMEOUT_MS = 15_000;
const TRANSCRIBE_HEADERS_TIMEOUT_MS = 30_000;

export interface AmadeusAsrClientOptions {
  /** The managed cloud base; the ASR proxy is served from the same origin. */
  readonly baseUrl: string;
  /** The signed-in access token, read per request because sign-in can change. */
  readonly accessToken: () => string | undefined;
  readonly region: 'cn' | 'global';
  readonly fetchImpl?: typeof fetch;
}

/**
 * The Amadeus ASR path: exchange the account token for a short-lived ASR
 * session token, upload one WAV, then read the SSE transcript.
 *
 * Credentials never leave the Host: the page never sees the account token or
 * the session token, and only the transcript text travels back.
 */
export class AmadeusAsrClient implements MiniAppSpeechCloudPort {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: AmadeusAsrClientOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async transcribe(input: {
    readonly pcm: Uint8Array;
    readonly signal?: AbortSignal;
    readonly onPartial?: (text: string) => void;
  }): Promise<MiniAppSpeechResult> {
    const userToken = this.options.accessToken()?.trim();
    if (!userToken) throw new MiniAppSpeechFailure('runtime_unavailable');
    const base = this.options.baseUrl.replace(/\/+$/, '');
    const session = await this.issueSessionToken(base, userToken, input.signal);
    const response = await this.postWav(base, session, pcm16LeToWav(input.pcm), input.signal);
    const text = await consumeAmadeusAsrSse(
      response,
      (value, final) => {
        if (!final) input.onPartial?.(value);
      },
      input.signal ? { signal: input.signal } : {},
    );
    return { text };
  }

  private async issueSessionToken(
    base: string,
    userToken: string,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    const response = await this.request(
      `${base}${SESSION_TOKEN_PATH}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ provider: 'amadeus', region: this.options.region }),
      },
      signal,
      TOKEN_TIMEOUT_MS,
    );
    const bodyText = await response.text();
    if (!response.ok)
      throw new MiniAppSpeechFailure('transcription_failed');
    let body: unknown;
    try {
      body = JSON.parse(bodyText);
    } catch {
      throw new MiniAppSpeechFailure('transcription_failed');
    }
    const token = (body as { readonly token?: unknown }).token;
    if (typeof token !== 'string' || !token.trim())
      throw new MiniAppSpeechFailure('transcription_failed');
    return token.trim();
  }

  private async postWav(
    base: string,
    token: string,
    wav: Uint8Array,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    return this.request(
      `${base}${TRANSCRIBE_PATH}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'audio/wav',
          Accept: 'text/event-stream',
        },
        body: new Uint8Array(wav),
      },
      signal,
      TRANSCRIBE_HEADERS_TIMEOUT_MS,
    );
  }

  /** One request with the caller's abort and a per-request timeout. */
  private async request(
    url: string,
    init: RequestInit,
    parent: AbortSignal | undefined,
    timeoutMs: number,
  ): Promise<Response> {
    const controller = new AbortController();
    const onAbort = () =>
      controller.abort(parent?.reason ?? new DOMException('ASR request aborted', 'AbortError'));
    if (parent?.aborted) onAbort();
    else parent?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(
      () => controller.abort(new DOMException('ASR request timed out', 'TimeoutError')),
      timeoutMs,
    );
    try {
      const response = await this.fetchImpl(url, { ...init, signal: controller.signal });
      if (controller.signal.aborted) throw controller.signal.reason;
      return response;
    } catch (error) {
      if (isAbort(error)) throw new MiniAppSpeechFailure('transcription_failed');
      throw new MiniAppSpeechFailure('transcription_failed');
    } finally {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    }
  }
}

function isAbort(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === 'object' &&
    (error as { readonly name?: unknown }).name === 'AbortError'
  );
}
