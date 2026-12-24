import { MAX_MODEL_REQUESTS, MAX_TOOL_CALLS, type ChatActivity, type ChatEvent, type ChatRequest, type RunIdentity } from '../shared/chat';
import { toolLog } from './tool-log';
import { AgentLimitError, streamPlusVibeChat, toCompletionMessage } from './plusvibe-chat';
import { plusVibeErrorReason } from './plusvibe-client';
import { usesProjectTools, type AutoApproval, type ChatMode } from '../shared/chat-mode';
import { assertToolAllowed } from './tool-permissions';
import { DirectoryExistsError, EditConflictError, EditPreviewError, isProjectToolName, projectToolDefinitions, projectToolSchemas, type ProjectTools, type ProjectToolName, type PreparedEdit } from './project-tools';
import { randomUUID } from 'node:crypto';
import type { EditDecision, EditOutcome } from '../shared/edit-preview';
import type { ChatCompletionFunctionTool, ChatCompletionMessageFunctionToolCall, ChatCompletionMessageParam } from 'openai/resources/chat/completions';
import { webFetch, webFetchSchema, webFetchTool } from './web-fetch';
import { webSearch, webSearchSchema, webSearchTool } from './web-search';
import { projectCommandSchema, projectCommandTool, runProjectCommand, runSystemCommand, systemCommandSchema, systemCommandTool } from './system-command';

type ChatConnection = { baseURL: string; key: string | null | undefined };

export class ChatRunner {
  private active?: { logOffset: number; ids: RunIdentity; controller: AbortController; mode: ChatMode; plainChat: boolean; projectTools?: ProjectTools; searchAllowed: boolean; searched: boolean; autoApproval: AutoApproval };
  private pendingEdit?: { name: 'create_directory' | 'create_file' | 'propose_edit'; ids: RunIdentity; proposalId: string; resolve: (decision: EditDecision['decision']) => void };

  constructor(
    private readonly loadKey: () => Promise<string | undefined>,
    private readonly emit: (event: ChatEvent) => void,
    private readonly stream = streamPlusVibeChat,
    private readonly fetchPage = webFetch,
    private readonly searchWeb = webSearch,
    private readonly confirmCommand: (command: string, signal: AbortSignal, cwd?: string) => Promise<boolean> = async () => false,
    private readonly executeCommand = runSystemCommand,
    private readonly executeProjectCommand = runProjectCommand,
  ) {}

  get running(): boolean {
    return this.active !== undefined;
  }

  start(request: ChatRequest, connection?: ChatConnection, mode: ChatMode = 'chat', projectTools?: ProjectTools, allowSearch = false, autoApproval: AutoApproval = 'ask', onDone?: (key: string | null) => void, plainChat = false): void {
    if (this.active) throw new Error('Другой ответ уже генерируется');
    const { sessionId, runId } = request;
    const run = { logOffset: 0, ids: { sessionId, runId }, controller: new AbortController(), mode, plainChat, projectTools,
      searchAllowed: allowSearch && (mode === 'web' || mode === 'chat') && !connection, searched: false, autoApproval: mode === 'agent' ? autoApproval : 'ask' as const };
    this.active = run;
    void this.run(request, run, connection, onDone);
  }

  invokeTool<T>(ids: RunIdentity, name: unknown, invoke: (signal: AbortSignal) => T): T {
    const run = this.active;
    if (run?.ids.sessionId !== ids.sessionId || run.ids.runId !== ids.runId) {
      throw new Error('Запуск больше не активен');
    }
    if (run.plainChat) throw new Error('Инструменты недоступны для этой модели');
    assertToolAllowed(run.mode, name);
    return invoke(run.controller.signal);
  }

  executeProjectTool(ids: RunIdentity, name: ProjectToolName, input: unknown): Promise<unknown> {
    return this.invokeTool(ids, name, (signal) => {
      const tools = this.active?.projectTools;
      if (!tools) throw new Error('Нет разрешения на чтение проекта');
      return tools.execute(name, input, signal);
    });
  }

  decideEdit(input: EditDecision): void {
    const pending = this.pendingEdit;
    if (!pending || pending.proposalId !== input.proposalId || pending.ids.sessionId !== input.sessionId || pending.ids.runId !== input.runId) {
      throw new Error('Предложение больше не активно');
    }
    this.invokeTool(input, pending.name, () => {
      this.pendingEdit = undefined;
      pending.resolve(input.decision);
    });
  }

  private async reviewEdit(ids: RunIdentity, edit: PreparedEdit, tools: ProjectTools, signal: AbortSignal, autoApprove: boolean) {
    signal.throwIfAborted();
    const proposalId = randomUUID();
    let abort: () => void = () => {};
    try {
      if (autoApprove) this.activity(ids, `Правка одобрена автоматически: ${edit.preview.path.slice(0, 800)}`);
      const decision = autoApprove ? 'approve' : await new Promise<EditDecision['decision']>((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        this.pendingEdit = { name: 'original' in edit ? 'propose_edit' : edit.preview.directories ? 'create_directory' : 'create_file', ids, proposalId, resolve };
        this.emit({ ...ids, type: 'editPreview', preview: { proposalId, ...edit.preview } });
      });
      signal.throwIfAborted();
      let outcome: EditOutcome = 'rejected';
      if (decision === 'approve') {
        try {
          await tools.applyEdit(edit, signal);
          outcome = 'applied';
        } catch (error) {
          signal.throwIfAborted();
          outcome = error instanceof EditConflictError ? 'conflict' : 'failed';
        }
      }
      this.emit({ ...ids, type: 'editOutcome', path: edit.preview.path, outcome });
      if ('parent' in edit) return { status: outcome, created: outcome === 'applied', path: edit.preview.path };
      return { status: outcome, applied: outcome === 'applied',
        ...(outcome === 'conflict' && { message: 'The file changed after preview. Read it again and propose a new diff.' }) };
    } finally {
      signal.removeEventListener('abort', abort);
      if (this.pendingEdit?.proposalId === proposalId) this.pendingEdit = undefined;
    }
  }

  stop(ids: RunIdentity): void {
    const run = this.active;
    if (run?.ids.sessionId !== ids.sessionId || run.ids.runId !== ids.runId) return;

    this.active = undefined;
    run.controller.abort();
    this.emit({ ...run.ids, type: 'cancelled' });
  }

  dispose(): void {
    const run = this.active;
    this.active = undefined;
    run?.controller.abort();
  }

  private async run(request: ChatRequest, run: NonNullable<ChatRunner['active']>, connection?: ChatConnection, onDone?: (key: string | null) => void): Promise<void> {
    let key: string | null | undefined;
    let terminal: ChatEvent;
    try {
      key = connection ? connection.key : await this.loadKey();
      if (this.active !== run) return;
      if (key !== undefined) {
        await this.complete(key, request, run, connection?.baseURL);
        terminal = { ...run.ids, type: 'done' };
      } else {
        terminal = { ...run.ids, type: 'error', reason: 'no-key' };
      }
    } catch (error) {
      terminal = { ...run.ids, type: 'error', reason: error instanceof AgentLimitError ? 'agent-limit' : plusVibeErrorReason(error) };
    }
    if (this.active !== run) return;
    this.active = undefined;
    this.emit(terminal);
    if (terminal.type === 'done' && key !== undefined) onDone?.(key);
  }

  private async complete(key: string | null, request: ChatRequest, run: NonNullable<ChatRunner['active']>, baseURL?: string): Promise<void> {
    const tools: ChatCompletionFunctionTool[] | undefined = run.plainChat ? undefined
      : run.mode === 'chat' || run.mode === 'web' ? (run.searchAllowed ? [webFetchTool, webSearchTool] : [webFetchTool])
      : run.mode === 'commands' ? [systemCommandTool]
      : usesProjectTools(run.mode) && run.projectTools ? projectToolDefinitions(run.mode) : undefined;
    if (tools && run.mode === 'chat' && process.platform === 'win32') tools.push(systemCommandTool);
    if (tools && run.mode === 'agent' && process.platform === 'win32') tools.push(projectCommandTool);
    const messages: ChatCompletionMessageParam[] = tools ? request.messages.map(toCompletionMessage) : [];
    const { signal } = run.controller;
    let used = 0;
    if ((run.mode === 'web' || run.mode === 'commands') && tools) this.activity(run.ids, `Инструменты в запросе к модели: ${tools.map((tool) => tool.function.name).join(', ')}`);

    for (let round = 1; round <= MAX_MODEL_REQUESTS; round++) {
      signal.throwIfAborted();
      this.activity(run.ids, round === 1 ? 'Запрос отправляется модели' : 'Модель продолжает ответ');
      let continuation = false;
      let receiving = false;
      for await (const event of this.stream(key, request, signal, undefined, baseURL, tools && { messages, tools })) {
        signal.throwIfAborted();
        if (event.type === 'toolWarning') {
          this.activity(run.ids, event.text);
          continue;
        }
        if (event.type !== 'toolCalls') {
          if (event.type === 'text' && !receiving) {
            receiving = true;
            this.activity(run.ids, 'Получаем ответ');
          }
          if (event.type === 'usage') this.activity(run.ids, `Токены: вход ${event.inputTokens}, выход ${event.outputTokens}`);
          this.emit(event);
          continue;
        }
        if (!tools || continuation) throw new Error('Неожиданный вызов инструмента');
        if (round === MAX_MODEL_REQUESTS || used + event.calls.length > MAX_TOOL_CALLS) throw new AgentLimitError();
        used += event.calls.length;
        continuation = true;
        // Only tool continuations split the feed. Usage events belong to the preceding round.
        run.logOffset += event.content.length;

        messages.push({ role: 'assistant', content: event.content || null, tool_calls: event.calls });
        for (const call of event.calls) {
          signal.throwIfAborted();
          const content = await this.toolResult(run, call, key);
          signal.throwIfAborted();
          const log = toolLog(call.function.name, call.function.arguments, JSON.parse(content), key);
          this.activity(run.ids, log.text, log.tool);
          messages.push({ role: 'tool', tool_call_id: call.id, content });
        }
      }
      if (!continuation) {
        if (run.mode === 'web' && used === 0) this.activity(run.ids, 'Модель ответила без вызова веб-инструментов');
        return;
      }
    }
  }

  private activity(ids: RunIdentity, text: string, tool?: ChatActivity['tool']): void {
    const offset = this.active?.ids === ids ? this.active.logOffset : 0;
    this.emit({ ...ids, type: 'activity', activity: { text, ...(tool && { tool }), time: new Date().toISOString(), ...(offset && { offset }) } });
  }

  private async toolResult(run: NonNullable<ChatRunner['active']>, call: ChatCompletionMessageFunctionToolCall, key: string | null): Promise<string> {
    const { ids, controller: { signal } } = run;
    const { name, arguments: raw } = call.function;
    if (name !== 'run_terminal' && name !== 'run_command' && name !== 'web_fetch' && name !== webSearchTool.function.name && !isProjectToolName(name)) return JSON.stringify({ error: 'Инструмент недоступен' });
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      return JSON.stringify({ error: 'Аргументы должны быть корректным JSON' });
    }
    if (name === 'run_terminal' || name === 'run_command') {
      try {
        const result = await this.invokeTool(ids, name, async (runSignal) => {
          if (name === 'run_terminal') {
            if (process.platform !== 'win32' || !run.projectTools) return { error: 'Для терминала агента нужен открытый проект в Windows.' };
            const parsed = projectCommandSchema.safeParse(input);
            if (!parsed.success) return { error: 'Укажите команду PowerShell (до 2000 символов).' };
            const { command } = parsed.data;
            const cwd = await run.projectTools.workingDirectory();
            runSignal.throwIfAborted();
            if (run.autoApproval === 'commands' || run.autoApproval === 'all') {
              this.activity(ids, 'Команда одобрена автоматически');
            } else {
              this.activity(ids, 'Запрошено разрешение на запуск в терминале');
              if (!await this.confirmCommand(command, runSignal, cwd)) return { status: 'rejected', error: 'Пользователь отклонил запуск.' };
            }
            runSignal.throwIfAborted();
            if (await run.projectTools.workingDirectory() !== cwd) return { error: 'Папка проекта изменилась.' };
            runSignal.throwIfAborted();
            this.activity(ids, 'Выполняется команда PowerShell');
            return this.executeProjectCommand(command, cwd, runSignal);
          }
          const parsed = systemCommandSchema.safeParse(input);
          if (!parsed.success) return { error: 'Доступны только winver, hostname и whoami без аргументов.' };
          const { command } = parsed.data;
          this.activity(ids, `Запрошено разрешение на запуск: ${command}`);
          if (!await this.confirmCommand(command, runSignal)) return { status: 'rejected', error: 'Пользователь отклонил запуск.' };
          runSignal.throwIfAborted();
          this.activity(ids, `Запуск: ${command}`);
          return this.executeCommand(command, runSignal);
        });
        return JSON.stringify(result);
      } catch {
        signal.throwIfAborted();
        return JSON.stringify({ error: 'Не удалось выполнить команду или истекло время ожидания.' });
      }
    }
    if (name === webSearchTool.function.name) {
      if (!run.searchAllowed || key === null) return JSON.stringify({ error: 'Поиск не включён для этого сообщения.' });
      if (run.searched) return JSON.stringify({ error: 'Один веб-поиск на сообщение. Используй уже полученные результаты.' });
      const parsed = webSearchSchema.safeParse(input);
      if (!parsed.success) return JSON.stringify({ error: 'Аргументы не соответствуют схеме инструмента' });
      try {
        const result = await this.invokeTool(ids, name, (runSignal) => {
          run.searched = true;
          this.activity(ids, 'Поиск в интернете через PlusVibeAPI');
          return this.searchWeb(parsed.data.query, key, runSignal);
        });
        return JSON.stringify(result);
      } catch {
        signal.throwIfAborted();
        return JSON.stringify({ error: 'Не удалось выполнить поиск через PlusVibeAPI.' });
      }
    }
    if (name === 'web_fetch') {
      const parsed = webFetchSchema.safeParse(input);
      if (!parsed.success) return JSON.stringify({ error: 'Аргументы не соответствуют схеме инструмента' });
      try {
        const result = await this.invokeTool(ids, name, (runSignal) => {
          this.activity(ids, 'Чтение веб-страницы');
          return this.fetchPage(parsed.data.url, runSignal);
        });
        return JSON.stringify(result);
      } catch (error) {
        signal.throwIfAborted();
        return JSON.stringify({ error: error instanceof Error && !('code' in error) && error.name === 'Error'
          ? error.message : 'Не удалось прочитать веб-страницу.' });
      }
    }
    const parsed = projectToolSchemas[name].safeParse(input);
    if (!parsed.success) return JSON.stringify({ error: 'Аргументы не соответствуют схеме инструмента' });
    try {
      const labels = { create_directory: 'Подготовка создания папки', list_files: 'Просмотр файлов', search_text: 'Поиск по проекту', read_file: 'Чтение файла', create_file: 'Подготовка нового файла', propose_edit: 'Подготовка правки' };
      this.activity(ids, `${labels[name]}${parsed.data.path ? `: ${parsed.data.path.slice(0, 800)}` : ''}`);
      if (name === 'create_directory' || name === 'propose_edit' || name === 'create_file') {
        const { edit, tools } = await this.invokeTool(ids, name, async (toolSignal) => {
          const tools = this.active?.projectTools;
          if (!tools) throw new Error('Нет разрешения на чтение проекта');
          if (name === 'create_directory') return { tools, edit: await tools.previewDirectory(parsed.data, toolSignal) };
          return { tools, edit: name === 'create_file' ? await tools.previewCreation(parsed.data, toolSignal) : await tools.previewEdit(parsed.data, toolSignal) };
        });
        return JSON.stringify(await this.reviewEdit(ids, edit, tools, signal, run.autoApproval === 'edits' || run.autoApproval === 'all'));
      }
      const result = await this.executeProjectTool(ids, name, parsed.data);
      signal.throwIfAborted();
      return JSON.stringify(result);
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof DirectoryExistsError) return JSON.stringify({ created: false, alreadyExists: true, path: parsed.data.path });
      if (name === 'create_directory' || name === 'create_file') return JSON.stringify({ created: false, error: error instanceof EditPreviewError ? error.message : 'Недопустимый или недоступный путь' });
      if (error instanceof EditPreviewError) return JSON.stringify({ error: error.message });
      return JSON.stringify({ error: 'Не удалось выполнить инструмент для указанного пути' });
    }
  }
}
