import type { ChatActivity } from '../shared/chat';

// Only the display copy is shortened. Never modify the response sent to the model.
function preview(value: string, key: string | null, limit: number): string {
  if (/BEGIN .*PRIVATE KEY/i.test(value)) return '[вывод скрыт]';
  const text = (key ? value.replaceAll(key, '[скрыто]') : value)
    .replace(/https?:\/\/[^\s'"<>]+/gi, '[URL]')
    .replace(/^.*(?:authorization|cookie|api[_-]?key|token|secret|password|passwd|пароль|bearer\s|sk-[\w-]{10}|gh[pousr]_|github_pat_).*$/gim, '[строка скрыта]')
    .replace(/[\w+/=-]{40,}/g, '[скрыто]')
    .trim();
  return text.length > limit ? text.slice(0, limit - 14) + '\n… [сокращено]' : text;
}

export function toolLog(name: string, raw: string, result: Record<string, unknown>, key: string | null): Pick<ChatActivity, 'text' | 'tool'> {
  const lines: string[] = [];
  const terminal = name === 'run_terminal' || name === 'run_command';
  const skill = name === 'read_skill';
  const subagent = name === 'run_subagent';
  const exit = terminal && typeof result.exitCode === 'number' ? result.exitCode : undefined;
  const failed = Boolean(result.error) || result.status === 'failed' || (exit !== undefined && exit !== 0);
  const status = result.status === 'rejected' ? 'Отклонено' : result.status === 'conflict' ? 'Конфликт версий'
    : failed ? 'Ошибка' : subagent ? 'Субагент завершил работу' : skill ? 'Скилл загружен' : result.alreadyExists ? 'Уже существует' : result.created ? 'Создано'
    : result.deleted ? 'В корзине' : result.moved ? 'Перемещено' : result.applied ? 'Применено' : exit !== undefined ? 'Команда завершена' : 'Результат получен';
  if (terminal) {
    let command: unknown;
    try { command = JSON.parse(raw)?.command; } catch { /* Invalid arguments are reported by the tool. */ }
    if (typeof command === 'string') lines.push(`Команда:\n${preview(command, key, 2000)}`);
    if (exit !== undefined) lines.push(`Код выхода: ${exit}`);
    for (const field of ['stdout', 'stderr']) {
      const value = result[field];
      if (typeof value === 'string' && value.trim()) lines.push(`${field}:\n${preview(value, key, 1500)}`);
    }
  } else if (subagent) {
    if (typeof result.role === 'string') lines.push(`Роль: ${preview(result.role, key, 64)}`);
    if (typeof result.title === 'string') lines.push(`Задача: ${preview(result.title, key, 160)}`);
    if (typeof result.model === 'string') lines.push(`Модель: ${preview(result.model, key, 160)}`);
    if (typeof result.rounds === 'number' || typeof result.toolCalls === 'number') {
      lines.push(`Раундов: ${result.rounds ?? 0}, инструментов: ${result.toolCalls ?? 0}`);
    }
    const usage = result.usage as { inputTokens?: unknown; outputTokens?: unknown } | undefined;
    if (usage && typeof usage.inputTokens === 'number' && typeof usage.outputTokens === 'number') {
      lines.push(`Токены: вход ${usage.inputTokens}, выход ${usage.outputTokens}`);
    }
    if (typeof result.summary === 'string' && result.summary.trim()) {
      lines.push(`Итог:\n${preview(result.summary, key, 1200)}`);
    }
  } else if (skill) {
    if (typeof result.skill_id === 'string') lines.push(`Скилл: ${preview(result.skill_id, key, 120)}`);
    if (typeof result.path === 'string') lines.push(`Справочный файл: ${preview(result.path, key, 240)}`);
    if (typeof result.text === 'string') lines.push(`Получено символов: ${result.text.length}`);
  } else {
    if (typeof result.path === 'string') lines.push(`Путь: ${preview(result.path, key, 800)}`);
    if (typeof result.destination === 'string') lines.push(`Новый путь: ${preview(result.destination, key, 800)}`);
    if (typeof result.text === 'string') lines.push(`Получено символов: ${result.text.length}`);
    if (Array.isArray(result.files)) lines.push(`Файлов: ${result.files.length}`);
    if (Array.isArray(result.matches)) lines.push(`Совпадений: ${result.matches.length}`);
    if (Array.isArray(result.results)) lines.push(`Результатов поиска: ${result.results.length}`);
    if (result.truncated) lines.push('Инструмент вернул неполный результат.');
  }
  if (typeof result.error === 'string') lines.push(preview(result.error, key, 600));
  const label = /^[a-z_]{1,64}$/.test(name) ? name : 'Инструмент';
  return {
    text: `${label} · ${status}${exit === undefined ? '' : ` (код ${exit})`}`,
    tool: { details: lines.join('\n\n') || status, failed: failed || result.status === 'conflict' },
  };
}
