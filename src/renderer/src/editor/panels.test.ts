import { describe, expect, it } from 'vitest';
import { dimension, parseLayout } from './panels';

describe('IDE layout', () => {
  it('restores panel sizes and visibility independently', () => {
    const layout = { side: 302, tree: 49, chat: 45, sidebar: false, ai: false };
    expect(parseLayout(JSON.stringify(layout))).toEqual(layout);
  });
  it('rejects invalid and clamps oversized preferences', () => {
    expect(parseLayout('{')).toEqual(parseLayout(null));
    expect(parseLayout('{"side":999,"ai":"false","chat":null}')).toMatchObject({ side: 520, ai: true, chat: 39 });
  });
  it('keeps both panes accessible on resize', () => {
    expect(dimension('side', 800, 1000)).toBe(360);
    expect(dimension('chat', 0, 1000)).toBe(42);
    expect(dimension('chat', 999, 1000)).toBe(58);
    expect(dimension('tree', 0, 400)).toBe(27.5);
    expect(dimension('tree', 400, 400)).toBe(79.5);
  });
});
