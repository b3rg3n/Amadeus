import type { ChatActivity, ChatEvent, RunIdentity } from '../../shared/chat';
import type { AutoApproval, ChatMode } from '../../shared/chat-mode';
import type { ProjectTools } from '../project-tools';
import type { webFetch } from '../web-fetch';
import type { SearchStrategy } from '../providers/search';
import type { runProjectCommand, runSystemCommand } from '../system-command';
import type { EditReview } from './edit-review';

export type ActiveRun = {
  desktop?: import('./desktop').Desktop;
  logOffset: number;
  ids: RunIdentity;
  controller: AbortController;
  mode: ChatMode;
  plainChat: boolean;
  projectTools?: ProjectTools;
  skillsReader?: import('../skills-store').SkillsReader;
  search: SearchStrategy;
  searchLimits: import('../../shared/search-settings').SearchLimits;
  searchesUsed: number;
  searchFailed: boolean;
  autoApproval: AutoApproval;
};

export interface AgentContext {
  run: ActiveRun;
  emit: (event: ChatEvent) => void;
  activity: (ids: RunIdentity, text: string, tool?: ChatActivity['tool']) => void;
  invokeTool<T>(ids: RunIdentity, name: unknown, invoke: (signal: AbortSignal) => T): T;
  edits: EditReview;
  fetchPage: typeof webFetch;
  confirmCommand: (command: string, signal: AbortSignal, cwd?: string) => Promise<boolean>;
  executeCommand: typeof runSystemCommand;
  executeProjectCommand: typeof runProjectCommand;
}
