import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { plusVibeGeneration, type GenerationAdapter } from './providers/generation';
import type { ChatActivity, ChatEvent, ChatRequest, RunIdentity } from '../shared/chat';
import type { AutoApproval, ChatMode } from '../shared/chat-mode';
import type { EditDecision } from '../shared/edit-preview';
import type { ProjectTools } from './project-tools';
import { AgentLimitError, streamOpenAIChat } from './openai-chat';
import { classifyProviderError } from './openai-client';
import { assertToolAllowed } from './tool-permissions';
import { webFetch } from './web-fetch';
import { webSearch } from './web-search';
import { runProjectCommand, runSystemCommand } from './system-command';
import { complete } from './agent/completion-loop';
import { EditReview } from './agent/edit-review';
import type { ActiveRun } from './agent/types';

type ChatConnection = { generation?: GenerationAdapter; baseURL: string; key: string | null | undefined };

export class ChatRunner {
  private active?: ActiveRun;
  private readonly edits: EditReview;

  constructor(
    private readonly loadKey: () => Promise<string | undefined>,
    private readonly emit: (event: ChatEvent) => void,
    private readonly stream = streamOpenAIChat,
    private readonly fetchPage = webFetch,
    private readonly searchWeb = webSearch,
    private readonly confirmCommand: (command: string, signal: AbortSignal, cwd?: string) => Promise<boolean> = async () => false,
    private readonly executeCommand = runSystemCommand,
    private readonly executeProjectCommand = runProjectCommand,
  ) {
    this.edits = new EditReview(emit, this.activity.bind(this), this.invokeTool.bind(this));
  }

  get running(): boolean {
    return this.active !== undefined;
  }

  start(request: ChatRequest, connection?: ChatConnection, mode: ChatMode = 'chat', projectTools?: ProjectTools, search: ActiveRun['search'] = false, autoApproval: AutoApproval = 'ask', onDone?: (key: string | null) => void, plainChat = false): void {
    if (this.active) throw new Error('Другой ответ уже генерируется');
    const { sessionId, runId } = request;
    const run: ActiveRun = { logOffset: 0, ids: { sessionId, runId }, controller: new AbortController(), mode, plainChat, projectTools,
      search: !plainChat && (mode === 'web' || mode === 'chat') && search, searched: false, autoApproval: mode === 'agent' ? autoApproval : 'ask' as const };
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

  decideEdit(input: EditDecision): void {
    this.edits.decideEdit(input);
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

  private async run(request: ChatRequest, run: ActiveRun, connection?: ChatConnection, onDone?: (key: string | null) => void): Promise<void> {
    let key: string | null | undefined;
    let terminal: ChatEvent;
    try {
      key = connection ? connection.key : await this.loadKey();
      if (this.active !== run) return;
      if (key !== undefined) {
        await complete({
          run, edits: this.edits, emit: this.emit, activity: this.activity.bind(this),
          invokeTool: this.invokeTool.bind(this), fetchPage: this.fetchPage, searchWeb: async (query, signal) => {
            const searchKey = connection ? await this.loadKey() : key;
            signal.throwIfAborted();
            if (!searchKey) return { error: 'PlusVibeAPI search requires a PlusVibeAPI key.' };
            return this.searchWeb(query, searchKey, signal);
          },
          confirmCommand: this.confirmCommand, executeCommand: this.executeCommand,
          executeProjectCommand: this.executeProjectCommand,
        }, this.stream, key, request, connection?.baseURL ?? PLUSVIBE_PROFILE.baseURL, connection ? connection.generation : plusVibeGeneration);
        terminal = { ...run.ids, type: 'done' };
      } else {
        terminal = { ...run.ids, type: 'error', reason: 'no-key' };
      }
    } catch (error) {
      terminal = { ...run.ids, type: 'error', reason: error instanceof AgentLimitError ? 'agent-limit' : classifyProviderError(error) };
    }
    if (this.active !== run) return;
    this.active = undefined;
    this.emit(terminal);
    if (terminal.type === 'done' && key !== undefined) onDone?.(key);
  }

  private activity(ids: RunIdentity, text: string, tool?: ChatActivity['tool']): void {
    const offset = this.active?.ids === ids ? this.active.logOffset : 0;
    this.emit({ ...ids, type: 'activity', activity: { text, ...(tool && { tool }), time: new Date().toISOString(), ...(offset && { offset }) } });
  }
}
