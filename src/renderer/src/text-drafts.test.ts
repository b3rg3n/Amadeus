import { expect, it } from 'vitest';
import { TextDrafts, draftKey } from './text-drafts';

function fixture() {
  const data = new Map<string, string>();
  const storage = {
    get length() { return data.size; },
    key: (i: number) => [...data.keys()][i],
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    removeItem: (k: string) => { data.delete(k); },
  } as Storage;
  return { storage, open: () => new TextDrafts(() => storage) };
}

it('restores only the matching owner and chat after restart', () => {
  const { open } = fixture();
  open().edit('a', 'alice', () => '  Привет!\n');
  const next = open();
  expect(next.read(draftKey('a','alice'))).toBe('  Привет!\n');
  expect(next.read(draftKey('a','bob'))).toBe('');
  expect(next.read(draftKey('a'))).toBe('');
  expect(next.read(draftKey('b','alice'))).toBe('');
});

it('clears sent text and forgets all owners on deletion without reviving late dictation', () => {
  const { open, storage } = fixture();
  const drafts = open();
  drafts.edit('a', undefined, () => 'send');
  drafts.edit('a', undefined, () => '');
  expect(storage.length).toBe(0);
  drafts.edit('a', 'alice', () => 'old');
  drafts.edit('a', 'bob', () => 'old');
  drafts.edit('ab', 'bob', () => 'keep');
  drafts.forget('a');
  drafts.edit('a', 'bob', () => 'late');
  expect(storage.length).toBe(1);
  expect(open().read(draftKey('ab','bob'))).toBe('keep');
  expect(drafts.read(draftKey('a','bob'))).toBe('');
});

it('keeps typing available when storage fills up and removes obsolete text', () => {
  const { open, storage } = fixture();
  const drafts = open();
  drafts.edit('a', undefined, () => 'before');
  storage.setItem = () => { throw Error('quota'); };
  drafts.edit('a', undefined, () => 'after');
  expect(drafts.failed.has(draftKey('a'))).toBe(true);
  expect(drafts.read(draftKey('a'))).toBe('after');
  expect(storage.length).toBe(0);
});
