import { afterEach, expect, it, vi } from 'vitest';
import { allowedSearch, readSearchPreferences } from '../../shared/search-settings';
import { localRow } from './connections';
import { duckDuckGoSearch } from './duckduckgo-search';

afterEach(() => vi.unstubAllGlobals());
const search = (signal = new AbortController().signal) => duckDuckGoSearch.execute('мышь & C++', signal);
function mock(html: string, status = 200) {
  const request = vi.fn(async (_url: string, _init: RequestInit) => new Response(html, { status }));
  vi.stubGlobal('fetch', request);
  return request;
}
const row = (href: string) => `<div class="result results_links"><a class="result__a" href="${href}">A &amp; <b>B</b></a><a class="result__snippet">Тест <b>1</b></a></div>`;

it('extracts direct and wrapped links, excluding ads, duplicates and invalid links', async () => {
  const request = mock(`<div class="result result--ad"><a class="result__a" href="https://ad.example/">AD</a></div>` +
    row('javascript:void(0)') + row('//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa&amp;rut=123') +
    row('https://example.org/a') + row('https://example.org/b'));
  expect(await search()).toEqual({ query: 'мышь & C++', results: ['a', 'b'].map(id => ({
    title: 'A & B', url: `https://example.org/${id}`, snippet: 'Тест 1',
  })) });
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('https://html.duckduckgo.com/html/');
  expect(init.headers).toEqual({ Accept: 'text/html' });
  expect(String(init.body)).toBe(String(new URLSearchParams({ q: 'мышь & C++' })));
});
it('caps results and distinguishes an empty page from an unknown layout', async () => {
  mock(Array.from({ length: 7 }, (_, i) => row(`https://example.org/${i}`)).join(''));
  const result = await search();
  expect('results' in result && result.results.length).toBe(5);
  mock('<div class="no-results"></div>');
  expect(await search()).toMatchObject({ results: [] });
  mock('<html>unexpected</html>');
  expect(await search()).toHaveProperty('error');
});
it.each([202, 403, 429, 200])('does not retry or expose challenge HTML for HTTP %i', async status => {
  const request = mock('<div class="anomaly-modal">PRIVATE</div>', status);
  const result = await search();
  expect(result).toHaveProperty('error');
  expect(JSON.stringify(result)).not.toContain('PRIVATE');
  expect(request).toHaveBeenCalledTimes(1);
});
it('limits downloaded bytes and respects cancellation', async () => {
  const request = mock('x'.repeat(524289));
  await expect(search(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).not.toHaveBeenCalled();
  expect(await search()).toMatchObject({ error: expect.stringContaining('большой') });
});
it('requires DuckDuckGo-specific permission even with PlusVibe enabled', () => {
  const row = { ...localRow(), id: 'local' };
  const prefs = readSearchPreferences({ getItem: key => key.endsWith('.engine') ? 'duckduckgo' : '{"local":"auto","plusvibe:local":"auto"}' });
  expect(allowedSearch(prefs, row)).toBeUndefined();
  prefs.permissions['duckduckgo:local'] = 'auto';
  expect(allowedSearch(prefs, row)).toBe('duckduckgo');
});
