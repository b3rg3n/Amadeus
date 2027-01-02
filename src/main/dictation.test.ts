import { describe, expect, it, vi } from 'vitest';
import { dictationSettingsSchema, modelIdSchema, whisperModels } from '../shared/dictation';
import { dictationTimings, filterDictation, formatSpeech, replaceDictation, selectGpu, whisperArguments, withCpuFallback } from './dictation';

it('formats spoken line breaks and parentheses only for whole commands', () => {
  expect(dictationSettingsSchema.parse({}).voiceFormatting).toBe(false);
  expect(formatSpeech('Начало. Новая строка. Текст, новый абзац, ещё')).toBe('Начало.\nТекст\n\nещё');
  expect(formatSpeech('Тест открыть скобку пример закрыть скобку.')).toBe('Тест (пример).');
  expect(formatSpeech('Новый абзац')).toBe('\n\n');
  expect(formatSpeech('Новый абзацик')).toBe('Новый абзацик');
});

it('сохраняет старые настройки без включения VAD и автозамен', () => {
  const old = { terms: 'C#', ignoredPhrases: '' };
  const saved = dictationSettingsSchema.parse(old);
  expect(saved).toMatchObject({ ...old, vad: false, replacements: '', microphone: '', noiseSuppression: true, vadSensitivity: 'normal' });
  expect(dictationSettingsSchema.parse(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
});

it('заменяет целые фразы за один проход, начиная с самой длинной', () => {
  const rules = 'си = C\nси шарп = C#\nC# = другое\nамадеус = Amadeus';
  expect(replaceDictation('СИ  Шарп, си! Амадеуса и Амадеус.', rules)).toBe('C#, C! Амадеуса и Amadeus.');
});

it('обрабатывает спецсимволы буквально и пропускает неполные правила', () => {
  expect(replaceDictation('C++ тест', 'C++ = $&=1\nтест =\nтест\n = x')).toBe('$&=1 тест');
});

it('фильтрует фразы Whisper, не затрагивая части слов и ручной словарь', () => {
  const { ignoredPhrases } = dictationSettingsSchema.parse({ terms: 'C++' });
  expect(filterDictation('ДИМА, Торжок!', ignoredPhrases)).toBe('');
  expect(filterDictation('Привет! Дима   Торжок. Как дела?', ignoredPhrases)).toBe('Привет! Как дела?');
  expect(filterDictation('Вадима Торжок Дима Торжокский', ignoredPhrases)).toBe('Вадима Торжок Дима Торжокский');
  expect(filterDictation('C++ тест. Пример', 'тест\nC++')).toBe('Пример');
  expect(filterDictation('Дима Торжок', '')).toBe('Дима Торжок');
});

const settings = dictationSettingsSchema.parse({});

it('убирает титры Whisper вместе с подписями, сохраняя речь вокруг них', () => {
  const clean = (text: string) => filterDictation(text, settings.ignoredPhrases);
  expect(clean('Торжок!')).toBe('');
  expect(clean('Проверка. Торжок. Дальше.')).toBe('Проверка. Дальше.');
  expect(clean('Субтитры сделал DimaTorzok')).toBe('');
  expect(clean('Проверка. Субтитры создал Дима Торжок.')).toBe('Проверка.');
  expect(clean('Редактор субтитров Д. Торжок')).toBe('');
  expect(clean('Привет! Редактор субтитров А.Семкин Корректор А. Егорова. Как дела?')).toBe('Привет! Как дела?');
  expect(clean('Редакторы субтитров.')).toBe('');
  expect(clean('Едем в Торжок. Нужен редактор субтитров.')).toBe('Едем в Торжок. Нужен редактор субтитров.');
  expect(filterDictation('Торжок. Редактор субтитров Д. Торжок', '')).toBe('Торжок. Редактор субтитров Д. Торжок');
  expect(filterDictation('Торжок. Тест.', 'Тест')).toBe('Торжок.');
});

const gpu1 = { id: 0, name: 'Integrated', memoryBytes: 1024 ** 3 };
const gpu2 = { id: 1, name: 'Discrete', memoryBytes: 12 * 1024 ** 3 };

describe('Диктовка Whisper', () => {
  it('принимает девять известных многоязычных моделей и отклоняет произвольные файлы', () => {
    expect(modelIdSchema.options).toHaveLength(9);
    for (const id of modelIdSchema.options) {
      expect(dictationSettingsSchema.parse({ model: id }).model).toBe(id);
      expect(whisperModels[id].sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(dictationSettingsSchema.safeParse({ model: '../model.bin' }).success).toBe(false);
    expect(dictationSettingsSchema.safeParse({ model: 'small.en' }).success).toBe(false);
  });

  it('выбирает CPU, GPU с большей памятью или указанную видеокарту', () => {
    expect(selectGpu(settings, [gpu1, gpu2])).toEqual(gpu2);
    expect(selectGpu({ ...settings, device: 'cpu' }, [gpu2])).toBeUndefined();
    expect(selectGpu({ ...settings, device: 'vulkan', gpu: 0 }, [gpu1, gpu2])).toEqual(gpu1);
    expect(selectGpu({ ...settings, device: 'vulkan', gpu: 7 }, [gpu1, gpu2])).toBeUndefined();
  });

  it('формирует аргументы Vulkan и CPU, без перевода и без внедрения аргументов через подсказку', () => {
    const path = 'C:/Модели/ggml-large-v3-turbo.bin';
    const config = { ...settings, language: 'auto', threads: 6, beamSize: 3, prompt: 'Проект на React\n--translate', terms: '.NET, C#' } as const;
    expect(whisperArguments(path, config, 8, gpu2)).toEqual(['-m', path, '-f', '-', '-l', 'auto', '-t', '6', '-bs', '3', '-nt', '-otxt', '-of', '-',
      '-dev', '1', '--prompt', 'Проект на React --translate .NET, C#']);
    expect(whisperArguments(path, { ...config, threads: null }, 8)).toEqual(['-m', path, '-f', '-', '-l', 'auto', '-t', '8', '-bs', '3', '-nt', '-otxt', '-of', '-',
      '-ng', '--prompt', 'Проект на React --translate .NET, C#']);
  });

  it('переходит на CPU при ошибке GPU и сообщает об этом', async () => {
    const runner = vi.fn(async (device?: typeof gpu2) => {
      if (device) throw new Error('GPU error');
      return 'transcript';
    });
    const signal = new AbortController().signal;
    await expect(withCpuFallback(gpu2, 'auto', signal, runner)).resolves.toMatchObject({ result: 'transcript', fallback: true });
    expect(runner.mock.calls).toEqual([[gpu2], []]);
    await expect(withCpuFallback(undefined, 'vulkan', signal, runner)).resolves.toMatchObject({ fallback: true });
    await expect(withCpuFallback(undefined, 'cpu', signal, runner)).resolves.toMatchObject({ fallback: false });
  });

  it('не запускает CPU после отмены GPU', async () => {
    const controller = new AbortController();
    const runner = vi.fn(async () => { controller.abort(); throw new Error('cancelled'); });
    await expect(withCpuFallback(gpu2, 'vulkan', controller.signal, runner)).rejects.toMatchObject({ name: 'AbortError' });
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it('вычисляет RTF из обработки и длительности, отдельно от загрузки и общего времени', () => {
    const log = 'whisper_print_timings:  load time = 100.00 ms\nwhisper_print_timings: encode time =  300.00 ms\nwhisper_print_timings: decode time =  200.00 ms';
    expect(dictationTimings(log, 1000, 700, 650)).toEqual({ audioMs: 1000, loadMs: 100, processingMs: 500, totalMs: 700, rtf: 0.5 });
  });
});
