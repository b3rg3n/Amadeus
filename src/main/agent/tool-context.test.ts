import { expect, it } from 'vitest';
import { ToolContext } from './tool-context';

function tool(id: number, data: object) {
  return { role: 'tool' as const, tool_call_id: String(id), content: JSON.stringify(data) };
}

it('оставляет изменённый текст и последнюю полную копию идентичного чтения', () => {
  const ctx = new ToolContext();
  const items = ['a', 'b', 'a'].map((c, i) => tool(i, { path: 'x', text: c.repeat(10000) }));
  items.forEach((m, i) => ctx.add('read_file', m, i + 1));
  expect(ctx.compact(4)).toBeGreaterThan(9900);
  expect(JSON.parse(items[0].content)).toEqual({ path: 'x', identicalToLaterRead: '2' });
  expect(items[1].content).toContain('b'.repeat(10000));
  expect(items[2].content).toContain('a'.repeat(10000));
  expect(ctx.compact(5)).toBe(0);
});

it('при росте контекста сохраняет последние раунды, ошибки и решения о записи', () => {
  const ctx = new ToolContext();
  const items = Array.from({ length: 10 }, (_, i) => tool(i, { path: `${i}.ts`, text: 'a'.repeat(18000) }));
  const error = tool(10, { error: 'x'.repeat(9000) });
  const edit = tool(11, { applied: true, details: 'x'.repeat(9000) });
  ctx.add('read_file', error, 1);
  ctx.add('propose_edit', edit, 1);
  const before = Buffer.byteLength(JSON.stringify(items));
  items.forEach((m, i) => { ctx.add('read_file', m, i + 1); ctx.compact(i + 2); });
  expect(Buffer.byteLength(JSON.stringify(items))).toBeLessThan(before * 0.7);
  expect(JSON.parse(items[0].content)).toMatchObject({ path: '0.ts', omitted: expect.any(String) });
  for (const item of items.slice(-2)) expect(item.content).toContain('a'.repeat(18000));
  for (const item of [error, edit]) expect(item.content).toContain('x'.repeat(9000));
});

it('сокращает длинный вывод терминала, сохраняя код выхода и оба края', () => {
  const ctx = new ToolContext();
  const msg = tool(1, { exitCode: 1, stdout: 'start' + 'a'.repeat(40000) + 'end', stderr: 'failed' });
  ctx.add('run_terminal', msg, 1);
  expect(ctx.compact(2)).toBeGreaterThan(27000);
  expect(JSON.parse(msg.content)).toMatchObject({ exitCode: 1, truncated: true, stderr: 'failed', stdout: expect.stringMatching(/^start.*\n.*omitted.*\n.*end$/) });
});
