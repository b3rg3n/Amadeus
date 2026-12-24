import { expect, it, vi } from 'vitest';
import { plusVibeSearch, type requestPlusVibeSearch } from './plusvibe-search';
import { polzaSearch } from './polza-search';

it('does not send an external search without a dedicated key', async () => {
  const request = vi.fn<typeof requestPlusVibeSearch>();
  const load = vi.fn(async () => undefined);
  const search = plusVibeSearch(load, request);
  expect(load).not.toHaveBeenCalled();
  expect(await search.execute('test', new AbortController().signal)).toHaveProperty('error');
  expect(request).not.toHaveBeenCalled();
});

it('cancelling while loading the search key prevents a paid request', async () => {
  const controller = new AbortController();
  const request = vi.fn<typeof requestPlusVibeSearch>();
  const search = plusVibeSearch(async () => { controller.abort(); return 'fixture'; }, request);
  await expect(search.execute('test', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).not.toHaveBeenCalled();
});

it('only reports server events for the configured search tool', () => {
  const notice = (type: string) => polzaSearch.searchEvent?.({ polza: { event: 'tool_call', type } });
  expect(notice('other')).toBeUndefined();
  expect(notice('polza:web_search')).toContain('Polza.ai');
});
