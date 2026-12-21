import { contextBridge, ipcRenderer } from 'electron';
import {
  GET_VERSION_CHANNEL,
  LOAD_SETTINGS_CHANNEL,
  SAVE_SETTINGS_CHANNEL,
  SUPPORTS_SYSTEM_BACKGROUND_CHANNEL,
  type AmadeusApi,
} from '../shared/amadeus';

const amadeus: AmadeusApi = {
  getVersion: () => ipcRenderer.invoke(GET_VERSION_CHANNEL),
  loadSettings: () => ipcRenderer.invoke(LOAD_SETTINGS_CHANNEL),
  saveSettings: (settings) => ipcRenderer.invoke(SAVE_SETTINGS_CHANNEL, settings),
  supportsSystemBackground: () => ipcRenderer.invoke(SUPPORTS_SYSTEM_BACKGROUND_CHANNEL),
};

contextBridge.exposeInMainWorld('amadeus', amadeus);
