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
