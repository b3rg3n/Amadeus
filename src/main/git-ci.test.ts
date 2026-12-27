import { expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { git } from './commit';
import { parseOrigin, state, switchBranch, getRuns } from './git-ci';

it('recognizes public hosts and nested groups without passing credentials through', () => {
  expect(parseOrigin('git@gitlab.com:g/sub/project.git')).toEqual({ github: false, path: 'g/sub/project' });
  expect(parseOrigin('https://user:pass@github.com/a/b.git')).toEqual({ github: true, path: 'a/b' });
  expect(parseOrigin('https://github.com.evil.test/a/b')).toBeUndefined();
  expect(parseOrigin('git@github.com:../b')).toBeUndefined();
});

it('only flags stale running jobs, not queues or finished runs', () => {
  const start = new Date(0).toISOString();
  expect(state('running', start, 100)).toBe('Идёт');
  expect(state('in_progress', start)).toBe('Возможно, зависло');
  expect(state('pending', start)).toBe('В очереди');
  expect(state('failed', start)).toBe('Ошибка');
  expect(state('success', start)).toBe('Успешно');
});

it('switches local and tracking branches, preserves edits and reads both CI formats', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'amadeus-ci-'));
  const run = (...args: string[]) => git(cwd, args);
  try {
    await run('init', '-b', 'main');
    await run('-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '--no-gpg-sign', '--allow-empty', '-m', 'test');
    await run('remote', 'add', 'origin', 'https://github.com/org/demo.git');
    await run('update-ref', 'refs/remotes/origin/test/ci', 'HEAD');
    const change = (branch: string) => switchBranch(cwd, branch, () => true);
    await expect(change('--detach')).rejects.toThrow();
    expect((await change('test/ci')).current).toBe('test/ci');
    expect((await change('main')).current).toBe('main');
    await writeFile(join(cwd, 'draft'), 'keep');
    await expect(change('test/ci')).rejects.toThrow('локальные изменения');
    expect((await run('branch', '--show-current')).trim()).toBe('main');
    const row = { id: 42, updated_at: new Date().toISOString(), status: 'completed', conclusion: 'failure' };
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ workflow_runs: [row] }))
      .mockResolvedValueOnce(Response.json([{ ...row, status: 'running', conclusion: null }]));
    expect((await getRuns(cwd, 'test/ci', request))[0].status).toBe('Ошибка');
    expect(request.mock.calls[0][0]).toContain('branch=test%2Fci');
    await run('remote', 'set-url', 'origin', 'git@gitlab.com:g/sub/demo.git');
    expect((await getRuns(cwd, 'main', request))[0].status).toBe('Идёт');
    expect(request.mock.calls[1][0]).toContain('g%2Fsub%2Fdemo/pipelines?ref=main');
    request.mockResolvedValueOnce(Response.json([{ ...row, ref: 'v1.3.0' }]));
    expect((await getRuns(cwd, '', request))[0].ref).toBe('v1.3.0');
    expect(request.mock.calls[2][0]).not.toContain('ref=');
  } finally { await rm(cwd, { recursive: true, force: true }); }
}, 20000);
