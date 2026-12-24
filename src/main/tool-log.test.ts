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
