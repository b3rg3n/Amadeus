import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { dictationSettingsSchema } from '../shared/dictation';
import { Dictation } from './dictation';
import { WhisperModels } from './whisper-models';

const bundle = process.env.MAC_WHISPER_BUNDLE;
it.skipIf(!bundle)('распознаёт речь из примера whisper.cpp движком из DMG', async () => {
  const temp = process.env.RUNNER_TEMP!;
  const source = await readFile(join(temp, 'jfk.wav'));
  // Drop any LIST metadata between the PCM format and data chunks.
  const offset = source.indexOf('data', 36);
  expect(offset).toBeGreaterThanOrEqual(36);
  const wav = Buffer.concat([source.subarray(0, 36), source.subarray(offset, offset + 8 + source.readUInt32LE(offset + 4))]);
  wav.writeUInt32LE(wav.length - 8, 4);
  const audio = Uint8Array.from(wav).buffer;
  const models = new WhisperModels(bundle!, temp, () => {});
  const engine = new Dictation(bundle!, models, () => {});
  try {
    expect(await engine.available()).toBe(true);
    const settings = dictationSettingsSchema.parse({ enabled: true, model: 'base-q5_1', language: 'en',
      terms: '', device: 'cpu', keepLoaded: false });
    const first = await engine.transcribe(audio, settings);
    expect(first.text).toMatch(/country/i);
    expect(first.stats.backend).toBe('cpu');
    expect(engine.getStatus().phase).toBe('unloaded');
    const auto = { ...settings, device: 'auto' as const, keepLoaded: true };
    const second = await engine.transcribe(audio, auto);
    expect(second.text).toMatch(/country/i);
    console.log('Whisper auto:', second.stats.backend, 'fallback:', second.stats.fallback);
    expect((await engine.transcribe(audio, auto)).stats.reused).toBe(true);
  } finally {
    await engine.dispose();
  }
}, 300_000);
