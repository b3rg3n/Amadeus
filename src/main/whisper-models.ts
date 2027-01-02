import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { BASE_MODEL, WHISPER_REVISION, modelIdSchema, whisperModels, type ModelDownload, type WhisperModelId, type WhisperModelStatus } from '../shared/dictation';

export async function verifyModel(path: string, expected: { bytes: number; sha256: string }, signal?: AbortSignal) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path, { signal })) {
    bytes += chunk.length;
    if (bytes > expected.bytes) return false;
    hash.update(chunk);
  }
  return bytes === expected.bytes && hash.digest('hex') === expected.sha256;
}

export class WhisperModels {
  private readonly verified = new Map<WhisperModelId, string>();
  private readonly damaged = new Set<WhisperModelId>();
  private readonly inUse = new Set<WhisperModelId>();
  private readonly removing = new Set<WhisperModelId>();
  private download?: { id: WhisperModelId; controller: AbortController; pending: Promise<void> };

  constructor(private readonly bundled: string, private readonly directory: string,
    private readonly progress: (value: ModelDownload) => void, private readonly fetchModel = globalThis.fetch) {}

  private path(id: WhisperModelId) {
    return join(id === BASE_MODEL ? this.bundled : this.directory, `ggml-${id}.bin`);
  }

  private async info(id: WhisperModelId) {
    try {
      return await lstat(this.path(id));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  async list(): Promise<Record<WhisperModelId, WhisperModelStatus>> {
    const entries = await Promise.all(modelIdSchema.options.map(async (id) => {
      const info = await this.info(id);
      const status = this.damaged.has(id) || (info && (!info.isFile() || info.size !== whisperModels[id].bytes))
        ? 'damaged' : info ? 'installed' : 'missing';
      return [id, status] as const;
    }));
    return Object.fromEntries(entries) as Record<WhisperModelId, WhisperModelStatus>;
  }

  async withModel<T>(id: WhisperModelId, signal: AbortSignal, run: (path: string) => Promise<T>) {
    if (this.inUse.has(id) || this.removing.has(id) || this.download?.id === id) throw new Error('Модель сейчас занята.');
    this.inUse.add(id);
    try {
      const info = await this.info(id);
      if (!info) throw new Error('Выбранная модель не установлена. Выберите или скачайте модель в настройках диктовки.');
      const path = this.path(id);
      const stamp = this.stamp(info);
      if (!info.isFile() || info.size !== whisperModels[id].bytes
        || (this.verified.get(id) !== stamp && !await verifyModel(path, whisperModels[id], signal))) {
        await this.removeDamaged(id);
        throw new Error(id === BASE_MODEL ? 'Встроенная модель повреждена. Переустановите Amadeus.' : 'Модель повреждена. Скачайте её заново.');
      }
      this.verified.set(id, stamp);
      this.damaged.delete(id);
      signal.throwIfAborted();
      return await run(path);
    } finally {
      this.inUse.delete(id);
    }
  }

  private stamp(info: NonNullable<Awaited<ReturnType<WhisperModels['info']>>>) {
    return `${info.size}:${info.ino}:${info.mtimeMs}:${info.ctimeMs}`;
  }

  private async removeDamaged(id: WhisperModelId) {
    this.verified.delete(id);
    this.damaged.add(id);
    if (id !== BASE_MODEL) await rm(this.path(id), { force: true });
  }

  async remove(id: WhisperModelId) {
    if (id === BASE_MODEL) throw new Error('Встроенную модель нельзя удалить.');
    if (this.inUse.has(id) || this.download?.id === id || this.removing.has(id)) throw new Error('Модель сейчас занята.');
    this.removing.add(id);
    try {
      await rm(this.path(id), { force: true });
      this.verified.delete(id);
      this.damaged.delete(id);
    } finally {
      this.removing.delete(id);
    }
  }

  async start(id: WhisperModelId, source?: string) {
    if (id === BASE_MODEL) throw new Error('Модель уже входит в сборку Amadeus.');
    if (this.download || this.inUse.has(id) || this.removing.has(id)) throw new Error('Дождитесь окончания текущей операции.');
    const controller = new AbortController();
    const pending = this.install(id, controller.signal, source);
    this.download = { id, controller, pending };
    try {
      await pending;
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      this.download = undefined;
    }
  }

  async cancel() {
    this.download?.controller.abort();
    await this.download?.pending.catch(() => {});
  }

  private async remoteStream(id: WhisperModelId, signal: AbortSignal) {
    // The network receives only the fixed model URL; the audio path never enters this service.
    const response = await this.fetchModel(`https://huggingface.co/ggerganov/whisper.cpp/resolve/${WHISPER_REVISION}/ggml-${id}.bin`, { signal });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error(`Сервер моделей вернул HTTP ${response.status}.`);
    }
    return Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>);
  }

  private async install(id: WhisperModelId, signal: AbortSignal, source?: string) {
    const model = whisperModels[id];
    if (source) {
      const file = await lstat(source);
      if (!file.isFile() || file.size !== model.bytes) {
        throw new Error(`Для ${model.name} нужен файл ggml-${id}.bin размером ${model.bytes} байт.`);
      }
    }
    const path = this.path(id);
    const partial = `${path}.part`;
    await mkdir(this.directory, { recursive: true });
    await rm(partial, { force: true });
    const existing = await this.info(id);
    if (existing) {
      if (existing.isFile() && existing.size === model.bytes && await verifyModel(path, model, signal)) return;
      if (!source) await this.removeDamaged(id);
    }
    const disk = await statfs(this.directory);
    if (disk.bavail * disk.bsize < model.bytes + 16 * 1024 ** 2) throw new Error('Недостаточно свободного места для модели.');
    let received = 0;
    let lastUpdate = 0;
    const started = performance.now();
    const update = () => {
      lastUpdate = performance.now();
      this.progress({ id, received, total: model.bytes, bytesPerSecond: received * 1000 / Math.max(1, lastUpdate - started) });
    };
    update();
    const hash = createHash('sha256');
    const stall = new AbortController();
    const transfer = AbortSignal.any([signal, stall.signal]);
    const timeout = setTimeout(() => stall.abort(), 45_000);
    try {
      const input = source ? createReadStream(source) : await this.remoteStream(id, transfer);
      await pipeline(input, new Transform({ transform(chunk: Buffer, _encoding, callback) {
        timeout.refresh();
        received += chunk.length;
        if (received > model.bytes) return callback(new Error('Размер модели не совпадает с манифестом.'));
        hash.update(chunk);
        if (performance.now() - lastUpdate >= 250 || received === model.bytes) update();
        callback(null, chunk);
      } }), createWriteStream(partial, { flags: 'wx' }), { signal: transfer });
      if (received !== model.bytes || hash.digest('hex') !== model.sha256) {
        throw new Error(source ? `Файл не прошёл проверку SHA-256 для ${model.name}. Выберите другой файл.`
          : 'Размер или SHA-256 модели не совпадает. Скачайте её повторно.');
      }
      signal.throwIfAborted();
      await rename(partial, path);
      const info = await this.info(id);
      if (info) this.verified.set(id, this.stamp(info));
      this.damaged.delete(id);
    } catch (error) {
      if (stall.signal.aborted && !signal.aborted) throw new Error('Сервер перестал передавать данные. Повторите загрузку.');
      throw error;
    } finally {
      clearTimeout(timeout);
      await rm(partial, { force: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}
