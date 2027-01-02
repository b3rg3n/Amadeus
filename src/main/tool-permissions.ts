import type { ChatMode } from '../shared/chat-mode';
import { webSearchTool } from './web-search';

const readTools = ['list_files', 'search_text', 'read_file'];
const allowedTools: Record<ChatMode, readonly string[]> = {
  chat: ['web_fetch', webSearchTool.function.name, 'run_command', 'read_attachment', 'read_skill', 'run_subagent'],
  web: ['web_fetch', webSearchTool.function.name, 'read_attachment', 'read_skill'],
  plan: [...readTools, 'read_attachment', 'read_skill', 'run_subagent'],
  agent: [...readTools, 'screen_view', 'screen_click', 'web_fetch', webSearchTool.function.name, 'read_attachment', 'read_skill', 'run_subagent', 'propose_edit', 'create_file', 'create_directory', 'move_file', 'delete_file', 'run_terminal'],
  commands: ['run_command'],
};

export function isToolAllowed(mode: ChatMode, name: unknown): boolean {
  return typeof name === 'string' && allowedTools[mode].includes(name);
}

export function assertToolAllowed(mode: ChatMode, name: unknown): void {
  if (!isToolAllowed(mode, name)) {
    throw new Error('Инструмент недоступен в этом режиме');
  }
}
