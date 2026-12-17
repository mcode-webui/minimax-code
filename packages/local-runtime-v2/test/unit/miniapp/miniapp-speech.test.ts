/**
 * The Mini App speech contract without a provider.
 *
 * What is proven here: the PCM→WAV header, the SSE reader's index/finish/error
 * rules, the byte ceiling, one utterance per Mini App, the microphone switch and
 * abort. What is not: the real cloud token/transcription endpoints or the page
 * bridge that will call this.
 */
import { describe, expect, it, vi } from 'vitest';

import { MINIAPP_SPEECH_MAX_AUDIO_BYTES } from '@mavis/shared/miniapp-speech';
import {
  AmadeusAsrClient,
  MiniAppSpeechFailure,
  MiniAppSpeechTranscriber,
  consumeAmadeusAsrSse,
  pcm16LeToWav,
} from '../../../src/service/miniapp/speech/index.js';

function sseResponse(frames: readonly string[], status = 200): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/event-stream' },
  });
}

describe('PCM16LE to WAV', () => {
  it('writes a 16 kHz mono header whose data length matches the PCM', () => {
    const pcm = new Uint8Array([1, 2, 3, 4]);
    const wav = pcm16LeToWav(pcm);

    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.length);
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt32LE(28)).toBe(32_000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.subarray(44)).toEqual(Buffer.from(pcm));
  });
});

describe('the Amadeus SSE reader', () => {
  it('accumulates partial text and requires a finish frame', async () => {
    const partials: Array<{ text: string; final: boolean }> = [];
    const text = await consumeAmadeusAsrSse(
      sseResponse([
        'data: {"index":0,"data":"你好","finish":false}\n\n',
        'data: {"index":1,"data":"，世界","finish":true}\n\n',
      ]),
      (value, final) => partials.push({ text: value, final }),
    );

    expect(text).toBe('你好，世界');
    expect(partials).toEqual([
      { text: '你好', final: false },
      { text: '你好，世界', final: true },
    ]);
  });

  it('refuses a missing index, an out-of-order index and a stream without finish', async () => {
    await expect(
      consumeAmadeusAsrSse(sseResponse(['data: {"index":1,"data":"x","finish":true}\n\n']), () => undefined),
    ).rejects.toThrow('expected index 0 but received 1');

    await expect(
      consumeAmadeusAsrSse(sseResponse(['data: {"index":0,"data":"x","finish":false}\n\n']), () => undefined),
    ).rejects.toThrow('ended before finish');
  });

  it('surfaces a business error frame', async () => {
    await expect(
      consumeAmadeusAsrSse(sseResponse(['data: {"success":false,"error":"quota"}\n\n']), () => undefined),
    ).rejects.toThrow('quota');
  });

  it('surfaces HTTP and non-stream failures', async () => {
    await expect(consumeAmadeusAsrSse(sseResponse([], 503), () => undefined)).rejects.toThrow(
      'HTTP 503',
    );
    const nonStream = new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } });
    await expect(consumeAmadeusAsrSse(nonStream, () => undefined)).rejects.toThrow(
      'non-stream',
    );
  });
});

describe('the transcriber', () => {
  const pcm = new Uint8Array(32_000);
  const cloud = { transcribe: vi.fn(async () => ({ text: '转写结果' })) };

  function transcriber(options: { enabled?: boolean; fail?: boolean } = {}) {
    return new MiniAppSpeechTranscriber({
      isMicrophoneEnabled: async () => options.enabled ?? true,
      cloud: {
        transcribe: async (input) => {
          if (options.fail) throw new Error('provider down');
          return { text: '转写结果' };
        },
      },
    });
  }

  it('transcribes one utterance when the microphone switch is on', async () => {
    expect(await transcriber().transcribe({ pluginId: 'app', pcm })).toBe('转写结果');
  });

  it('refuses the next utterance after the microphone switch is turned off', async () => {
    let enabled = true;
    const cloud = { transcribe: async () => ({ text: 'ok' }) };
    const gate = new MiniAppSpeechTranscriber({
      isMicrophoneEnabled: async () => enabled,
      cloud,
    });
    await expect(gate.transcribe({ pluginId: 'app', pcm })).resolves.toBe('ok');
    enabled = false;
    await expect(gate.transcribe({ pluginId: 'app', pcm })).rejects.toMatchObject({
      code: 'not_permitted',
    });
  });

  it('refuses without the microphone switch, over the ceiling, and twice at once', async () => {
    const denied = transcriber({ enabled: false });
    await expect(denied.transcribe({ pluginId: 'app', pcm })).rejects.toMatchObject({
      code: 'not_permitted',
    });

    const limited = new MiniAppSpeechTranscriber({
      isMicrophoneEnabled: async () => true,
      cloud,
      maxAudioBytes: 8,
    });
    await expect(limited.transcribe({ pluginId: 'app', pcm })).rejects.toMatchObject({
      code: 'audio_too_large',
    });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const gated = new MiniAppSpeechTranscriber({
      isMicrophoneEnabled: async () => true,
      cloud: { transcribe: async () => { await gate; return { text: 'ok' }; } },
    });
    const first = gated.transcribe({ pluginId: 'app', pcm });
    await expect(gated.transcribe({ pluginId: 'app', pcm })).rejects.toMatchObject({
      code: 'busy',
    });
    release();
    await expect(first).resolves.toBe('ok');
  });

  it('maps a provider failure and an aborted request to transcription_failed', async () => {
    await expect(
      transcriber({ fail: true }).transcribe({ pluginId: 'app', pcm }),
    ).rejects.toBeInstanceOf(MiniAppSpeechFailure);

    const controller = new AbortController();
    controller.abort();
    await expect(
      transcriber().transcribe({ pluginId: 'app', pcm, signal: controller.signal }),
    ).rejects.toMatchObject({ code: 'transcription_failed' });
  });

  it('exposes the shared byte ceiling used by the page contract', () => {
    expect(MINIAPP_SPEECH_MAX_AUDIO_BYTES).toBe(16_000_000);
  });
});

describe('the Amadeus ASR client', () => {
  function clientWith(
    fetchImpl: typeof fetch,
    token: string | undefined = 'account-token',
  ): AmadeusAsrClient {
    return new AmadeusAsrClient({
      baseUrl: 'https://matrix.test/',
      accessToken: () => token,
      region: 'cn',
      fetchImpl,
    });
  }

  it('exchanges the account token, uploads one WAV and returns the transcript', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/matrix/api/v1/asr/session_token'))
        return new Response(JSON.stringify({ token: 'session-token', expires_in: 60 }), {
          headers: { 'content-type': 'application/json' },
        });
      return sseResponse([
        'data: {"index":0,"data":"你好","finish":false}\n\n',
        'data: {"index":1,"data":"世界","finish":true}\n\n',
      ]);
    }) as typeof fetch;
    const partials: string[] = [];

    const result = await clientWith(fetchImpl).transcribe({
      pcm: new Uint8Array(320),
      onPartial: (text) => partials.push(text),
    });

    expect(result).toEqual({ text: '你好世界' });
    expect(partials).toEqual(['你好']);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe('https://matrix.test/matrix/api/v1/asr/session_token');
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer account-token',
    );
    expect(calls[0]!.init.body).toBe(JSON.stringify({ provider: 'amadeus', region: 'cn' }));
    expect(calls[1]!.url).toBe('https://matrix.test/matrix/asr/audio/transcribe');
    expect((calls[1]!.init.headers as Record<string, string>).Authorization).toBe(
      'Bearer session-token',
    );
    expect((calls[1]!.init.headers as Record<string, string>)['Content-Type']).toBe('audio/wav');
    const bytes = calls[1]!.init.body as Uint8Array;
    expect(Buffer.from(bytes.subarray(0, 4)).toString('ascii')).toBe('RIFF');
  });

  it('refuses without an account token and maps a rejected token request', async () => {
    const anonymous = new AmadeusAsrClient({
      baseUrl: 'https://matrix.test',
      accessToken: () => undefined,
      region: 'cn',
      fetchImpl: (async () => new Response('')) as typeof fetch,
    });
    await expect(anonymous.transcribe({ pcm: new Uint8Array(2) })).rejects.toMatchObject({
      code: 'runtime_unavailable',
    });

    await expect(
      clientWith((async () => new Response('no', { status: 401 })) as typeof fetch).transcribe({
        pcm: new Uint8Array(2),
      }),
    ).rejects.toMatchObject({ code: 'transcription_failed' });
  });
});
