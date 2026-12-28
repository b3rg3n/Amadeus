import type { WebContents } from 'electron';
import { expect, it, vi } from 'vitest';
import { trustedIpc } from './trusted-ipc';

const register = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ ipcMain: { handle: register } }));

it('forwards only payload arguments from the current main frame at the renderer URL', async () => {
  const url = 'file:///app/index.html';
  const frame = { url };
  const sender = { mainFrame: frame };
  const handle = trustedIpc(sender as WebContents, url);
  const listener = vi.fn(async (id: string, enabled: boolean) => ({ id, enabled }));
  handle('test', listener);
  const [channel, invoke] = register.mock.calls[0];
  expect(channel).toBe('test');
  for (const event of [
    { sender: { mainFrame: frame }, senderFrame: frame },
    { sender, senderFrame: null },
    { sender, senderFrame: { url } },
  ]) {
    expect(() => invoke(event)).toThrow('Недопустимый отправитель IPC');
  }
  frame.url = url + '?other';
  expect(() => invoke({ sender, senderFrame: frame })).toThrow('Недопустимый отправитель IPC');
  expect(listener).not.toHaveBeenCalled();

  sender.mainFrame = { url };
  await expect(invoke({ sender, senderFrame: sender.mainFrame }, 'a', false)).resolves.toEqual({ id: 'a', enabled: false });
  expect(listener).toHaveBeenCalledWith('a', false);
});
