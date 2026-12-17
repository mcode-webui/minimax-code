import { MINIAPP_SPEECH_SAMPLE_RATE } from '@mavis/shared/miniapp-speech';

/**
 * Wrap PCM16LE mono audio in the RIFF/WAVE header the ASR proxy accepts.
 *
 * The format is fixed by the contract, so the header carries no caller input:
 * one channel, 16 bits, 16 kHz, and a data chunk whose length is the PCM length.
 */
export function pcm16LeToWav(pcm: Uint8Array): Buffer {
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF', 0, 'ascii');
  wav.writeUInt32LE(36 + pcm.length, 4);
  wav.write('WAVE', 8, 'ascii');
  wav.write('fmt ', 12, 'ascii');
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(MINIAPP_SPEECH_SAMPLE_RATE, 24);
  wav.writeUInt32LE(MINIAPP_SPEECH_SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36, 'ascii');
  wav.writeUInt32LE(pcm.length, 40);
  Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).copy(wav, 44);
  return wav;
}
