import { contextBridge, ipcRenderer } from 'electron';
import {
  GET_VERSION_CHANNEL,
  LOAD_SETTINGS_CHANNEL,
  SAVE_SETTINGS_CHANNEL,
  type AmadeusApi,
} from '../shared/amadeus';

const amadeus: AmadeusApi = {
  getVersion: () => ipcRenderer.invoke(GET_VERSION_CHANNEL),
  loadSettings: () => ipcRenderer.invoke(LOAD_SETTINGS_CHANNEL),
  saveSettings: (settings) => ipcRenderer.invoke(SAVE_SETTINGS_CHANNEL, settings),
};

contextBridge.exposeInMainWorld('amadeus', amadeus);
