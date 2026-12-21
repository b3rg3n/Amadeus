import type { ChatMode } from '../shared/chat-mode';

const readTools = ['list_files', 'search_text', 'read_file'];
const allowedTools: Record<ChatMode, readonly string[]> = {
  chat: [],
  plan: readTools,
  agent: [...readTools, 'propose_edit'],
};

export function assertToolAllowed(mode: ChatMode, name: unknown): void {
  if (typeof name !== 'string' || !allowedTools[mode].includes(name)) {
    throw new Error('Инструмент недоступен в этом режиме');
  }
}
