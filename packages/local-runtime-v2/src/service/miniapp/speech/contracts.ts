import type {
  MiniAppSpeechFailureCode,
  MiniAppSpeechResult,
} from '@mavis/shared/miniapp-speech';

/** A refusal the page can act on; the message stays Host-side. */
export class MiniAppSpeechFailure extends Error {
  override readonly name = 'MiniAppSpeechFailure';
  constructor(readonly code: MiniAppSpeechFailureCode) {
    super(code);
  }
}

export interface MiniAppSpeechTranscribeInput {
  readonly pluginId: string;
  readonly pcm: Uint8Array;
  readonly signal?: AbortSignal;
  readonly onPartial?: (text: string) => void;
}

/** What the Host's ASR path must provide; tests substitute it, production wires the cloud proxy. */
export interface MiniAppSpeechCloudPort {
  transcribe(input: {
    readonly pcm: Uint8Array;
    readonly signal?: AbortSignal;
    readonly onPartial?: (text: string) => void;
  }): Promise<MiniAppSpeechResult>;
}

export interface MiniAppSpeechTranscriberOptions {
  /** The `device:microphone` switch, read when the transcription starts. */
  readonly isMicrophoneEnabled: (pluginId: string) => Promise<boolean>;
  readonly cloud: MiniAppSpeechCloudPort;
  readonly maxAudioBytes?: number;
}
