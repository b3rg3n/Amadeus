import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { IPty } from 'node-pty';
import { z } from 'zod';
import type { TerminalEvent } from '../../shared/terminal';

const size = { cols: z.int().min(2).max(1000), rows: z.int().min(1).max(500) };
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start'), projectId: z.string(), ...size }),
  z.object({ action: z.literal('resize'), ...size }),
  z.object({ action: z.literal('write'), data: z.string().max(65536) }),
  z.object({ action: z.literal('ack'), length: z.int().positive() }),
  z.object({ action: z.literal('close') }),
]).and(z.object({ id: z.uuid() }));

type Shell = Pick<IPty, 'write' | 'resize' | 'kill' | 'onData' | 'onExit' | 'pause' | 'resume'>;
export function powershell(cwd: string, cols: number, rows: number): Shell {
  // ConPTY starts a Node Worker by filename, outside Electron's virtual ASAR filesystem.
  const load = createRequire(__filename);
  const native: typeof import('node-pty') = load(load.resolve('node-pty').replace('app.asar\\', 'app.asar.unpacked\\'));
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return native.spawn(exe, ['-NoLogo', '-NoProfile'], { cwd, cols, rows, name: 'xterm-256color' });
}

export function projectTerminal(active: () => { id: string; path: string | null } | undefined,
  send: (event: TerminalEvent) => void, spawn = powershell) {
  let current: { id: string; project: string; cwd: string; shell: Shell; queued: number; paused: boolean } | undefined;
  function close() {
    const old = current;
    current = undefined;
    try { old?.shell.kill(); } catch (error) { console.warn('PowerShell:', error); }
  }
  function checkProject() {
    const p = active();
    if (current && (p?.id !== current.project || p.path !== current.cwd)) close();
  }
  function handle(input: unknown) {
    const cmd = command.parse(input);
    checkProject();
    const { id } = cmd;
    if (cmd.action === 'start') {
      const p = active();
      if (!p?.path || cmd.projectId !== p.id) throw new Error('Откройте папку проекта.');
      if (current) throw new Error('Терминал уже запущен.');
      const shell = spawn(p.path, cmd.cols, cmd.rows);
      current = { id, project: p.id, cwd: p.path, shell, queued: 0, paused: false };
      shell.onData(data => {
        if (current?.shell !== shell) return;
        current.queued += data.length;
        if (!current.paused && current.queued >= 256 * 1024) {
          current.paused = true;
          shell.pause();
        }
        send({ id, data });
      });
      shell.onExit(({ exitCode }) => {
        if (current?.shell !== shell) return;
        // On Windows even a normal `exit` leaves the ConPTY socket worker alive until kill().
        close();
        send({ id, exitCode });
      });
      return;
    }
    if (!current || current.id !== id) return;
    switch (cmd.action) {
      case 'close': close(); break;
      case 'write': current.shell.write(cmd.data); break;
      case 'resize': current.shell.resize(cmd.cols, cmd.rows); break;
      case 'ack':
        current.queued = Math.max(0, current.queued - cmd.length);
        if (current.paused && current.queued < 64 * 1024) {
          current.paused = false;
          current.shell.resume();
        }
    }
  }
  return { handle, checkProject, close };
}
