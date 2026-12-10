import { describe, expect, it } from 'vitest';

import type { PtcMediaDelivery } from '../../execution/ptc/contracts.js';
import { extractChildMedia, projectPtcOuterMedia } from './media-projection.js';

/**
 * §4.3 acceptance for the PTC media note.
 *
 * Desktop 3.1.24 projects only the kept image content. The target keeps the
 * `[Image: original WxH, displayed at WxH. …]` note the child returned and puts
 * it back after the image in the OUTER tool result, so the model still sees the
 * original/displayed dimensions. These cases pin that projection: one image plus
 * exactly one note, each note attached to its own image, and demoted media
 * keeping its status line instead of a block.
 */

function image(data = 'AA==', mimeType = 'image/png') {
  return { type: 'image' as const, data, mimeType };
}

function note(index: number) {
  return {
    type: 'text' as const,
    text: `[Image: original ${100 + index}x${100 + index}, displayed at ${50 + index}x${50 + index}. Context.]`,
  };
}

function delivery(
  index: number,
  overrides: Partial<PtcMediaDelivery> = {},
): PtcMediaDelivery {
  return {
    childToolCallId: `child-${index}`,
    content: image(`data-${index}`),
    refs: [],
    ...overrides,
  } as unknown as PtcMediaDelivery;
}

describe('PTC media projection', () => {
  it('extracts an image and the dimension note printed after it', () => {
    const extracted = extractChildMedia({
      content: [image(), note(0)],
    });
    expect(extracted.media).toHaveLength(1);
    expect(extracted.notes[0]).toContain('original 100x100');
  });

  it('keeps exactly one note per kept image, in order', () => {
    const projected = projectPtcOuterMedia(
      [
        delivery(0, { dimensionNote: note(0).text }),
        delivery(1, { dimensionNote: note(1).text }),
      ],
      { support_image: true, max_image_bytes_inline: 10_000_000 },
    );
    expect(projected.content).toHaveLength(4);
    expect(projected.content[0]).toMatchObject({ type: 'image' });
    expect(projected.content[1]).toMatchObject({ type: 'text', text: note(0).text });
    expect(projected.content[2]).toMatchObject({ type: 'image' });
    expect(projected.content[3]).toMatchObject({ type: 'text', text: note(1).text });
    expect(projected.retainedFacts.filter((fact) => fact.kind === 'media_delivery')).toHaveLength(2);
  });

  it('keeps the delivery status line when the model cannot take the image', () => {
    const projected = projectPtcOuterMedia([delivery(0)], {
      support_image: false,
      max_image_bytes_inline: 1024,
    });
    expect(projected.content).toHaveLength(0);
    expect(projected.notes.length).toBeGreaterThan(0);
    expect(projected.retainedFacts).toEqual([
      expect.objectContaining({ kind: 'media_delivery', status: 'unavailable' }),
    ]);
  });
});
