import { join } from 'node:path';
import { commitProject, pushCommit } from './editor/commit';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, safeStorage, screen, shell, type IpcMainInvokeEvent } from 'electron';
import {
  GET_VERSION_CHANNEL,
  CHAT_EVENT_CHANNEL,
  START_CHAT_CHANNEL,
  PASTE_ATTACHMENTS_CHANNEL,
  DICTATION_AVAILABLE_CHANNEL,
  TRANSCRIBE_DICTATION_CHANNEL,
  CANCEL_DICTATION_CHANNEL,
  DICTATION_HARDWARE_CHANNEL,
  WHISPER_STATUS_CHANNEL,
  GET_WHISPER_STATUS_CHANNEL,
  UNLOAD_WHISPER_CHANNEL,
  DICTATION_SHUTDOWN_CHANNEL,
  LIST_WHISPER_MODELS_CHANNEL,
  DOWNLOAD_WHISPER_MODEL_CHANNEL,
  CANCEL_WHISPER_DOWNLOAD_CHANNEL,
  DELETE_WHISPER_MODEL_CHANNEL,
  WHISPER_PROGRESS_CHANNEL,
  COPY_TEXT_CHANNEL,
  STOP_CHAT_CHANNEL,
  DECIDE_EDIT_CHANNEL,
  LIST_PLUSVIBE_MODELS_CHANNEL,
  LIST_PLUSVIBE_PRICING_CHANNEL,
  POLZA_PROFILE_CHANNEL,
  LOAD_COMPATIBLE_PROFILE_CHANNEL,
  SAVE_COMPATIBLE_PROFILE_CHANNEL,
  LIST_COMPATIBLE_MODELS_CHANNEL,
  SET_PLUSVIBE_BILLING_ACTIVE_CHANNEL,
  REFRESH_PLUSVIBE_BILLING_CHANNEL,
  PLUSVIBE_BILLING_CHANNEL,
  LIST_PLUSVIBE_GENERATIONS_CHANNEL,
  LOAD_PLUSVIBE_CONNECTION_CHANNEL,
  DISCORD_STATUS_CHANNEL,
  LOAD_SETTINGS_CHANNEL,
  OPEN_MESSAGE_LINK_CHANNEL,
  LOAD_WORKSPACE_CHANNEL,
  OPEN_PROJECT_CHANNEL,
  SELECT_WORKSPACE_CHANNEL,
  CREATE_SESSION_CHANNEL,
  RENAME_SESSION_CHANNEL,
  UPDATE_PREFERENCES_CHANNEL,
  DELETE_SESSION_CHANNEL,
  SESSION_TITLE_CHANNEL,
  HISTORY_ERROR_CHANNEL,
  NATIVE_DIALOG_CHANNEL,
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
import { updatePreferencesSchema, renameSessionSchema, selectionSchema, sessionIdSchema, startSessionChatSchema } from '../shared/workspace';
import { ChatRunner } from './chat-runner';
import { readClipboardAttachments } from './clipboard-attachments';
import { Dictation } from './dictation';
import { WhisperModels } from './whisper-models';
import { dictationSettingsSchema, modelIdSchema } from '../shared/dictation';
import { editorService } from './editor/documents';
import { EditorSync } from './editor/sync';
import { projectTerminal } from './editor/terminal';
import { writeFile } from 'node:fs/promises';
import { ProjectTools } from './project-tools';
import { DiscordRpc } from './discord-rpc';
import { SettingsStore } from './settings-store';
import { PlusVibeKeyStore, type KeyEncryption } from './plusvibe-key-store';
import { listOpenAIModels, listPlusVibeModels } from './plusvibe-models';
import { listLMStudioModels } from './lm-studio-models';
import { supportsSystemBackground } from './window-background';
import { WorkspaceStore } from './workspace-store';
import { generateTitle } from './session-title';
import { PlusVibeBillingService } from './plusvibe-billing';
import { listPlusVibeGenerations } from './plusvibe-generations';
import { listPlusVibePricing } from './plusvibe-pricing';
import { generationsQuerySchema } from '../shared/plusvibe-generations';
import type { PlusVibeBilling } from '../shared/plusvibe-billing';
import { allowsProjectTools, PLUSVIBE_PROFILE } from '../shared/plusvibe';
import type { PlusVibeModelsResult } from '../shared/plusvibe';
import { loadPolzaBilling, listPolzaGenerations } from './polza-billing';
import { PolzaStore } from './polza-store';
import { POLZA_PROFILE, compatibleProfileIdSchema } from '../shared/compatible-provider';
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
  const polza = new PolzaStore(app.getPath('userData'), encryption);
  const credentials = (id: string) => id === POLZA_PROFILE.id ? polza.credentials() : compatible.credentials(id);
  const modelCatalogs = new Map<string, Promise<PlusVibeModelsResult>>();
  const systemBackgroundAvailable = supportsSystemBackground(process.platform, process.getSystemVersion());
  const initialSettings = await settings.load().catch((error: unknown) => {
    console.error('Не удалось прочитать настройки окна:', error);
    return DEFAULT_SETTINGS;
  });
  const discord = new DiscordRpc();
  discord.setEnabled(initialSettings.discordRpcEnabled);
  let activeMaterial = getWindowMaterial(initialSettings, systemBackgroundAvailable);
  let savedDictation = initialSettings.dictation;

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
  const whisperDirectory = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'whisper');
  const whisperModels = new WhisperModels(whisperDirectory, join(app.getPath('userData'), 'models', 'whisper'), (progress) => {
    if (canSendEvent()) webContents.send(WHISPER_PROGRESS_CHANNEL, progress);
  });
  const dictation = new Dictation(whisperDirectory, whisperModels, (status) => {
    if (canSendEvent()) webContents.send(WHISPER_STATUS_CHANNEL, status);
  });
  webContents.session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    permission === 'media' && contents === webContents && contents.getURL() === rendererUrl && details.isMainFrame && details.mediaType === 'audio');
  webContents.session.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(permission === 'media' && contents === webContents && contents.getURL() === rendererUrl
      && details.isMainFrame && 'mediaTypes' in details && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'audio');
  });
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
  ipcMain.handle(DISCORD_STATUS_CHANNEL, (event) => {
    assertTrustedSender(event);
    return discord.status;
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
    if (!quitting) discord.setEnabled(saved.discordRpcEnabled);
    const previousDictation = savedDictation;
    savedDictation = saved.dictation;
    await dictation.configure(previousDictation, savedDictation);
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
    if (!billingActive) return connection;
    resetBilling();
    publishBilling(undefined);
    if (billingActive) void billing.refresh();
    return connection;
  });
  ipcMain.handle(REMOVE_PLUSVIBE_KEY_CHANNEL, async (event) => {
    assertTrustedSender(event);
    const connection = await plusVibe.removeKey();
    modelCatalogs.delete(PLUSVIBE_PROFILE.id);
    if (!billingActive) return connection;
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
  ipcMain.handle(POLZA_PROFILE_CHANNEL, async (event, key: unknown) => {
    assertTrustedSender(event);
    if (key !== undefined) {
      if (key === null) await polza.remove();
      else await polza.save(key);
      modelCatalogs.delete(POLZA_PROFILE.id);
      if (polzaActive) {
        resetBilling();
        publishBilling(undefined);
        void polzaBilling.refresh();
      }
    }
    return polza.profile();
  });
  ipcMain.handle(LOAD_COMPATIBLE_PROFILE_CHANNEL, (event) => {
    assertTrustedSender(event);
    return compatible.load();
  });
  ipcMain.handle(SAVE_COMPATIBLE_PROFILE_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const profile = await compatible.save(input);
    for (const id of modelCatalogs.keys()) if (id !== PLUSVIBE_PROFILE.id && id !== POLZA_PROFILE.id) modelCatalogs.delete(id);
    return profile;
  });
  ipcMain.handle(LIST_COMPATIBLE_MODELS_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const id = compatibleProfileIdSchema.parse(input);
    const catalog = credentials(id).then(({ baseURL, key, apiType }) => apiType === 'lm-studio'
      ? listLMStudioModels(baseURL, key) : listOpenAIModels(baseURL, key));
    modelCatalogs.set(id, catalog);
    return catalog;
  });

  const canSendEvent = () => !webContents.isDestroyed() && webContents.getURL() === rendererUrl;
  function publishBilling(snapshot: PlusVibeBilling | undefined) {
    if ((billingActive || polzaActive) && canSendEvent()) webContents.send(PLUSVIBE_BILLING_CHANNEL, snapshot);
  }
  let billingActive = true;
  let polzaActive = false;
  const polzaBilling = new PlusVibeBillingService(() => polza.loadKey(), publishBilling, fetch, loadPolzaBilling);
  const billing = new PlusVibeBillingService(() => plusVibe.loadKey(), publishBilling);
  let billingRequests = new AbortController();
  function resetBilling() {
    billing.reset();
    polzaBilling.reset();
    billingRequests.abort();
    billingRequests = new AbortController();
  }
  ipcMain.handle(SET_PLUSVIBE_BILLING_ACTIVE_CHANNEL, (event, active: unknown) => {
    assertTrustedSender(event);
    if (active !== 'plusvibe' && active !== 'polza' && active !== 'compatible') throw new Error('Некорректное состояние биллинга');
    if (billingActive !== (active === 'plusvibe') || polzaActive !== (active === 'polza')) resetBilling();
    billingActive = active === 'plusvibe';
    polzaActive = active === 'polza';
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
    if (polzaActive) {
      const { signal } = billingRequests;
      return listPolzaGenerations(await polza.loadKey(), query, signal);
    }
    if (!billingActive) return { ok: false, reason: 'unavailable' };
    const { signal } = billingRequests;
    const key = await plusVibe.loadKey();
    if (signal.aborted) return { ok: false, reason: 'unavailable' };
    return listPlusVibeGenerations(key, query, signal);
  });
  ipcMain.handle(REFRESH_PLUSVIBE_BILLING_CHANNEL, (event) => {
    assertTrustedSender(event);
    if (polzaActive) return polzaBilling.refresh();
    if (billingActive) return billing.refresh();
  });
  function notifyHistoryError() {
    if (canSendEvent()) webContents.send(HISTORY_ERROR_CHANNEL);
  }
  function publishTitle(id: string, title: string) {
    if (canSendEvent()) webContents.send(SESSION_TITLE_CHANNEL, id, title);
  }
  const workspace = new WorkspaceStore(app.getPath('userData'), notifyHistoryError, publishTitle);
  let nativeDialogs = 0;
  async function withNativeDialog<T>(show: () => Promise<T>) {
    if (++nativeDialogs === 1 && canSendEvent()) webContents.send(NATIVE_DIALOG_CHANNEL, true);
    try {
      return await show();
    } finally {
      if (--nativeDialogs === 0 && canSendEvent()) webContents.send(NATIVE_DIALOG_CHANNEL, false);
    }
  }
  const terminal = projectTerminal(() => workspace.selectedProject, output => {
    if (canSendEvent()) webContents.send('editor:terminal-output', output);
  });
  ipcMain.handle('editor:terminal', (event, input) => {
    assertTrustedSender(event);
    terminal.handle(input);
  });
  webContents.once('destroyed', terminal.close);
  webContents.on('render-process-gone', terminal.close);
  webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) terminal.close();
  });
  const editor = editorService(() => workspace.selectedProject);
  const sync = new EditorSync(() => workspace.selectedProject, (id, paths, agent) => {
    if (canSendEvent()) webContents.send('editor:changed', id, paths, agent);
  });
  webContents.once('destroyed', () => sync.clear());
  webContents.on('render-process-gone', () => sync.clear());
  ipcMain.handle('editor:track', (event, input) => {
    assertTrustedSender(event);
    sync.track(input);
  });
  ipcMain.handle('editor:commit', async (event, id, title, push) => {
    assertTrustedSender(event);
    const active = () => workspace.selectedProject;
    const cwd = await sync.enqueue(() => commitProject(active, id, title));
    if (push === true) await pushCommit(active, id, cwd);
  });
  ipcMain.handle('editor:save', (event, input) => {
    assertTrustedSender(event);
    return sync.enqueue(() => editor.saveDocument(input));
  });
  ipcMain.handle('editor:copy', async (event, text) => {
    assertTrustedSender(event);
    if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error('Лимит копии — 2 МиБ');
    const result = await withNativeDialog(() => dialog.showSaveDialog(window, {
      title: 'Сохранить копию под новым именем', defaultPath: 'Копия.txt',
    }));
    const path = result.filePath;
    if (result.canceled || !path) return;
    assertTrustedSender(event);
    await sync.enqueue(() => writeFile(path, text, { flag: 'wx' })).catch(() => {
      throw new Error('Не удалось создать копию. Выберите новое имя и доступную папку.');
    });
  });
  ipcMain.handle('editor:prompt', async (event, path, normalize) => {
    assertTrustedSender(event);
    if (typeof path !== 'string' || path.length > 4096) throw new Error('Некорректный путь');
    const buttons = normalize ? ['Сохранить с LF', 'Отмена'] : ['Сохранить', 'Не сохранять', 'Отмена'];
    const result = await dialog.showMessageBox(window, {
      type: 'warning', buttons, cancelId: buttons.length - 1, defaultId: 0, noLink: true,
      message: normalize ? 'Заменить смешанные переносы строк на LF?' : 'Сохранить изменения перед закрытием?', detail: path,
    });
    return result.response;
  });
  ipcMain.handle('editor:listDirectory', (event, input) => {
    assertTrustedSender(event);
    return editor.listDirectory(input);
  });
  ipcMain.handle('editor:openDocument', (event, input) => {
    assertTrustedSender(event);
    return editor.openDocument(input);
  });

  async function syncProject<T>(operation: Promise<T>) {
    const result = await operation;
    terminal.checkProject();
    discord.setProject(workspace.selectedProjectPath);
    return result;
  }
  ipcMain.handle(LOAD_WORKSPACE_CHANNEL, (event) => {
    assertTrustedSender(event);
    return syncProject(workspace.load());
  });
  ipcMain.handle(OPEN_PROJECT_CHANNEL, async (event) => {
    assertTrustedSender(event);
    const result = await withNativeDialog(() => dialog.showOpenDialog(window, { title: 'Открыть папку проекта', properties: ['openDirectory'] }));
    if (!result.canceled && result.filePaths[0]) return syncProject(workspace.openProject(result.filePaths[0]));
  });
  ipcMain.handle(SELECT_WORKSPACE_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return syncProject(workspace.select(selectionSchema.parse(input)));
  });
  ipcMain.handle(CREATE_SESSION_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return workspace.createSession(sessionIdSchema.parse(input));
  });
  ipcMain.handle(UPDATE_PREFERENCES_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return workspace.updatePreferences(updatePreferencesSchema.parse(input));
  });
  ipcMain.handle(RENAME_SESSION_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const { sessionId, title } = renameSessionSchema.parse(input);
    return workspace.renameSession(sessionId, title);
  });
  ipcMain.handle(DELETE_SESSION_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return syncProject(workspace.deleteSession(sessionIdSchema.parse(input)));
  });

  let polzaRun = false;
  let plusVibeRun = false;
  const chat = new ChatRunner(() => plusVibe.loadKey(), (event) => {
    const saved = workspace.recordEvent(event);
    if (event.type === 'text' || event.type === 'usage' || event.type === 'activity' || event.type === 'editPreview' || event.type === 'editOutcome') {
      void saved.catch(notifyHistoryError);
      if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
    } else {
      discord.track(event.runId, event.type);
      if (polzaRun && polzaActive) polzaBilling.afterChat();
      if (plusVibeRun && billingActive) billing.afterChat();
      void saved.catch(notifyHistoryError).then(() => {
        if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
      });
    }
  }, undefined, undefined, undefined, async (command, signal, cwd) => {
    const result = await withNativeDialog(() => dialog.showMessageBox(window, {
      type: 'question', title: 'Разрешение на запуск команды',
      message: cwd ? 'Модель запрашивает запуск команды PowerShell' : `Модель запрашивает запуск ${command}.exe`,
      detail: cwd ? `Папка проекта: ${cwd}\n\nКоманда:\n${command}\n\nТекстовый результат команды будет передан модели.`
        : command === 'winver' ? 'Откроется системное окно сведений о версии Windows. Закройте его после просмотра.'
        : 'Текстовый результат команды будет передан модели.',
      buttons: ['Отклонить', 'Запустить'], defaultId: 0, cancelId: 0, noLink: true, signal,
    }));
    return !signal.aborted && result.response === 1;
  });
  let preparing = false;
  let rendererGeneration = 0;
  let quitting = false;
  let quitReady = false;
  function interruptChat() {
    rendererGeneration++;
    chat.dispose();
    discord.interrupt();
    return workspace.interrupt();
  }
  webContents.on('render-process-gone', () => {
    void dictation.cancel();
    void whisperModels.cancel();
    void interruptChat().catch(notifyHistoryError);
  });
  webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) {
      sync.clear();
      void dictation.cancel();
      void whisperModels.cancel();
    }
    if (event.isMainFrame && !event.isSameDocument && (chat.running || preparing)) {
      void interruptChat().catch(notifyHistoryError);
    }
  });
  app.on('before-quit', (event) => {
    if (quitReady) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    discord.setEnabled(false);
    if (canSendEvent()) webContents.send(DICTATION_SHUTDOWN_CHANNEL);
    resetBilling();
    void Promise.allSettled([dictation.dispose(), whisperModels.cancel(), interruptChat().catch(notifyHistoryError)]).then(() => {
      quitReady = true;
      app.quit();
    });
  });
  ipcMain.handle(DICTATION_AVAILABLE_CHANNEL, (event) => {
    assertTrustedSender(event);
    return dictation.available();
  });
  ipcMain.handle(TRANSCRIBE_DICTATION_CHANNEL, (event, audio: unknown, testSettings?: unknown) => {
    assertTrustedSender(event);
    const config = testSettings === undefined ? savedDictation : dictationSettingsSchema.parse(testSettings);
    if (quitting) throw new Error('Приложение закрывается.');
    return dictation.transcribe(audio, { ...config, keepLoaded: config.keepLoaded && savedDictation.enabled && savedDictation.keepLoaded });
  });
  ipcMain.handle(CANCEL_DICTATION_CHANNEL, (event) => {
    assertTrustedSender(event);
    return dictation.cancel();
  });
  ipcMain.handle(DICTATION_HARDWARE_CHANNEL, (event) => {
    assertTrustedSender(event);
    return dictation.hardware();
  });
  ipcMain.handle(GET_WHISPER_STATUS_CHANNEL, (event) => {
    assertTrustedSender(event);
    return dictation.getStatus();
  });
  ipcMain.handle(UNLOAD_WHISPER_CHANNEL, (event) => {
    assertTrustedSender(event);
    if (!quitting) return dictation.unload();
  });
  ipcMain.handle(LIST_WHISPER_MODELS_CHANNEL, (event) => {
    assertTrustedSender(event);
    return whisperModels.list();
  });
  ipcMain.handle(DOWNLOAD_WHISPER_MODEL_CHANNEL, (event, id: unknown) => {
    assertTrustedSender(event);
    if (quitting) throw new Error('Приложение закрывается.');
    return whisperModels.start(modelIdSchema.parse(id));
  });
  ipcMain.handle(CANCEL_WHISPER_DOWNLOAD_CHANNEL, (event) => {
    assertTrustedSender(event);
    return whisperModels.cancel();
  });
  ipcMain.handle(DELETE_WHISPER_MODEL_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const id = modelIdSchema.parse(input);
    if (quitting) throw new Error('Приложение закрывается.');
    return dictation.removeModel(id);
  });
  ipcMain.handle(COPY_TEXT_CHANNEL, (event, text: unknown) => {
    assertTrustedSender(event);
    if (typeof text !== 'string' || text.length > 8 * 1024 ** 2) throw new Error('Некорректный текст для копирования.');
    clipboard.writeText(text);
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
      const pending = modelCatalogs.get(providerId);
      const isPlusVibe = providerId === PLUSVIBE_PROFILE.id;
      const connection = isPlusVibe ? undefined : await credentials(providerId);
      const local = connection?.apiType === 'lm-studio';
      const catalog = local ? await listLMStudioModels(connection.baseURL, connection.key) : await pending;
      const { modelId } = request.data;
      if (local && (!catalog?.ok || !catalog.modelIds.includes(modelId))) {
          throw new Error('Модель не загружена в LM Studio. Обновите список моделей.');
      }
      const capability = catalog?.ok ? catalog.toolCalling : undefined;
      const unsupported = Boolean(capability?.unsupported.includes(modelId));
      const plainChat = mode === 'chat' && unsupported;
      if (pending !== modelCatalogs.get(providerId) || (!plainChat && unsupported)
        || (usesProjectTools(mode) && !allowsProjectTools(capability, modelId, local))) {
        throw new Error('Поддержка инструментов для этой модели не подтверждена');
      }
      let projectTools: ProjectTools | undefined;
      if (usesProjectTools(mode)) {
        const project = await workspace.projectForSession(request.data.sessionId);
        const provider = isPlusVibe ? PLUSVIBE_PROFILE : providerId === POLZA_PROFILE.id ? await polza.profile() : await compatible.load();
        if (!provider || provider.id !== providerId || !project.path) {
          return false;
        }
        projectTools = new ProjectTools(project.path, target => shell.trashItem(target), sync.agent(project.id));
      }
      if (quitting || generation !== rendererGeneration || !canSendEvent()) return false;
      const storedRequest = await workspace.beginChat(request.data);
      if (!quitting && generation === rendererGeneration && canSendEvent()) {
        polzaRun = providerId === POLZA_PROFILE.id;
        plusVibeRun = isPlusVibe;
        const { sessionId, runId, modelId } = storedRequest;
        async function nameSession(key: string | null) {
          const prompt = await workspace.titlePrompt(sessionId, runId);
          if (!prompt || quitting || generation !== rendererGeneration) return;
          // Naming is optional: retain the local preview if the provider refuses it.
          const title = await generateTitle(prompt, modelId, key, connection?.baseURL).catch(() => undefined);
          if (title && !quitting && await workspace.applyGeneratedTitle(sessionId, runId, title)) {
            publishTitle(sessionId, title);
          }
        }
        discord.track(runId, 'start');
        try {
          chat.start(storedRequest, connection, mode, projectTools, request.data.webSearch, request.data.autoApproval,
            key => { void nameSession(key).catch(notifyHistoryError); }, plainChat);
        } catch (error) {
          discord.track(runId, 'error');
          throw error;
        }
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
  if (!quitting) dictation.preloadOnStartup(savedDictation);
}).catch((error: unknown) => {
  console.error('Не удалось запустить Amadeus:', error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
