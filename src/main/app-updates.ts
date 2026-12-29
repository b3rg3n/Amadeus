import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, dialog, shell } from 'electron';
import type { Handle, WithNativeDialog } from './trusted-ipc';
import type { MainWindow } from './main-window';
import { diagnostics } from './diagnostics';

export async function registerUpdates(
  handle: Handle, main: MainWindow, withNativeDialog: WithNativeDialog,
  isQuitting: () => boolean, chatBusy: () => boolean,
) {
  const { window, canSendEvent } = main;
  const { webContents } = window;
  let installing = false;
  let confirmingUpdate = false;
  const channelFile = join(app.getPath('userData'), 'update-channel');
  function readChannel() {
    try { return existsSync(channelFile) && readFileSync(channelFile, 'utf8') === 'rc' ? 'rc' : 'stable'; }
    catch { return 'stable'; }
  }
  const { packageTarget, packageUpdates } = await import('./package-updates');
  const pacman = process.platform === 'linux' && existsSync(join(process.resourcesPath, 'pacman'));
  const target = app.isPackaged && packageTarget(process.platform, process.arch, pacman);
  const notify = (state: import('../shared/amadeus').UpdateState) => {
    if (canSendEvent()) webContents.send('amadeus:update-state', state);
  };
  const saveChannel = (channel: string) => writeFileSync(channelFile, channel);
  const windowsUpdater = app.isPackaged && process.platform === 'win32' && process.arch === 'x64'
    ? (await import('./updates')).updates((await import('electron-updater')).default.autoUpdater, notify, readChannel(), saveChannel) : null;
  const packages = target ? packageUpdates(target, app.getVersion(), join(app.getPath('downloads'), 'Amadeus'),
    notify, readChannel(), saveChannel) : null;
  const updater = windowsUpdater ?? packages;
  handle('amadeus:diagnostics', () => diagnostics(updater?.current(), readChannel));
  if (updater) {
    const check = () => { if (!isQuitting()) void updater.check(true); };
    setTimeout(check, 15000).unref();
    setInterval(check, 6 * 3600000).unref();
  }
  handle('amadeus:update', async (action: unknown) => {
    if (!updater || isQuitting()) return { phase: 'disabled' };
    if ((action === 'stable' || action === 'rc') && !confirmingUpdate && !installing) await updater.change(action);
    if (action === 'check') await updater.check();
    if (action === 'download') await updater.download();
    if (action === 'install' && updater.current().phase === 'ready' && !confirmingUpdate) {
      confirmingUpdate = true;
      try {
        const busy = chatBusy();
        if (packages && !busy) {
          const mac = process.platform === 'darwin';
          const result = await withNativeDialog(() => dialog.showMessageBox(window, {
            message: `Открыть ${mac ? 'DMG' : pacman ? 'папку с пакетом pacman' : 'DEB'} Amadeus ${packages.current().version} и выйти?`,
            detail: pacman ? `В папке Загрузки → Amadeus открой терминал и выполни:\n\nsudo pacman -U ./${packages.filename()}\n\nПосле установки запусти Amadeus снова.`
              : mac ? 'После выхода перетащи Amadeus в «Программы» с заменой. Сборка без подписи Developer ID.'
              : 'Подтверди обновление в системном установщике. Если он не откроется, пакет лежит в Загрузки → Amadeus. После установки запусти приложение снова.',
            buttons: ['Позже', 'Открыть и выйти'], defaultId: 0, cancelId: 0,
          }));
          if (result.response === 1 && !isQuitting() && !chatBusy()) {
            const opened = await packages.install(async path => {
              if (isQuitting() || chatBusy()) throw Error('Busy');
              if (pacman || await shell.openPath(path)) shell.showItemInFolder(path);
            });
            if (opened && !isQuitting() && !chatBusy()) app.quit();
          }
          return { ...packages.current(), channel: packages.channel() };
        }
        const result = await withNativeDialog(() => dialog.showMessageBox(window, {
          message: busy ? 'Дождись завершения ответа.' : `Установить Amadeus ${updater.current().version}?`,
          detail: busy ? 'После этого можно будет обновить приложение.' : 'Amadeus закроется и запустится снова. Заверши диктовку и дождись окончания передачи файлов. Если ты запускаешь распакованную сборку, будет установлена отдельная версия.',
          buttons: busy ? ['Хорошо'] : ['Позже', 'Установить и перезапустить'], defaultId: 0, cancelId: 0,
        }));
        if (!busy && result.response === 1 && !isQuitting() && !chatBusy()) {
          installing = true;
          app.quit();
        }
      } finally { confirmingUpdate = false; }
    }
    return { ...updater.current(), channel: updater.channel() };
  });

  return {
    finishShutdown(success: boolean) {
      if (!installing || !windowsUpdater) return;
      if (success) windowsUpdater.install();
      else dialog.showErrorBox('Amadeus', 'Не удалось штатно завершить работу. Обновление отменено.');
    },
  };
}
