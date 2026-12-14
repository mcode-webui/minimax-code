/**
 * Device Mini App capacity.
 *
 * Desktop scales the concurrent backend limit with installed memory, with the
 * old fixed limit of three as the floor and ten as the ceiling. Rounding first
 * keeps a nominal 16 GB machine that reports 15.7 GiB at six, not five.
 */
import { describe, expect, it } from 'vitest';

import { deviceMiniAppCapacity } from '../../../src/service/miniapp/memory/index.js';

const GIB = 1024 ** 3;

describe('deviceMiniAppCapacity', () => {
  it('scales with memory between the floor and the ceiling', () => {
    expect(deviceMiniAppCapacity(4 * GIB)).toBe(3);
    expect(deviceMiniAppCapacity(8 * GIB)).toBe(3);
    expect(deviceMiniAppCapacity(16 * GIB)).toBe(6);
    expect(deviceMiniAppCapacity(32 * GIB)).toBe(10);
    expect(deviceMiniAppCapacity(64 * GIB)).toBe(10);
  });

  it('rounds the reported size before scaling and floors an unknown size at three', () => {
    expect(deviceMiniAppCapacity(15.7 * GIB)).toBe(6);
    expect(deviceMiniAppCapacity(0)).toBe(3);
    expect(deviceMiniAppCapacity(Number.NaN)).toBe(3);
  });
});
