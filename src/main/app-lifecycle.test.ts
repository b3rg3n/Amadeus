import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { createLifecycle, registerLifecycle } from './app-lifecycle';
import type { MainWindow } from './main-window';

const on = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ app: { on, quit: vi.fn() } }));

it('invalidates previous background work without cancelling the next generation', () => {
  const state = createLifecycle();
  const { signal, generation } = state;
  state.interruptBackground();
  expect(signal.aborted).toBe(true);
  expect(state.signal.aborted).toBe(false);
  expect(state.generation).not.toBe(generation);
});

it.each([true, false])('waits for chat cleanup before allowing installation (saved: %s)', async saved => {
  const state = createLifecycle();
  const main = {
    window: { webContents: new EventEmitter() }, canSendEvent: () => false,
  } as unknown as MainWindow;
  const finishShutdown = vi.fn();
  const notifyHistoryError = vi.fn();
  const closeBilling = vi.fn();
  const services = {
    dictation: { dispose: async () => {} }, whisperModels: { cancel: async () => {} },
    discord: { setEnabled: vi.fn() }, closeBilling, finishShutdown, notifyHistoryError,
    chat: { interrupt: async () => { if (!saved) throw Error('save failed'); } },
  } as unknown as Parameters<typeof registerLifecycle>[2];
  registerLifecycle(main, state, services);
  const beforeQuit = on.mock.lastCall![1];
  const event = { preventDefault: vi.fn() };
  const requestQuit = () => beforeQuit(event);
  requestQuit();
  requestQuit();
  expect(state.quitting).toBe(true);
  expect(closeBilling).toHaveBeenCalledTimes(1);
  expect(finishShutdown).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(finishShutdown).toHaveBeenCalledWith(saved));
  expect(notifyHistoryError).toHaveBeenCalledTimes(saved ? 0 : 1);
  requestQuit();
  expect(event.preventDefault).toHaveBeenCalledTimes(2);
});
