import { expect, it } from 'vitest';
import { chatActivitySchema } from '../shared/chat';
import { toolLog } from './tool-log';

it('records a nonzero exit even without an error property and survives history parsing', () => {
  const log = toolLog('run_terminal', '{"command":"npm test"}', { exitCode: 1, stdout: 'running', stderr: 'test failed' }, null);
  const stored = chatActivitySchema.parse({ ...log, time: new Date().toISOString() });
  expect(stored.text).toContain('код 1');
  expect(stored.tool?.failed).toBe(true);
  for (const part of ['npm test', 'running', 'test failed']) expect(stored.tool?.details).toContain(part);
});

it('bounds terminal previews and masks credentials without changing the original response', () => {
  const result = { stdout: 'fixture-value\nAuthorization: Bearer hidden\n' + 'line '.repeat(12000), stderr: 'password=hidden', exitCode: 0 };
  const log = toolLog('run_terminal', JSON.stringify({ command: 'echo https://example.org/?q=hidden' }), result, 'fixture-value');
  expect(log.tool?.details).not.toMatch(/hidden|fixture-value/);
  expect(log.tool?.details).toContain('сокращено');
  expect(result.stdout).toContain('fixture-value');
});

it('records summaries rather than source, web content or search snippets', () => {
  for (const name of ['web_fetch', 'read_file', 'search_text', 'web_search']) {
    const log = toolLog(name, 'private', { text: 'private', matches: ['private'], results: ['private'] }, null);
    expect(log.tool?.details).toContain('символов: 7');
    expect(JSON.stringify(log)).not.toContain('private');
  }
});

it('distinguishes declined edits, conflicts and existing directories from creation', () => {
  expect(toolLog('create_file', '', { status: 'rejected', created: false }, null).text).toContain('Отклонено');
  expect(toolLog('propose_edit', '', { status: 'conflict' }, null).tool?.failed).toBe(true);
  expect(toolLog('create_directory', '', { alreadyExists: true }, null).text).toContain('Уже существует');
  expect(toolLog('create_file', '', { created: true }, null).text).toContain('Создано');
});

it('formats read_skill logs without leaking full skill text', () => {
  const log = toolLog('read_skill', '{"skill_id":"deep-research"}', {
    skill_id: 'deep-research',
    path: 'references/guide.md',
    text: 'secret-instruction-body',
  }, null);
  expect(log.text).toBe('read_skill · Скилл загружен');
  expect(log.tool?.failed).toBe(false);
  expect(log.tool?.details).toContain('Скилл: deep-research');
  expect(log.tool?.details).toContain('Справочный файл: references/guide.md');
  expect(log.tool?.details).toContain('Получено символов: 23');
  expect(log.tool?.details).not.toContain('secret-instruction-body');
});

it('formats run_subagent logs and masks sensitive tokens in summary', () => {
  const log = toolLog('run_subagent', '{"role":"reviewer","title":"Audit"}', {
    ok: true,
    role: 'reviewer',
    title: 'Audit',
    model: 'main-model',
    rounds: 2,
    toolCalls: 4,
    usage: { inputTokens: 320, outputTokens: 110 },
    summary: 'Found issue. Authorization: Bearer hidden-secret',
  }, 'hidden-secret');
  expect(log.text).toBe('run_subagent · Субагент завершил работу');
  expect(log.tool?.failed).toBe(false);
  expect(log.tool?.details).toContain('Роль: reviewer');
  expect(log.tool?.details).toContain('Раундов: 2, инструментов: 4');
  expect(log.tool?.details).toContain('Токены: вход 320, выход 110');
  expect(log.tool?.details).not.toContain('hidden-secret');
});
