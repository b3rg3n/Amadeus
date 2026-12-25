import { expect, it } from 'vitest';
import { applyModelPreferences, favoritesFirst, filterModels, readDefault, readFavorites, resolveModel, toggleFavorite, writeDefault } from './model-default';

it('imports ordered favorites and rolls back a failed background settings save', async () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) };
  writeDefault('a', 'old', store);
  await expect(applyModelPreferences('a', [], async () => { throw Error('disk'); }, store)).rejects.toThrow('disk');
  expect(readFavorites('a', store)).toEqual(['old']);
  await applyModelPreferences('a', ['second', 'first'], async () => {}, store);
  expect(readFavorites('a', store)).toEqual(['second', 'first']);
  await applyModelPreferences('a', [], async () => {}, store);
  expect(readFavorites('a', store)).toEqual([]);
});

it('filters by ID and display name without losing favorite order', () => {
  const models = favoritesFirst([{ id: 'mini-1' }, { id: 'Mini-2', name: 'Быстрая' }], ['Mini-2']);
  expect(filterModels(models, ' MINI ').map(m => m.id)).toEqual(['Mini-2', 'mini-1']);
  expect(filterModels(models, 'быстр   mini')).toEqual([models[0]]);
  expect(filterModels(models, '   ')).toEqual(models);
  expect(filterModels(models, 'missing')).toEqual([]);
});

it('keeps the previous star and persists multiple favorites per connection', () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) };
  writeDefault('one', 'a', store);
  toggleFavorite('one', readFavorites('one', store), 'b', store);
  expect(readFavorites('one', store)).toEqual(['a', 'b']);
  expect(readFavorites('two', store)).toEqual([]);
  const next = toggleFavorite('one', ['a', 'b'], 'a', store);
  toggleFavorite('one', next, 'b', store);
  expect(readFavorites('one', store)).toEqual([]);
});

it('pins stars without reordering the source catalog or other entries', () => {
  const items = ['z', 'a', 'y', 'b'].map(id => ({ id }));
  expect(favoritesFirst(items, ['b', 'missing', 'a']).map(m => m.id)).toEqual(['b', 'a', 'z', 'y']);
  expect(items[0].id).toBe('z');
});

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
