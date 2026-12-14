// The Mini App speech contract.
//
// The page records PCM and asks the Host to transcribe one utterance. This
// module carries only the bounded values both sides must agree on: the audio
// format, the byte ceiling (500 seconds at 16 kHz mono), and the failure codes a
// page can act on. Host URLs, credentials and provider details never appear
// here.

/** The one audio form a page may upload: 16-bit little-endian PCM, 16 kHz, mono. */
export const MINIAPP_SPEECH_FORMAT = 'pcm16le-16khz-mono' as const;

export type MiniAppSpeechFormat = typeof MINIAPP_SPEECH_FORMAT;

/** 500 seconds at 16 kHz mono 16-bit: the same ceiling Desktop's session applies. */
export const MINIAPP_SPEECH_MAX_AUDIO_BYTES = 16_000_000;

export const MINIAPP_SPEECH_SAMPLE_RATE = 16_000;

export const MINIAPP_SPEECH_MAX_UTTERANCE_SECONDS = 500;

/**
 * What a page may be told when transcription fails.
 *
 * `not_permitted` is the microphone switch; `audio_too_large` and
 * `invalid_request` are the caller's; `busy` is one utterance per Mini App;
 * `runtime_unavailable` means the Host cannot reach its ASR path (signed out or
 * disabled), and `transcription_failed` is the provider or the stream.
 */
export type MiniAppSpeechFailureCode =
  | 'invalid_request'
  | 'not_permitted'
  | 'busy'
  | 'audio_too_large'
  | 'runtime_unavailable'
  | 'transcription_failed';

export function isMiniAppSpeechFormat(value: unknown): value is MiniAppSpeechFormat {
  return value === MINIAPP_SPEECH_FORMAT;
}

/** The audio a page asked to transcribe, or the code that refuses it. */
export type MiniAppSpeechAudio =
  | { readonly ok: true; readonly pcm: Uint8Array }
  | { readonly ok: false; readonly code: 'invalid_request' | 'audio_too_large' };

/**
 * Validate one upload without copying it.
 *
 * The byte ceiling is checked before any conversion: a page that uploaded more
 * than one utterance's worth is refused, not truncated.
 */
export function readMiniAppSpeechAudio(
  value: unknown,
  format: unknown,
  maxBytes = MINIAPP_SPEECH_MAX_AUDIO_BYTES,
): MiniAppSpeechAudio {
  if (!isMiniAppSpeechFormat(format)) return { ok: false, code: 'invalid_request' };
  if (!(value instanceof Uint8Array) || value.byteLength === 0)
    return { ok: false, code: 'invalid_request' };
  if (value.byteLength > maxBytes) return { ok: false, code: 'audio_too_large' };
  return { ok: true, pcm: value };
}

/** What one successful transcription answers. */
export interface MiniAppSpeechResult {
  readonly text: string;
}
