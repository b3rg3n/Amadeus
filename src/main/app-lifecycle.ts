import { app } from 'electron';
import { DICTATION_SHUTDOWN_CHANNEL } from '../shared/amadeus';
import type { MainWindow } from './main-window';
import type { Dictation } from './dictation';
import type { WhisperModels } from './whisper-models';
import type { DiscordRpc } from './discord-rpc';

export function createLifecycle() {
  let background = new AbortController();
  let rendererGeneration = 0;
  let quitting = false;
  function interruptBackground() {
    rendererGeneration++;
    background.abort();
    background = new AbortController();
  }
  return {
    get quitting() { return quitting; },
    get generation() { return rendererGeneration; },
    get signal() { return background.signal; },
    interruptBackground,
    beginQuit() { quitting = true; },
  };
}

export type Lifecycle = ReturnType<typeof createLifecycle>;

interface ShutdownServices {
  dictation: Dictation;
  whisperModels: WhisperModels;
  discord: DiscordRpc;
  chat: { busy(): boolean; interrupt(): Promise<unknown> };
  closeBilling(): void;
  notifyHistoryError(): void;
  finishShutdown(success: boolean): void;
}

export function registerLifecycle(main: MainWindow, lifecycle: Lifecycle, services: ShutdownServices) {
  const { window: { webContents }, canSendEvent } = main;
  const { dictation, whisperModels, discord, chat, notifyHistoryError } = services;
  let quitReady = false;
  webContents.on('render-process-gone', () => {
    void dictation.cancel();
    void whisperModels.cancel();
    void chat.interrupt().catch(notifyHistoryError);
  });
  webContents.on('did-start-navigation', (event) => {
    if (event.isMainFrame && !event.isSameDocument) {
      void dictation.cancel();
      void whisperModels.cancel();
      if (chat.busy()) void chat.interrupt().catch(notifyHistoryError);
      else lifecycle.interruptBackground();
    }
  });
  app.on('before-quit', (event) => {
    if (quitReady) return;
    event.preventDefault();
    if (lifecycle.quitting) return;
    lifecycle.beginQuit();
    discord.setEnabled(false);
    if (canSendEvent()) webContents.send(DICTATION_SHUTDOWN_CHANNEL);
    services.closeBilling();
    void Promise.allSettled([dictation.dispose(), whisperModels.cancel(), chat.interrupt()]).then(results => {
      quitReady = true;
      if (results[2].status === 'rejected') notifyHistoryError();
      services.finishShutdown(results.every(result => result.status === 'fulfilled'));
      app.quit();
    });
  });
}
