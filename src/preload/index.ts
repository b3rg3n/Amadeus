import { contextBridge, ipcRenderer } from 'electron';
import { GET_VERSION_CHANNEL, type AmadeusApi } from '../shared/amadeus';

const amadeus: AmadeusApi = {
  getVersion: () => ipcRenderer.invoke(GET_VERSION_CHANNEL),
};

contextBridge.exposeInMainWorld('amadeus', amadeus);
