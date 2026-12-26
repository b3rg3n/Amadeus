import { EventEmitter } from 'node:events';
import type { AppUpdater } from 'electron-updater';
import { expect, it, vi } from 'vitest';
import { updates } from './updates';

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

function setup() {
  const client = Object.assign(new EventEmitter(), {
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
