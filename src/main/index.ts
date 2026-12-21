import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron';
import { GET_VERSION_CHANNEL } from '../shared/amadeus';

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

  ipcMain.handle(GET_VERSION_CHANNEL, (event): string => {
    const frame = event.senderFrame;
    if (event.sender !== webContents || !frame || frame !== webContents.mainFrame || frame.url !== rendererUrl) {
      throw new Error('Недопустимый отправитель IPC');
    }
    return app.getVersion();
  });

  await window.loadURL(rendererUrl);
}).catch((error: unknown) => {
  console.error('Не удалось запустить Amadeus:', error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
