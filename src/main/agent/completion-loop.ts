import { DEFAULT_LIMITS } from '../../shared/run-limits';
import { usesProjectTools } from '../../shared/chat-mode';
import { type ModelRequest, AgentLimitError, toCompletionMessage, type streamOpenAIChat } from '../openai-chat';
import { toolLog } from '../tool-log';
import { projectToolDefinitions } from '../project-tools';
import { webFetchTool } from '../web-fetch';
import { searchTool } from '../web-search';
import { projectShell, projectCommandTool, systemCommandTool } from '../system-command';
import type { ChatCompletionFunctionTool, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { AgentContext } from './types';
import { executeTool } from './tool-executor';
import { ToolContext } from './tool-context';
import { Desktop, desktopTools } from './desktop';

export async function complete(ctx: AgentContext, stream: typeof streamOpenAIChat, key: string | null, request: ModelRequest, baseURL: string, limits: import('../../shared/run-limits').RunLimits = DEFAULT_LIMITS): Promise<void> {
  const { run, activity, emit } = ctx;
  const tools: ChatCompletionFunctionTool[] | undefined = run.plainChat ? undefined
    : run.mode === 'chat' || run.mode === 'web' ? [webFetchTool]
    : run.mode === 'commands' ? [systemCommandTool]
    : usesProjectTools(run.mode) && run.projectTools ? projectToolDefinitions(run.mode) : undefined;
  if (tools && run.mode === 'agent') tools.push(webFetchTool);
  const webSearchTool = run.search && run.search.kind === 'external' ? searchTool(run.search.maxQueryLength) : undefined;
  if (tools && webSearchTool) tools.push(webSearchTool);
  if (tools && run.mode === 'chat' && process.platform === 'win32') tools.push(systemCommandTool);
  if (tools && run.mode === 'agent' && projectShell) tools.push(projectCommandTool);
  let desktop: Desktop | undefined;
  if (request.computerUse) {
    if (!tools || run.mode !== 'agent' || process.platform !== 'win32') throw new Error('Computer Use требует Windows и режим агента');
    desktop = new Desktop(`${new URL(baseURL).origin} · ${request.modelId}`);
    tools.splice(0, tools.length, ...desktopTools);
    activity(run.ids, 'Computer Use · только снимки и клики с подтверждением. Переключитесь на нужное окно.');
  }
  let observation: ChatCompletionMessageParam | undefined;
  const messages: ChatCompletionMessageParam[] = tools ? request.messages.map(toCompletionMessage) : [];
  const { signal } = run.controller;
  let used = 0, total = 0, estimated = false;
  if ((run.mode === 'web' || run.mode === 'commands') && tools) activity(run.ids, `Инструменты в запросе к модели: ${tools.map((tool) => tool.function.name).join(', ')}`);

  const context = run.mode === 'agent' ? new ToolContext() : undefined;
  for (let round = 1; round <= limits.modelRequests; round++) {
    signal.throwIfAborted();
    const saved = context?.compact(round);
    if (saved) activity(run.ids, `Контекст агента: сокращены результаты инструментов на ${(saved / 1024).toFixed(1)} КиБ`);
    const budget = run.mode === 'agent' && (limits.contextTokens || limits.taskTokens || limits.rateRub);
    const estimate = budget ? Math.ceil(Buffer.byteLength(JSON.stringify({ ...request, messages: tools ? messages : request.messages, tools })) / 3) + (observation ? 3000 : 0) : 0;
    if (budget && ((limits.contextTokens && estimate > limits.contextTokens) || (limits.taskTokens && total + estimate > limits.taskTokens))) {
      activity(run.ids, `Запрос №${round} остановлен до отправки. Оценка входа: ${estimate}, ранее потрачено ≈${total} токенов.`);
      throw new AgentLimitError();
    }
    if (budget && limits.rateRub && limits.budgetRub && (total + estimate) * limits.rateRub >= limits.budgetRub * 1e6) {
      activity(run.ids, `Остановка до запроса №${round}: с учётом входа ≈${((total+estimate)*limits.rateRub/1e6).toFixed(2)} ₽ при пороге ${limits.budgetRub} ₽.`);
      throw new AgentLimitError();
    }
    let reported = false;
    activity(run.ids, round === 1 ? 'Запрос отправляется модели' : 'Модель продолжает ответ');
    let continuation = false;
    let receiving = false;
    const options = tools && {
      messages: observation ? [...messages, observation] : messages, searchLimits: run.searchLimits,
      tools: run.searchFailed || run.searchesUsed >= run.searchLimits.queries ? tools.filter(tool => tool !== webSearchTool) : tools,
      serverSearch: !desktop && run.search && run.search.kind === 'server' && round === 1 ? run.search : undefined,
    };
    for await (const event of stream(key, request, signal, undefined, baseURL, options, limits.responseSeconds)) {
      signal.throwIfAborted();
      if (event.type === 'toolWarning') {
        activity(run.ids, event.text);
        continue;
      }
      if (event.type !== 'toolCalls') {
        if (event.type === 'text' && !receiving) {
          receiving = true;
          activity(run.ids, 'Получаем ответ');
        }
        if (event.type === 'usage') activity(run.ids, `Токены: вход ${event.inputTokens}, выход ${event.outputTokens}`);
        if (event.type === 'usage' && event.cachedTokens != null) activity(run.ids, `Из входных токенов в кеше: ${event.cachedTokens}`);
        if (event.type === 'usage' && run.mode === 'agent') {
          reported = true;
          total += event.inputTokens + event.outputTokens;
          if (limits.rateRub) activity(run.ids, `По заданной ставке ≈${(total*limits.rateRub/1e6).toFixed(3)} ₽ за задачу`);
          activity(run.ids, `Раунд ${round} · всего токенов за задачу: ${estimated ? '≈' : ''}${total}`);
        }
        emit(event);
        continue;
      }
      if (!tools || continuation) throw new Error('Неожиданный вызов инструмента');
      if (round === limits.modelRequests || used + event.calls.length > limits.toolCalls) {
        activity(run.ids, round === limits.modelRequests
          ? `Лимит запросов к модели: ${limits.modelRequests}. Продолжение невозможно.`
          : `Лимит инструментов: ${limits.toolCalls}. Использовано: ${used}, запрошено: ${event.calls.length}.`);
        throw new AgentLimitError();
      }
      observation = undefined; // An approved screenshot goes to exactly one model round.
      used += event.calls.length;
      continuation = true;
      // Only tool continuations split the feed. Usage events belong to the preceding round.
      run.logOffset += event.content.length;

      messages.push({ role: 'assistant', content: event.content || null, tool_calls: event.calls });
      for (const call of event.calls) {
        signal.throwIfAborted();
        const started = performance.now();
        let content: string;
        if (desktop) {
          const { name, arguments: raw } = call.function;
          if (event.calls.length !== 1 || !desktopTools.some(tool => tool.function.name === name)) {
            content = JSON.stringify({error:'Computer Use: один вызов screen_view или screen_click за раунд.'});
          } else {
            activity(run.ids, name === 'screen_view' ? 'Снимок основного экрана через 1,5 с' : 'Проверка точки клика');
            const session = desktop;
            const response = await ctx.invokeTool(run.ids, name, s => session.execute(name, raw, s));
            observation = response.image;
            content = JSON.stringify(response.result);
          }
        } else content = await executeTool(ctx, call);
        signal.throwIfAborted();
        const result = JSON.parse(content);
        const log = toolLog(call.function.name, call.function.arguments, result, key);
        if (log.tool) {
          log.tool.durationMs = Math.round(performance.now() - started);
          if (call.function.name === 'search_public_web' && run.search && run.search.kind === 'external') {
            log.tool.engine = run.search.name;
            if (Array.isArray(result.results)) log.tool.results = result.results.length;
          }
        }
        activity(run.ids, log.text, log.tool);
        const message = { role: 'tool' as const, tool_call_id: call.id, content };
        context?.add(call.function.name, message, round);
        messages.push(message);
      }
    }
    if (budget && !reported) {
      estimated = true;
      total += estimate;
      activity(run.ids, `Раунд ${round}: нет статистики провайдера, учтена оценка входа ${estimate}.`);
    }
    if (!continuation) {
      if (run.mode === 'web' && used === 0) activity(run.ids, 'Модель ответила без вызова веб-инструментов');
      return;
    }
  }
}
