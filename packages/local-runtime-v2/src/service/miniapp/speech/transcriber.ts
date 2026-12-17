import { MINIAPP_SPEECH_MAX_AUDIO_BYTES } from '@mavis/shared/miniapp-speech';

import {
  MiniAppSpeechFailure,
  type MiniAppSpeechTranscribeInput,
  type MiniAppSpeechTranscriberOptions,
} from './contracts.js';

/**
 * One `speech.transcribe` at a time per Mini App.
 *
 * The microphone switch is read when the transcription starts, not when the
 * page opened: a refusal is the person's latest decision. Audio above the
 * contract ceiling is refused before anything is uploaded, and an aborted page
 * never reaches the provider.
 */
export class MiniAppSpeechTranscriber {
  private readonly inFlight = new Set<string>();

  constructor(private readonly options: MiniAppSpeechTranscriberOptions) {}

  async transcribe(input: MiniAppSpeechTranscribeInput): Promise<string> {
    const maxBytes = this.options.maxAudioBytes ?? MINIAPP_SPEECH_MAX_AUDIO_BYTES;
    if (input.pcm.byteLength === 0) throw new MiniAppSpeechFailure('invalid_request');
    if (input.pcm.byteLength > maxBytes) throw new MiniAppSpeechFailure('audio_too_large');
    if (this.inFlight.has(input.pluginId)) throw new MiniAppSpeechFailure('busy');
    this.inFlight.add(input.pluginId);
    try {
      const enabled = await this.options
        .isMicrophoneEnabled(input.pluginId)
        .catch(() => {
          throw new MiniAppSpeechFailure('runtime_unavailable');
        });
      if (!enabled) throw new MiniAppSpeechFailure('not_permitted');
      if (input.signal?.aborted) throw new MiniAppSpeechFailure('transcription_failed');
      try {
        const result = await this.options.cloud.transcribe({
          pcm: input.pcm,
          ...(input.signal ? { signal: input.signal } : {}),
          ...(input.onPartial ? { onPartial: input.onPartial } : {}),
        });
        return result.text;
      } catch (error) {
        if (error instanceof MiniAppSpeechFailure) throw error;
        if (isAbort(error)) throw new MiniAppSpeechFailure('transcription_failed');
        throw new MiniAppSpeechFailure('transcription_failed');
      }
    } finally {
      this.inFlight.delete(input.pluginId);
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
