import type { AgentContext } from './types';
import { projectShell, projectCommandSchema, systemCommandSchema } from '../system-command';

export async function handleTerminal(ctx: AgentContext, name: 'run_terminal' | 'run_command', input: unknown): Promise<string> {
  const { run } = ctx;
  const { ids, controller: { signal } } = run;
  try {
    const result = await ctx.invokeTool(ids, name, async (runSignal) => {
      if (name === 'run_terminal') {
        if (!projectShell || !run.projectTools) return { error: 'Для терминала агента нужен открытый проект в Windows или macOS.' };
        const parsed = projectCommandSchema.safeParse(input);
        if (!parsed.success) return { error: `Укажите команду ${projectShell} (до 2000 символов).` };
        const { command } = parsed.data;
        const cwd = await run.projectTools.workingDirectory();
        runSignal.throwIfAborted();
        if (run.autoApproval === 'commands' || run.autoApproval === 'all') {
          ctx.activity(ids, 'Команда одобрена автоматически');
        } else {
          ctx.activity(ids, 'Запрошено разрешение на запуск в терминале');
          if (!await ctx.confirmCommand(command, runSignal, cwd)) return { status: 'rejected', error: 'Пользователь отклонил запуск.' };
        }
        runSignal.throwIfAborted();
        if (await run.projectTools.workingDirectory() !== cwd) return { error: 'Папка проекта изменилась.' };
        runSignal.throwIfAborted();
        ctx.activity(ids, `Выполняется команда ${projectShell}`);
        return ctx.executeProjectCommand(command, cwd, runSignal);
      }
      const parsed = systemCommandSchema.safeParse(input);
      if (!parsed.success) return { error: 'Доступны только winver, hostname и whoami без аргументов.' };
      const { command } = parsed.data;
      ctx.activity(ids, `Запрошено разрешение на запуск: ${command}`);
      if (!await ctx.confirmCommand(command, runSignal)) return { status: 'rejected', error: 'Пользователь отклонил запуск.' };
      runSignal.throwIfAborted();
      ctx.activity(ids, `Запуск: ${command}`);
      return ctx.executeCommand(command, runSignal);
    });
    return JSON.stringify(result);
  } catch {
    signal.throwIfAborted();
    return JSON.stringify({ error: 'Не удалось выполнить команду или истекло время ожидания.' });
  }
}
