/**
 * The application boundary of page speech.
 *
 * The provider is stubbed: these cases are about the microphone gate and the
 * refusal when a host composes no ASR path, not about the cloud client (the
 * speech unit suite owns that).
 */
import { describe, expect, it, vi } from 'vitest';

import { createProcessLocalMiniAppApplication } from '../../../src/application/session/process-local-miniapp-application.js';

function plugins(permissions: readonly { id: string; enabled: boolean }[]) {
  return {
    listAvailableMiniApps: async () => [
      { pluginId: 'fixture.miniapp', source: 'official' as const, displayName: 'Fixture' },
    ],
    listMiniAppPermissions: async () => ({
      pluginId: 'fixture.miniapp',
      source: 'official' as const,
      items: permissions,
    }),
  } as never;
}

const supervisor = {
  inspect: () => [],
  launchCredential: () => undefined,
  ownerClient: async () => undefined,
  stopElsewhere: async () => ({ stopped: false }),
} as never;

describe('application page speech', () => {
  it('refuses with permission_denied while the microphone switch is off', async () => {
    const transcribe = vi.fn(async () => ({ text: 'never' }));
    const app = createProcessLocalMiniAppApplication(
      plugins([{ id: 'device:microphone', enabled: false }]),
      supervisor,
      undefined,
      undefined,
      { transcribe },
    );

    await expect(
      app!.transcribeSpeech({ pluginId: 'fixture.miniapp', pcm: new Uint8Array([1]) }),
    ).rejects.toMatchObject({ code: 'permission_denied' });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('refuses with not_permitted when the manifest does not declare the microphone', async () => {
    const transcribe = vi.fn(async () => ({ text: 'never' }));
    const app = createProcessLocalMiniAppApplication(
      plugins([]),
      supervisor,
      undefined,
      undefined,
      { transcribe },
    );

    await expect(
      app!.transcribeSpeech({ pluginId: 'fixture.miniapp', pcm: new Uint8Array([1]) }),
    ).rejects.toMatchObject({ code: 'not_permitted' });
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('forwards the PCM and partial callback and returns the final text', async () => {
    const transcribe = vi.fn(async (input: { onPartial?: (text: string) => void }) => {
      input.onPartial?.('你');
      return { text: '你好' };
    });
    const app = createProcessLocalMiniAppApplication(
      plugins([{ id: 'device:microphone', enabled: true }]),
      supervisor,
      undefined,
      undefined,
      { transcribe },
    );
    const partials: string[] = [];

    await expect(
      app!.transcribeSpeech({
        pluginId: 'fixture.miniapp',
        pcm: new Uint8Array([1, 2]),
        onPartial: (text) => partials.push(text),
      }),
    ).resolves.toBe('你好');
    expect(partials).toEqual(['你']);
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('refuses when the host composes no speech port', async () => {
    const app = createProcessLocalMiniAppApplication(
      plugins([{ id: 'device:microphone', enabled: true }]),
      supervisor,
    );

    await expect(
      app!.transcribeSpeech({ pluginId: 'fixture.miniapp', pcm: new Uint8Array([1]) }),
    ).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});
