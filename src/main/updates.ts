import type { AppUpdater } from 'electron-updater';
import type { UpdateState } from '../shared/amadeus';

// Keep raw HTTP errors (including signed URLs and response bodies) out of IPC.
function reason(error: unknown): NonNullable<UpdateState['reason']> {
  const { code, statusCode, message } = (error ?? {}) as NodeJS.ErrnoException & { statusCode?: number };
  const text = `${code ?? ''} ${String(message ?? error).slice(0, 500)}`;
  if (/ENOSPC|DISK_FULL/i.test(text)) return 'space';
  if (/EPERM|EACCES/i.test(text)) return 'access';
  if (/checksum|sha512 mismatch|sha256 mismatch/i.test(text)) return 'integrity';
  if (statusCode === 404 || /\b404\b|ERR_UPDATER_(NO_PUBLISHED_VERSIONS|CHANNEL_FILE_NOT_FOUND)/i.test(text)) return 'missing';
  if (/ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|ERR_(INTERNET|NETWORK|CONNECTION|NAME_NOT_RESOLVED|TIMED_OUT)/i.test(text)) return 'network';
  return 'unknown';
}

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
      if (background && state.phase === 'error') return;
      if (!['idle', 'latest', 'error'].includes(state.phase)) return;
      set({ phase: 'checking' });
      try {
        const result = await client.checkForUpdates();
        if (!result) throw Error();
        if (result.isUpdateAvailable) set({ phase: 'available', version: result.updateInfo.version });
        else set({ phase: background ? 'idle' : 'latest' });
      } catch (error) {
        set(background ? { phase: 'idle' } : { phase: 'error', reason: reason(error) });
      }
    },
    async download() {
      if (state.phase !== 'available' && !(state.phase === 'error' && state.version)) return;
      const { version } = state;
      set({ phase: 'downloading', version });
      try {
        await client.downloadUpdate();
        set({ phase: 'ready', version });
      } catch (error) {
        const failure = reason(error);
        // Refresh metadata for missing or invalid artifacts instead of retrying stale URLs.
        const retry = failure === 'network' || failure === 'space' || failure === 'access';
        set({ phase: 'error', reason: failure, version: retry ? version : undefined });
      }
    },
    install() {
      if (state.phase === 'ready') client.quitAndInstall(true, true);
    },
  };
}
