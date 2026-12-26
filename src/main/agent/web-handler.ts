import type { AgentContext } from './types';
import { webFetchSchema } from '../web-fetch';
import { webSearchSchema, webSearchTool } from '../web-search';

export async function handleWeb(ctx: AgentContext, name: string, input: unknown): Promise<string> {
  const { run } = ctx;
  const { ids, controller: { signal } } = run;
  if (name === webSearchTool.function.name) {
    const search = run.search;
    if (!search || search.kind !== 'external') return JSON.stringify({ error: 'Поиск не включён для этого сообщения.' });
    if (run.searchFailed) return JSON.stringify({ error: 'Поиск остановлен после ошибки сервиса.' });
    if (run.searchesUsed >= run.searchLimits.queries) return JSON.stringify({ error: 'Лимит веб-поиска исчерпан. Используй уже полученные результаты.' });
    const parsed = webSearchSchema(search.maxQueryLength).safeParse(input);
    if (!parsed.success) return JSON.stringify({ error: `Нужна поисковая фраза от 1 до ${search.maxQueryLength ?? 1000} символов.` });
    try {
      const result = await ctx.invokeTool(ids, name, (runSignal) => {
        run.searchesUsed++;
        ctx.activity(ids, `Поиск в интернете через ${search.name} · ${run.searchesUsed}/${run.searchLimits.queries}`);
        return search.execute(parsed.data.query, runSignal, run.searchLimits.results);
      });
      if ('error' in result) {
        run.searchFailed = true;
        ctx.activity(ids, search.name + ' · ' + result.error);
      } else ctx.activity(ids, search.name + ' · результатов: ' + result.results.length);
      return JSON.stringify(result);
    } catch {
      signal.throwIfAborted();
      run.searchFailed = true;
      return JSON.stringify({ error: `Не удалось выполнить поиск через ${search.name}.` });
    }
  }
  const parsed = webFetchSchema.safeParse(input);
  if (!parsed.success) return JSON.stringify({ error: 'Аргументы не соответствуют схеме инструмента' });
  try {
    const result = await ctx.invokeTool(ids, name, (runSignal) => {
      ctx.activity(ids, 'Чтение веб-страницы');
      return ctx.fetchPage(parsed.data.url, runSignal);
    });
    return JSON.stringify(result);
  } catch (error) {
    signal.throwIfAborted();
    return JSON.stringify({ error: error instanceof Error && !('code' in error) && error.name === 'Error'
      ? error.message : 'Не удалось прочитать веб-страницу.' });
  }
}
