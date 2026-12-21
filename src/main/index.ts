import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';
import { GET_VERSION_CHANNEL, LOAD_SETTINGS_CHANNEL, SAVE_SETTINGS_CHANNEL } from '../shared/amadeus';
import { SettingsStore } from './settings-store';

app.whenReady().then(async () => {
  const devServerUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL;
  const rendererUrl = new URL(
    devServerUrl || pathToFileURL(join(__dirname, '../renderer/index.html')),
  ).href;
  const window = new BrowserWindow({
    title: 'Amadeus',
    width: 1024,
    height: 700,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const { webContents } = window;
  webContents.on('will-frame-navigate', (event) => event.preventDefault());
  webContents.on('will-redirect', (event) => event.preventDefault());
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  function assertTrustedSender(event: IpcMainInvokeEvent): void {
    const frame = event.senderFrame;
    if (event.sender !== webContents || !frame || frame !== webContents.mainFrame || frame.url !== rendererUrl) {
      throw new Error('Недопустимый отправитель IPC');
    }
  }

  const settings = new SettingsStore(app.getPath('userData'));
  ipcMain.handle(GET_VERSION_CHANNEL, (event): string => {
    assertTrustedSender(event);
    return app.getVersion();
  });
  ipcMain.handle(LOAD_SETTINGS_CHANNEL, (event) => {
    assertTrustedSender(event);
    return settings.load();
  });
  ipcMain.handle(SAVE_SETTINGS_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return settings.save(input);
  });

  await window.loadURL(rendererUrl);
}).catch((error: unknown) => {
  console.error('Не удалось запустить Amadeus:', error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
