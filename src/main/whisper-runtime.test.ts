import { describe, expect, it, vi } from 'vitest';
import { dictationSettingsSchema, type WhisperModelId } from '../shared/dictation';
import { requiresWhisperUnload, runtimeConfiguration } from './dictation';
import { WhisperRuntime } from './whisper-runtime';

function fakeWorker(close: () => void) {
  return {
    request: vi.fn(async (type: number, _data: Buffer, _timeout: number, _signal: AbortSignal) => type === 1
      ? { type: 11, text: '28' } : { type: 12, text: '12\nTest' }),
    stop: vi.fn(async () => close()),
    crash: close,
  };
}

function fixture() {
  const workers: ReturnType<typeof fakeWorker>[] = [];
  function makeWorker(_directory: string, close: () => void) {
    const worker = fakeWorker(close);
    workers.push(worker);
    return worker;
  }
  const runtime = new WhisperRuntime('whisper', () => {}, makeWorker);
  const run = (key = 'base:cpu', model: WhisperModelId = 'base-q5_1', signal = new AbortController().signal) =>
    runtime.transcribe(key, model, `ggml-${model}.bin`, undefined, 'ru 8 5\n\n', Buffer.alloc(46), signal);
  return { runtime, workers, run };
}

describe('Постоянный Whisper', () => {
  it('по умолчанию не включает автозагрузку даже при удержании модели', () => {
    expect(dictationSettingsSchema.parse({ keepLoaded: true }).preloadOnStartup).toBe(false);
  });

  it('загружает веса без распознавания и использует их для первой записи', async () => {
    const { runtime, workers, run } = fixture();
    await runtime.preload('base:cpu', 'base-q5_1', 'ggml-base-q5_1.bin', undefined, new AbortController().signal);
    expect(runtime.getStatus().phase).toBe('ready');
    expect(workers[0].request.mock.calls.map(([command]) => command)).toEqual([1]);
    await expect(run()).resolves.toMatchObject({ reused: true, loadMs: 0 });
    expect(workers).toHaveLength(1);
    expect(workers[0].request.mock.calls.map(([command]) => command)).toEqual([1, 2]);
  });

  it('использует одно состояние и один набор весов для нескольких запросов независимо от чата', async () => {
    const { run, workers, runtime } = fixture();
    await expect(run()).resolves.toMatchObject({ reused: false, loadMs: 28, processingMs: 12 });
    // The runtime key deliberately contains no chat, provider, or appearance state.
    await expect(run()).resolves.toMatchObject({ reused: true, loadMs: 0 });
    expect(workers).toHaveLength(1);
    expect(workers[0].request.mock.calls.map(([command]) => command)).toEqual([1, 2, 2]);
    expect(runtime.getStatus().phase).toBe('ready');
  });

  it('дожидается выгрузки старой модели при смене модели или устройства и после ручной выгрузки', async () => {
    const { run, workers, runtime } = fixture();
    await run();
    await run('turbo:cpu', 'large-v3-turbo');
    expect(workers[0].stop).toHaveBeenCalledOnce();
    await run('turbo:vulkan', 'large-v3-turbo');
    expect(workers[1].stop).toHaveBeenCalledOnce();
    await runtime.unload();
    expect(workers[2].stop).toHaveBeenCalledOnce();
    expect(runtime.getStatus().phase).toBe('unloaded');
    await expect(run('turbo:vulkan', 'large-v3-turbo')).resolves.toMatchObject({ reused: false });
  });

  it('не выгружает готовые веса после кооперативной отмены и не принимает одновременный запрос', async () => {
    const { run, workers, runtime } = fixture();
    await run();
    const controller = new AbortController();
    workers[0].request.mockImplementationOnce(async (_type, _data, _timeout, signal) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve({ type: 13, text: '' }), { once: true });
    }));
    const pending = run('base:cpu', 'base-q5_1', controller.signal);
    await expect(run()).rejects.toThrow('занят');
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(runtime.getStatus().phase).toBe('ready');
    await expect(run()).resolves.toMatchObject({ reused: true });
    expect(workers).toHaveLength(1);
  });

  it('инициализируется повторно после падения и останавливает worker ровно один раз при выходе', async () => {
    const { run, workers, runtime } = fixture();
    await run();
    workers[0].crash();
    expect(runtime.getStatus().phase).toBe('error');
    await expect(run()).resolves.toMatchObject({ reused: false });
    await Promise.all([runtime.dispose(), runtime.dispose()]);
    expect(workers[1].stop).toHaveBeenCalledOnce();
    await expect(run()).rejects.toThrow('занят');
    expect(workers).toHaveLength(2);
  });

  it('при выходе останавливает процесс даже во время загрузки и блокирует новый запуск', async () => {
    let rejectLoad!: (error: Error) => void;
    const worker = {
      request: vi.fn(() => new Promise<{ type: number; text: string }>((_resolve, reject) => { rejectLoad = reject; })),
      stop: vi.fn(async () => rejectLoad(new Error('stopped'))),
    };
    const runtime = new WhisperRuntime('whisper', () => {}, () => worker);
    const run = () => runtime.transcribe('base:cpu', 'base-q5_1', 'base.bin', undefined, 'ru 8 5\n\n', Buffer.alloc(46), new AbortController().signal);
    const current = run();
    const rejected = expect(current).rejects.toThrow('stopped');
    await Promise.resolve();
    await runtime.dispose();
    await rejected;
    await expect(run()).rejects.toThrow('занят');
    expect(worker.stop).toHaveBeenCalledOnce();
    expect(runtime.getStatus().phase).toBe('unloaded');
  });

  it('не включает постоянный режим по умолчанию и исключает параметры отдельных запросов из ключа', () => {
    const config = dictationSettingsSchema.parse({});
    expect(runtimeConfiguration(config)).toBeUndefined();
    const enabled = { ...config, keepLoaded: true };
    expect(runtimeConfiguration(enabled)).toBe(runtimeConfiguration({ ...enabled, prompt: 'React', language: 'en', threads: 2 }));
    expect(runtimeConfiguration({ ...enabled, enabled: false })).toBeUndefined();
  });

  it('выгружает при изменении модели, устройства, GPU или отключении режима', () => {
    const config = dictationSettingsSchema.parse({ keepLoaded: true, device: 'vulkan', gpu: 0 });
    for (const patch of [{ model: 'large-v3' }, { device: 'cpu' }, { gpu: 1 }, { keepLoaded: false }, { enabled: false }]) {
      expect(requiresWhisperUnload(config, dictationSettingsSchema.parse({ ...config, ...patch }))).toBe(true);
    }
    expect(requiresWhisperUnload(config, { ...config, language: 'en', beamSize: 3 })).toBe(false);
  });
});
