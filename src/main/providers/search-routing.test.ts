import { expect, it, vi } from 'vitest';
import { allowedSearch, permissionKey, readSearchPreferences } from '../../shared/search-settings';
import { startSessionChatSchema } from '../../shared/workspace';
import { localRow } from './connections';
import { duckDuckGoSearch } from './duckduckgo-search';
import { selectSearch } from './search';
import { polzaSearch } from './polza-search';
import { plusVibeSearch } from './plusvibe-search';

const local = { ...localRow(), id: 'local' };

it('restores independent search limits and ignores corrupt values', () => {
  const limits = read({ 'amadeus.search.limits.provider': '{"queries":2,"results":9}',
    'amadeus.search.limits.duckduckgo': '{"queries":5,"results":10}', 'amadeus.search.limits.plusvibe': '{' }).limits;
  expect(limits.provider).toEqual({ queries: 2, results: 9 });
  expect(limits.duckduckgo).toEqual({ queries: 5, results: 10 });
  expect(limits.plusvibe).toBeUndefined();
});

it('rejects invalid search budgets at the IPC boundary', () => {
  const input = { sessionId: crypto.randomUUID(), runId: crypto.randomUUID(), prompt: 'test', modelId: 'm', mode: 'chat', webSearch: 'provider' };
  for (const [queries, results] of [[6, 1], [1, 11], [0, 5], [1.5, 2], [1, 0]]) {
    expect(startSessionChatSchema.safeParse({ ...input, searchLimits: { queries, results } }).success).toBe(false);
  }
  expect(startSessionChatSchema.parse({ ...input, searchLimits: { queries: 3, results: 8 } }).searchLimits?.queries).toBe(3);
});

it('passes both limits to the server search tool', () => {
  expect(polzaSearch.configure([], { queries: 3, results: 8 })).toMatchObject({ max_tool_calls: 3,
    tools: [{ parameters: { max_uses: 3, max_results: 8 } }] });
});
const cloud = { ...local, id: 'cloud', search: { name: 'Polza.ai', defaultMode: 'auto' as const } };
const read = (values: Record<string, string>) => readSearchPreferences({ getItem: key => values[key] ?? null });

it('keeps legacy defaults and explicit opt-outs', () => {
  expect(allowedSearch(read({}), local)).toBeUndefined();
  expect(allowedSearch(read({}), cloud)).toBe('provider');
  const old = read({ 'amadeus.search': '{"local":"auto","cloud":"off"}' });
  expect(allowedSearch(old, local)).toBe('provider');
  expect(allowedSearch(old, cloud)).toBeUndefined();
});

it('requires independent permission for external search and new endpoint IDs', () => {
  const prefs = read({ 'amadeus.search.engine': 'plusvibe', 'amadeus.search': '{"local":"auto"}' });
  expect(allowedSearch(prefs, cloud)).toBeUndefined();
  expect(allowedSearch(prefs, local)).toBeUndefined();
  prefs.permissions[permissionKey('plusvibe', 'local')] = 'auto';
  expect(allowedSearch(prefs, local)).toBe('plusvibe');
  expect(allowedSearch(prefs, { ...local, id: 'other' })).toBeUndefined();
  expect(allowedSearch({ ...prefs, engine: 'off' }, local)).toBeUndefined();
});

it('fails closed on malformed or unknown preferences', () => {
  expect(allowedSearch(read({ 'amadeus.search': '{' }), cloud)).toBeUndefined();
  expect(allowedSearch(read({ 'amadeus.search.engine': 'other' }), cloud)).toBeUndefined();
});

it('selects exactly one route without reading external credentials upfront', () => {
  const key = vi.fn(async () => 'test');
  const engines = { amadeus: { ...duckDuckGoSearch, name: 'Amadeus Search' }, duckduckgo: duckDuckGoSearch, plusvibe: plusVibeSearch(key) };
  const provider = { search: vi.fn((confirmed: boolean) => confirmed && polzaSearch) };
  expect(selectSearch(undefined, true, provider, engines)).toBe(false);
  expect(selectSearch('plusvibe', false, provider, engines)).toBe(false);
  expect(selectSearch('plusvibe', true, provider, engines)).toBe(engines.plusvibe);
  expect(selectSearch('amadeus', true, provider, engines)).toBe(engines.amadeus);
  expect(selectSearch('duckduckgo', true, provider, engines)).toBe(duckDuckGoSearch);
  expect(selectSearch('duckduckgo', false, provider, engines)).toBe(false);
  expect(provider.search).not.toHaveBeenCalled();
  expect(selectSearch('provider', undefined, provider, engines)).toBe(false);
  expect(selectSearch('provider', true, provider, engines)).toBe(polzaSearch);
  expect(key).not.toHaveBeenCalled();
});

it('restricts IPC choices to known engines and chat modes', () => {
  const input = { sessionId: crypto.randomUUID(), runId: crypto.randomUUID(), prompt: 'test', modelId: 'm', mode: 'chat', webSearch: 'plusvibe' };
  expect(startSessionChatSchema.safeParse(input).success).toBe(true);
  expect(startSessionChatSchema.safeParse({ ...input, mode: 'agent', webSearch: 'amadeus' }).success).toBe(true);
  for (const mode of ['plan', 'commands']) expect(startSessionChatSchema.safeParse({ ...input, mode }).success).toBe(false);
  expect(startSessionChatSchema.safeParse({ ...input, webSearch: 'other' }).success).toBe(false);
});
