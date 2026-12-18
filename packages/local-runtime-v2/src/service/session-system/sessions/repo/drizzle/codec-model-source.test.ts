import { describe, expect, it } from 'vitest';

import {
  parseSessionExtraData,
  serializeSessionExtraData,
} from './codec.js';

describe('session extra data modelSource', () => {
  it('round-trips follow-active, pinned, and provider-owned model sources', () => {
    for (const modelSource of [
      { kind: 'follow-active' as const },
      { kind: 'pinned' as const, accountRef: 'account-b' },
      { kind: 'provider-owned' as const },
    ]) {
      const raw = serializeSessionExtraData({ modelSource });
      expect(parseSessionExtraData(raw).modelSource).toEqual(modelSource);
    }
  });

  it('rejects malformed model source data explicitly instead of falling back', () => {
    expect(() =>
      parseSessionExtraData(
        JSON.stringify({ modelSource: { kind: 'pinned', accountRef: '' } }),
      ),
    ).toThrow(/modelSource/);
    expect(() =>
      parseSessionExtraData(JSON.stringify({ modelSource: { kind: 'other' } })),
    ).toThrow(/modelSource/);
    expect(() =>
      parseSessionExtraData(JSON.stringify({ modelSource: 'minimax' })),
    ).toThrow(/modelSource/);
  });

  it('keeps legacy rows without a source readable', () => {
    expect(parseSessionExtraData(JSON.stringify({ effectiveModel: 'minimax/MiniMax-M3' })).modelSource).toBeUndefined();
  });
});
