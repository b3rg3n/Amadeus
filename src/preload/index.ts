import { contextBridge, ipcRenderer } from 'electron';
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
  type AmadeusApi,
} from '../shared/amadeus';
import type { ChatEvent } from '../shared/chat';
import type { PlusVibeBilling } from '../shared/plusvibe-billing';

const amadeus: AmadeusApi = {
  getVersion: () => ipcRenderer.invoke(GET_VERSION_CHANNEL),
  loadSettings: () => ipcRenderer.invoke(LOAD_SETTINGS_CHANNEL),
  saveSettings: (settings) => ipcRenderer.invoke(SAVE_SETTINGS_CHANNEL, settings),
  supportsSystemBackground: () => ipcRenderer.invoke(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL),
  loadPlusVibeConnection: () => ipcRenderer.invoke(LOAD_PLUSVIBE_CONNECTION_CHANNEL),
  savePlusVibeKey: (key) => ipcRenderer.invoke(SAVE_PLUSVIBE_KEY_CHANNEL, key),
  removePlusVibeKey: () => ipcRenderer.invoke(REMOVE_PLUSVIBE_KEY_CHANNEL),
  listPlusVibeModels: () => ipcRenderer.invoke(LIST_PLUSVIBE_MODELS_CHANNEL),
  listPlusVibePricing: () => ipcRenderer.invoke(LIST_PLUSVIBE_PRICING_CHANNEL),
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
  stopChat: (ids) => ipcRenderer.invoke(STOP_CHAT_CHANNEL, ids),
  decideEdit: (input) => ipcRenderer.invoke(DECIDE_EDIT_CHANNEL, input),
  openMessageLink: (url) => ipcRenderer.invoke(OPEN_MESSAGE_LINK_CHANNEL, url),
  loadWorkspace: () => ipcRenderer.invoke(LOAD_WORKSPACE_CHANNEL),
  openProject: () => ipcRenderer.invoke(OPEN_PROJECT_CHANNEL),
  selectWorkspace: (selection) => ipcRenderer.invoke(SELECT_WORKSPACE_CHANNEL, selection),
  createSession: (projectId) => ipcRenderer.invoke(CREATE_SESSION_CHANNEL, projectId),
  renameSession: (sessionId, title) => ipcRenderer.invoke(RENAME_SESSION_CHANNEL, { sessionId, title }),
  deleteSession: (sessionId) => ipcRenderer.invoke(DELETE_SESSION_CHANNEL, sessionId),
  onHistoryError(listener) {
    const handler = () => listener();
    ipcRenderer.on(HISTORY_ERROR_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(HISTORY_ERROR_CHANNEL, handler); };
  },
  onChatEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: ChatEvent) => listener(payload);
    ipcRenderer.on(CHAT_EVENT_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(CHAT_EVENT_CHANNEL, handler); };
  },
};

contextBridge.exposeInMainWorld('amadeus', amadeus);
