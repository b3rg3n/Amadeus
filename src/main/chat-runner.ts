import type { ChatEvent, ChatRequest, RunIdentity } from '../shared/chat';
import { streamPlusVibeChat } from './plusvibe-chat';
import { plusVibeErrorReason } from './plusvibe-client';
import type { ChatMode } from '../shared/chat-mode';
import { assertToolAllowed } from './tool-permissions';
import type { ProjectTools, ProjectToolName } from './project-tools';

export class ChatRunner {
  private active?: { ids: RunIdentity; controller: AbortController; mode: ChatMode; projectTools?: ProjectTools };

  constructor(
    private readonly loadKey: () => Promise<string | undefined>,
    private readonly emit: (event: ChatEvent) => void,
    private readonly stream = streamPlusVibeChat,
  ) {}

  get running(): boolean {
    return this.active !== undefined;
  }

  start(request: ChatRequest, connection?: { baseURL: string; key: string | null | undefined }, mode: ChatMode = 'chat', projectTools?: ProjectTools): void {
    if (this.active) throw new Error('Другой ответ уже генерируется');
    const { sessionId, runId } = request;
    const run = { ids: { sessionId, runId }, controller: new AbortController(), mode, projectTools };
    this.active = run;
    void this.run(request, run, connection);
  }

  invokeTool<T>(ids: RunIdentity, name: unknown, invoke: (signal: AbortSignal) => T): T {
    const run = this.active;
    if (run?.ids.sessionId !== ids.sessionId || run.ids.runId !== ids.runId) {
      throw new Error('Запуск больше не активен');
    }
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

  private async run(request: ChatRequest, run: NonNullable<ChatRunner['active']>, connection?: { baseURL: string; key: string | null | undefined }): Promise<void> {
    let terminal: ChatEvent;
    try {
      const key = connection ? connection.key : await this.loadKey();
      if (this.active !== run) return;
      if (key !== undefined) {
        for await (const event of this.stream(key, request, run.controller.signal, undefined, connection?.baseURL)) {
          if (this.active !== run) return;
          this.emit(event);
        }
        terminal = { ...run.ids, type: 'done' };
      } else {
        terminal = { ...run.ids, type: 'error', reason: 'no-key' };
      }
    } catch (error) {
      terminal = { ...run.ids, type: 'error', reason: plusVibeErrorReason(error) };
    }
    if (this.active !== run) return;
    this.active = undefined;
    this.emit(terminal);
  }
}
