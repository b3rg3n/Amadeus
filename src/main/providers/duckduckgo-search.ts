import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import { parseMessageLink } from '../../shared/message-link';
import type { ExternalSearch } from './search';

const endpoint = 'https://html.duckduckgo.com/html/';
const blocked = { error: 'DuckDuckGo не выдал результаты. Возможно, требуется проверка в браузере. Не повторяй запрос автоматически.' };

function* walk(root: Tree.Node) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if ('tagName' in node && ['script', 'style', 'noscript'].includes(node.tagName)) continue;
    yield node;
    if ('childNodes' in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
    }
  }
}

function attr(node: Tree.Node, name: string) {
  return 'attrs' in node ? node.attrs.find(a => a.name === name)?.value : undefined;
}
function has(node: Tree.Node, name: string) {
  return attr(node, 'class')?.split(/\s+/).includes(name);
}
function text(root: Tree.Node) {
  let value = '';
  for (const node of walk(root)) if ('value' in node) value += node.value;
  return value.replace(/\s+/g, ' ').trim();
}

function destination(href: string) {
  const link = parseMessageLink(href.startsWith('//') ? 'https:' + href : href.startsWith('/l/') ? 'https://duckduckgo.com' + href : href);
  if (!link || !['duckduckgo.com', 'html.duckduckgo.com'].includes(link.hostname)) return link;
  if (link.pathname === '/l/') return parseMessageLink(link.searchParams.get('uddg'));
}

function parseResults(query: string, html: string, limit: number) {
  if (/anomaly-modal|challenge-form|anomaly\.js/i.test(html)) return blocked;
  const results = [];
  const seen = new Set<string>();
  let empty = false;
  for (const row of walk(parse(html))) {
    if (has(row, 'no-results') || has(row, 'result--no-result')) empty = true;
    if (!has(row, 'result') || has(row, 'result--ad')) continue;
    let title = '', snippet = '', href = '';
    for (const node of walk(row)) {
      if (has(node, 'result__a')) {
        title = text(node).slice(0, 300);
        href = attr(node, 'href') ?? '';
      } else if (has(node, 'result__snippet')) snippet = text(node).slice(0, 1000);
    }
    const url = destination(href)?.href;
    if (!title || !url || url.length > 2048 || seen.has(url)) continue;
    results.push({ title, url, snippet });
    seen.add(url);
    if (results.length === limit) break;
  }
  return results.length || empty ? { query, results } : { error: 'Не удалось разобрать выдачу DuckDuckGo.' };
}

export const duckDuckGoSearch: ExternalSearch = {
  kind: 'external', name: 'DuckDuckGo',
  async execute(query, runSignal, limit = 5) {
    runSignal.throwIfAborted();
    const signal = AbortSignal.any([runSignal, AbortSignal.timeout(15_000)]);
    const response = await fetch(endpoint, {
      method: 'POST', body: new URLSearchParams({ q: query }), headers: { Accept: 'text/html' },
      signal, redirect: 'error', credentials: 'omit',
    });
    try {
      if (response.status === 202) return blocked;
      if (!response.ok) return { error: `DuckDuckGo вернул HTTP ${response.status} при поиске.` };
      if (!response.body) return { error: 'DuckDuckGo вернул пустой ответ.' };
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.byteLength;
        if (bytes > 512 * 1024) return { error: 'Ответ DuckDuckGo слишком большой.' };
        chunks.push(chunk);
      }
      signal.throwIfAborted();
      return parseResults(query, Buffer.concat(chunks).toString('utf8'), limit);
    } finally {
      await response.body?.cancel().catch(() => {});
    }
  },
};
