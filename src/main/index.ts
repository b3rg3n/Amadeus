import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { projectShell } from './system-command';
import { devEnvironment } from './dev-environment';
import { ProjectProgress } from './project-progress';
import { summaryRequest, summaryPreview } from '../shared/project-summary';
import { summarizeProject } from './smart-memory';
import { suggestFact, analyzeHistory } from './smart-memory';
import { historyRequest, historyPreview } from '../shared/account';
import { HistoryProgress } from './history-progress';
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
  SUPPORTS_MAC_VIBRANCY_CHANNEL,
  PREVIEW_WINDOW_BACKGROUND_CHANNEL,
  SKILLS_LIST_CHANNEL,
  SKILLS_READ_CHANNEL,
  SKILLS_INSTALL_CHANNEL,
  SKILLS_UNINSTALL_CHANNEL,
  SKILLS_TOGGLE_CHANNEL,
  SKILLS_SAVE_CUSTOM_CHANNEL,
  SKILLS_PREVIEW_IMPORT_FILE_CHANNEL,
  SKILLS_PREVIEW_IMPORT_URL_CHANNEL,
  SKILLS_CONFIRM_IMPORT_CHANNEL,
} from '../shared/amadeus';
import { runIdentitySchema } from '../shared/chat';
import { usesProjectTools } from '../shared/chat-mode';
import { editDecisionSchema } from '../shared/edit-preview';
import { parseMessageLink } from '../shared/message-link';
import { DEFAULT_SETTINGS, generationKey, getWindowMaterial, settingsSchema, type Settings } from '../shared/settings';
import { changeProjectSchema, updatePreferencesSchema, renameSessionSchema, selectionSchema, sessionIdSchema, startSessionChatSchema } from '../shared/workspace';
import { ChatRunner } from './chat-runner';
import { readClipboardAttachments } from './clipboard-attachments';
import { Dictation } from './dictation';
import { WhisperModels } from './whisper-models';
import { dictationSettingsSchema, modelIdSchema } from '../shared/dictation';
import { commitProject, pushCommit } from './commit';
import { repositories, repositoryPath } from './repositories';
import { gitInfo, getRuns, switchBranch } from './git-ci';
import { ProjectTools } from './project-tools';
import { DiscordRpc } from './discord-rpc';
import { SettingsStore } from './settings-store';
import { PlusVibeKeyStore, type KeyEncryption } from './provider-key-store';
import { createProviders } from './providers';
import { getMacVibrancy, supportsMacVibrancy, supportsSystemBackground } from './window-background';
import { WorkspaceStore } from './workspace-store';
import { generateTitle } from './session-title';
import { generationsQuerySchema } from '../shared/generations';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { allowsProjectTools } from '../shared/model-catalog';
import { PolzaStore } from './polza-store';
import { extraConnections } from './providers/extra';
import { serviceLabel, type CloudService } from '../shared/account-data';
import { connectionSettings, endpointService } from './providers/connections';
import { OpenAIProfiles } from './openai-profiles';
import { CompatibleProfileStore } from './compatible-profile-store';
import { SkillsStore } from './skills-store';
import { confirmImportInputSchema, customSkillInputSchema, importUrlInputSchema, skillIdSchema, toggleSkillInputSchema } from '../shared/skills';

const SOLID_BACKGROUND = '#0a0b0d';

if (!app.requestSingleInstanceLock()) app.exit(0);

app.whenReady().then(async () => {
  const devServerUrl = !app.isPackaged && process.env.ELECTRON_RENDERER_URL;
  const rendererUrl = new URL(
    devServerUrl || pathToFileURL(join(__dirname, '../renderer/index.html')),
  ).href;
  const settings = new SettingsStore(app.getPath('userData'));
  const encryption: KeyEncryption = {
    isAsyncEncryptionAvailable: async () => await safeStorage.isAsyncEncryptionAvailable() &&
      (process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())),
    encryptStringAsync: (value) => safeStorage.encryptStringAsync(value),
    decryptStringAsync: (value) => safeStorage.decryptStringAsync(value),
  };
  const plusVibe = new PlusVibeKeyStore(app.getPath('userData'), encryption);
  // Keep the old profile and its encrypted key in place, preserving its UUID.
  const root = app.getPath('userData');
  const environment = devEnvironment(root);
  const legacy = new CompatibleProfileStore(root, encryption);
  const existing = await legacy.load().catch(() => undefined);
  const customFirst = existsSync(join(root, 'lm-studio', 'compatible-provider.json')) || existing && existing.apiType !== 'lm-studio';
  const compatible = customFirst ? new CompatibleProfileStore(join(root, 'lm-studio'), encryption) : legacy;
  const openai = new OpenAIProfiles(root, encryption);
  await openai.initialize(customFirst ? legacy : new CompatibleProfileStore(join(root, 'openai'), encryption));
  const polza = new PolzaStore(app.getPath('userData'), encryption);
  const searchEngines = { duckduckgo: duckDuckGoSearch, plusvibe: plusVibeSearch(() => plusVibe.loadKey()) };
  const extras = extraConnections(app.getPath('userData'), encryption);
  const providers = createProviders(plusVibe, polza, compatible, extras.map(extra => extra.provider), openai);
  const systemBackgroundAvailable = supportsSystemBackground(process.platform, process.getSystemVersion());
  const macVibrancyAvailable = supportsMacVibrancy(process.platform);
  const initialSettings = await settings.load().catch((error: unknown) => {
    console.error('Не удалось прочитать настройки окна:', error);
    return DEFAULT_SETTINGS;
  });
  const discord = new DiscordRpc();
  discord.setEnabled(initialSettings.discordRpcEnabled);
  let activeMaterial = getWindowMaterial(initialSettings, systemBackgroundAvailable);
  let activeMacVibrancy = getMacVibrancy(initialSettings.interfaceStyle, macVibrancyAvailable);
  let fullHistory = 'fullHistory' in initialSettings ? initialSettings.fullHistory : undefined;
  let aiTitles: boolean = initialSettings.aiTitles;
  let projectRulesEnabled: boolean = initialSettings.projectRulesEnabled;
  let subagentsEnabled: boolean = initialSettings.subagentsEnabled;
  let sharedHistory = initialSettings.sharedHistory;
  let savedLimits = initialSettings.limits;
  let generationOptions = 'generation' in initialSettings ? initialSettings.generation : undefined;
  let backgroundModels = 'backgroundModels' in initialSettings ? initialSettings.backgroundModels : undefined;
  let savedDictation = initialSettings.dictation;

  nativeTheme.themeSource = 'dark';
  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize;
  const window = new BrowserWindow({
    icon: join(app.getAppPath(), process.platform === 'linux' ? 'build/linux.png' : 'build/icon.ico'),
    title: 'Amadeus',
    width: Math.min(1024, screenWidth),
    height: Math.min(700, screenHeight),
    backgroundColor: macVibrancyAvailable || activeMaterial !== 'none' ? '#00000000' : SOLID_BACKGROUND,
    // Electron extends the system material into the client area of a window without a standard title bar.
    ...(systemBackgroundAvailable && {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: '#00000000', symbolColor: '#F2F3F5', height: 48 },
      backgroundMaterial: activeMaterial,
    }),
    ...(macVibrancyAvailable && {
      transparent: true,
      titleBarStyle: 'hiddenInset',
      trafficLightPosition: { x: 16, y: 17 },
      vibrancy: activeMacVibrancy ?? 'popover',
      visualEffectState: 'active',
    }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (macVibrancyAvailable && !activeMacVibrancy) {
    window.setVibrancy(null);
  }
  function applyWindowSurface(next: Pick<Settings, 'interfaceStyle' | 'windowBackground'>) {
    if (window.isDestroyed()) return;
    if (systemBackgroundAvailable) {
      const material = getWindowMaterial(next as Settings, true);
      if (material !== activeMaterial) {
        window.setBackgroundColor(material === 'none' ? SOLID_BACKGROUND : '#00000000');
        window.setBackgroundMaterial(material);
        activeMaterial = material;
      }
    }
    if (macVibrancyAvailable) {
      const macVibrancy = getMacVibrancy(next.interfaceStyle, true);
      if (macVibrancy !== activeMacVibrancy) {
        window.setVibrancy(macVibrancy);
        activeMacVibrancy = macVibrancy;
      }
    }
  }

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
  const skillsStore = new SkillsStore(app.getPath('userData'), join(app.getAppPath(), 'skills-catalog'));
  async function keyTarget(service: CloudService) {
    const label = serviceLabel(service);
    const extra = extras.find(x => x.slot === service);
    if (extra) return { label, extra, id: extra.provider.id };
    if (service === 'polza') return { label, store: polza, id: (await polza.profile()).id };
    if (service === 'plusvibe') return { label, store: plusVibe, id: PLUSVIBE_PROFILE.id };
    const entry = openai.all().find(e => endpointService(e.profile.baseURL) === service);
    const custom = entry?.profile;
    if (!custom || endpointService(custom.baseURL) !== service) throw new Error('Endpoint mismatch');
    return { label: custom.baseURL, custom, id: custom.id };
  }
  const account = createAccount(undefined, workspace, async (service, email, origin, replace) => {
    const target = await keyTarget(service);
    const result = await withNativeDialog(() => dialog.showMessageBox(window, {
      type: 'question', buttons: ['Отмена', replace ? 'Обновить копию' : 'Скопировать'], defaultId: 0, cancelId: 0,
      message: `Отправить сохранённый ключ ${target.label} на ${origin} для ${email}?`,
      detail: replace ? `Ключ в записи «${replace.name}» (${replace.id}) будет перезаписан без возможности отмены. Локальный ключ не изменится.`
        : 'Будет создана новая серверная запись. Локальный ключ останется на устройстве.',
    }));
    if (result.response !== 1 || quitting) return;
    if (target.store) return target.store.loadKey();
    const connection = target.extra ? await target.extra.provider.connect() : await openai.find(target.id)!.store.credentials(target.id);
    return connection.key ?? undefined;
  }, async (service, email, key) => {
    const target = await keyTarget(service);
    const confirm = async (replace: boolean) => {
      const result = await withNativeDialog(() => dialog.showMessageBox(window, {
        type: 'question', defaultId: 0, cancelId: 0, buttons: ['Отмена', replace ? 'Заменить' : 'Восстановить'],
        message: `${replace ? 'Заменить существующий локальный ключ' : 'Установить ключ'} ${target.label} из аккаунта ${email}?`,
        detail: 'Ключ останется на устройстве и будет доступен в приложении даже после выхода или смены аккаунта.',
      }));
      return result.response === 1 && !quitting;
    };
    const { id, store, extra, custom } = target;
    if (custom) {
      await openai.find(id)!.store.save({ name: custom.name, baseURL: custom.baseURL, apiType: 'openai', useKey: true, key }, { confirm }, id);
    } else if (extra) {
      if (!await extra.restore(key, confirm)) return false;
    } else if (await store.save(key, { confirm }) !== 'encrypted') return false;
    providers.invalidate(id);
    keyChanged(id);
    return true;
  }, update => {
    if (canSendEvent()) webContents.send('amadeus:chat-transfer', update);
  });
  const projectProgress = new ProjectProgress(app.getPath('userData'), encryption);
  const historyProgress = new HistoryProgress(app.getPath('userData'), encryption);
  ipcMain.handle('amadeus:account', (event, input: unknown) => {
    assertTrustedSender(event);
    const summary = summaryRequest.or(summaryPreview).safeParse(input);
    if (summary.success) {
      const { providerId, modelId, target, projectId } = summary.data;
      const owner = account.projectOwner();
      const generation = rendererGeneration;
      return providers.prepare(providerId, modelId).then(async run => {
        const model = await run.backgroundModel(backgroundModels?.[providerId]);
        const { key, baseURL } = run.connection;
        const check = () => {
          run.assertCurrent();
          if (model !== target || owner !== account.projectOwner() || quitting || generation !== rendererGeneration)
            throw Error('Project context changed');
        };
        if (key === undefined) throw Error('Model unavailable');
        return projectProgress.run({ owner, projectId, providerId, target, baseURL }, summary.data, check,
          (text, notes) => summarizeProject(text, notes, target, key, baseURL, savedLimits.backgroundSeconds));
      });
    }
    const batch = historyRequest.or(historyPreview).safeParse(input);
    if (!batch.success) return account(input);
    const request = batch.data;
    const { owner, providerId, modelId, target } = request;
    const memory = account.startSuggestion();
    const generation = rendererGeneration;
    if (!memory || memory.owner !== owner) throw new Error('Память недоступна');
    return providers.prepare(providerId, modelId).then(async run => {
      const model = await run.backgroundModel(backgroundModels?.[providerId]);
      const { key, baseURL } = run.connection;
      run.assertCurrent();
      if (model !== target || key === undefined || !memory.current() || quitting || generation !== rendererGeneration)
        throw new Error('Проверь модель и режим памяти');
      const scope = { owner, providerId, target, baseURL };
      const check = () => {
        run.assertCurrent();
        if (!memory.current() || quitting || generation !== rendererGeneration) throw Error('Память изменилась');
      };
      if (request.action === 'history-preview')
        return historyProgress.run(scope, memory.context, request.batches, check, undefined, request.reset);
      return historyProgress.run(scope, memory.context, [request.messages], check, () =>
        analyzeHistory(request.messages, '', model, key, baseURL, savedLimits.backgroundSeconds), false, request.historyScope);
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
  ipcMain.handle(SUPPORTS_MAC_VIBRANCY_CHANNEL, (event) => {
    assertTrustedSender(event);
    return macVibrancyAvailable;
  });
  const windowBackgroundPreviewSchema = settingsSchema.pick({ interfaceStyle: true, windowBackground: true });
  ipcMain.handle(PREVIEW_WINDOW_BACKGROUND_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    applyWindowSurface(windowBackgroundPreviewSchema.parse(input));
  });
  ipcMain.handle(SAVE_SETTINGS_CHANNEL, async (event, input: unknown) => {
    assertTrustedSender(event);
    const saved = await settings.save(input);
    if (!quitting) discord.setEnabled(saved.discordRpcEnabled);
    const previousDictation = savedDictation;
    fullHistory = saved.fullHistory;
    aiTitles = saved.aiTitles;
    projectRulesEnabled = saved.projectRulesEnabled;
    subagentsEnabled = saved.subagentsEnabled;
    sharedHistory = saved.sharedHistory;
    savedLimits = saved.limits;
    generationOptions = saved.generation;
    backgroundModels = saved.backgroundModels;
    savedDictation = saved.dictation;
    await dictation.configure(previousDictation, savedDictation);
    applyWindowSurface(saved);
    return saved;
  });
  const connections = connectionSettings(plusVibe, polza, compatible, id => {
    if (!id) return providers.invalidateProfile();
    providers.invalidate(id);
    keyChanged(id);
  }, extras, openai, Boolean(customFirst));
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
  function gitPath(id: unknown) {
    const project = workspace.selectedProject;
    if (!project?.path || project.id !== id) throw new Error('Выбран другой проект.');
    return project.path;
  }
  ipcMain.handle('git:repositories', (event, id) => {
    assertTrustedSender(event);
    return repositories(gitPath(id));
  });
  const repoPath = (id: unknown, repo: unknown) => repositoryPath(gitPath(id), repo);
  ipcMain.handle('git:info', (event, id, repo) => {
    assertTrustedSender(event);
    return gitInfo(repoPath(id, repo));
  });
  ipcMain.handle('git:runs', (event, id, repo, branch) => {
    assertTrustedSender(event);
    return getRuns(repoPath(id, repo), branch);
  });
  ipcMain.handle('git:switch', async (event, id, repo, branch) => {
    assertTrustedSender(event);
    if (committing) throw new Error('Git уже занят.');
    const cwd = repoPath(id, repo);
    committing = true;
    try {
      return await enqueueWrite(() => switchBranch(cwd, branch, () => repoPath(id, repo) === cwd));
    } finally { committing = false; }
  });
  ipcMain.handle('git:commit', async (event, id, repo, title, push) => {
    assertTrustedSender(event);
    if (committing) throw new Error('Git is already busy');
    committing = true;
    try {
      const active = () => ({ path: repoPath(id, repo), id: workspace.selectedProject!.id });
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
  ipcMain.handle('amadeus:chatBackup', async (event, action: unknown) => {
    assertTrustedSender(event);
    try {
      const { backupDialog } = await import('./backup-dialog');
      return await withNativeDialog(() => backupDialog(window, workspace, action));
    } catch (error) {
      return { message: error instanceof RangeError ? 'Копия превышает 64 МиБ. Попробуйте без вложений.' :
        'Не удалось обработать копию. Проверьте доступ к файлу, формат и целостность данных.' };
    }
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
  ipcMain.handle(SKILLS_LIST_CHANNEL, (event) => {
    assertTrustedSender(event);
    return skillsStore.list(workspace.selectedProjectPath, projectRulesEnabled);
  });
  ipcMain.handle(SKILLS_READ_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return skillsStore.read(skillIdSchema.parse(input), workspace.selectedProjectPath);
  });
  ipcMain.handle(SKILLS_INSTALL_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return skillsStore.installCatalog(skillIdSchema.parse(input), workspace.selectedProjectPath, projectRulesEnabled);
  });
  ipcMain.handle(SKILLS_UNINSTALL_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return skillsStore.uninstall(skillIdSchema.parse(input), workspace.selectedProjectPath, projectRulesEnabled);
  });
  ipcMain.handle(SKILLS_TOGGLE_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    const { id, enabled } = toggleSkillInputSchema.parse(input);
    return skillsStore.setEnabled(id, enabled, workspace.selectedProjectPath, projectRulesEnabled);
  });
  ipcMain.handle(SKILLS_SAVE_CUSTOM_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return skillsStore.saveCustom(customSkillInputSchema.parse(input), workspace.selectedProjectPath, projectRulesEnabled);
  });
  ipcMain.handle(SKILLS_PREVIEW_IMPORT_FILE_CHANNEL, async (event) => {
    assertTrustedSender(event);
    const result = await withNativeDialog(() => dialog.showOpenDialog(window, {
      title: 'Импорт скилла (SKILL.md)',
      properties: ['openFile'],
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    }));
    if (result.canceled || !result.filePaths[0]) return undefined;
    return skillsStore.previewImportFile(result.filePaths[0]);
  });
  ipcMain.handle(SKILLS_PREVIEW_IMPORT_URL_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return skillsStore.previewImportUrl(importUrlInputSchema.parse(input).url);
  });
  ipcMain.handle(SKILLS_CONFIRM_IMPORT_CHANNEL, (event, input: unknown) => {
    assertTrustedSender(event);
    return skillsStore.confirmImport(confirmImportInputSchema.parse(input), workspace.selectedProjectPath, projectRulesEnabled);
  });

  let runBilling: BillingSession | undefined;
  let syncAfterSave: ReturnType<typeof account.beginRun> | undefined;
  const chat = new ChatRunner((event) => {
    const saved = workspace.recordEvent(event, syncAfterSave);
    if (event.type === 'text' || event.type === 'usage' || event.type === 'activity' || event.type === 'subagent' || event.type === 'editPreview' || event.type === 'editOutcome') {
      void saved.catch(notifyHistoryError);
      if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
    } else {
      discord.track(event.runId, event.type);
      if (runBilling === billing) billing?.service.afterChat();
      runBilling = undefined;
      syncAfterSave = undefined;
      void saved.catch(notifyHistoryError).then(() => {
        if (canSendEvent()) webContents.send(CHAT_EVENT_CHANNEL, event);
      });
    }
  }, undefined, undefined, async (command, signal, cwd) => {
    const result = await withNativeDialog(() => dialog.showMessageBox(window, {
      type: 'question', title: 'Разрешение на запуск команды',
      message: cwd ? `Модель запрашивает запуск команды ${projectShell}` : `Модель запрашивает запуск ${command}.exe`,
      detail: cwd ? `Папка проекта: ${cwd}\n\nКоманда:\n${command}\n\nТекстовый результат команды будет передан модели.`
        : command === 'winver' ? 'Откроется системное окно сведений о версии Windows. Закройте его после просмотра.'
        : 'Текстовый результат команды будет передан модели.',
      buttons: ['Отклонить', 'Запустить'], defaultId: 0, cancelId: 0, noLink: true, signal,
    }));
    return !signal.aborted && result.response === 1;
  });
  let preparing = false;
  let background = new AbortController();
  let rendererGeneration = 0;
  let quitting = false;
  let quitReady = false;
  let installing = false;
  let confirmingUpdate = false;
  const channelFile = join(app.getPath('userData'), 'update-channel');
  function readChannel() {
    try { return existsSync(channelFile) && readFileSync(channelFile, 'utf8') === 'rc' ? 'rc' : 'stable'; }
    catch { return 'stable'; }
  }
  const { packageTarget, packageUpdates } = await import('./package-updates');
  const target = app.isPackaged && packageTarget(process.platform, process.arch);
  const notify = (state: import('../shared/amadeus').UpdateState) => {
    if (canSendEvent()) webContents.send('amadeus:update-state', state);
  };
  const saveChannel = (channel: string) => writeFileSync(channelFile, channel);
  const windowsUpdater = app.isPackaged && process.platform === 'win32' && process.arch === 'x64'
    ? (await import('./updates')).updates((await import('electron-updater')).default.autoUpdater, notify, readChannel(), saveChannel) : null;
  const packages = target ? packageUpdates(target, app.getVersion(), join(app.getPath('downloads'), 'Amadeus'),
    notify, readChannel(), saveChannel) : null;
  const updater = windowsUpdater ?? packages;
  ipcMain.handle('amadeus:diagnostics', event => {
    assertTrustedSender(event);
    const metrics = app.getAppMetrics();
    const ota = updater?.current();
    const mib = (items: typeof metrics) => Math.round(items.reduce((n, p) => n + p.memory.workingSetSize, 0) / 1024);
    return [
      `Amadeus ${app.getVersion()} · ${process.platform} ${process.arch}`,
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}`,
      `OTA: ${ota ? [ota.channel ?? readChannel(), ota.phase, ota.reason].filter(Boolean).join(' / ') : 'disabled'}`,
      `Процессов: ${metrics.length} · Сумма рабочих наборов: ${mib(metrics)} МиБ`,
      `Из них процесс GPU (RAM): ${mib(metrics.filter(p => p.type === 'GPU'))} МиБ`,
      `Композитинг GPU: ${app.getGPUFeatureStatus().gpu_compositing ?? 'unknown'}`,
    ].join('\n');
  });
  if (updater) {
    const check = () => { if (!quitting) void updater.check(true); };
    setTimeout(check, 15000).unref();
    setInterval(check, 6 * 3600000).unref();
  }
  ipcMain.handle('amadeus:update', async (event, action: unknown) => {
    assertTrustedSender(event);
    if (!updater || quitting) return { phase: 'disabled' };
    if ((action === 'stable' || action === 'rc') && !confirmingUpdate && !installing) await updater.change(action);
    if (action === 'check') await updater.check();
    if (action === 'download') await updater.download();
    if (action === 'install' && updater.current().phase === 'ready' && !confirmingUpdate) {
      confirmingUpdate = true;
      try {
        const busy = preparing || chat.running;
        if (packages && !busy) {
          const mac = process.platform === 'darwin';
          const result = await withNativeDialog(() => dialog.showMessageBox(window, {
            message: `Открыть ${mac ? 'DMG' : 'DEB'} Amadeus ${packages.current().version} и выйти?`,
            detail: mac ? 'После выхода перетащи Amadeus в «Программы» с заменой. Сборка без подписи Developer ID.'
              : 'Подтверди обновление в системном установщике. Если он не откроется, пакет лежит в Загрузки → Amadeus. После установки запусти приложение снова.',
            buttons: ['Позже', 'Открыть и выйти'], defaultId: 0, cancelId: 0,
          }));
          if (result.response === 1 && !quitting && !preparing && !chat.running) {
            const opened = await packages.install(async path => {
              if (quitting || preparing || chat.running) throw Error('Busy');
              if (await shell.openPath(path)) shell.showItemInFolder(path);
            });
            if (opened && !quitting && !preparing && !chat.running) app.quit();
          }
          return { ...packages.current(), channel: packages.channel() };
        }
        const result = await withNativeDialog(() => dialog.showMessageBox(window, {
          message: busy ? 'Дождись завершения ответа.' : `Установить Amadeus ${updater.current().version}?`,
          detail: busy ? 'После этого можно будет обновить приложение.' : 'Amadeus закроется и запустится снова. Заверши диктовку и дождись окончания передачи файлов. Если ты запускаешь распакованную сборку, будет установлена отдельная версия.',
          buttons: busy ? ['Хорошо'] : ['Позже', 'Установить и перезапустить'], defaultId: 0, cancelId: 0,
        }));
        if (!busy && result.response === 1 && !quitting && !preparing && !chat.running) {
          installing = true;
          app.quit();
        }
      } finally { confirmingUpdate = false; }
    }
    return { ...updater.current(), channel: updater.channel() };
  });
  function interruptBackground() {
    rendererGeneration++;
    background.abort();
    background = new AbortController();
  }
  function interruptChat() {
    interruptBackground();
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
      if (chat.running || preparing) void interruptChat().catch(notifyHistoryError);
      else interruptBackground();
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
    void Promise.allSettled([dictation.dispose(), whisperModels.cancel(), interruptChat()]).then(results => {
      quitReady = true;
      if (results[2].status === 'rejected') notifyHistoryError();
      if (installing && windowsUpdater) {
        if (results.every(result => result.status === 'fulfilled')) windowsUpdater.install();
        else dialog.showErrorBox('Amadeus', 'Не удалось штатно завершить работу. Обновление отменено.');
      }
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
      const plainChat = mode === 'chat' && (unsupported || (provider.generic === true && model?.capabilities.tools !== true));
      if ((!plainChat && unsupported)
        || (usesProjectTools(mode) && !allowsProjectTools(model, local))) {
        throw new Error('Поддержка инструментов для этой модели не подтверждена');
      }
      let projectMemory: import('../shared/workspace').Project['memory'];
      let projectTools: ProjectTools | undefined;
      const sessionProject = await workspace.projectForSession(request.data.sessionId).catch(() => undefined);
      if (usesProjectTools(mode)) {
        if (!sessionProject?.path) {
          return false;
        }
        projectMemory = sessionProject.memory;
        projectTools = new ProjectTools(sessionProject.path, target => shell.trashItem(target), enqueueWrite);
      }
      assertCurrent();
      if (quitting || generation !== rendererGeneration || !canSendEvent()) return false;
      const share = request.data.sharedHistory === true;
      if (share !== sharedHistory) return false;
      const storedRequest = await workspace.beginChat(request.data, share, fullHistory);
      try {
        assertCurrent();
      } catch (error) {
        await workspace.interrupt();
        throw error;
      }
      if (share === sharedHistory && !quitting && generation === rendererGeneration && canSendEvent()) {
        const charges = billing?.providerId === provider.id ? billing : undefined;
        runBilling = charges;
        const { signal } = background;
        const owner = account.projectOwner();
        function checkBackground() {
          signal.throwIfAborted();
          if (owner !== account.projectOwner()) throw Error('Account changed');
          assertCurrent();
        }
        function refreshCharges() {
          if (charges && billing === charges && !charges.signal.aborted) charges.service.afterChat();
        }
        const { sessionId, runId } = storedRequest;
        const selectedBackground = backgroundModels?.[providerId];
        const limits = savedLimits;
        const memory = mode === 'chat' ? account.startSuggestion() : undefined;
        async function analyze(key: string | null) {
          if (!memory?.current()) return;
          const model = await backgroundModel(selectedBackground);
          if (!model || quitting || generation !== rendererGeneration || !memory.current()) return;
          checkBackground();
          const message = storedRequest.messages.at(-1)?.content ?? '';
          const item = await suggestFact(message, memory.context, model, key, connection.baseURL, limits.backgroundSeconds, signal).finally(refreshCharges);
          checkBackground();
          if (item && memory.current() && generation === rendererGeneration && canSendEvent()) {
            webContents.send('amadeus:suggestion', { ...item, sessionId, owner: memory.owner });
          }
        }
        async function nameSession(key: string | null) {
          if (!aiTitles) return;
          const prompt = await workspace.titlePrompt(sessionId, runId);
          if (!prompt || quitting || generation !== rendererGeneration) return;
          // Naming is optional: retain the local preview if the provider refuses it.
          let title: string | undefined;
          try {
            const titleModel = await backgroundModel(selectedBackground);
            if (!aiTitles || !titleModel || quitting || generation !== rendererGeneration) return;
            checkBackground();
            title = await generateTitle(prompt, titleModel, key, connection.baseURL, undefined, limits.backgroundSeconds, signal).finally(refreshCharges);
            checkBackground();
          } catch {
            return;
          }
          if (title && !quitting && await workspace.applyGeneratedTitle(sessionId, runId, title)) {
            if (signal.aborted || owner !== account.projectOwner()) return;
            publishTitle(sessionId, title);
          }
        }
        syncAfterSave = account.beginRun(sessionId, runId);
        void syncAfterSave();
        discord.track(runId, 'start');
        try {
          const search = selectSearch(request.data.webSearch, model?.capabilities.tools, provider, { ...searchEngines, amadeus: account.search() });
          const skillsContext = await skillsStore.buildRuntimeContext({
            projectPath: sessionProject?.path ?? null,
            projectRulesEnabled,
            prompt: request.data.prompt,
            pinnedSkillIds: request.data.pinnedSkills,
            plainChat,
          });
          const canSubagents = subagentsEnabled && !plainChat && !request.data.computerUse
            && (mode === 'agent' || mode === 'plan' || mode === 'chat');
          const fastModel = canSubagents ? await backgroundModel(selectedBackground).catch(() => undefined) : undefined;
          const modelRequest = {
            computerUse: request.data.computerUse,
            ...withFacts(storedRequest, account.memory(), mode, projectMemory, account.factFilter()),
            options: generationOptions?.[generationKey(providerId, modelId)],
            accountPrompt: [account.prompt(mode),
              mode === 'agent' && projectTools && projectShell && !plainChat && !request.data.computerUse
                ? await environment(projectShell) : undefined,
            ].filter(Boolean).join('\n\n') || undefined,
            skillsPrompt: skillsContext.systemBlock || undefined,
          };
          chat.start(modelRequest, { ...connection, rulesSource: skillsContext.rulesSource, subagents: canSubagents ? { enabled: true, fastModel } : undefined, desktopHandle: request.data.computerUse ? window.getNativeWindowHandle().readUInt32LE() : undefined, limits, searchLimits: request.data.searchLimits, generation: provider.generation }, mode, projectTools, search, request.data.autoApproval,
            key => {
              void nameSession(key).catch(notifyHistoryError);
              void analyze(key).catch(() => {});
            }, plainChat, skillsContext.reader);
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
