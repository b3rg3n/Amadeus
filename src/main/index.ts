import { devEnvironment } from './dev-environment';
import { ProjectProgress } from './project-progress';
import { summaryRequest, summaryPreview } from '../shared/project-summary';
import { summarizeProject } from './smart-memory';
import { analyzeHistory } from './smart-memory';
import { historyRequest, historyPreview } from '../shared/account';
import { HistoryProgress } from './history-progress';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { createAccount } from './account';
import { app, clipboard, dialog, safeStorage, shell } from 'electron';
import {
  GET_SYSTEM_NAME_CHANNEL,
  GET_VERSION_CHANNEL,
  PASTE_ATTACHMENTS_CHANNEL,
  WHISPER_STATUS_CHANNEL,
  WHISPER_PROGRESS_CHANNEL,
  COPY_TEXT_CHANNEL,
  DISCORD_STATUS_CHANNEL,
  LOAD_SETTINGS_CHANNEL,
  OPEN_MESSAGE_LINK_CHANNEL,
  SESSION_TITLE_CHANNEL,
  HISTORY_ERROR_CHANNEL,
  NATIVE_DIALOG_CHANNEL,
  SAVE_SETTINGS_CHANNEL,
  SUPPORTS_SYSTEM_BACKGROUND_CHANNEL,
  SUPPORTS_MAC_VIBRANCY_CHANNEL,
  PREVIEW_WINDOW_BACKGROUND_CHANNEL,
} from '../shared/amadeus';
import { parseMessageLink } from '../shared/message-link';
import { DEFAULT_SETTINGS, type Settings, settingsSchema } from '../shared/settings';
import { readClipboardAttachments } from './clipboard-attachments';
import { Dictation } from './dictation';
import { WhisperModels } from './whisper-models';
import { DiscordRpc } from './discord-rpc';
import { SettingsStore } from './settings-store';
import { type KeyEncryption } from './provider-key-store';
import { WorkspaceStore } from './workspace-store';
import { SkillsStore } from './skills-store';

import { createMainWindow } from './main-window';
import { trustedIpc } from './trusted-ipc';
import { registerGitIpc } from './git-ipc';
import { registerSkillsIpc } from './skills-ipc';
import { registerWorkspaceIpc } from './workspace-ipc';
import { registerDictationIpc } from './dictation-ipc';
import { createProviderRuntime } from './provider-runtime';
import { registerProviderIpc } from './provider-ipc';
import { registerChatIpc } from './chat-ipc';
import { registerUpdates } from './app-updates';
import { createLifecycle, registerLifecycle } from './app-lifecycle';

if (!app.requestSingleInstanceLock()) app.exit(0);

app.whenReady().then(async () => {
  const settings = new SettingsStore(app.getPath('userData'));
  const encryption: KeyEncryption = {
    isAsyncEncryptionAvailable: async () => await safeStorage.isAsyncEncryptionAvailable() &&
      (process.platform !== 'linux' || !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend())),
    encryptStringAsync: (value) => safeStorage.encryptStringAsync(value),
    decryptStringAsync: (value) => safeStorage.decryptStringAsync(value),
  };
  const root = app.getPath('userData');
  const environment = devEnvironment(root);
  const runtime = await createProviderRuntime(root, encryption);
  const { keyTarget, providers, openai } = runtime;
  const lifecycle = createLifecycle();
  let current: Settings = await settings.load().catch((error: unknown) => {
    console.error('Не удалось прочитать настройки окна:', error);
    return DEFAULT_SETTINGS;
  });
  const discord = new DiscordRpc();
  discord.setEnabled(current.discordRpcEnabled);

  const main = createMainWindow(current);
  const { window, rendererUrl, canSendEvent, applyWindowSurface, systemBackgroundAvailable, macVibrancyAvailable } = main;
  const { webContents } = window;
  const handle = trustedIpc(webContents, rendererUrl);
  const whisperDirectory = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'whisper');
  const whisperModels = new WhisperModels(whisperDirectory, join(app.getPath('userData'), 'models', 'whisper'), (progress) => {
    if (canSendEvent()) webContents.send(WHISPER_PROGRESS_CHANNEL, progress);
  });
  const dictation = new Dictation(whisperDirectory, whisperModels, (status) => {
    if (canSendEvent()) webContents.send(WHISPER_STATUS_CHANNEL, status);
  });
  const workspace = new WorkspaceStore(app.getPath('userData'), notifyHistoryError, publishTitle);
  const skillsStore = new SkillsStore(app.getPath('userData'), join(app.getAppPath(), 'skills-catalog'));
  const providerIpc = registerProviderIpc(handle, main, runtime);
  const account = createAccount(undefined, workspace, async (service, email, origin, replace) => {
    const target = await keyTarget(service);
    const result = await withNativeDialog(() => dialog.showMessageBox(window, {
      type: 'question', buttons: ['Отмена', replace ? 'Обновить копию' : 'Скопировать'], defaultId: 0, cancelId: 0,
      message: `Отправить сохранённый ключ ${target.label} на ${origin} для ${email}?`,
      detail: replace ? `Ключ в записи «${replace.name}» (${replace.id}) будет перезаписан без возможности отмены. Локальный ключ не изменится.`
        : 'Будет создана новая серверная запись. Локальный ключ останется на устройстве.',
    }));
    if (result.response !== 1 || lifecycle.quitting) return;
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
      return result.response === 1 && !lifecycle.quitting;
    };
    const { id, store, extra, custom } = target;
    if (custom) {
      await openai.find(id)!.store.save({ name: custom.name, baseURL: custom.baseURL, apiType: 'openai', useKey: true, key }, { confirm }, id);
    } else if (extra) {
      if (!await extra.restore(key, confirm)) return false;
    } else if (await store.save(key, { confirm }) !== 'encrypted') return false;
    providers.invalidate(id);
    providerIpc.keyChanged(id);
    return true;
  }, update => {
    if (canSendEvent()) webContents.send('amadeus:chat-transfer', update);
  });
  const projectProgress = new ProjectProgress(app.getPath('userData'), encryption);
  const historyProgress = new HistoryProgress(app.getPath('userData'), encryption);
  handle('amadeus:account', (input: unknown) => {
    const summary = summaryRequest.or(summaryPreview).safeParse(input);
    if (summary.success) {
      const { providerId, modelId, target, projectId } = summary.data;
      const owner = account.projectOwner();
      const generation = lifecycle.generation;
      return providers.prepare(providerId, modelId).then(async run => {
        const model = await run.backgroundModel(current.backgroundModels?.[providerId]);
        const { key, baseURL } = run.connection;
        const check = () => {
          run.assertCurrent();
          if (model !== target || owner !== account.projectOwner() || lifecycle.quitting || generation !== lifecycle.generation)
            throw Error('Project context changed');
        };
        if (key === undefined) throw Error('Model unavailable');
        return projectProgress.run({ owner, projectId, providerId, target, baseURL }, summary.data, check,
          (text, notes) => summarizeProject(text, notes, target, key, baseURL, current.limits.backgroundSeconds));
      });
    }
    const batch = historyRequest.or(historyPreview).safeParse(input);
    if (!batch.success) return account(input);
    const request = batch.data;
    const { owner, providerId, modelId, target } = request;
    const memory = account.startSuggestion();
    const generation = lifecycle.generation;
    if (!memory || memory.owner !== owner) throw new Error('Память недоступна');
    return providers.prepare(providerId, modelId).then(async run => {
      const model = await run.backgroundModel(current.backgroundModels?.[providerId]);
      const { key, baseURL } = run.connection;
      run.assertCurrent();
      if (model !== target || key === undefined || !memory.current() || lifecycle.quitting || generation !== lifecycle.generation)
        throw new Error('Проверь модель и режим памяти');
      const scope = { owner, providerId, target, baseURL };
      const check = () => {
        run.assertCurrent();
        if (!memory.current() || lifecycle.quitting || generation !== lifecycle.generation) throw Error('Память изменилась');
      };
      if (request.action === 'history-preview')
        return historyProgress.run(scope, memory.context, request.batches, check, undefined, request.reset);
      return historyProgress.run(scope, memory.context, [request.messages], check, () =>
        analyzeHistory(request.messages, '', model, key, baseURL, current.limits.backgroundSeconds), false, request.historyScope);
    });
  });
  handle(GET_SYSTEM_NAME_CHANNEL, (): string => {
    return userInfo().username;
  });
  handle(GET_VERSION_CHANNEL, (): string => {
    return app.getVersion();
  });
  handle(DISCORD_STATUS_CHANNEL, () => {
    return discord.status;
  });
  handle(LOAD_SETTINGS_CHANNEL, () => {
    return settings.load();
  });
  handle(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL, () => {
    return systemBackgroundAvailable;
  });
  handle(SUPPORTS_MAC_VIBRANCY_CHANNEL, () => {
    return macVibrancyAvailable;
  });
  const windowBackgroundPreviewSchema = settingsSchema.pick({ interfaceStyle: true, windowBackground: true });
  handle(PREVIEW_WINDOW_BACKGROUND_CHANNEL, (input: unknown) => {
    applyWindowSurface(windowBackgroundPreviewSchema.parse(input));
  });
  handle(SAVE_SETTINGS_CHANNEL, async (input: unknown) => {
    const saved = await settings.save(input);
    if (!lifecycle.quitting) discord.setEnabled(saved.discordRpcEnabled);
    const previousDictation = current.dictation;
    current = saved;
    await dictation.configure(previousDictation, current.dictation);
    applyWindowSurface(saved);
    return saved;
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
  // File tools and Git share the local write queue. Push does not hold it.
  let writes = Promise.resolve();
  function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const result = writes.then(task);
    writes = result.then(() => undefined, () => undefined);
    return result;
  }
  registerGitIpc(handle, workspace, enqueueWrite);
  registerWorkspaceIpc(handle, workspace, window, withNativeDialog, discord);
  registerSkillsIpc(handle, workspace, window, withNativeDialog, skillsStore, () => current.projectRulesEnabled);

  const chat = registerChatIpc(handle, main, {
    lifecycle, runtime, workspace, account, discord, skillsStore, environment,
    withNativeDialog, enqueueWrite, publishTitle, notifyHistoryError,
    settings: () => current,
    get billing() { return providerIpc.billing; },
  });
  const updates = await registerUpdates(handle, main, withNativeDialog, () => lifecycle.quitting, chat.busy);
  registerLifecycle(main, lifecycle, {
    dictation, whisperModels, discord, chat, notifyHistoryError,
    closeBilling: providerIpc.close, finishShutdown: updates.finishShutdown,
  });
  registerDictationIpc(handle, dictation, whisperModels, () => current.dictation, () => lifecycle.quitting);
  handle(COPY_TEXT_CHANNEL, (text: unknown) => {
    if (typeof text !== 'string' || text.length > 8 * 1024 ** 2) throw new Error('Некорректный текст для копирования.');
    clipboard.writeText(text);
  });
  handle(PASTE_ATTACHMENTS_CHANNEL, () => {
    if (!window.isFocused()) throw new Error('Окно не активно');
    return readClipboardAttachments();
  });
  handle(OPEN_MESSAGE_LINK_CHANNEL, async (input: unknown) => {
    const url = parseMessageLink(input);
    if (!url) throw new Error('Недопустимая ссылка');
    await shell.openExternal(url.href);
  });

  await window.loadURL(rendererUrl);
  if (!lifecycle.quitting) dictation.preloadOnStartup(current.dictation);
}).catch((error: unknown) => {
  console.error('Не удалось запустить Amadeus:', error);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());
