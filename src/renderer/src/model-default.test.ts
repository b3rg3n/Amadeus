import { expect, it } from 'vitest';
import { readDefault, resolveModel, writeDefault } from './model-default';

const models = [{ id: 'z' }, { id: 'a' }];

it('keeps the session selection before the profile default', () => {
  expect(resolveModel(models, 'z', 'a', false, false)).toBe('z');
  expect(resolveModel(models, undefined, 'a', false, false)).toBe('a');
});

it('rechecks both preferences after catalog refresh', () => {
  expect(resolveModel(models, 'old', 'a', false, true)).toBe('a');
  expect(resolveModel(models.slice(0, 1), 'old', 'a', false, true)).toBe('');
});

it('uses LM Studio load order unless a saved model is available', () => {
  expect(resolveModel(models, 'gone', 'a', true, false)).toBe('z');
  expect(resolveModel(models, 'a', '', true, false)).toBe('a');
  expect(resolveModel([], 'z', 'a', true, false)).toBe('');
});

it('allows clearing manual input and only falls back on manual profiles', () => {
  expect(resolveModel([], undefined, 'a', false, true)).toBe('a');
  expect(resolveModel([], '', 'a', false, true)).toBe('');
  expect(resolveModel([], undefined, 'a', false, false)).toBe('');
});

it('persists, replaces and clears defaults independently by connection ID', () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) };
  writeDefault('one', 'z', store);
  writeDefault('two', 'b', store);
  writeDefault('one', 'a', store);
  expect(readDefault('one', store)).toBe('a');
  writeDefault('one', '', store);
  expect(readDefault('one', store)).toBe('');
  expect(readDefault('two', store)).toBe('b');
  expect(readDefault('two', { getItem: () => '   ' })).toBe('');
});
