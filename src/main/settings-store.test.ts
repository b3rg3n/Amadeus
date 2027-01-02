import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../shared/settings';
import { SettingsStore } from './settings-store';

describe('Хранилище настроек', () => {
  let directory: string;
  let filePath: string;
  let store: SettingsStore;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'amadeus-settings-'));
    filePath = join(directory, 'settings.json');
    store = new SettingsStore(directory);
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('сохраняет старые настройки диктовки и позволяет отключить новый фильтр', async () => {
    const old = { terms: 'Amadeus', model: 'large-v3', keepLoaded: true };
    await writeFile(filePath, JSON.stringify({ dictation: old }));
    const settings = await store.load();
    expect(settings.dictation).toMatchObject({ ...old, ignoredPhrases: 'Дима Торжок' });
    expect(settings.chatWidth).toBe('adaptive');
    settings.chatWidth = 'wide';
    settings.dictation.ignoredPhrases = '';
    settings.generation = { example: { wholeResponse: true } };
    await store.save(settings);
    expect(await store.load()).toMatchObject({ dictation: { ...old, ignoredPhrases: '' }, generation: settings.generation, chatWidth: 'wide' });
  });

  it('возвращает настройки по умолчанию при первом запуске', async () => {
    await expect(store.load()).resolves.toEqual(DEFAULT_SETTINGS);
    expect(await readdir(directory)).toEqual([]);
  });

  it('хранит модели фоновых задач отдельно для каждого подключения', async () => {
    const backgroundModels = { first: 'mini', second: 'local' };
    await store.save({ ...DEFAULT_SETTINGS, backgroundModels });
    const saved = await new SettingsStore(directory).load();
    expect(saved.backgroundModels).toEqual(backgroundModels);
    await store.save({ ...saved, backgroundModels: { second: 'local' } });
    expect((await store.load()).backgroundModels).toEqual({ second: 'local' });
  });

  it('загружает сохранённые настройки после перезапуска', async () => {
    const settings = { aiTitles: false, projectRulesEnabled: false, subagentsEnabled: false, sharedHistory: true, limits: { responseSeconds: 180, backgroundSeconds: 25, modelRequests: 80, toolCalls: 150 },
      discordRpcEnabled: true, chatWidth: 'compact', accent: '#12AB34', surfaceOpacity: 72, windowBackground: 'system', interfaceStyle: 'liquid-glass',
      wallpaperBlur: 12, wallpaperDim: 36,
      messageOpacity: { classic: { user: 0, assistant: 100, composer: 90 }, 'liquid-glass': { user: 55, assistant: 70, composer: 45 } },
      dictation: { ...DEFAULT_SETTINGS.dictation, model: 'large-v3-turbo', device: 'vulkan', gpu: 1, language: 'auto', threads: 7, terms: 'Amadeus', statistics: true, keepLoaded: true } };
    await expect(store.save(settings)).resolves.toEqual(settings);
    await expect(new SettingsStore(directory).load()).resolves.toEqual(settings);
    expect(await readdir(directory)).toEqual(['settings.json']);
  });

  it('загружает файл предыдущей версии без режима фона окна', async () => {
    await writeFile(filePath, '{"accent":"#123456","surfaceOpacity":80}', 'utf8');
    await expect(store.load()).resolves.toEqual({ ...DEFAULT_SETTINGS, accent: '#123456', surfaceOpacity: 80 });
    expect(await readdir(directory)).toEqual(['settings.json']);
  });

  it('добавляет параметры диктовки к существующему профилю без потери оформления', async () => {
    await writeFile(filePath, JSON.stringify({ accent: '#123456', surfaceOpacity: 75, windowBackground: 'system', interfaceStyle: 'liquid-glass' }));
    await expect(store.load()).resolves.toMatchObject({ accent: '#123456', surfaceOpacity: 75, windowBackground: 'system', interfaceStyle: 'liquid-glass',
      dictation: { enabled: true, model: 'base-q5_1', device: 'auto', language: 'ru', keepLoaded: false } });
    expect(await readdir(directory)).toEqual(['settings.json']);
  });

  it.each(['{"accent":', '{"accent":"red"}'])(
    'создаёт резервную копию повреждённого файла: %s',
    async (content) => {
      await writeFile(filePath, content, 'utf8');
      await expect(store.load()).resolves.toEqual(DEFAULT_SETTINGS);

      const files = await readdir(directory);
      expect(files).toEqual([expect.stringMatching(/^settings\.json\.corrupt-.*\.bak$/)]);
      const backup = join(directory, files[0]);
      expect(await readFile(backup, 'utf8')).toBe(content);

      const settings = { ...DEFAULT_SETTINGS, accent: '#12AB34', surfaceOpacity: 65 };
      await store.save(settings);
      await expect(new SettingsStore(directory).load()).resolves.toEqual(settings);
      expect(await readFile(backup, 'utf8')).toBe(content);
    },
  );

  it('сохраняет повреждённый файл, если первым вызвали запись', async () => {
    await writeFile(filePath, '{', 'utf8');
    await store.save({ accent: '#123456' });

    const files = (await readdir(directory)).filter((name) => name.endsWith('.bak'));
    expect(files).toHaveLength(1);
    expect(await readFile(join(directory, files[0]), 'utf8')).toBe('{');
    await expect(store.load()).resolves.toEqual({ ...DEFAULT_SETTINGS, accent: '#123456' });
  });

  it('отклоняет неверные данные и сохраняет порядок параллельных операций', async () => {
    const firstSettings = { ...DEFAULT_SETTINGS, accent: '#123456', surfaceOpacity: 85 };
    const lastSettings = { ...DEFAULT_SETTINGS, accent: '#ABCDEF', surfaceOpacity: 95 };
    const firstSave = store.save(firstSettings);
    const invalidSave = store.save({ accent: 'red' });
    const intermediateLoad = store.load();
    const lastSave = store.save(lastSettings);

    await Promise.all([
      expect(firstSave).resolves.toEqual(firstSettings),
      expect(invalidSave).rejects.toThrow('Некорректные настройки'),
      expect(intermediateLoad).resolves.toEqual(firstSettings),
      expect(lastSave).resolves.toEqual(lastSettings),
    ]);
    expect(await readFile(filePath, 'utf8')).toBe(`${JSON.stringify(lastSettings, null, 2)}\n`);
  });
});
