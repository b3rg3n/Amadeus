import { roles, roleNames, type Assignments, type TeamRole } from '../../shared/settings';
import type { GenerationAdapter } from '../providers/generation';
import type { SearchStrategy } from '../providers/search';

export interface Team {
  assignments: Assignments;
  resolve(provider: string, model: string): Promise<{
    key: string | null;
    baseURL: string;
    adapter?: GenerationAdapter;
    search?: SearchStrategy;
  }>;
}

const owners: Record<string, TeamRole> = {
  list_files: 'explorer', search_text: 'explorer', read_file: 'explorer',
  create_file: 'coder', create_directory: 'coder', propose_edit: 'coder', delete_file: 'coder', move_file: 'coder',
  run_terminal: 'executor', web_fetch: 'research', search_public_web: 'research',
};

export function delegated(team: Team | undefined, name: string) {
  const role = owners[name];
  return role && team?.assignments[role] ? role : undefined;
}

export function teamPrompt(team: Team) {
  return `Ты руководишь командой. Обязательно используй run_subagent для всех назначенных задач:
${roles.filter(role => team.assignments[role]).map(role => `${role}: ${roleNames[role]}`).join('\n')}
Не подменяй назначенных исполнителей и не обходи ограничения другими инструментами, включая терминал. При сбое сообщи пользователю. Передавай минимум необходимого контекста без секретов. Дождись результата каждой зависимой задачи перед следующей. Не назначенные coder и executor недоступны. После реализации поручай ревью назначенному reviewer.`;
}
