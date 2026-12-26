import { expect, it } from 'vitest';
import { realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { projectCommandTool, runProjectCommand } from './system-command';

const unix = it.skipIf(!['darwin', 'linux'].includes(process.platform));
unix('терминал агента: shell, cwd, UTF-8 и код возврата', async () => {
  expect(projectCommandTool.function.description).toContain(process.platform === 'linux' ? 'Linux Bash' : 'macOS zsh');
  const cwd = await realpath(tmpdir());
  const result = await runProjectCommand(`pwd -P
printf '%s' 'Привет $HOME'
printf 'error' >&2
exit 7`, cwd, new AbortController().signal);
  expect(result).toEqual({ exitCode: 7, stdout: `${cwd}\nПривет $HOME`, stderr: 'error' });
});
unix('терминал агента: прерывание конвейера', async () => {
  const controller = new AbortController();
  const result = runProjectCommand('sleep 30 | cat', tmpdir(), controller.signal);
  const timer = setTimeout(() => controller.abort(), 100);
  try { await expect(result).rejects.toMatchObject({ name: 'AbortError' }); }
  finally { clearTimeout(timer); }
});
unix('терминал агента: ограничение вывода', async () => {
  await expect(runProjectCommand('head -c 65537 /dev/zero', tmpdir(), new AbortController().signal))
    .rejects.toThrow('output too large');
});
