import { teamPrompt, type Team } from './agent/team';
import { LocalRules } from './project-rules';
import { DEFAULT_SEARCH, type SearchLimits } from '../shared/search-settings';
import type { GenerationAdapter } from './providers/generation';
import type { ChatActivity, ChatEvent, RunIdentity } from '../shared/chat';
import { supportsWebSearch, type AutoApproval, type ChatMode } from '../shared/chat-mode';
import type { EditDecision } from '../shared/edit-preview';
import type { ProjectTools } from './project-tools';
import { type ModelRequest, AgentLimitError, streamOpenAIChat } from './openai-chat';
import { classifyProviderError } from './openai-client';
import { assertToolAllowed } from './tool-permissions';
import { webFetch } from './web-fetch';
import { runProjectCommand, runSystemCommand } from './system-command';
import { complete } from './agent/completion-loop';
import { EditReview } from './agent/edit-review';
import { executeSubagent, stopSubagent, SUBAGENT_SYSTEM_HINT } from './agent/subagent';
import type { ActiveRun } from './agent/types';

type ChatConnection = {
  rulesSource?: import('./project-rules').RulesSource;
  desktopHandle?: number;
  searchLimits?: SearchLimits;
  limits?: import('../shared/run-limits').RunLimits;
  generation?: GenerationAdapter;
  subagents?: { enabled: boolean; team?: Team; fastModel?: string; wholeResponse?: (provider: string | undefined, model: string) => boolean | undefined };
  baseURL: string;
  key: string | null | undefined;
};

export class ChatRunner {
  private active?: ActiveRun;
  private readonly edits: EditReview;

  constructor(
    private readonly emit: (event: ChatEvent) => void,
    private readonly stream = streamOpenAIChat,
    private readonly fetchPage = webFetch,
    private readonly confirmCommand: (command: string, signal: AbortSignal, cwd?: string) => Promise<boolean> = async () => false,
    private readonly executeCommand = runSystemCommand,
    private readonly executeProjectCommand = runProjectCommand,
  ) {
    this.edits = new EditReview(emit, this.activity.bind(this), this.invokeTool.bind(this));
  }

  get running(): boolean {
    return this.active !== undefined;
  }

  start(request: ModelRequest, connection: ChatConnection, mode: ChatMode = 'chat', projectTools?: ProjectTools, search: ActiveRun['search'] = false, autoApproval: AutoApproval = 'ask', onDone?: (key: string | null) => void, plainChat = false, skillsReader?: ActiveRun['skillsReader']): void {
    if (this.active) throw new Error('Другой ответ уже генерируется');
    const { sessionId, runId } = request;
    const run: ActiveRun = { logOffset: 0, ids: { sessionId, runId }, controller: new AbortController(), mode, plainChat, projectTools,
      localRules: connection.rulesSource && projectTools ? new LocalRules(connection.rulesSource.root) : undefined,
      skillsReader: plainChat ? undefined : skillsReader,
      search: !plainChat && supportsWebSearch(mode) && search,
      searchLimits: connection.searchLimits ?? DEFAULT_SEARCH, searchesUsed: 0, searchFailed: false, autoApproval: mode === 'agent' ? autoApproval : 'ask' as const };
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
    if (!run || run.ids.sessionId !== ids.sessionId) return;
    if (run.ids.runId !== ids.runId) {
      stopSubagent(run.ids, ids.runId);
      return;
    }

    this.active = undefined;
    run.controller.abort();
    this.emit({ ...run.ids, type: 'cancelled' });
  }

  dispose(): void {
    const run = this.active;
    this.active = undefined;
    run?.controller.abort();
  }

  private async run(request: ModelRequest, run: ActiveRun, connection: ChatConnection, onDone?: (key: string | null) => void): Promise<void> {
    let key: string | null | undefined;
    let terminal: ChatEvent;
    try {
      key = connection.key;
      if (this.active !== run) return;
      if (key !== undefined) {
        let monitor: {close():void;capture(signal:AbortSignal):Promise<import('./agent/desktop').Frame>} | undefined;
        if (request.computerUse) {
          if (run.mode !== 'agent' || run.plainChat || process.platform !== 'win32') throw Error('Computer Use requires Windows agent');
          const {openMonitor} = await import('./agent/monitor');
          const {Desktop} = await import('./agent/desktop');
          const {click} = await import('./agent/desktop-win');
          monitor = await openMonitor(run.controller.signal,()=>this.stop(run.ids));
          run.desktop = new Desktop({capture:monitor.capture,click:(frame,point,signal)=>click(frame,point,signal,connection.desktopHandle)});
        }
        const canUseSubagents = Boolean(connection.subagents?.enabled) && !run.plainChat && !request.computerUse
          && (run.mode === 'agent' || run.mode === 'plan' || run.mode === 'chat');
        if (canUseSubagents && run.mode === 'agent') run.team = connection.subagents?.team;
        const subagentPrompt = run.team ? teamPrompt(run.team) : canUseSubagents ? SUBAGENT_SYSTEM_HINT : undefined;
        if (canUseSubagents) {
          const activeKey = key;
          const boundActivity = this.activity.bind(this);
          run.runSubagent = (input, signal) => executeSubagent({
            team: run.team,
            autoApproval: run.autoApproval,
            confirmCommand: this.confirmCommand,
            executeProjectCommand: this.executeProjectCommand,
            parentIds: run.ids,
            modelId: request.modelId,
            fastModel: connection.subagents?.fastModel,
            wholeResponse: connection.subagents?.wholeResponse,
            key: activeKey,
            baseURL: connection.baseURL,
            limits: connection.limits,
            searchLimits: run.searchLimits,
            search: run.search,
            projectTools: run.projectTools,
            skillsReader: run.skillsReader,
            rulesSource: connection.rulesSource,
            edits: this.edits,
            fetchPage: this.fetchPage,
            stream: this.stream,
            emit: this.emit,
            activity: boundActivity,
          }, input, signal);
        }
        await complete({
          run, edits: this.edits, emit: this.emit, activity: this.activity.bind(this),
          invokeTool: this.invokeTool.bind(this), fetchPage: this.fetchPage,
          confirmCommand: this.confirmCommand, executeCommand: this.executeCommand,
          executeProjectCommand: this.executeProjectCommand,
        }, this.stream, key, { ...request, subagentPrompt, adapter: connection.generation }, connection.baseURL, connection.limits).finally(() => monitor?.close());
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
