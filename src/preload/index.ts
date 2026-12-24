import { contextBridge, ipcRenderer } from 'electron';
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
  type AmadeusApi,
} from '../shared/amadeus';
import type { ChatEvent } from '../shared/chat';
import type { PlusVibeBilling } from '../shared/plusvibe-billing';

const amadeus: AmadeusApi = {
  getVersion: () => ipcRenderer.invoke(GET_VERSION_CHANNEL),
  discordStatus: () => ipcRenderer.invoke(DISCORD_STATUS_CHANNEL),
  loadSettings: () => ipcRenderer.invoke(LOAD_SETTINGS_CHANNEL),
  saveSettings: (settings) => ipcRenderer.invoke(SAVE_SETTINGS_CHANNEL, settings),
  supportsSystemBackground: () => ipcRenderer.invoke(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL),
  loadPlusVibeConnection: () => ipcRenderer.invoke(LOAD_PLUSVIBE_CONNECTION_CHANNEL),
  savePlusVibeKey: (key) => ipcRenderer.invoke(SAVE_PLUSVIBE_KEY_CHANNEL, key),
  removePlusVibeKey: () => ipcRenderer.invoke(REMOVE_PLUSVIBE_KEY_CHANNEL),
  listPlusVibeModels: () => ipcRenderer.invoke(LIST_PLUSVIBE_MODELS_CHANNEL),
  listPlusVibePricing: () => ipcRenderer.invoke(LIST_PLUSVIBE_PRICING_CHANNEL),
  polzaProfile: (key) => ipcRenderer.invoke(POLZA_PROFILE_CHANNEL, key),
  loadCompatibleProfile: () => ipcRenderer.invoke(LOAD_COMPATIBLE_PROFILE_CHANNEL),
  saveCompatibleProfile: (profile) => ipcRenderer.invoke(SAVE_COMPATIBLE_PROFILE_CHANNEL, profile),
  listCompatibleModels: (id) => ipcRenderer.invoke(LIST_COMPATIBLE_MODELS_CHANNEL, id),
  setPlusVibeBillingActive: (active) => ipcRenderer.invoke(SET_PLUSVIBE_BILLING_ACTIVE_CHANNEL, active),
  refreshPlusVibeBilling: () => ipcRenderer.invoke(REFRESH_PLUSVIBE_BILLING_CHANNEL),
  listPlusVibeGenerations: (query) => ipcRenderer.invoke(LIST_PLUSVIBE_GENERATIONS_CHANNEL, query),
  onPlusVibeBilling(listener) {
    const handler = (_event: Electron.IpcRendererEvent, billing: PlusVibeBilling | undefined) => listener(billing);
    ipcRenderer.on(PLUSVIBE_BILLING_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(PLUSVIBE_BILLING_CHANNEL, handler); };
  },
  startChat: (request) => ipcRenderer.invoke(START_CHAT_CHANNEL, request),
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
  terminal: input => ipcRenderer.invoke('editor:terminal', input),
  onTerminal: listener => {
    const handle = (_event: Electron.IpcRendererEvent, data: import('../shared/terminal').TerminalEvent) => listener(data);
    ipcRenderer.on('editor:terminal-output', handle);
    return () => { ipcRenderer.removeListener('editor:terminal-output', handle); };
  },
  listDirectory: input => ipcRenderer.invoke('editor:listDirectory', input),
  openDocument: input => ipcRenderer.invoke('editor:openDocument', input),
  commitProject: (id, title, push) => ipcRenderer.invoke('editor:commit', id, title, push),
  saveDocument: input => ipcRenderer.invoke('editor:save', input),
  trackDocuments: input => ipcRenderer.invoke('editor:track', input),
  saveCopy: text => ipcRenderer.invoke('editor:copy', text),
  onDocumentsChanged: listener => {
    const handle = (_event: Electron.IpcRendererEvent, id: string, paths: string[], agent: boolean) => listener(id, paths, agent);
    ipcRenderer.on('editor:changed', handle);
    return () => { ipcRenderer.removeListener('editor:changed', handle); };
  },
  editorPrompt: (path, normalize) => ipcRenderer.invoke('editor:prompt', path, normalize),
  loadWorkspace: () => ipcRenderer.invoke(LOAD_WORKSPACE_CHANNEL),
  openProject: () => ipcRenderer.invoke(OPEN_PROJECT_CHANNEL),
  selectWorkspace: (selection) => ipcRenderer.invoke(SELECT_WORKSPACE_CHANNEL, selection),
  createSession: (projectId) => ipcRenderer.invoke(CREATE_SESSION_CHANNEL, projectId),
  updatePreferences: (input) => ipcRenderer.invoke(UPDATE_PREFERENCES_CHANNEL, input),
  renameSession: (sessionId, title) => ipcRenderer.invoke(RENAME_SESSION_CHANNEL, { sessionId, title }),
  deleteSession: (sessionId) => ipcRenderer.invoke(DELETE_SESSION_CHANNEL, sessionId),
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
  onChatEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: ChatEvent) => listener(payload);
    ipcRenderer.on(CHAT_EVENT_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(CHAT_EVENT_CHANNEL, handler); };
  },
};

contextBridge.exposeInMainWorld('amadeus', amadeus);
