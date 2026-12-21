import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, nativeTheme, safeStorage, shell, type IpcMainInvokeEvent } from 'electron';
import {
  GET_VERSION_CHANNEL,
  CHAT_EVENT_CHANNEL,
  START_CHAT_CHANNEL,
  STOP_CHAT_CHANNEL,
  LIST_PLUSVIBE_MODELS_CHANNEL,
  LOAD_PLUSVIBE_CONNECTION_CHANNEL,
  LOAD_SETTINGS_CHANNEL,
  OPEN_MESSAGE_LINK_CHANNEL,
  REMOVE_PLUSVIBE_KEY_CHANNEL,
  SAVE_PLUSVIBE_KEY_CHANNEL,
  SAVE_SETTINGS_CHANNEL,
  SUPPORTS_SYSTEM_BACKGROUND_CHANNEL,
} from '../shared/amadeus';
import { chatRequestSchema, runIdentitySchema } from '../shared/chat';
import { parseMessageLink } from '../shared/message-link';
import { DEFAULT_SETTINGS, type Settings } from '../shared/settings';
import { ChatRunner } from './chat-runner';
import { SettingsStore } from './settings-store';
import { PlusVibeKeyStore } from './plusvibe-key-store';
import { listPlusVibeModels } from './plusvibe-models';
import { supportsSystemBackground } from './window-background';

const SOLID_BACKGROUND = '#101114';

app.whenReady().then(async () => {
  const devServerUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL;
  const rendererUrl = new URL(
    devServerUrl || pathToFileURL(join(__dirname, '../renderer/index.html')),
  ).href;
  const settings = new SettingsStore(app.getPath('userData'));
  const plusVibe = new PlusVibeKeyStore(app.getPath('userData'), {
    // Persistent storage is supported on the app's target platform (Windows).
    isAsyncEncryptionAvailable: async () => process.platform === 'win32' && safeStorage.isAsyncEncryptionAvailable(),
    encryptStringAsync: (value) => safeStorage.encryptStringAsync(value),
    decryptStringAsync: (value) => safeStorage.decryptStringAsync(value),
  });
  const systemBackgroundAvailable = supportsSystemBackground(process.platform, process.getSystemVersion());
  const initialSettings = await settings.load().catch((error: unknown) => {
    console.error('Не удалось прочитать настройки окна:', error);
    return DEFAULT_SETTINGS;
  });
  const startsWithSystemBackground = systemBackgroundAvailable && initialSettings.windowBackground === 'system';

  nativeTheme.themeSource = 'dark';
  const window = new BrowserWindow({
    title: 'Amadeus',
    width: 1024,
    height: 700,
    backgroundColor: startsWithSystemBackground ? '#00000000' : SOLID_BACKGROUND,
    // Electron extends the system material into the client area of a window without a standard title bar.
    ...(systemBackgroundAvailable && {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#F3F4F6', height: 36 },
      backgroundMaterial: startsWithSystemBackground ? 'mica' : 'none',
    }),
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

  let activeBackground: Settings['windowBackground'] = startsWithSystemBackground ? 'system' : 'solid';
  ipcMain.handle(GET_VERSION_CHANNEL, (event): string => {
    assertTrustedSender(event);
    return app.getVersion();
  });
  ipcMain.handle(LOAD_SETTINGS_CHANNEL, (event) => {
    assertTrustedSender(event);
    return settings.load();
  });
  ipcMain.handle(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL, (event) => {
    assertTrustedSender(event);
    return systemBackgroundAvailable;
  });
  ipcMain.handle(SAVE_SETTINGS_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const saved = await settings.save(input);
    if (systemBackgroundAvailable && saved.windowBackground !== activeBackground && !window.isDestroyed()) {
      const useSystemBackground = saved.windowBackground === 'system';
      window.setBackgroundMaterial(useSystemBackground ? 'mica' : 'none');
      window.setBackgroundColor(useSystemBackground ? '#00000000' : SOLID_BACKGROUND);
      activeBackground = saved.windowBackground;
    }
    return saved;
  });
  ipcMain.handle(LOAD_PLUSVIBE_CONNECTION_CHANNEL, (event) => {
    assertTrustedSender(event);
    return plusVibe.loadConnection();
  });
  ipcMain.handle(SAVE_PLUSVIBE_KEY_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return plusVibe.saveKey(input);
  });
  ipcMain.handle(REMOVE_PLUSVIBE_KEY_CHANNEL, (event) => {
    assertTrustedSender(event);
    return plusVibe.removeKey();
  });
  ipcMain.handle(LIST_PLUSVIBE_MODELS_CHANNEL, async (event) => {
    assertTrustedSender(event);
    return listPlusVibeModels(await plusVibe.loadKey());
  });

  const chat = new ChatRunner(() => plusVibe.loadKey(), (event) => {
    if (!webContents.isDestroyed() && webContents.getURL() === rendererUrl) webContents.send(CHAT_EVENT_CHANNEL, event);
  });
  webContents.on('render-process-gone', () => chat.dispose());
  webContents.on('destroyed', () => chat.dispose());
  webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) chat.dispose();
  });
  ipcMain.handle(START_CHAT_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const request = chatRequestSchema.safeParse(input);
    if (!request.success) throw new Error('Некорректный запрос чата');
    chat.start(request.data);
  });
  ipcMain.handle(STOP_CHAT_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const ids = runIdentitySchema.safeParse(input);
    if (!ids.success) throw new Error('Некорректный идентификатор запуска');
    chat.stop(ids.data);
  });
  ipcMain.handle(OPEN_MESSAGE_LINK_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const url = parseMessageLink(input);
    if (!url) throw new Error('Недопустимая ссылка');
    await shell.openExternal(url.href);
  });

  await window.loadURL(rendererUrl);
}).catch((error: unknown) => {
  console.error('Не удалось запустить Amadeus:', error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
