import { expect, it } from 'vitest';
import { category, searchList } from './integration-list';

it('distinguishes saved keyless profiles from missing or inaccessible credentials', () => {
  expect(category({ fields: 'local', storage: 'none' })).toBe('setup');
  expect(category({ fields: 'local', storage: 'none', id: '1' })).toBe('ready');
  expect(category({ fields: 'openai', storage: 'none', id: '2' })).toBe('ready');
  expect(category({ fields: 'key', storage: 'none', id: '3' })).toBe('setup');
  expect(category({ fields: 'key', storage: 'memory' })).toBe('ready');
  expect(category({ fields: 'openai', storage: 'unavailable', id: '2' })).toBe('setup');
  expect(category({ fields: 'key', storage: 'encrypted', unavailable: true })).toBe('setup');
});

it('counts search matches across filters and sorts without changing source order', () => {
  const items = [
    { name: 'API 10', terms: ['https://example.org'], kind: 'ready' as const },
    { name: 'API 2', terms: ['Example backup'], kind: 'setup' as const },
    { name: 'Copy', terms: [], kind: 'cloud' as const },
  ];
  const { counts, cards } = searchList(items, ' EXAMPLE ', 'ready', true);
  expect(counts).toEqual({ all: 2, ready: 1, setup: 1, cloud: 0 });
  expect(cards[0].name).toBe('API 2');
  expect(cards.filter(item => item.visible).map(item => item.name)).toEqual(['API 10']);
  expect(searchList(items, '', 'all', false).cards[0].name).toBe('API 10');
  expect(searchList(items, 'copy', 'cloud', false).counts.cloud).toBe(1);
});
