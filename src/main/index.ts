import { devEnvironment } from './dev-environment';
import { registerAccountIpc } from './account-ipc';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { app, clipboard, dialog, safeStorage, shell } from 'electron';
import {
  GET_SYSTEM_NAME_CHANNEL,
  GET_VERSION_CHANNEL,
  LOCAL_ATTACH, LOCAL_REVOKE, PASTE_ATTACHMENTS_CHANNEL,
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
import { inspectLocal, grantLocal, revokeLocal } from './local-attachment';
import type { AttachmentBatch } from '../shared/attachment';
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

import { includeSystemRoots } from './system-roots';

if (!app.requestSingleInstanceLock()) app.exit(0);
includeSystemRoots();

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
  const account = registerAccountIpc(handle, main, {
    runtime, workspace, lifecycle, encryption, providerIpc, withNativeDialog, settings: () => current,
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
  registerDictationIpc(handle, dictation, whisperModels, window, withNativeDialog, () => current.dictation, () => lifecycle.quitting);
  handle(COPY_TEXT_CHANNEL, (text: unknown) => {
    if (typeof text !== 'string' || text.length > 8 * 1024 ** 2) throw new Error('Некорректный текст для копирования.');
    clipboard.writeText(text);
  });
  async function offerLocal(path: unknown): Promise<AttachmentBatch> {
    try {
      if (!window.isFocused() || typeof path !== 'string' || !path) throw Error();
      const entry = await inspectLocal(path);
      const choice = await withNativeDialog(() => dialog.showMessageBox(window, {
        type: 'question', buttons: ['Прикрепить локально', 'Отмена'], defaultId: 1, cancelId: 1,
        message: 'Вложения превышают лимит 40 МиБ',
        detail: `${path} (${(entry.size / 1048576).toFixed(1)} МиБ)\n\nФайл останется на устройстве. Модель сможет искать и читать текст по частям в рамках одного запроса. Все запрошенные фрагменты получит выбранный провайдер. После перезапуска файл нужно выбрать заново.`,
      }));
      return { files: choice.response === 0 ? [grantLocal(entry)] : [], errors: [] };
    } catch { return { files: [], errors: ['Не удалось прикрепить локально. Выберите обычный текстовый файл UTF-8.'] }; }
  }
  handle(LOCAL_ATTACH, offerLocal);
  handle(LOCAL_REVOKE, (id: unknown) => { if (typeof id === 'string') revokeLocal(id); });
  handle(PASTE_ATTACHMENTS_CHANNEL, () => {
    if (!window.isFocused()) throw new Error('Окно не активно');
    return readClipboardAttachments(offerLocal);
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
