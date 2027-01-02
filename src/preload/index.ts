import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  GET_SYSTEM_NAME_CHANNEL,
  GET_VERSION_CHANNEL,
  CHAT_EVENT_CHANNEL,
  START_CHAT_CHANNEL,
  LOCAL_ATTACH, LOCAL_REVOKE, PASTE_ATTACHMENTS_CHANNEL,
  DICTATION_AVAILABLE_CHANNEL,
  TRANSCRIBE_DICTATION_CHANNEL,
  CANCEL_DICTATION_CHANNEL,
  DICTATION_HARDWARE_CHANNEL,
  WHISPER_STATUS_CHANNEL,
  GET_WHISPER_STATUS_CHANNEL,
  UNLOAD_WHISPER_CHANNEL,
  DICTATION_SHUTDOWN_CHANNEL,
  LIST_WHISPER_MODELS_CHANNEL,
  IMPORT_WHISPER_MODEL_CHANNEL,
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
  type AmadeusApi,
} from '../shared/amadeus';
import type { ChatEvent } from '../shared/chat';
import type { BillingUpdate } from '../shared/billing';

const amadeus: AmadeusApi = {
  account: input => ipcRenderer.invoke('amadeus:account', input),
  getSystemName: () => ipcRenderer.invoke(GET_SYSTEM_NAME_CHANNEL),
  update: action => ipcRenderer.invoke('amadeus:update', action),
  onUpdate(listener) {
    const handler = (_event: Electron.IpcRendererEvent, state: import('../shared/amadeus').UpdateState) => listener(state);
    ipcRenderer.on('amadeus:update-state', handler);
    return () => { ipcRenderer.removeListener('amadeus:update-state', handler); };
  },
  getVersion: () => ipcRenderer.invoke(GET_VERSION_CHANNEL),
  diagnostics: () => ipcRenderer.invoke('amadeus:diagnostics'),
  discordStatus: () => ipcRenderer.invoke(DISCORD_STATUS_CHANNEL),
  loadSettings: () => ipcRenderer.invoke(LOAD_SETTINGS_CHANNEL),
  saveSettings: (settings) => ipcRenderer.invoke(SAVE_SETTINGS_CHANNEL, settings),
  supportsSystemBackground: () => ipcRenderer.invoke(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL),
  supportsMacVibrancy: () => ipcRenderer.invoke(SUPPORTS_MAC_VIBRANCY_CHANNEL),
  previewWindowBackground: (input) => ipcRenderer.invoke(PREVIEW_WINDOW_BACKGROUND_CHANNEL, input),
  connections: () => ipcRenderer.invoke(CONNECTIONS_CHANNEL),
  saveConnection: change => ipcRenderer.invoke(SAVE_CONNECTION_CHANNEL, change),
  providerModels: id => ipcRenderer.invoke(PROVIDER_MODELS_CHANNEL, id),
  setBillingProvider: (active) => ipcRenderer.invoke(SET_BILLING_PROVIDER_CHANNEL, active),
  refreshBilling: (id) => ipcRenderer.invoke(REFRESH_BILLING_CHANNEL, id),
  listBillingHistory: (revision, query) => ipcRenderer.invoke(LIST_BILLING_HISTORY_CHANNEL, revision, query),
  onBilling(listener) {
    const handler = (_event: Electron.IpcRendererEvent, billing: BillingUpdate) => listener(billing);
    ipcRenderer.on(BILLING_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(BILLING_CHANNEL, handler); };
  },
  startChat: (request) => ipcRenderer.invoke(START_CHAT_CHANNEL, request),
  attachLocal: (file) => ipcRenderer.invoke(LOCAL_ATTACH, webUtils.getPathForFile(file)),
  revokeLocal: (id) => ipcRenderer.invoke(LOCAL_REVOKE, id),
  pasteAttachments: () => ipcRenderer.invoke(PASTE_ATTACHMENTS_CHANNEL),
  dictationAvailable: () => ipcRenderer.invoke(DICTATION_AVAILABLE_CHANNEL),
  transcribeDictation: (audio, testSettings) => ipcRenderer.invoke(TRANSCRIBE_DICTATION_CHANNEL, audio, testSettings),
  cancelDictation: () => ipcRenderer.invoke(CANCEL_DICTATION_CHANNEL),
  dictationHardware: () => ipcRenderer.invoke(DICTATION_HARDWARE_CHANNEL),
  getWhisperStatus: () => ipcRenderer.invoke(GET_WHISPER_STATUS_CHANNEL),
  onWhisperStatus: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, status: Parameters<typeof listener>[0]) => listener(status);
    ipcRenderer.on(WHISPER_STATUS_CHANNEL, receive);
    return () => ipcRenderer.removeListener(WHISPER_STATUS_CHANNEL, receive);
  },
  unloadWhisper: () => ipcRenderer.invoke(UNLOAD_WHISPER_CHANNEL),
  onDictationShutdown: (listener) => {
    const receive = () => listener();
    ipcRenderer.on(DICTATION_SHUTDOWN_CHANNEL, receive);
    return () => ipcRenderer.removeListener(DICTATION_SHUTDOWN_CHANNEL, receive);
  },
  listWhisperModels: () => ipcRenderer.invoke(LIST_WHISPER_MODELS_CHANNEL),
  importWhisperModel: (id) => ipcRenderer.invoke(IMPORT_WHISPER_MODEL_CHANNEL, id),
  downloadWhisperModel: (id) => ipcRenderer.invoke(DOWNLOAD_WHISPER_MODEL_CHANNEL, id),
  cancelWhisperDownload: () => ipcRenderer.invoke(CANCEL_WHISPER_DOWNLOAD_CHANNEL),
  deleteWhisperModel: (id) => ipcRenderer.invoke(DELETE_WHISPER_MODEL_CHANNEL, id),
  onWhisperProgress: (listener) => {
    const receive = (_event: Electron.IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value);
    ipcRenderer.on(WHISPER_PROGRESS_CHANNEL, receive);
    return () => ipcRenderer.removeListener(WHISPER_PROGRESS_CHANNEL, receive);
  },
  copyText: (text) => ipcRenderer.invoke(COPY_TEXT_CHANNEL, text),
  stopChat: (ids) => ipcRenderer.invoke(STOP_CHAT_CHANNEL, ids),
  decideEdit: (input) => ipcRenderer.invoke(DECIDE_EDIT_CHANNEL, input),
  openMessageLink: (url) => ipcRenderer.invoke(OPEN_MESSAGE_LINK_CHANNEL, url),
  repositories: id => ipcRenderer.invoke('git:repositories', id),
  gitInfo: (id, repo) => ipcRenderer.invoke('git:info', id, repo),
  gitSwitch: (id, repo, branch) => ipcRenderer.invoke('git:switch', id, repo, branch),
  gitRuns: (id, repo, branch) => ipcRenderer.invoke('git:runs', id, repo, branch),
  commitProject: (id, repo, title, push) => ipcRenderer.invoke('git:commit', id, repo, title, push),
  loadWorkspace: () => ipcRenderer.invoke(LOAD_WORKSPACE_CHANNEL),
  changeProject: input => ipcRenderer.invoke('amadeus:changeProject', input),
  openProject: () => ipcRenderer.invoke(OPEN_PROJECT_CHANNEL),
  selectWorkspace: (selection) => ipcRenderer.invoke(SELECT_WORKSPACE_CHANNEL, selection),
  createSession: (projectId) => ipcRenderer.invoke(CREATE_SESSION_CHANNEL, projectId),
  updatePreferences: (input) => ipcRenderer.invoke(UPDATE_PREFERENCES_CHANNEL, input),
  chatBackup: action => ipcRenderer.invoke('amadeus:chatBackup', action),
  renameSession: (sessionId, title) => ipcRenderer.invoke(RENAME_SESSION_CHANNEL, { sessionId, title }),
  deleteSession: (sessionId) => ipcRenderer.invoke(DELETE_SESSION_CHANNEL, sessionId),
  onSuggestion(listener) {
    const handler = (_: unknown, item: import('../shared/account').Suggestion) => listener(item);
    ipcRenderer.on('amadeus:suggestion', handler);
    return () => { ipcRenderer.removeListener('amadeus:suggestion', handler); };
  },
  onSessionTitle(listener) {
    const handler = (_event: Electron.IpcRendererEvent, id: string, title: string) => listener(id, title);
    ipcRenderer.on(SESSION_TITLE_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(SESSION_TITLE_CHANNEL, handler); };
  },
  onHistoryError(listener) {
    const handler = () => listener();
    ipcRenderer.on(HISTORY_ERROR_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(HISTORY_ERROR_CHANNEL, handler); };
  },
  onNativeDialog(listener) {
    const handler = (_event: Electron.IpcRendererEvent, open: boolean) => listener(open);
    ipcRenderer.on(NATIVE_DIALOG_CHANNEL, handler);
    return () => ipcRenderer.removeListener(NATIVE_DIALOG_CHANNEL, handler);
  },
  onChatTransfer(listener) {
    const handler = (_event: Electron.IpcRendererEvent, update: import('../shared/account').ChatTransfer) => listener(update);
    ipcRenderer.on('amadeus:chat-transfer', handler);
    return () => { ipcRenderer.removeListener('amadeus:chat-transfer', handler); };
  },
  onChatEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: ChatEvent) => listener(payload);
    ipcRenderer.on(CHAT_EVENT_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(CHAT_EVENT_CHANNEL, handler); };
  },
  skillsList: () => ipcRenderer.invoke(SKILLS_LIST_CHANNEL),
  skillsRead: (id) => ipcRenderer.invoke(SKILLS_READ_CHANNEL, id),
  skillsInstall: (id) => ipcRenderer.invoke(SKILLS_INSTALL_CHANNEL, id),
  skillsUninstall: (id) => ipcRenderer.invoke(SKILLS_UNINSTALL_CHANNEL, id),
  skillsToggle: (input) => ipcRenderer.invoke(SKILLS_TOGGLE_CHANNEL, input),
  skillsSaveCustom: (input) => ipcRenderer.invoke(SKILLS_SAVE_CUSTOM_CHANNEL, input),
  skillsPreviewImportFile: () => ipcRenderer.invoke(SKILLS_PREVIEW_IMPORT_FILE_CHANNEL),
  skillsPreviewImportUrl: (url) => ipcRenderer.invoke(SKILLS_PREVIEW_IMPORT_URL_CHANNEL, { url }),
  skillsConfirmImport: (input) => ipcRenderer.invoke(SKILLS_CONFIRM_IMPORT_CHANNEL, input),
};

contextBridge.exposeInMainWorld('amadeus', amadeus);
