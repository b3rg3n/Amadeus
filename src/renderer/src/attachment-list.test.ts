import { describe, expect, it } from 'vitest';
import type { Attachment } from '../../shared/attachment';
import { attachmentKey } from './attachment-list';

describe('attachment preview identity', () => {
  it('keeps existing keys when neighbours are added or removed, including duplicate filenames', () => {
    const first: Attachment = { name: 'image.png', type: 'image/png', content: 'AAAA' };
    const second = { ...first };
    const third = { ...first };
    const original = [first, second].map(attachmentKey);
    expect(new Set(original).size).toBe(2);
    expect([first, second, third].map(attachmentKey).slice(0, 2)).toEqual(original);
    expect([second, third].map(attachmentKey)[0]).toBe(original[1]);
    expect(attachmentKey(third)).not.toBe(original[0]);
  });
});
