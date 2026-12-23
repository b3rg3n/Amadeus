import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage, screen, shell, type IpcMainInvokeEvent } from 'electron';
import {
  GET_VERSION_CHANNEL,
  CHAT_EVENT_CHANNEL,
  START_CHAT_CHANNEL,
  PASTE_ATTACHMENTS_CHANNEL,
  STOP_CHAT_CHANNEL,
  DECIDE_EDIT_CHANNEL,
  LIST_PLUSVIBE_MODELS_CHANNEL,
  LIST_PLUSVIBE_PRICING_CHANNEL,
  LOAD_COMPATIBLE_PROFILE_CHANNEL,
  SAVE_COMPATIBLE_PROFILE_CHANNEL,
  LIST_COMPATIBLE_MODELS_CHANNEL,
  SET_PLUSVIBE_BILLING_ACTIVE_CHANNEL,
  REFRESH_PLUSVIBE_BILLING_CHANNEL,
  PLUSVIBE_BILLING_CHANNEL,
  LIST_PLUSVIBE_GENERATIONS_CHANNEL,
  LOAD_PLUSVIBE_CONNECTION_CHANNEL,
  LOAD_SETTINGS_CHANNEL,
  OPEN_MESSAGE_LINK_CHANNEL,
  LOAD_WORKSPACE_CHANNEL,
  OPEN_PROJECT_CHANNEL,
  SELECT_WORKSPACE_CHANNEL,
  CREATE_SESSION_CHANNEL,
  RENAME_SESSION_CHANNEL,
  DELETE_SESSION_CHANNEL,
  HISTORY_ERROR_CHANNEL,
  REMOVE_PLUSVIBE_KEY_CHANNEL,
  SAVE_PLUSVIBE_KEY_CHANNEL,
  SAVE_SETTINGS_CHANNEL,
  SUPPORTS_SYSTEM_BACKGROUND_CHANNEL,
} from '../shared/amadeus';
import { runIdentitySchema } from '../shared/chat';
import { usesProjectTools } from '../shared/chat-mode';
import { editDecisionSchema } from '../shared/edit-preview';
import { parseMessageLink } from '../shared/message-link';
import { DEFAULT_SETTINGS, getWindowMaterial } from '../shared/settings';
import { renameSessionSchema, selectionSchema, sessionIdSchema, startSessionChatSchema } from '../shared/workspace';
import { ChatRunner } from './chat-runner';
import { readClipboardAttachments } from './clipboard-attachments';
import { ProjectTools } from './project-tools';
import { ProjectConsent } from './project-consent';
import { SettingsStore } from './settings-store';
import { PlusVibeKeyStore, type KeyEncryption } from './plusvibe-key-store';
import { listOpenAIModels, listPlusVibeModels } from './plusvibe-models';
import { listLMStudioModels } from './lm-studio-models';
import { supportsSystemBackground } from './window-background';
import { WorkspaceStore } from './workspace-store';
import { PlusVibeBillingService } from './plusvibe-billing';
import { listPlusVibeGenerations } from './plusvibe-generations';
import { listPlusVibePricing } from './plusvibe-pricing';
import { generationsQuerySchema } from '../shared/plusvibe-generations';
import type { PlusVibeBilling } from '../shared/plusvibe-billing';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import type { PlusVibeModelsResult } from '../shared/plusvibe';
import { compatibleProfileIdSchema } from '../shared/compatible-provider';
import { CompatibleProfileStore } from './compatible-profile-store';

const SOLID_BACKGROUND = '#101114';

if (!app.requestSingleInstanceLock()) app.exit(0);

app.whenReady().then(async () => {
  const devServerUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL;
  const rendererUrl = new URL(
    devServerUrl || pathToFileURL(join(__dirname, '../renderer/index.html')),
  ).href;
  const settings = new SettingsStore(app.getPath('userData'));
  const encryption: KeyEncryption = {
    // Persistent storage is supported on the app's target platform (Windows).
    isAsyncEncryptionAvailable: async () => process.platform === 'win32' && safeStorage.isAsyncEncryptionAvailable(),
    encryptStringAsync: (value) => safeStorage.encryptStringAsync(value),
    decryptStringAsync: (value) => safeStorage.decryptStringAsync(value),
  };
  const plusVibe = new PlusVibeKeyStore(app.getPath('userData'), encryption);
  const compatible = new CompatibleProfileStore(app.getPath('userData'), encryption);
  const modelCatalogs = new Map<string, Promise<PlusVibeModelsResult>>();
  const systemBackgroundAvailable = supportsSystemBackground(process.platform, process.getSystemVersion());
  const initialSettings = await settings.load().catch((error: unknown) => {
    console.error('Не удалось прочитать настройки окна:', error);
    return DEFAULT_SETTINGS;
  });
  let activeMaterial = getWindowMaterial(initialSettings, systemBackgroundAvailable);

  nativeTheme.themeSource = 'dark';
  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    title: 'Amadeus',
    width: Math.min(1024, screenWidth),
    height: Math.min(700, screenHeight),
    backgroundColor: activeMaterial === 'none' ? SOLID_BACKGROUND : '#00000000',
    // Electron extends the system material into the client area of a window without a standard title bar.
    ...(systemBackgroundAvailable && {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#F3F4F6', height: 36 },
      backgroundMaterial: activeMaterial,
    }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const { webContents } = window;
  app.on('second-instance', () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  webContents.on('will-frame-navigate', (event) => event.preventDefault());
  webContents.on('will-redirect', (event) => event.preventDefault());
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  function assertTrustedSender(event: IpcMainInvokeEvent): void {
    const frame = event.senderFrame;
    if (event.sender !== webContents || !frame || frame !== webContents.mainFrame || frame.url !== rendererUrl) {
      throw new Error('Недопустимый отправитель IPC');
    }
  }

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
    const material = getWindowMaterial(saved, systemBackgroundAvailable);
    if (material !== activeMaterial && !window.isDestroyed()) {
      window.setBackgroundColor(material === 'none' ? SOLID_BACKGROUND : '#00000000');
      window.setBackgroundMaterial(material);
      activeMaterial = material;
    }
    return saved;
  });
  ipcMain.handle(LOAD_PLUSVIBE_CONNECTION_CHANNEL, (event) => {
    assertTrustedSender(event);
    return plusVibe.loadConnection();
  });
  ipcMain.handle(SAVE_PLUSVIBE_KEY_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const connection = await plusVibe.saveKey(input);
    modelCatalogs.delete(PLUSVIBE_PROFILE.id);
    resetBilling();
    publishBilling(undefined);
    if (billingActive) void billing.refresh();
    return connection;
  });
  ipcMain.handle(REMOVE_PLUSVIBE_KEY_CHANNEL, async (event) => {
    assertTrustedSender(event);
    const connection = await plusVibe.removeKey();
    modelCatalogs.delete(PLUSVIBE_PROFILE.id);
    resetBilling();
    publishBilling({ status: 'no-key', readings: {} });
    return connection;
  });
  ipcMain.handle(LIST_PLUSVIBE_MODELS_CHANNEL, (event) => {
    assertTrustedSender(event);
    const catalog = plusVibe.loadKey().then((key) => listPlusVibeModels(key, globalThis.fetch, true));
    modelCatalogs.set(PLUSVIBE_PROFILE.id, catalog);
    return catalog;
  });
  ipcMain.handle(LOAD_COMPATIBLE_PROFILE_CHANNEL, (event) => {
    assertTrustedSender(event);
    return compatible.load();
  });
  ipcMain.handle(SAVE_COMPATIBLE_PROFILE_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const profile = await compatible.save(input);
    for (const id of modelCatalogs.keys()) if (id !== PLUSVIBE_PROFILE.id) modelCatalogs.delete(id);
    return profile;
  });
  ipcMain.handle(LIST_COMPATIBLE_MODELS_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const id = compatibleProfileIdSchema.parse(input);
    const catalog = compatible.credentials(id).then(({ baseURL, key, apiType }) => apiType === 'lm-studio'
      ? listLMStudioModels(baseURL, key) : listOpenAIModels(baseURL, key));
    modelCatalogs.set(id, catalog);
    return catalog;
  });

  const canSendEvent = () => !webContents.isDestroyed() && webContents.getURL() === rendererUrl;
  function publishBilling(snapshot: PlusVibeBilling | undefined) {
    if (billingActive && canSendEvent()) webContents.send(PLUSVIBE_BILLING_CHANNEL, snapshot);
  }
  let billingActive = true;
  const billing = new PlusVibeBillingService(() => plusVibe.loadKey(), publishBilling);
  let billingRequests = new AbortController();
  function resetBilling() {
    billing.reset();
    billingRequests.abort();
    billingRequests = new AbortController();
  }
  ipcMain.handle(SET_PLUSVIBE_BILLING_ACTIVE_CHANNEL, (event, active: unknown) => {
    assertTrustedSender(event);
    if (typeof active !== 'boolean') throw new Error('Некорректное состояние биллинга');
    billingActive = active;
    if (!active) resetBilling();
  });
  ipcMain.handle(LIST_PLUSVIBE_PRICING_CHANNEL, async (event) => {
    assertTrustedSender(event);
    if (!billingActive) return;
    const { signal } = billingRequests;
    return listPlusVibePricing(await plusVibe.loadKey(), signal);
  });
  ipcMain.handle(LIST_PLUSVIBE_GENERATIONS_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const query = generationsQuerySchema.parse(input);
    if (!billingActive) return { ok: false, reason: 'unavailable' };
    const { signal } = billingRequests;
    const key = await plusVibe.loadKey();
    if (signal.aborted) return { ok: false, reason: 'unavailable' };
    return listPlusVibeGenerations(key, query, signal);
  });
  ipcMain.handle(REFRESH_PLUSVIBE_BILLING_CHANNEL, (event) => {
    assertTrustedSender(event);
    if (billingActive) return billing.refresh();
  });
  function notifyHistoryError() {
    if (canSendEvent()) webContents.send(HISTORY_ERROR_CHANNEL);
  }
  const workspace = new WorkspaceStore(app.getPath('userData'), notifyHistoryError);
  const projectConsent = new ProjectConsent(async (project, providerName, baseURL) => {
    const result = await dialog.showMessageBox(window, {
      type: 'question', title: 'Доступ к проекту',
      message: `Разрешить передачу содержимого проекта провайдеру ${providerName}?`,
      detail: `Папка: ${project.path}\nAPI: ${baseURL}\n\nМодель сможет запрашивать имена файлов и текст из проекта. Согласие действует до закрытия приложения.`,
      buttons: ['Не разрешать', 'Разрешить'], defaultId: 0, cancelId: 0, noLink: true,
    });
    return result.response === 1;
  });

  ipcMain.handle(LOAD_WORKSPACE_CHANNEL, (event) => {
    assertTrustedSender(event);
    return workspace.load();
  });
  ipcMain.handle(OPEN_PROJECT_CHANNEL, async (event) => {
    assertTrustedSender(event);
    const result = await dialog.showOpenDialog(window, { title: 'Открыть папку проекта', properties: ['openDirectory'] });
    if (!result.canceled && result.filePaths[0]) return workspace.openProject(result.filePaths[0]);
  });
  ipcMain.handle(SELECT_WORKSPACE_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return workspace.select(selectionSchema.parse(input));
  });
  ipcMain.handle(CREATE_SESSION_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return workspace.createSession(sessionIdSchema.parse(input));
  });
  ipcMain.handle(RENAME_SESSION_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const { sessionId, title } = renameSessionSchema.parse(input);
    return workspace.renameSession(sessionId, title);
  });
  ipcMain.handle(DELETE_SESSION_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return workspace.deleteSession(sessionIdSchema.parse(input));
  });

  let plusVibeRun = false;
  const chat = new ChatRunner(() => plusVibe.loadKey(), (event) => {
    const saved = workspace.recordEvent(event);
    if (event.type === 'text' || event.type === 'usage' || event.type === 'activity' || event.type === 'editPreview' || event.type === 'editOutcome') {
      void saved.catch(notifyHistoryError);
      if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
    } else {
      if (plusVibeRun && billingActive) billing.afterChat();
      void saved.catch(notifyHistoryError).then(() => {
        if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
      });
    }
  }, undefined, undefined, undefined, async (command, signal) => {
    const result = await dialog.showMessageBox(window, {
      type: 'question', title: 'Разрешение на запуск команды',
      message: `Модель запрашивает запуск ${command}.exe`,
      detail: command === 'winver' ? 'Откроется системное окно сведений о версии Windows. Закройте его после просмотра.'
        : 'Текстовый результат команды будет передан модели.',
      buttons: ['Отклонить', 'Запустить'], defaultId: 0, cancelId: 0, noLink: true, signal,
    });
    return !signal.aborted && result.response === 1;
  });
  let preparing = false;
  let rendererGeneration = 0;
  let quitting = false;
  function interruptChat() {
    rendererGeneration++;
    chat.dispose();
    return workspace.interrupt();
  }
  webContents.on('render-process-gone', () => { void interruptChat().catch(notifyHistoryError); });
  webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument && (chat.running || preparing)) {
      void interruptChat().catch(notifyHistoryError);
    }
  });
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    resetBilling();
    void interruptChat().catch(notifyHistoryError).finally(() => app.quit());
  });
  ipcMain.handle(PASTE_ATTACHMENTS_CHANNEL, (event) => {
    assertTrustedSender(event);
    if (!window.isFocused()) throw new Error('Окно не активно');
    return readClipboardAttachments();
  });
  ipcMain.handle(START_CHAT_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const request = startSessionChatSchema.safeParse(input);
    if (!request.success) throw new Error('Некорректный запрос чата');
    if (quitting || preparing || chat.running) throw new Error('Другой ответ уже генерируется');

    const generation = rendererGeneration;
    preparing = true;
    try {
      const providerId = request.data.providerId ?? PLUSVIBE_PROFILE.id;
      const mode = request.data.mode ?? 'chat';
      if (mode === 'commands' && process.platform !== 'win32') throw new Error('Команды доступны в Windows.');
      if (usesProjectTools(mode) || mode === 'web' || mode === 'commands') {
        const pending = modelCatalogs.get(providerId);
        const catalog = await pending;
        const capability = catalog?.ok ? catalog.toolCalling : undefined;
        if (pending !== modelCatalogs.get(providerId) || capability?.unsupported.includes(request.data.modelId)
          || (usesProjectTools(mode) && !capability?.supported.includes(request.data.modelId))) {
          throw new Error('Поддержка инструментов для этой модели не подтверждена');
        }
      }
      const isPlusVibe = providerId === PLUSVIBE_PROFILE.id;
      const connection = isPlusVibe ? undefined : await compatible.credentials(providerId);
      if (connection?.apiType === 'lm-studio') {
        const catalog = await listLMStudioModels(connection.baseURL, connection.key);
        if (!catalog.ok || !catalog.modelIds.includes(request.data.modelId)) {
          throw new Error('Модель не загружена в LM Studio. Обновите список моделей.');
        }
      }
      let projectTools: ProjectTools | undefined;
      if (usesProjectTools(mode)) {
        const project = await workspace.projectForSession(request.data.sessionId);
        const provider = isPlusVibe ? PLUSVIBE_PROFILE : await compatible.load();
        if (!provider || provider.id !== providerId || !project.path || !await projectConsent.authorize(project, provider)) {
          return false;
        }
        projectTools = new ProjectTools(project.path);
      }
      if (quitting || generation !== rendererGeneration || !canSendEvent()) return false;
      const storedRequest = await workspace.beginChat(request.data);
      if (!quitting && generation === rendererGeneration && canSendEvent()) {
        plusVibeRun = isPlusVibe;
        chat.start(storedRequest, connection, mode, projectTools, request.data.webSearch);
      } else await workspace.interrupt();
      return true;
    } finally {
      preparing = false;
    }
  });
  ipcMain.handle(STOP_CHAT_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const ids = runIdentitySchema.safeParse(input);
    if (!ids.success) throw new Error('Некорректный идентификатор запуска');
    chat.stop(ids.data);
  });
  ipcMain.handle(DECIDE_EDIT_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    chat.decideEdit(editDecisionSchema.parse(input));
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
