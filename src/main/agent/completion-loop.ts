import type { GenerationAdapter } from '../providers/generation';
import { DEFAULT_LIMITS } from '../../shared/run-limits';
import { type ChatRequest } from '../../shared/chat';
import { usesProjectTools } from '../../shared/chat-mode';
import { AgentLimitError, toCompletionMessage, type streamOpenAIChat } from '../openai-chat';
import { toolLog } from '../tool-log';
import { projectToolDefinitions } from '../project-tools';
import { artifactTool } from '../artifacts';
import { webFetchTool } from '../web-fetch';
import { webSearchTool } from '../web-search';
import { projectCommandTool, systemCommandTool } from '../system-command';
import type { ChatCompletionFunctionTool, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { AgentContext } from './types';
import { executeTool } from './tool-executor';

export async function complete(ctx: AgentContext, stream: typeof streamOpenAIChat, key: string | null, request: ChatRequest, baseURL: string, adapter?: GenerationAdapter, limits: import('../../shared/run-limits').RunLimits = DEFAULT_LIMITS): Promise<void> {
  const { run, activity, emit } = ctx;
  const tools: ChatCompletionFunctionTool[] | undefined = run.plainChat ? undefined
    : run.mode === 'chat' || run.mode === 'web' ? [webFetchTool]
    : run.mode === 'commands' ? [systemCommandTool]
    : usesProjectTools(run.mode) && run.projectTools ? projectToolDefinitions(run.mode) : undefined;
  if (tools && run.artifacts && (run.mode === 'chat' || run.mode === 'agent')) {
    const dedicated = run.artifacts.context === 'dedicated';
    tools.push(dedicated ? { ...artifactTool, function: { ...artifactTool.function,
      description: 'Dedicated chat for ONE existing artifact. Use list first, then read and write with that id for requested changes. Never create another here. Offline relative files only.' } } : artifactTool);
  }
  if (tools && run.mode === 'agent') tools.push(webFetchTool);
  if (tools && run.search && run.search.kind === 'external') tools.push(webSearchTool);
  if (tools && run.mode === 'chat' && process.platform === 'win32') tools.push(systemCommandTool);
  if (tools && run.mode === 'agent' && process.platform === 'win32') tools.push(projectCommandTool);
  const messages: ChatCompletionMessageParam[] = tools ? request.messages.map(toCompletionMessage) : [];
  const { signal } = run.controller;
  let used = 0, total = 0, estimated = false;
  let artifactErrors = 0;
  if ((run.mode === 'web' || run.mode === 'commands') && tools) activity(run.ids, `Инструменты в запросе к модели: ${tools.map((tool) => tool.function.name).join(', ')}`);

  for (let round = 1; round <= limits.modelRequests; round++) {
    signal.throwIfAborted();
    const budget = run.mode === 'agent' && (limits.contextTokens || limits.taskTokens);
    const estimate = budget ? Math.ceil(Buffer.byteLength(JSON.stringify({ ...request, messages: tools ? messages : request.messages, tools })) / 3) : 0;
    if (budget && ((limits.contextTokens && estimate > limits.contextTokens) || (limits.taskTokens && total + estimate > limits.taskTokens))) {
      activity(run.ids, `Запрос №${round} остановлен до отправки. Оценка входа: ${estimate}, ранее потрачено ≈${total} токенов.`);
      throw new AgentLimitError();
    }
    let reported = false;
    activity(run.ids, round === 1 ? 'Запрос отправляется модели' : 'Модель продолжает ответ');
    let continuation = false;
    let receiving = false;
    const options = tools && {
      messages, adapter, searchLimits: run.searchLimits,
      tools: run.searchFailed || run.searchesUsed >= run.searchLimits.queries ? tools.filter(tool => tool !== webSearchTool) : tools,
      serverSearch: run.search && run.search.kind === 'server' && round === 1 ? run.search : undefined,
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
        if (event.type === 'usage' && run.mode === 'agent') {
          reported = true;
          total += event.inputTokens + event.outputTokens;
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
      used += event.calls.length;
      continuation = true;
      // Only tool continuations split the feed. Usage events belong to the preceding round.
      run.logOffset += event.content.length;

      messages.push({ role: 'assistant', content: event.content || null, tool_calls: event.calls });
      for (const call of event.calls) {
        signal.throwIfAborted();
        const started = performance.now();
        const content = await executeTool(ctx, call);
        signal.throwIfAborted();
        const result = JSON.parse(content);
        if (call.function.name === 'artifact' && result.error && ++artifactErrors >= 3) {
          activity(run.ids, `Артефакт: ${result.error} Остановка после 3 ошибок за ответ, без следующего запроса к модели.`);
          throw new AgentLimitError();
        }
        const log = call.function.name === 'artifact' ? { text: 'Артефакт: ' + (result.error ?? (result.draft ? 'черновик сохранён' : 'данные получены')), tool: undefined } : toolLog(call.function.name, call.function.arguments, result, key);
        if (log.tool) {
          log.tool.durationMs = Math.round(performance.now() - started);
          if (call.function.name === 'search_public_web' && run.search && run.search.kind === 'external') {
            log.tool.engine = run.search.name;
            if (Array.isArray(result.results)) log.tool.results = result.results.length;
          }
        }
        activity(run.ids, log.text, log.tool);
        messages.push({ role: 'tool', tool_call_id: call.id, content });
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
