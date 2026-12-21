import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

  it('возвращает настройки по умолчанию при первом запуске', async () => {
    await expect(store.load()).resolves.toEqual({ accent: '#E4002B', surfaceOpacity: 100 });
    expect(await readdir(directory)).toEqual([]);
  });

  it('загружает сохранённые настройки после перезапуска', async () => {
    const settings = { accent: '#12AB34', surfaceOpacity: 72 };
    await expect(store.save(settings)).resolves.toEqual(settings);
    await expect(new SettingsStore(directory).load()).resolves.toEqual(settings);
    expect(await readdir(directory)).toEqual(['settings.json']);
  });

  it('загружает файл предыдущей версии без непрозрачности', async () => {
    await writeFile(filePath, '{"accent":"#123456"}', 'utf8');
    await expect(store.load()).resolves.toEqual({ accent: '#123456', surfaceOpacity: 100 });
    expect(await readdir(directory)).toEqual(['settings.json']);
  });

  it.each(['{"accent":', '{"accent":"red"}'])(
    'создаёт резервную копию повреждённого файла: %s',
    async (content) => {
      await writeFile(filePath, content, 'utf8');
      await expect(store.load()).resolves.toEqual({ accent: '#E4002B', surfaceOpacity: 100 });

      const files = await readdir(directory);
      expect(files).toEqual([expect.stringMatching(/^settings\.json\.corrupt-.*\.bak$/)]);
      const backup = join(directory, files[0]);
      expect(await readFile(backup, 'utf8')).toBe(content);

      const settings = { accent: '#12AB34', surfaceOpacity: 65 };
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
    await expect(store.load()).resolves.toEqual({ accent: '#123456', surfaceOpacity: 100 });
  });

  it('отклоняет неверные данные и сохраняет порядок параллельных операций', async () => {
    const firstSettings = { accent: '#123456', surfaceOpacity: 85 };
    const lastSettings = { accent: '#ABCDEF', surfaceOpacity: 95 };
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
