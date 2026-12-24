import { expect, it, vi } from 'vitest';
import { commitProject, pushCommit } from './commit';

it('pushes with Git defaults in the committed project only', async () => {
  const run = vi.fn(async () => '');
  const cwd = await commitProject(active, 'p', 'fix', run);
  await pushCommit(active, 'p', cwd, run);
  expect(run.mock.calls.slice(2)).toEqual([['/work', ['commit', '-m', 'fix']], ['/work', ['push']]]);
  await expect(pushCommit(active, 'p', '/other', run)).rejects.toThrow('Проект изменился');
  expect(run).toHaveBeenCalledTimes(4);
});
it('reports a local commit on push failure without retrying', async () => {
  const run = vi.fn().mockRejectedValue(new Error('offline'));
  await expect(pushCommit(active, 'p', '/work', run)).rejects.toThrow(/Коммит создан локально[\s\S]*offline/);
  expect(run.mock.calls).toEqual([['/work', ['push']]]);
});

const active = () => ({ id: 'p', path: '/work' });
it('passes the title as one literal Git argument and never pushes', async () => {
  const run = vi.fn(async () => '\n');
  const title = 'Правка "JSON" & $name';
  await commitProject(active, 'p', title, run);
  expect(run.mock.calls).toEqual([
    ['/work', ['rev-parse', '--show-prefix']], ['/work', ['add', '.']], ['/work', ['commit', '-m', title]],
  ]);
});
it('rejects invalid titles, stale projects and nested folders before staging', async () => {
  const run = vi.fn(async () => 'src/\n');
  for (const title of ['  ', 'x\ny', 'a'.repeat(257)]) await expect(commitProject(active, 'p', title, run)).rejects.toThrow();
  await expect(commitProject(active, 'other', 'fix', run)).rejects.toThrow();
  await expect(commitProject(active, 'p', 'fix', run)).rejects.toThrow();
  expect(run).toHaveBeenCalledTimes(1);
});
it('does not commit after a failed add', async () => {
  const run = vi.fn().mockResolvedValueOnce('').mockRejectedValueOnce(new Error('locked'));
  await expect(commitProject(active, 'p', 'fix', run)).rejects.toThrow('locked');
  expect(run).toHaveBeenCalledTimes(2);
});
