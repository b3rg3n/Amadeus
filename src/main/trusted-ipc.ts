import { ipcMain, type WebContents } from 'electron';

export function trustedIpc(webContents: WebContents, rendererUrl: string) {
  return function handle<Args extends unknown[]>(channel: string, listener: (...args: Args) => unknown) {
    ipcMain.handle(channel, (event, ...args: Args) => {
      const frame = event.senderFrame;
      if (event.sender !== webContents || !frame || frame !== webContents.mainFrame || frame.url !== rendererUrl) {
        throw new Error('Недопустимый отправитель IPC');
      }
      return listener(...args);
    });
  };
}

export type Handle = ReturnType<typeof trustedIpc>;
export type WithNativeDialog = <T>(show: () => Promise<T>) => Promise<T>;
