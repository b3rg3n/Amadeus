import { dialog, type BrowserWindow } from 'electron';
import {
  DICTATION_AVAILABLE_CHANNEL,
  TRANSCRIBE_DICTATION_CHANNEL,
  CANCEL_DICTATION_CHANNEL,
  DICTATION_HARDWARE_CHANNEL,
  WHISPER_STATUS_CHANNEL,
  GET_WHISPER_STATUS_CHANNEL,
  UNLOAD_WHISPER_CHANNEL,
  LIST_WHISPER_MODELS_CHANNEL,
  IMPORT_WHISPER_MODEL_CHANNEL,
  DOWNLOAD_WHISPER_MODEL_CHANNEL,
  CANCEL_WHISPER_DOWNLOAD_CHANNEL,
  DELETE_WHISPER_MODEL_CHANNEL,
} from '../shared/amadeus';
import { dictationSettingsSchema, modelIdSchema, type DictationSettings } from '../shared/dictation';
import type { Dictation } from './dictation';
import type { WhisperModels } from './whisper-models';
import type { Handle, WithNativeDialog } from './trusted-ipc';

export function registerDictationIpc(
  handle: Handle, dictation: Dictation, whisperModels: WhisperModels,
  window: BrowserWindow, withNativeDialog: WithNativeDialog,
  getSettings: () => DictationSettings, isQuitting: () => boolean,
) {
  handle(DICTATION_AVAILABLE_CHANNEL, () => {
    return dictation.available();
  });
  handle(TRANSCRIBE_DICTATION_CHANNEL, (audio: unknown, testSettings?: unknown) => {
    const savedDictation = getSettings();
    const config = testSettings === undefined ? savedDictation : dictationSettingsSchema.parse(testSettings);
    if (isQuitting()) throw new Error('Приложение закрывается.');
    return dictation.transcribe(audio, { ...config, keepLoaded: config.keepLoaded && savedDictation.enabled && savedDictation.keepLoaded });
  });
  handle(CANCEL_DICTATION_CHANNEL, () => {
    return dictation.cancel();
  });
  handle(DICTATION_HARDWARE_CHANNEL, () => {
    return dictation.hardware();
  });
  handle(GET_WHISPER_STATUS_CHANNEL, () => {
    return dictation.getStatus();
  });
  handle(UNLOAD_WHISPER_CHANNEL, () => {
    if (!isQuitting()) return dictation.unload();
  });
  handle(LIST_WHISPER_MODELS_CHANNEL, () => {
    return whisperModels.list();
  });
  handle(IMPORT_WHISPER_MODEL_CHANNEL, async (input: unknown) => {
    const id = modelIdSchema.parse(input);
    if (isQuitting()) return;
    const result = await withNativeDialog(() => dialog.showOpenDialog(window, {
      title: `Установить ggml-${id}.bin`, properties: ['openFile'],
      filters: [{ name: 'Whisper.cpp (GGML)', extensions: ['bin'] }],
    }));
    if (result.canceled || !result.filePaths[0] || isQuitting()) return;
    await whisperModels.start(id, result.filePaths[0]);
  });
  handle(DOWNLOAD_WHISPER_MODEL_CHANNEL, (id: unknown) => {
    if (isQuitting()) throw new Error('Приложение закрывается.');
    return whisperModels.start(modelIdSchema.parse(id));
  });
  handle(CANCEL_WHISPER_DOWNLOAD_CHANNEL, () => {
    return whisperModels.cancel();
  });
  handle(DELETE_WHISPER_MODEL_CHANNEL, (input: unknown) => {
    const id = modelIdSchema.parse(input);
    if (isQuitting()) throw new Error('Приложение закрывается.');
    return dictation.removeModel(id);
  });
}
