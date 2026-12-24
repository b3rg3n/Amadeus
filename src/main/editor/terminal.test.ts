import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { projectTerminal } from './terminal';

function fixture() {
  const project = { id: 'project', path: 'C:\\work' };
  const events = vi.fn();
  let output!: (text: string) => void;
  let exit!: (value: { exitCode: number }) => void;
  const shell = {
    write: vi.fn(), resize: vi.fn(), pause: vi.fn(), resume: vi.fn(), kill: vi.fn(),
    onData(callback: typeof output) { output = callback; return { dispose() {} }; },
    onExit(callback: typeof exit) { exit = callback; return { dispose() {} }; },
  };
  const spawn = vi.fn(() => shell);
  const terminal = projectTerminal(() => project, events, spawn);
  const start = { action: 'start', projectId: project.id, id: randomUUID(), cols: 90, rows: 22 };
  return { project, shell, events, spawn, terminal, start, output: (s: string) => output(s), exit: () => exit({ exitCode: 0 }) };
}

it('запускает только в выбранной папке, фильтрует неверный размер и старый ввод', () => {
  const { terminal, shell, start, spawn } = fixture();
  expect(() => terminal.handle({ ...start, projectId: 'other' })).toThrow();
  expect(() => terminal.handle({ ...start, rows: -1 })).toThrow();
  expect(spawn).not.toHaveBeenCalled();
  terminal.handle({ ...start, cwd: 'C:\\other' });
  expect(spawn).toHaveBeenCalledWith('C:\\work', 90, 22);
  expect(() => terminal.handle(start)).toThrow();
  terminal.handle({ action: 'write', id: randomUUID(), data: 'old' });
  terminal.handle({ action: 'write', id: start.id, data: '\x03' });
  expect(shell.write.mock.calls).toEqual([['\x03']]);
  terminal.handle({ action: 'resize', id: start.id, rows: 40, cols: 110 });
  expect(shell.resize).toHaveBeenCalledWith(110, 40);
});

it('закрывает терминал при смене проекта и игнорирует запоздалый вывод', () => {
  const f = fixture();
  f.terminal.handle(f.start);
  f.project.id = 'next';
  f.terminal.checkProject();
  f.output('late');
  f.exit();
  f.terminal.close();
  expect(f.shell.kill).toHaveBeenCalledTimes(1);
  expect(f.events).not.toHaveBeenCalled();
});

it('освобождает ConPTY и передаёт код выхода после exit', () => {
  const f = fixture();
  f.terminal.handle(f.start);
  f.exit();
  expect(f.shell.kill).toHaveBeenCalledOnce();
  expect(f.events).toHaveBeenCalledWith({ id: f.start.id, exitCode: 0 });
  f.terminal.handle({ ...f.start, id: randomUUID() });
  expect(f.spawn).toHaveBeenCalledTimes(2);
});

it('приостанавливает чтение до обработки большого вывода в xterm', () => {
  const f = fixture();
  f.terminal.handle(f.start);
  const length = 300000;
  f.output('x'.repeat(length));
  expect(f.shell.pause).toHaveBeenCalledOnce();
  f.terminal.handle({ id: f.start.id, action: 'ack', length });
  expect(f.shell.resume).toHaveBeenCalledOnce();
});
