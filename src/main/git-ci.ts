import { z } from 'zod';
import { git } from './commit';

export function parseOrigin(raw: string) {
  const match = /^(?:git@|ssh:\/\/git@|https:\/\/(?:[^/\s@]+@)?)(github\.com|gitlab\.com)[:/]([\w.-]+(?:\/[\w.-]+)+)\/?$/i.exec(raw.trim());
  if (!match) return;
  const github = match[1].toLowerCase() === 'github.com';
  const path = match[2].replace(/\.git$/i, '');
  if ((github && path.split('/').length !== 2) || path.split('/').some(part => !part || /^\.{1,2}$/.test(part))) return;
  return { path, github };
}

export async function gitInfo(cwd: string, run = git) {
  const [head, refs, url] = await Promise.all([
    run(cwd, ['branch', '--show-current']),
    run(cwd, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin']),
    run(cwd, ['remote', 'get-url', 'origin']).catch(() => ''),
  ]);
  const current = head.trim();
  const lines = refs.trim().split(/\r?\n/);
  const names = (prefix: string) => lines.filter(r => r.startsWith(prefix)).map(r => r.slice(prefix.length));
  const local = names('refs/heads/');
  const branches = [...new Set([current, ...local, ...names('refs/remotes/origin/')])].filter(b => b && b !== 'HEAD');
  return { current, local, branches, repo: parseOrigin(url) };
}

export async function switchBranch(cwd: string, branch: unknown, active: () => boolean, run = git) {
  const info = await gitInfo(cwd, run);
  if (typeof branch !== 'string' || !info.branches.includes(branch) || branch.startsWith('-') || branch === '@') {
    throw new Error('Ветка недоступна. Обновите список.');
  }
  if (await run(cwd, ['status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'])) {
    throw new Error('Есть локальные изменения. Сохраните их в коммите или stash перед переключением.');
  }
  if (!active()) throw new Error('Проект изменился.');
  const args = info.local.includes(branch) ? ['--no-guess', '--', branch] : ['--track', '-c', branch, `refs/remotes/origin/${branch}`];
  await run(cwd, ['switch', '--no-overwrite-ignore', ...args]);
  return gitInfo(cwd, run);
}

const row = z.object({
  id: z.number(), status: z.string(), conclusion: z.string().nullish(), updated_at: z.string(),
  ref: z.string().nullish(), head_branch: z.string().nullish(),
  name: z.string().nullish(), head_sha: z.string().optional(), sha: z.string().optional(),
});
export function state(status: string, updated: string, now = Date.now()) {
  switch (status) {
    case 'running': case 'in_progress':
      return now - Date.parse(updated) >= 45 * 60000 ? 'Возможно, зависло' : 'Идёт';
    case 'success': return 'Успешно';
    case 'completed': return 'Завершено';
    case 'failure': case 'failed': case 'startup_failure': case 'timed_out': return 'Ошибка';
    case 'cancelled': case 'canceled': return 'Отменено';
    case 'skipped': return 'Пропущено';
    case 'manual': case 'action_required': case 'waiting': return 'Ждёт действия';
    case 'queued': case 'pending': case 'scheduled': case 'created': case 'preparing': case 'waiting_for_resource': case 'requested': return 'В очереди';
    case 'neutral': return 'Нейтрально';
    default: return status;
  }
}

export async function getRuns(cwd: string, branch: unknown, request = fetch) {
  const { branches, repo } = await gitInfo(cwd);
  if (!repo || typeof branch !== 'string' || (branch && !branches.includes(branch))) throw new Error('Обновите список веток.');
  const { path, github } = repo;
  const query = branch ? `${github ? 'branch' : 'ref'}=${encodeURIComponent(branch)}&` : '';
  const endpoint = github ? `https://api.github.com/repos/${path}/actions/runs?${query}per_page=15`
    : `https://gitlab.com/api/v4/projects/${encodeURIComponent(path)}/pipelines?${query}per_page=15`;
  const key = github ? 'AMADEUS_GITHUB_TOKEN' : 'AMADEUS_GITLAB_TOKEN';
  const token = process.env[key];
  const headers: Record<string, string> = { 'User-Agent': 'Amadeus' };
  if (token) {
    if (github) headers.Authorization = `Bearer ${token}`;
    else headers['PRIVATE-TOKEN'] = token;
  }
  const response = await request(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(12000) })
    .catch(() => { throw new Error('Не удалось связаться с сервером CI. Проверьте сеть.'); });
  if (!response.ok) {
    if (response.status === 429 || response.headers.get('x-ratelimit-remaining') === '0') throw new Error('Лимит запросов CI. Попробуйте позже.');
    throw new Error(`CI: HTTP ${response.status}. Проверьте origin и доступ. Для закрытого проекта задайте ${key} перед запуском Amadeus.`);
  }
  const data = await response.json();
  const rows = z.array(row).safeParse(github ? data?.workflow_runs : data);
  if (!rows.success) throw new Error('Неожиданный ответ сервера CI.');
  return rows.data.map(r => ({
    id: r.id, name: r.name || (github ? 'Workflow' : 'Pipeline'), sha: (r.head_sha ?? r.sha ?? '').slice(0, 8),
    ref: r.head_branch || r.ref || branch, updated: r.updated_at, status: state(r.conclusion || r.status, r.updated_at),
    url: github ? `https://github.com/${path}/actions/runs/${r.id}` : `https://gitlab.com/${path}/-/pipelines/${r.id}`,
  }));
}
