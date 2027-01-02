import { delegated } from './team';
import { localTool } from '../local-attachment';
import { DEFAULT_LIMITS } from '../../shared/run-limits';
import { usesProjectTools } from '../../shared/chat-mode';
import { type ModelRequest, AgentLimitError, toCompletionMessage, type streamOpenAIChat } from '../openai-chat';
import { toolLog } from '../tool-log';
import { projectToolDefinitions } from '../project-tools';
import { webFetchTool } from '../web-fetch';
import { searchTool } from '../web-search';
import { projectShell, projectCommandTool, systemCommandTool } from '../system-command';
import { readSkillTool } from '../skills-tool';
import { MAX_PARALLEL_SUBAGENTS, NEW_SESSION_ID, runSubagentTool } from './subagent';
import type { ChatCompletionFunctionTool, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import type { AgentContext } from './types';
import { executeTool } from './tool-executor';
import { ToolContext } from './tool-context';
import { setTimeout as delay } from 'node:timers/promises';
import { desktopTools } from './desktop';

// Субагент получает длинные результаты инструментов в сокращённом виде: старые
// строковые tool messages (кроме последних 3) сохраняют начало и конец.
const subagentToolLimit = 4000;
const subagentToolHead = 2300;
const subagentToolTail = 1400;

function shortenSubagentTool(text: string) {
  if (text.length <= subagentToolLimit) return text;
  const start = text.slice(0, subagentToolHead).replace(/[\uD800-\uDBFF]$/, '');
  const end = text.slice(-subagentToolTail).replace(/^[\uDC00-\uDFFF]/, '');
  const omitted = text.length - start.length - end.length;
  return `${start}\n[… ${omitted} characters omitted …]\n[Old tool output shortened for context. Re-read current data if needed.]\n${end}`;
}

function limitSubagentToolMessages(messages: ChatCompletionMessageParam[]): ChatCompletionMessageParam[] {
  let recent = 3;
  let changed = false;
  const result = messages.slice();
  for (let i = result.length - 1; i >= 0; i--) {
    const message = result[i];
    if (message.role !== 'tool' || typeof message.content !== 'string') continue;
    if (recent > 0) {
      recent--;
      continue;
    }
    const content = shortenSubagentTool(message.content);
    if (content === message.content) continue;
    result[i] = { ...message, content };
    changed = true;
  }
  return changed ? result : messages;
}

export async function complete(ctx: AgentContext, stream: typeof streamOpenAIChat, key: string | null, request: ModelRequest, baseURL: string, limits: import('../../shared/run-limits').RunLimits = DEFAULT_LIMITS): Promise<void> {
  const { run, activity, emit } = ctx;
  const tools: ChatCompletionFunctionTool[] | undefined = run.toolsOverride ? [...run.toolsOverride]
    : run.plainChat ? undefined
    : run.mode === 'chat' || run.mode === 'web' ? [webFetchTool]
    : run.mode === 'commands' ? [systemCommandTool]
    : usesProjectTools(run.mode) && run.projectTools ? projectToolDefinitions(run.mode) : undefined;
  const readLocal = !run.isSubagent && !run.toolsOverride && tools ? request.readLocal : undefined;
  if (readLocal) tools?.push(localTool);
  if (!run.toolsOverride) {
    if (tools && run.mode === 'agent') tools.push(webFetchTool);
    const webSearchTool = run.search && run.search.kind === 'external' ? searchTool(run.search.maxQueryLength) : undefined;
    if (tools && webSearchTool) tools.push(webSearchTool);
    if (tools && run.mode === 'chat' && process.platform === 'win32') tools.push(systemCommandTool);
    if (tools && run.mode === 'agent' && projectShell) tools.push(projectCommandTool);
    if (tools && run.skillsReader && run.mode !== 'commands') tools.push(readSkillTool);
    if (tools && !run.isSubagent && run.runSubagent && !request.computerUse && run.mode !== 'commands' && run.mode !== 'web') {
      if (run.team) {
        tools.splice(0, tools.length, ...tools.filter(tool => !delegated(run.team, tool.function.name)));
        tools.push({ ...runSubagentTool, function: { ...runSubagentTool.function,
          description: 'Delegate to the required team role. Only assigned coder can edit, only assigned executor can run project commands.' } });
      } else tools.push(runSubagentTool);
    }
  }
  const webSearchTool = tools?.find((tool) => run.search && run.search.kind === 'external' && tool.function.name === 'search_public_web');
  const desktop = run.desktop;
  if (request.computerUse) {
    if (!tools || !desktop || run.mode !== 'agent') throw Error('Computer Use недоступен');
    tools.splice(0, tools.length, ...desktopTools);
    activity(run.ids, 'Computer Use · трансляция экрана и автоматические клики');
  }
  const messages: ChatCompletionMessageParam[] = tools ? request.messages.map(toCompletionMessage) : [];
  const { signal } = run.controller;
  let used = 0, total = 0, estimated = false;
  if ((run.mode === 'web' || run.mode === 'commands') && tools) activity(run.ids, `Инструменты в запросе к модели: ${tools.map((tool) => tool.function.name).join(', ')}`);

  const context = run.mode === 'agent' ? new ToolContext() : undefined;
  const initialPrompt = request.skillsPrompt;
  for (let round = 1; round <= limits.modelRequests; round++) {
    const local = run.localRules?.publish();
    if (local) request = { ...request, skillsPrompt: [initialPrompt, local].filter(Boolean).join('\n\n') };
    signal.throwIfAborted();
    const saved = context?.compact(round);
    if (saved) activity(run.ids, `Контекст агента: сокращены результаты инструментов на ${(saved / 1024).toFixed(1)} КиБ`);
    const outgoing = run.isSubagent ? limitSubagentToolMessages(messages) : messages;
    const budget = run.mode === 'agent' && (limits.contextTokens || limits.taskTokens || limits.rateRub);
    const estimate = budget ? Math.ceil(Buffer.byteLength(JSON.stringify({ ...request, messages: tools ? outgoing : request.messages, tools })) / 3) + (desktop ? 3000 : 0) : 0;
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
    if (desktop) await delay(round === 1 ? 1200 : 450,undefined,{signal});
    const observation = await desktop?.observe(signal);
    const options = tools && {
      messages: observation ? [...outgoing, observation] : outgoing, searchLimits: run.searchLimits,
      tools: run.searchFailed || run.searchesUsed >= run.searchLimits.queries ? tools.filter(tool => tool !== webSearchTool) : tools,
      serverSearch: !desktop && !run.team?.assignments.research && run.search && run.search.kind === 'server' && round === 1 ? run.search : undefined,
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
      used += event.calls.length;
      continuation = true;
      // Only tool continuations split the feed. Usage events belong to the preceding round.
      run.logOffset += event.content.length;

      messages.push({ role: 'assistant', content: event.content || null, tool_calls: event.calls });
      for (let i = 0; i < event.calls.length; ) {
        signal.throwIfAborted();
        const isSubagentBatch = !desktop && event.calls[i].function.name === 'run_subagent';
        if (isSubagentBatch) {
          let end = i;
          while (end < event.calls.length && event.calls[end].function.name === 'run_subagent') end++;
          const batch = event.calls.slice(i, end);
          const results: { call: typeof batch[number]; content: string; durationMs: number }[] = new Array(batch.length);
          const runCall = async (idx: number) => {
            signal.throwIfAborted();
            const call = batch[idx];
            const started = performance.now();
            const content = await executeTool(ctx, call);
            results[idx] = { call, content, durationMs: Math.round(performance.now() - started) };
          };
          // coder и executor меняют рабочую копию: запускаем их по одному и отдельно от читателей.
          const isWriter = (call: typeof batch[number]) => {
            try {
              const args: unknown = JSON.parse(call.function.arguments);
              const parsed = args && typeof args === 'object' ? (args as { role?: unknown; session_id?: unknown }) : {};
              // Продолжение существующей сессии тоже пишущее: его нельзя вести параллельно с другими вызовами.
              return parsed.role === 'coder' || parsed.role === 'executor' || (parsed.session_id !== undefined && parsed.session_id !== NEW_SESSION_ID);
            } catch {
              return true;
            }
          };
          const width = run.team ? 3 : MAX_PARALLEL_SUBAGENTS;
          for (let groupStart = 0; groupStart < batch.length; ) {
            const writer = isWriter(batch[groupStart]);
            let groupEnd = groupStart + 1;
            while (!writer && groupEnd < batch.length && !isWriter(batch[groupEnd])) groupEnd++;
            const indexes = Array.from({ length: groupEnd - groupStart }, (_, k) => groupStart + k);
            let cursor = 0;
            const worker = async () => {
              while (cursor < indexes.length) await runCall(indexes[cursor++]);
            };
            await Promise.all(Array.from({ length: Math.min(width, indexes.length) }, worker));
            groupStart = groupEnd;
          }
          signal.throwIfAborted();
          for (const item of results) {
            const result = JSON.parse(item.content);
            if (run.mode === 'agent' && result.usage && typeof result.usage.inputTokens === 'number' && typeof result.usage.outputTokens === 'number') {
              total += result.usage.inputTokens + result.usage.outputTokens;
            }
            const log = toolLog(item.call.function.name, item.call.function.arguments, result, key);
            if (log.tool) log.tool.durationMs = item.durationMs;
            activity(run.ids, log.text, log.tool);
            const message = { role: 'tool' as const, tool_call_id: item.call.id, content: item.content };
            context?.add(item.call.function.name, message, round);
            messages.push(message);
          }
          i = end;
          continue;
        }
        const call = event.calls[i++];
        const started = performance.now();
        let content: string;
        if (desktop) {
          const { name, arguments: raw } = call.function;
          if (event.calls.length !== 1 || !desktopTools.some(tool => tool.function.name === name)) {
            content = JSON.stringify({error:'Computer Use: один вызов screen_view или screen_click за раунд.'});
          } else {
            activity(run.ids, name === 'screen_view' ? 'Обновление кадра' : 'Проверка точки клика');
            const session = desktop;
            const response = await ctx.invokeTool(run.ids, name, s => session.execute(name, raw, s));
            content = JSON.stringify(response);
          }
        } else if (readLocal && call.function.name === 'read_attachment') {
          content = JSON.stringify(await ctx.invokeTool(run.ids, 'read_attachment', s => readLocal(call.function.arguments, s)));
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
