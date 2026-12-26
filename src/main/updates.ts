import type { AppUpdater } from 'electron-updater';
import type { UpdateState } from '../shared/amadeus';

export function updates(client: AppUpdater, publish: (state: UpdateState) => void) {
  client.autoDownload = false;
  client.autoInstallOnAppQuit = false;
  client.allowPrerelease = false;
  client.allowDowngrade = false;
  let state: UpdateState = { phase: 'idle' };
  function set(next: UpdateState) {
    state = next;
    publish(state);
  }
  // checkForUpdates/downloadUpdate reject as well as emitting error.
  client.on('error', error => console.warn('Update:', error.message));
  client.on('download-progress', ({ percent }) => {
    const progress = Math.floor(percent);
    if (state.phase === 'downloading' && Number.isFinite(progress) && state.progress !== progress)
      set({ ...state, progress });
  });
  return {
    current: () => state,
    async check(background = false) {
      if (!['idle', 'latest', 'error'].includes(state.phase)) return;
      set({ phase: 'checking' });
      try {
        const result = await client.checkForUpdates();
        if (!result) throw Error();
        if (result.isUpdateAvailable) set({ phase: 'available', version: result.updateInfo.version });
        else set({ phase: background ? 'idle' : 'latest' });
      } catch {
        set({ phase: background ? 'idle' : 'error' });
      }
    },
    async download() {
      if (state.phase !== 'available') return;
      const { version } = state;
      set({ phase: 'downloading', version });
      try {
        await client.downloadUpdate();
        set({ phase: 'ready', version });
      } catch {
        set({ phase: 'error' });
      }
    },
    install() {
      if (state.phase === 'ready') client.quitAndInstall(true, true);
    },
  };
}
