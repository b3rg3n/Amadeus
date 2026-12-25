import { summaryRequest } from '../shared/project-summary';
import { summarizeProject } from './smart-memory';
import { suggestFact, analyzeHistory } from './smart-memory';
import { historyRequest } from '../shared/account';
import { duckDuckGoSearch } from './providers/duckduckgo-search';
import { selectSearch } from './providers/search';
import { plusVibeSearch } from './providers/plusvibe-search';
import { BillingSession } from './providers/billing';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAccount } from './account';
import { withFacts } from './fact-memory';
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, safeStorage, screen, shell, type IpcMainInvokeEvent } from 'electron';
import {
  GET_SYSTEM_NAME_CHANNEL,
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
  CONNECTIONS_CHANNEL, SAVE_CONNECTION_CHANNEL, PROVIDER_MODELS_CHANNEL,
  SET_BILLING_PROVIDER_CHANNEL,
  REFRESH_BILLING_CHANNEL,
  BILLING_CHANNEL,
  LIST_BILLING_HISTORY_CHANNEL,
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
  SAVE_SETTINGS_CHANNEL,
  SUPPORTS_SYSTEM_BACKGROUND_CHANNEL,
} from '../shared/amadeus';
import { runIdentitySchema } from '../shared/chat';
import { usesProjectTools } from '../shared/chat-mode';
import { editDecisionSchema } from '../shared/edit-preview';
import { parseMessageLink } from '../shared/message-link';
import { DEFAULT_SETTINGS, getWindowMaterial } from '../shared/settings';
import { changeProjectSchema, updatePreferencesSchema, renameSessionSchema, selectionSchema, sessionIdSchema, startSessionChatSchema } from '../shared/workspace';
import { ChatRunner } from './chat-runner';
import { readClipboardAttachments } from './clipboard-attachments';
import { Dictation } from './dictation';
import { WhisperModels } from './whisper-models';
import { dictationSettingsSchema, modelIdSchema } from '../shared/dictation';
import { commitProject, pushCommit } from './commit';
import { ProjectTools } from './project-tools';
import { DiscordRpc } from './discord-rpc';
import { SettingsStore } from './settings-store';
import { PlusVibeKeyStore, type KeyEncryption } from './provider-key-store';
import { createProviders } from './providers';
import { supportsSystemBackground } from './window-background';
import { WorkspaceStore } from './workspace-store';
import { generateTitle } from './session-title';
import { generationsQuerySchema } from '../shared/generations';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { allowsProjectTools } from '../shared/model-catalog';
import { PolzaStore } from './polza-store';
import { connectionSettings } from './providers/connections';
import { CompatibleProfileStore } from './compatible-profile-store';

const SOLID_BACKGROUND = '#101114';

if (!app.requestSingleInstanceLock()) app.exit(0);

import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { Shelf } from './artifacts';
import { preview, layout, dismiss } from './artifact-preview';
import { artifactCommand, bundle, listing, type ArtifactResult } from '../shared/artifacts';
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
  const searchEngines = { duckduckgo: duckDuckGoSearch, plusvibe: plusVibeSearch(() => plusVibe.loadKey()) };
  const providers = createProviders(plusVibe, polza, compatible);
  const systemBackgroundAvailable = supportsSystemBackground(process.platform, process.getSystemVersion());
  const initialSettings = await settings.load().catch((error: unknown) => {
    console.error('Не удалось прочитать настройки окна:', error);
    return DEFAULT_SETTINGS;
  });
  const discord = new DiscordRpc();
  discord.setEnabled(initialSettings.discordRpcEnabled);
  let activeMaterial = getWindowMaterial(initialSettings, systemBackgroundAvailable);
  let sharedHistory = initialSettings.sharedHistory;
  let savedLimits = initialSettings.limits;
  let backgroundModels = 'backgroundModels' in initialSettings ? initialSettings.backgroundModels : undefined;
  let savedDictation = initialSettings.dictation;

  nativeTheme.themeSource = 'dark';
  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    icon: join(app.getAppPath(), 'build/icon.ico'),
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

  const workspace = new WorkspaceStore(app.getPath('userData'), notifyHistoryError, publishTitle);
  const account = createAccount(undefined, workspace, async (service, email, origin) => {
    const result = await withNativeDialog(() => dialog.showMessageBox(window, {
      type: 'question', buttons: ['Отмена', 'Скопировать'], defaultId: 0, cancelId: 0,
      message: `Отправить сохранённый ключ ${service} на ${origin} для ${email}?`,
      detail: 'Будет создана новая серверная запись. Локальный ключ останется на устройстве.',
    }));
    if (result.response === 1) return (service === 'polza' ? polza : plusVibe).loadKey();
  }, async (service, email, key) => {
    const store = service === 'polza' ? polza : plusVibe;
    const saved = await store.save(key, { confirm: async replace => {
      const result = await withNativeDialog(() => dialog.showMessageBox(window, {
        type: 'question', defaultId: 0, cancelId: 0, buttons: ['Отмена', replace ? 'Заменить' : 'Восстановить'],
        message: `${replace ? 'Заменить существующий локальный ключ' : 'Установить ключ'} ${service} из аккаунта ${email}?`,
        detail: 'Ключ останется на устройстве и будет доступен в приложении даже после выхода или смены аккаунта.',
      }));
      return result.response === 1 && !quitting;
    }});
    if (saved !== 'encrypted') return false;
    const id = service === 'polza' ? (await polza.profile()).id : PLUSVIBE_PROFILE.id;
    providers.invalidate(id);
    keyChanged(id);
    return true;
  });
  const shelfFor = (id: string, owner = account.artifactOwner(), context?: "dedicated" | "origin") => new Shelf(join(app.getPath('userData'), `web-${owner ?? 'guest'}-${id}.json`), context);
  const autoFile = (id: string) => join(app.getPath('userData'), `artifact-auto-${id}.txt`);
  function autoEnabled(id?: string) {
    if (!id) return false;
    try { return !existsSync(autoFile(id)) || readFileSync(autoFile(id), 'utf8') === 'on'; }
    catch { return false; }
  }
  const sendSnapshot = (owner: string) => async (value: import('../shared/artifacts').Bundle) =>
    listing.parse(await account.artifacts(owner, '', value)).id;
  ipcMain.handle('amadeus:artifact', async (event, raw): Promise<ArtifactResult> => {
    assertTrustedSender(event);
    const cmd = artifactCommand.parse(raw);
    if (cmd.op === 'close') { dismiss(cmd.token); return {}; }
    if (cmd.owner !== account.artifactOwner()) throw Error('Аккаунт изменился');
    const shelf = shelfFor(cmd.sessionId);
    if (cmd.op === 'preview') { await preview(window, cmd.value, cmd.token); return {}; }
    if (cmd.op === 'bounds') { layout(window, cmd.token, cmd.rect); return {}; }
    if (cmd.op === 'focus') {
      const row = shelf.list().find(b => b.id === cmd.id);
      if (!row) throw Error('Нет артефакта');
      const latest = row.draft ?? row.versions[0];
      const dest = shelfFor(row.id);
      dest.fork(row);
      const chat = await workspace.artifactChat(row.id, latest.value.name, cmd.owner, cmd.sessionId, latest.runId);
      return { chat, books: dest.list() };
    }
    if (cmd.op === 'list') return { books: shelf.list(), pending: shelf.pendingIds(), auto: autoEnabled(cmd.owner) };
    if ((cmd.op === 'save' || cmd.op === 'upload') && cmd.id !== cmd.sessionId) throw Error('Открой чат артефакта');
    if (cmd.op === 'save') return { id: shelf.save(cmd.value, cmd.id, cmd.revision), books: shelf.list() };
    if (!cmd.owner) throw Error('Войди в аккаунт');
    if (cmd.op === 'auto') {
      writeFileSync(autoFile(cmd.owner), cmd.enabled ? 'on' : 'off');
      return { auto: cmd.enabled };
    }
    if (cmd.op === 'upload') {
      await shelf.upload(cmd.id, cmd.revision, sendSnapshot(cmd.owner));
      return { books: shelf.list() };
    }
    if (cmd.op === 'cloud') return { list: listing.array().parse(await account.artifacts(cmd.owner, '?offset=' + cmd.offset)) };
    const value = bundle.parse(await account.artifacts(cmd.owner, '/' + cmd.id));
    if (cmd.owner !== account.artifactOwner()) throw Error('Аккаунт изменился');
    const dest = shelfFor(cmd.id);
    dest.fork({ id: cmd.id, revision: crypto.randomUUID(), snapshot: cmd.id, versions: [{value, date: Date.now()}] });
    return { chat: await workspace.artifactChat(cmd.id, value.name, cmd.owner), books: dest.list() };
  });
  ipcMain.handle('amadeus:account', (event, input: unknown) => {
    assertTrustedSender(event);
    const summary = summaryRequest.safeParse(input);
    if (summary.success) {
      const { providerId, modelId, target, notes, text } = summary.data;
      const generation = rendererGeneration;
      return providers.prepare(providerId, modelId).then(async run => {
        const model = await run.backgroundModel(backgroundModels?.[providerId]);
        const { key, baseURL } = run.connection;
        run.assertCurrent();
        if (model !== target || key === undefined || quitting || generation !== rendererGeneration) throw Error('Model changed');
        const draft = await summarizeProject(text, notes, model, key, baseURL, savedLimits.backgroundSeconds);
        run.assertCurrent();
        if (quitting || generation !== rendererGeneration) throw Error('Window changed');
        return { signedIn: false, summary: draft };
      });
    }
    const batch = historyRequest.safeParse(input);
    if (!batch.success) return account(input);
    const { owner, providerId, modelId, target, messages } = batch.data;
    const memory = account.startSuggestion();
    const generation = rendererGeneration;
    if (!memory || memory.owner !== owner) throw new Error('Память недоступна');
    return providers.prepare(providerId, modelId).then(async run => {
      const model = await run.backgroundModel(backgroundModels?.[providerId]);
      const { key, baseURL } = run.connection;
      run.assertCurrent();
      if (model !== target || key === undefined || !memory.current() || quitting || generation !== rendererGeneration)
        throw new Error('Проверь модель и режим памяти');
      const candidates = await analyzeHistory(messages, memory.context, model, key, baseURL, savedLimits.backgroundSeconds);
      if (!memory.current() || generation !== rendererGeneration) throw new Error('Память изменилась');
      return { signedIn: true, candidates };
    });
  });
  ipcMain.handle(GET_SYSTEM_NAME_CHANNEL, (event): string => {
    assertTrustedSender(event);
    return userInfo().username;
  });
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
    sharedHistory = saved.sharedHistory;
    savedLimits = saved.limits;
    backgroundModels = saved.backgroundModels;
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
  const connections = connectionSettings(plusVibe, polza, compatible, id => {
    if (!id) return providers.invalidateProfile();
    providers.invalidate(id);
    keyChanged(id);
  });
  ipcMain.handle(CONNECTIONS_CHANNEL, event => {
    assertTrustedSender(event);
    return connections.list();
  });
  ipcMain.handle(SAVE_CONNECTION_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return connections.save(input);
  });
  ipcMain.handle(PROVIDER_MODELS_CHANNEL, (event, id: unknown) => {
    assertTrustedSender(event);
    if (typeof id !== 'string' || !id || id.length > 128) throw new Error('Некорректный ID');
    return providers.refresh(id);
  });

  const canSendEvent = () => !webContents.isDestroyed() && webContents.getURL() === rendererUrl;
  let billing: BillingSession | undefined;
  let revision = 0;
  function activate(id: string | null) {
    const provider = id === null ? undefined : providers.fixedProvider(id);
    if (id !== null && !provider) throw new Error('Unknown billing provider');
    billing?.close();
    billing = provider?.billing ? new BillingSession(provider.id, ++revision, provider.billing,
      async () => (await provider.connect()).key ?? undefined,
      update => { if (canSendEvent()) webContents.send(BILLING_CHANNEL, update); }) : undefined;
  }
  function keyChanged(id: string) {
    if (billing?.providerId !== id) return;
    activate(id);
    billing?.publish();
    void billing?.service.refresh();
  }
  ipcMain.handle(SET_BILLING_PROVIDER_CHANNEL, (event, id: unknown) => {
    assertTrustedSender(event);
    if (id !== null && typeof id !== 'string') throw new Error('Invalid provider ID');
    if (billing?.providerId !== id) activate(id);
  });
  ipcMain.handle(LIST_BILLING_HISTORY_CHANNEL, (event, version: number, input: unknown) => {
    assertTrustedSender(event);
    return billing?.history(version, generationsQuerySchema.parse(input)) ?? { ok: false, reason: 'unavailable' };
  });
  ipcMain.handle(REFRESH_BILLING_CHANNEL, (event, id: string) => {
    assertTrustedSender(event);
    if (billing && id === billing.providerId) return billing.service.refresh();
  });
  function notifyHistoryError() {
    if (canSendEvent()) webContents.send(HISTORY_ERROR_CHANNEL);
  }
  function publishTitle(id: string, title: string) {
    if (canSendEvent()) webContents.send(SESSION_TITLE_CHANNEL, id, title);
  }

  let nativeDialogs = 0;
  async function withNativeDialog<T>(show: () => Promise<T>) {
    if (++nativeDialogs === 1 && canSendEvent()) webContents.send(NATIVE_DIALOG_CHANNEL, true);
    try {
      return await show();
    } finally {
      if (--nativeDialogs === 0 && canSendEvent()) webContents.send(NATIVE_DIALOG_CHANNEL, false);
    }
  }
  async function syncProject<T>(operation: Promise<T>) {
    const result = await operation;
    discord.setProject(workspace.selectedProjectPath);
    return result;
  }
  // File tools and Git share the local write queue. Push does not hold it.
  let writes = Promise.resolve();
  function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const result = writes.then(task);
    writes = result.then(() => undefined, () => undefined);
    return result;
  }
  let committing = false;
  ipcMain.handle('git:commit', async (event, id, title, push) => {
    assertTrustedSender(event);
    if (committing) throw new Error('Git is already busy');
    committing = true;
    try {
      const active = () => workspace.selectedProject;
      const cwd = await enqueueWrite(() => commitProject(active, id, title));
      if (push === true) await pushCommit(active, id, cwd);
    } finally { committing = false; }
  });
  ipcMain.handle(LOAD_WORKSPACE_CHANNEL, (event) => {
    assertTrustedSender(event);
    return syncProject(workspace.load());
  });
  ipcMain.handle('amadeus:changeProject', (event, input: unknown) => {
    assertTrustedSender(event);
    return syncProject(workspace.changeProject(changeProjectSchema.parse(input)));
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

  let runBilling: BillingSession | undefined;
  let syncAfterSave: ReturnType<typeof account.beginRun> | undefined;
  let artifactRun: { owner?: string; dedicated: boolean; sessionId: string } | undefined;
  const chat = new ChatRunner((event) => {
    const saved = workspace.recordEvent(event);
    if (event.type === 'text' || event.type === 'usage' || event.type === 'activity' || event.type === 'editPreview' || event.type === 'editOutcome') {
      void saved.catch(notifyHistoryError);
      if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
    } else {
      discord.track(event.runId, event.type);
      if (runBilling === billing) billing?.service.afterChat();
      runBilling = undefined;
      const onSaved = syncAfterSave;
      syncAfterSave = undefined;
      if (onSaved) void saved.then(() => onSaved(), () => {});
      const origin = artifactRun;
      artifactRun = undefined;
      void saved.then(async () => {
        if (!origin || origin.dedicated || origin.sessionId !== event.sessionId) return;
        const source = shelfFor(event.sessionId, origin.owner);
        for (const b of source.list().filter(b => b.draft?.runId === event.runId)) {
          const dest = shelfFor(b.id, origin.owner);
          dest.fork(b);
          await workspace.artifactChat(b.id, b.draft!.value.name, origin.owner, event.sessionId, event.runId);
          if (event.type === 'done' && origin.owner && origin.owner === account.artifactOwner() && autoEnabled(origin.owner)) {
            void dest.upload(b.id, b.revision, sendSnapshot(origin.owner)).catch(notifyHistoryError);
          }
        }
      }).catch(notifyHistoryError).then(() => {
        if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
      });
    }
  }, undefined, undefined, async (command, signal, cwd) => {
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
    activate(null);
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
      const { modelId } = request.data;
      const { provider, connection, model, assertCurrent, backgroundModel } = await providers.prepare(providerId, modelId);
      const local = Boolean(provider.local);
      const unsupported = model?.capabilities.tools === false;
      const plainChat = mode === 'chat' && unsupported;
      if ((!plainChat && unsupported)
        || (usesProjectTools(mode) && !allowsProjectTools(model, local))) {
        throw new Error('Поддержка инструментов для этой модели не подтверждена');
      }
      let projectMemory: import('../shared/workspace').Project['memory'];
      let projectTools: ProjectTools | undefined;
      if (usesProjectTools(mode)) {
        const project = await workspace.projectForSession(request.data.sessionId);
        if (!project.path) {
          return false;
        }
        projectMemory = project.memory;
        projectTools = new ProjectTools(project.path, target => shell.trashItem(target), enqueueWrite);
      }
      assertCurrent();
      if (quitting || generation !== rendererGeneration || !canSendEvent()) return false;
      const share = request.data.sharedHistory === true;
      if (share !== sharedHistory) return false;
      const artifactOwner = account.artifactOwner();
      const dedicated = await workspace.artifactContext(request.data.sessionId, artifactOwner);
      const storedRequest = await workspace.beginChat(request.data, share);
      try {
        assertCurrent();
      } catch (error) {
        await workspace.interrupt();
        throw error;
      }
      if (share === sharedHistory && !quitting && generation === rendererGeneration && canSendEvent()) {
        runBilling = billing?.providerId === provider.id ? billing : undefined;
        const { sessionId, runId } = storedRequest;
        const selectedBackground = backgroundModels?.[providerId];
        const limits = savedLimits;
        const memory = mode === 'chat' ? account.startSuggestion() : undefined;
        async function analyze(key: string | null) {
          if (!memory?.current()) return;
          const model = await backgroundModel(selectedBackground);
          if (!model || quitting || generation !== rendererGeneration || !memory.current()) return;
          assertCurrent();
          const message = storedRequest.messages.at(-1)?.content ?? '';
          const item = await suggestFact(message, memory.context, model, key, connection.baseURL, limits.backgroundSeconds);
          if (item && memory.current() && generation === rendererGeneration && canSendEvent()) {
            webContents.send('amadeus:suggestion', { ...item, sessionId, owner: memory.owner });
          }
        }
        async function nameSession(key: string | null) {
          const prompt = await workspace.titlePrompt(sessionId, runId);
          if (!prompt || quitting || generation !== rendererGeneration) return;
          // Naming is optional: retain the local preview if the provider refuses it.
          let title: string | undefined;
          try {
            const titleModel = await backgroundModel(selectedBackground);
            if (!titleModel || quitting || generation !== rendererGeneration) return;
            assertCurrent();
            title = await generateTitle(prompt, titleModel, key, connection.baseURL, undefined, limits.backgroundSeconds);
          } catch {
            return;
          }
          if (title && !quitting && await workspace.applyGeneratedTitle(sessionId, runId, title)) {
            publishTitle(sessionId, title);
          }
        }
        syncAfterSave = account.beginRun(sessionId, runId);
        void syncAfterSave();
        discord.track(runId, 'start');
        try {
          const search = selectSearch(request.data.webSearch, model?.capabilities.tools, provider, { ...searchEngines, amadeus: account.search() });
          const modelRequest = { ...withFacts(storedRequest, account.memory(), mode, projectMemory), accountPrompt: account.prompt(mode) };
          const artifacts = shelfFor(sessionId, artifactOwner, dedicated ? 'dedicated' : 'origin');
          artifactRun = {owner:artifactOwner, dedicated, sessionId};
          const auto = dedicated && autoEnabled(artifactOwner);
          chat.start(modelRequest, { ...connection, limits, searchLimits: request.data.searchLimits, generation: provider.generation }, mode, projectTools, search, request.data.autoApproval,
            key => {
              if (auto && artifactOwner && artifactOwner === account.artifactOwner() && autoEnabled(artifactOwner)) {
                void artifacts.afterAnswer(runId, sendSnapshot(artifactOwner)).catch(notifyHistoryError);
              }
              void nameSession(key).catch(notifyHistoryError);
              void analyze(key).catch(() => {});
            }, plainChat, artifacts);
        } catch (error) {
          discord.track(runId, 'error');
          throw error;
        }
      } else {
        await workspace.interrupt();
        return false;
      }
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
