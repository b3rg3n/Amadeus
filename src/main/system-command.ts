import { runUnixTerminal } from './mac-terminal';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';

export const systemCommandSchema = z.strictObject({ command: z.enum(['winver', 'hostname', 'whoami']) });
export type SystemCommand = z.infer<typeof systemCommandSchema>['command'];
export const systemCommandTool = {
  type: 'function' as const,
  function: {
    name: 'run_command' as const,
    description: 'Run one supported Windows diagnostic command after explicit user approval. winver opens a Windows version dialog; hostname and whoami return text. No arguments are supported.',
    parameters: z.toJSONSchema(systemCommandSchema),
  },
};

export const projectShell = process.platform === 'darwin' ? 'macOS zsh' : process.platform === 'win32' ? 'Windows PowerShell' : process.platform === 'linux' ? 'Linux Bash' : null;
export const projectCommandSchema = z.strictObject({ command: z.string().trim().min(1).max(2000).refine((command) => !command.includes('\0')) });
export const projectCommandTool = {
  type: 'function' as const,
  function: {
    name: 'run_terminal' as const,
    description: `Run a non-interactive ${projectShell} command in the project folder according to the user approval settings. Use for project tasks such as builds and tests. Each call starts a new shell; returns exit code, stdout and stderr.`,
    parameters: z.toJSONSchema(projectCommandSchema),
  },
};

export async function runSystemCommand(command: SystemCommand, signal: AbortSignal) {
  if (process.platform !== 'win32') throw new Error('Команды доступны в Windows.');
  signal.throwIfAborted();
  const systemDir = join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  const executable = join(systemDir, `${systemCommandSchema.shape.command.parse(command)}.exe`);
  const { stdout, stderr } = await promisify(execFile)(executable, [], {
    cwd: systemDir, shell: false, windowsHide: command !== 'winver',
    timeout: command === 'winver' ? 120_000 : 10_000, maxBuffer: 16 * 1024, signal,
  });
  return { command, exitCode: 0, stdout: stdout.trim(), stderr: stderr.trim(),
    ...(command === 'winver' && { message: 'Windows version dialog opened and closed by the user.' }) };
}

export async function runProjectCommand(command: string, cwd: string, signal: AbortSignal) {
  if (process.platform === 'darwin' || process.platform === 'linux') return runUnixTerminal(projectCommandSchema.shape.command.parse(command), cwd, signal);
  if (!projectShell) throw new Error('Терминал недоступен.');
  signal.throwIfAborted();
  const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `[Console]::OutputEncoding = $OutputEncoding = [Text.UTF8Encoding]::new()\n${command}`;
  // PowerShell accepts UTF-16LE here, so Windows passes quotes and newlines unchanged.
  const args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
  try {
    const { stdout, stderr } = await promisify(execFile)(executable, args, {
      cwd, shell: false, windowsHide: true, timeout: 120_000, maxBuffer: 64 * 1024, signal,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Error && 'code' in error && typeof error.code === 'number') {
      const { code, stdout, stderr } = error as Error & { code: number; stdout: string; stderr: string };
      return { exitCode: code, stdout, stderr };
    }
    throw error;
  }
}
