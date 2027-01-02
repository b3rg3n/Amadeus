import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whisperModels } from '../shared/dictation';
import { verifyModel, WhisperModels } from './whisper-models';

describe('Файлы модели Whisper', () => {
  let root: string;
  let bundled: string;
  let user: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'amadeus-model-test-'));
    bundled = join(root, 'bundled');
    user = join(root, 'user');
    await Promise.all([mkdir(bundled), mkdir(user)]);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('обнаруживает встроенные, установленные, отсутствующие и обрезанные модели', async () => {
    const base = join(bundled, 'ggml-base-q5_1.bin');
    await writeFile(base, '');
    await truncate(base, whisperModels['base-q5_1'].bytes);
    const small = join(user, 'ggml-small-q5_1.bin');
    await writeFile(small, '');
    await truncate(small, whisperModels['small-q5_1'].bytes);
    await writeFile(join(user, 'ggml-medium-q5_0.bin'), 'bad');
    const models = new WhisperModels(bundled, user, () => {});
    expect(await models.list()).toMatchObject({ 'base-q5_1': 'installed', 'small-q5_1': 'installed', 'medium-q5_0': 'damaged', medium: 'missing' });
  });

  it('проверяет локальный файл, устанавливает копию без сети и сохраняет оригинал', async () => {
    const source = join(root, 'моя модель.bin');
    const fetchModel = vi.fn();
    const progress = vi.fn();
    const models = new WhisperModels(bundled, user, progress, fetchModel);
    const original = whisperModels.small;
    const sha256 = createHash('sha256').update('model').digest('hex');
    whisperModels.small = { ...original, bytes: 5, sha256 };
    try {
      await writeFile(source, 'bad');
      await expect(models.start('small', source)).rejects.toThrow('ggml-small.bin');
      await writeFile(source, 'other');
      await expect(models.start('small', source)).rejects.toThrow('SHA-256');
      expect(await readdir(user)).toEqual([]);
      await writeFile(source, 'model');
      await models.start('small', source);
      expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'small', received: 5 }));
      expect((await models.list()).small).toBe('installed');
      expect(await verifyModel(join(user, 'ggml-small.bin'), whisperModels.small)).toBe(true);
      await models.remove('small');
      expect(await verifyModel(source, whisperModels.small)).toBe(true);
      expect(fetchModel).not.toHaveBeenCalled();
    } finally {
      whisperModels.small = original;
    }
  });

  it('сверяет и размер, и SHA-256', async () => {
    const path = join(user, 'test.bin');
    const data = 'model';
    const sha256 = createHash('sha256').update(data).digest('hex');
    await writeFile(path, data);
    await expect(verifyModel(path, { bytes: 5, sha256 })).resolves.toBe(true);
    await expect(verifyModel(path, { bytes: 6, sha256 })).resolves.toBe(false);
    await writeFile(path, 'other');
    await expect(verifyModel(path, { bytes: 5, sha256 })).resolves.toBe(false);
  });

  it('удаляет повреждённую пользовательскую модель и не запускает её', async () => {
    await writeFile(join(user, 'ggml-small-q5_1.bin'), 'bad');
    const models = new WhisperModels(bundled, user, () => {});
    const run = vi.fn();
    await expect(models.withModel('small-q5_1', new AbortController().signal, run)).rejects.toThrow('Модель повреждена');
    expect(run).not.toHaveBeenCalled();
    expect(await readdir(user)).toEqual([]);
    expect((await models.list())['small-q5_1']).toBe('damaged');
  });

  it('очищает неполную загрузку и позволяет повторить попытку', async () => {
    const response = vi.fn(async () => new Response('bad'));
    const models = new WhisperModels(bundled, user, () => {}, response);
    await expect(models.start('small-q5_1')).rejects.toThrow('SHA-256');
    expect(await readdir(user)).toEqual([]);
    await expect(models.start('small-q5_1')).rejects.toThrow('SHA-256');
    expect(response).toHaveBeenCalledTimes(2);
  });

  it('прерывает загрузку и убирает временный файл', async () => {
    let didStart!: () => void;
    const started = new Promise<void>((resolve) => { didStart = resolve; });
    const response = vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); didStart(); },
    })));
    const models = new WhisperModels(bundled, user, () => {}, response);
    const download = models.start('small-q5_1');
    await started;
    await models.cancel();
    await download;
    expect(await readdir(user)).toEqual([]);
    expect((await models.list())['small-q5_1']).toBe('missing');
  });
});
