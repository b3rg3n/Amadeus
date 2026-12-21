import { contextBridge, ipcRenderer } from 'electron';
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
  type AmadeusApi,
} from '../shared/amadeus';
import type { ChatEvent } from '../shared/chat';

const amadeus: AmadeusApi = {
  getVersion: () => ipcRenderer.invoke(GET_VERSION_CHANNEL),
  loadSettings: () => ipcRenderer.invoke(LOAD_SETTINGS_CHANNEL),
  saveSettings: (settings) => ipcRenderer.invoke(SAVE_SETTINGS_CHANNEL, settings),
  supportsSystemBackground: () => ipcRenderer.invoke(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL),
  loadPlusVibeConnection: () => ipcRenderer.invoke(LOAD_PLUSVIBE_CONNECTION_CHANNEL),
  savePlusVibeKey: (key) => ipcRenderer.invoke(SAVE_PLUSVIBE_KEY_CHANNEL, key),
  removePlusVibeKey: () => ipcRenderer.invoke(REMOVE_PLUSVIBE_KEY_CHANNEL),
  listPlusVibeModels: () => ipcRenderer.invoke(LIST_PLUSVIBE_MODELS_CHANNEL),
  startChat: (request) => ipcRenderer.invoke(START_CHAT_CHANNEL, request),
  stopChat: (ids) => ipcRenderer.invoke(STOP_CHAT_CHANNEL, ids),
  openMessageLink: (url) => ipcRenderer.invoke(OPEN_MESSAGE_LINK_CHANNEL, url),
  onChatEvent(listener) {
    const handler = (_event: Electron.IpcRendererEvent, payload: ChatEvent) => listener(payload);
    ipcRenderer.on(CHAT_EVENT_CHANNEL, handler);
    return () => { ipcRenderer.removeListener(CHAT_EVENT_CHANNEL, handler); };
  },
};

contextBridge.exposeInMainWorld('amadeus', amadeus);
