import type { AgentContext } from './types';
import { webFetchSchema } from '../web-fetch';
import { webSearchSchema, webSearchTool } from '../web-search';

export async function handleWeb(ctx: AgentContext, name: string, input: unknown, key: string | null): Promise<string> {
  const { run } = ctx;
  const { ids, controller: { signal } } = run;
  if (name === webSearchTool.function.name) {
    if (!run.searchAllowed || key === null) return JSON.stringify({ error: 'Поиск не включён для этого сообщения.' });
    if (run.searched) return JSON.stringify({ error: 'Один веб-поиск на сообщение. Используй уже полученные результаты.' });
    const parsed = webSearchSchema.safeParse(input);
    if (!parsed.success) return JSON.stringify({ error: 'Аргументы не соответствуют схеме инструмента' });
    try {
      const result = await ctx.invokeTool(ids, name, (runSignal) => {
        run.searched = true;
        ctx.activity(ids, 'Поиск в интернете через PlusVibeAPI');
        return ctx.searchWeb(parsed.data.query, key, runSignal);
      });
      return JSON.stringify(result);
    } catch {
      signal.throwIfAborted();
      return JSON.stringify({ error: 'Не удалось выполнить поиск через PlusVibeAPI.' });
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
