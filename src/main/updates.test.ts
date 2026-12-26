import { EventEmitter } from 'node:events';
import type { AppUpdater } from 'electron-updater';
import { expect, it, vi } from 'vitest';
import { updates } from './updates';
import { latestWindowsVersion, windowsFeed } from './windows-feed';

it('ignores Mac, drafts and incomplete RC bundles and orders RC numbers before stable', () => {
  function release(version: string, prerelease = true) {
    const exe = `Amadeus-Setup-${version}-x64.exe`;
    return { tag_name: (prerelease ? 'windows-v' : 'v') + version, draft: false, prerelease,
      assets: [exe, exe + '.blockmap', 'latest.yml'].map(name => ({ name })) };
  }
  const releases = [release('1.0.0-rc9'), release('1.0.0-rc10'), release('0.9.9', false),
    { ...release('1.0.0-rc11'), assets: [] }, { ...release('1.0.0-rc12'), draft: true },
    { ...release('1.0.0-rc13'), tag_name: 'macos-v1.0.0-rc13' }];
  expect(latestWindowsVersion(releases)).toBe('1.0.0-rc10');
  expect(latestWindowsVersion([...releases, release('1.0.0', false)])).toBe('1.0.0');
});

it('pins the selected RC; switching to stable clears a ready preview', async () => {
  const { client } = setup();
  const save = vi.fn();
  const ota = updates(client as unknown as AppUpdater, vi.fn(), 'stable', save, async () => '1.0.0-rc8');
  client.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: true, updateInfo: { version: '1.0.0-rc8' } });
  await ota.change('rc');
  expect(save).toHaveBeenCalledWith('rc');
  expect(client.setFeedURL).toHaveBeenCalledWith(windowsFeed('1.0.0-rc8'));
  await ota.download();
  expect(ota.current().phase).toBe('ready');
  await ota.change('stable');
  ota.install();
  expect(client.quitAndInstall).not.toHaveBeenCalled();
  expect(ota.current().version).toBe('1.0.0');
});

it.each(['1.0.0-rc12', '1.0.0'])('offers %s from rc11 without enabling downgrades', async version => {
  const { client } = setup();
  client.currentVersion.version = '1.0.0-rc11';
  const app = client as unknown as AppUpdater;
  const ota = updates(app, vi.fn(), 'rc', vi.fn(), async () => version);
  client.checkForUpdates.mockImplementationOnce(async () => ({ isUpdateAvailable: !app.allowDowngrade, updateInfo: { version } }));
  await ota.check();
  expect(ota.current()).toMatchObject({ phase: 'available', version });
  expect(client.setFeedURL).toHaveBeenCalledWith(windowsFeed(version));
});

it('rejects a different manifest and skips older releases', async () => {
  const { client } = setup();
  const resolve = vi.fn().mockResolvedValueOnce('1.0.0-rc8').mockResolvedValueOnce('0.9.9');
  const ota = updates(client as unknown as AppUpdater, vi.fn(), 'rc', vi.fn(), resolve);
  await ota.check();
  expect(ota.current().reason).toBe('integrity');
  await ota.download();
  expect(client.downloadUpdate).not.toHaveBeenCalled();
  await ota.check();
  expect(ota.current().phase).toBe('latest');
  expect(client.checkForUpdates).toHaveBeenCalledTimes(1);
});

it.each([['net::ERR_INTERNET_DISCONNECTED', 'network'], ['ENOSPC', 'space'], ['EACCES', 'access']])(
  'keeps the download available after %s without retrying automatically', async (message, reason) => {
    const { client, ota } = setup();
    await ota.check();
    client.downloadUpdate.mockRejectedValueOnce(Error(message));
    await ota.download();
    await ota.check(true);
    expect(ota.current()).toEqual({ phase: 'error', version: '1.0.0', reason });
    expect(client.downloadUpdate).toHaveBeenCalledTimes(1);
    await ota.download();
    expect(ota.current().phase).toBe('ready');
    expect(client.checkForUpdates).toHaveBeenCalledTimes(1);
  },
);

it.each([['404', 'missing'], ['sha512 checksum mismatch', 'integrity']])(
  'requires new metadata after %s and does not expose raw errors', async (message, reason) => {
    const { client, ota } = setup();
    await ota.check();
    client.downloadUpdate.mockRejectedValueOnce(Error(`${message} private-url`));
    await ota.download();
    await ota.download();
    expect(client.downloadUpdate).toHaveBeenCalledTimes(1);
    expect(ota.current()).toEqual({ phase: 'error', reason });
  },
);

it.each(['1.0.0-rc10', '1.0.0-rc11'])('limits the rc9 SemVer exception to the pinned %s check', async version => {
  const { client } = setup();
  client.currentVersion = { version: '1.0.0-rc9', compare: () => 1 };
  const app = client as unknown as AppUpdater;
  const ota = updates(app, vi.fn(), 'rc', vi.fn(), async () => version);
  client.checkForUpdates.mockImplementationOnce(async () => ({ isUpdateAvailable: app.allowDowngrade, updateInfo: { version } }));
  await ota.check();
  expect(client.setFeedURL).toHaveBeenCalledWith(windowsFeed(version));
  expect(ota.current()).toEqual({ phase: 'available', version });
  expect(app.allowDowngrade).toBe(false);
});

it.each([['ERR_RELEASE_RATE_LIMIT', 'rateLimit'], ['fetch failed', 'network']])('reports RC feed failure %s', async (message, reason) => {
  const { client } = setup();
  const ota = updates(client as unknown as AppUpdater, vi.fn(), 'rc', vi.fn(), async () => { throw Error(message); });
  await ota.check();
  expect(ota.current()).toEqual({ phase: 'error', reason });
  expect(client.checkForUpdates).not.toHaveBeenCalled();
});

function setup() {
  const client = Object.assign(new EventEmitter(), {
    setFeedURL: vi.fn(), currentVersion: { version: '1.0.0-rc7', compare: (): number => -1 },
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: true, updateInfo: { version: '1.0.0' } })),
    downloadUpdate: vi.fn(async () => ['setup.exe']), quitAndInstall: vi.fn(),
    autoDownload: true, autoInstallOnAppQuit: true,
  });
  return { client, ota: updates(client as unknown as AppUpdater, vi.fn()) };
}

it('only downloads on request, serializes operations and waits for explicit install', async () => {
  const { client, ota } = setup();
  await Promise.all([ota.check(true), ota.check()]);
  expect(client.checkForUpdates).toHaveBeenCalledTimes(1);
  expect(client.autoDownload || client.autoInstallOnAppQuit).toBe(false);
  expect(client.downloadUpdate).not.toHaveBeenCalled();
  const download = ota.download();
  void ota.download();
  client.emit('download-progress', { percent: 65.2 });
  expect(ota.current().progress).toBe(65);
  ota.install();
  await download;
  await ota.check(true);
  expect(client.downloadUpdate).toHaveBeenCalledTimes(1);
  expect(client.quitAndInstall).not.toHaveBeenCalled();
  ota.install();
  expect(client.quitAndInstall).toHaveBeenCalledWith(true, true);
});

it('does not install failed downloads and allows retry', async () => {
  const { client, ota } = setup();
  client.downloadUpdate.mockRejectedValueOnce(Error('checksum'));
  await ota.check();
  await ota.download();
  ota.install();
  expect(client.quitAndInstall).not.toHaveBeenCalled();
  expect(ota.current().phase).toBe('error');
  await ota.check();
  await ota.download();
  expect(ota.current().phase).toBe('ready');
});

it('keeps offline background checks quiet and reports manual results', async () => {
  const { client, ota } = setup();
  client.checkForUpdates.mockRejectedValueOnce(Error()).mockRejectedValueOnce(Error());
  await ota.check(true);
  expect(ota.current().phase).toBe('idle');
  await ota.check();
  expect(ota.current().phase).toBe('error');
  client.checkForUpdates.mockResolvedValueOnce({ isUpdateAvailable: false, updateInfo: { version: '0.9.7' } });
  await ota.check();
  expect(ota.current().phase).toBe('latest');
});
