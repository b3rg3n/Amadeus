import { execFile } from 'node:child_process';

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(process.platform === 'win32' ? 'git.exe' : 'git', args, {
      cwd, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      const detail = (stderr.trim() || stdout.trim()).slice(0, 1200);
      reject(new Error(error.code === 'ENOENT' ? 'Не найден Git или папка проекта.' :
        `git ${args[0]}: ${detail || 'ошибка выполнения'}`));
    });
    child.stdin?.end();
  });
}

type Active = () => { id: string; path: string | null } | undefined;
export async function commitProject(active: Active, id: unknown, input: unknown, run = git) {
  const project = active();
  if (!project?.path || project.id !== id) throw new Error('Выбран другой проект.');
  if (typeof input !== 'string' || !input.trim() || input.length > 256 || /[\r\n\0]/.test(input)) {
    throw new Error('Введите название коммита одной строкой до 256 символов.');
  }
  const cwd = project.path;
  const check = () => {
    const current = active();
    if (current?.id !== id || current?.path !== cwd) throw new Error('Проект изменился. Коммит остановлен.');
  };
  // A commit includes the whole index, even when add runs in a subdirectory.
  if ((await run(cwd, ['rev-parse', '--show-prefix'])).replace(/[\r\n]+$/, '')) {
    throw new Error('Откройте корневую папку Git-репозитория.');
  }
  check();
  await run(cwd, ['add', '.']);
  check();
  await run(cwd, ['commit', '-m', input.trim()]);
  return cwd;
}

// Keep network I/O outside the editor write queue.
export async function pushCommit(active: Active, id: unknown, cwd: string, run = git) {
  try {
    const current = active();
    if (!current || current.id !== id || current.path !== cwd) throw new Error('Проект изменился.');
    await run(cwd, ['push']);
  } catch (error) {
    throw new Error(`Коммит создан локально. Push не удался. Повторите git push без нового коммита.\n${error instanceof Error ? error.message : String(error)}`);
  }
}
