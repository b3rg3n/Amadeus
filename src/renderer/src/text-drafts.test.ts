import { expect, it } from 'vitest';
import { TextDrafts, draftKey } from './text-drafts';

it('retries complete recordings without overwriting corrections or leaking across accounts', () => {
  const drafts = fixture().open(), token = Symbol(), key = draftKey('a', 'alice');
  drafts.edit('a', 'alice', () => 'Ввод');
  for (const chunk of ['\n', 'текст (', 'пример', ')']) {
    drafts.capture('a', 'alice', token, new ArrayBuffer(8));
    drafts.appendSpeech('a', 'alice', token, chunk);
  }
  expect(drafts.read(key)).toBe('Ввод\nтекст (пример)');
  expect(drafts.recording(key)?.audio).toHaveLength(4);
  expect(drafts.recording(draftKey('a', 'bob'))).toBeUndefined();
  drafts.retry('a', 'alice', token, 'замена');
  expect(drafts.read(key)).toBe('Ввод замена');
  drafts.edit('a', 'alice', () => 'правка');
  drafts.retry('a', 'alice', token, 'другое');
  expect(drafts.read(key)).toBe('правка');
  expect(drafts.transcript(key)).toBe('другое');
  drafts.sent('a', 'alice', 'правка');
  expect(drafts.recording(key)).toBeUndefined();
});

it('appends delayed chunks after corrections and retains the unedited recording until send', () => {
  const { open } = fixture();
  const drafts = open(), token = Symbol(), key = draftKey('a', 'alice');
  drafts.appendSpeech('a', 'alice', token, 'GTA 3');
  drafts.edit('a', 'alice', () => 'GTA');
  drafts.appendSpeech('a', 'alice', token, ' продолжение ');
  expect(open().read(key)).toBe('GTA продолжение');
  drafts.edit('a', 'alice', () => 'GTA!');
  drafts.sent('a', 'alice', 'GTA');
  expect(drafts.transcript(key)).toBe('GTA 3 продолжение');
  expect(drafts.transcript(draftKey('a', 'bob'))).toBeUndefined();
  expect(open().transcript(key)).toBeUndefined();
  drafts.sent('a', 'alice', 'GTA!');
  expect(drafts.transcript(key)).toBeUndefined();
  expect(open().read(key)).toBe('');
});

it('keeps only the latest recording per session and ignores late results after deletion', () => {
  const drafts = fixture().open();
  drafts.appendSpeech('a', undefined, Symbol(), 'one');
  drafts.appendSpeech('a', undefined, Symbol(), 'two');
  expect(drafts.transcript(draftKey('a'))).toBe('two');
  expect(drafts.transcript(draftKey('b'))).toBeUndefined();
  drafts.forget('a');
  drafts.appendSpeech('a', undefined, Symbol(), 'late');
  expect(drafts.transcript(draftKey('a'))).toBeUndefined();
});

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

it.each([false, true])('discards only unedited speech on cancellation (edited: %s)', edited => {
  const drafts = fixture().open(), key = draftKey('a'), token = Symbol();
  drafts.edit('a', undefined, () => 'prefix');
  drafts.capture('a', undefined, token, new ArrayBuffer(8));
  drafts.appendSpeech('a', undefined, token, 'speech');
  if (edited) drafts.edit('a', undefined, () => 'edit');
  drafts.discard('a', undefined, token);
  expect(drafts.read(key)).toBe(edited ? 'edit' : 'prefix');
  expect(drafts.recording(key)).toBeUndefined();
  expect(drafts.transcript(key)).toBeUndefined();
});
