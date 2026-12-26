import type { AppUpdater } from 'electron-updater';
import type { UpdateState } from '../shared/amadeus';

// Keep raw HTTP errors (including signed URLs and response bodies) out of IPC.
export function reason(error: unknown): NonNullable<UpdateState['reason']> {
  const { code, statusCode, message } = (error ?? {}) as NodeJS.ErrnoException & { statusCode?: number };
  const text = `${code ?? ''} ${String(message ?? error).slice(0, 500)}`;
  if (text.includes('ERR_RELEASE_RATE_LIMIT')) return 'rateLimit';
  if (/fetch failed|TimeoutError|operation was aborted due to timeout/i.test(text)) return 'network';
  if (/ENOSPC|DISK_FULL/i.test(text)) return 'space';
  if (/EPERM|EACCES/i.test(text)) return 'access';
  if (/checksum|sha512 mismatch|sha256 mismatch/i.test(text)) return 'integrity';
  if (statusCode === 404 || /\b404\b|ERR_UPDATER_(NO_PUBLISHED_VERSIONS|CHANNEL_FILE_NOT_FOUND)/i.test(text)) return 'missing';
  if (/ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|ERR_(INTERNET|NETWORK|CONNECTION|NAME_NOT_RESOLVED|TIMED_OUT)/i.test(text)) return 'network';
  return 'unknown';
}

import { compareWindowsVersions, previewVersion, stableFeed, windowsFeed } from './windows-feed';

export function updates(client: AppUpdater, publish: (state: UpdateState) => void,
  initial: 'stable' | 'rc' = 'stable', save = (_channel: 'stable' | 'rc') => {}, resolve = previewVersion) {
  let channel = initial;
  client.autoDownload = false;
  client.autoInstallOnAppQuit = false;
  client.allowPrerelease = false;
  client.allowDowngrade = false;
  let state: UpdateState = { phase: 'idle' };
  function set(next: UpdateState) {
    state = next;
    publish({ ...state, channel });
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
    channel: () => channel,
    async change(next: 'stable' | 'rc') {
      if (next === channel || ['checking', 'downloading'].includes(state.phase)) return;
      save(next);
      channel = next;
      set({ phase: 'idle' });
      await this.check();
    },
    async check(background = false) {
      if (background && state.phase === 'error') return;
      if (!['idle', 'latest', 'error'].includes(state.phase)) return;
      set({ phase: 'checking' });
      try {
        const target = channel === 'rc' ? await resolve() : undefined;
        client.allowPrerelease = channel === 'rc';
        client.setFeedURL(target ? windowsFeed(target) : stableFeed);
        if (target && compareWindowsVersions(target, client.currentVersion.version) <= 0) {
          set({ phase: background ? 'idle' : 'latest' });
          return;
        }
        // Only permit SemVer's lexical rc9 -> rc10 inversion for a numerically
        // newer pinned target. Never offer a manifest with a different version.
        client.allowDowngrade = !!target && client.currentVersion.compare(target) > 0;
        const result = await client.checkForUpdates().finally(() => { client.allowDowngrade = false; });
        if (!result) throw Error();
        if (target ? result.updateInfo.version !== target : !/^\d+\.\d+\.\d+$/.test(result.updateInfo.version))
          throw Error('Invalid update checksum or version');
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
