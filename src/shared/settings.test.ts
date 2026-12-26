import { describe, expect, it } from 'vitest';
import { generationKey, generationSchema, getWindowMaterial, settingsSchema, updateGeneration } from './settings';

it('хранит параметры отдельно для каждого подключения и модели, сбрасывает только выбранные', () => {
  const a = generationKey('a', 'm'), b = generationKey('b', 'm'), c = generationKey('a', 'n');
  const first = updateGeneration(undefined, a, { temperature: 0 });
  const second = updateGeneration(first, b, { reasoning_effort: 'low' });
  const saved = settingsSchema.parse(JSON.parse(JSON.stringify({ generation: second })));
  expect(saved.generation).toEqual({ [a]: { temperature: 0 }, [b]: { reasoning_effort: 'low' } });
  expect(saved.generation?.[c]).toBeUndefined();
  expect(updateGeneration(saved.generation, b, {})).toEqual(first);
  expect(updateGeneration(first, a, {})).toBeUndefined();
});

it('принимает температуру до 2 и не допускает произвольные поля запроса', () => {
  expect(generationSchema.safeParse({ temperature: 2 }).success).toBe(true);
  for (const invalid of [{ temperature: -0.1 }, { temperature: 2.01 }, { temperature: '1' }, { reasoning_effort: 'other' }, { model: 'x' }]) {
    expect(generationSchema.safeParse(invalid).success).toBe(false);
  }
});

describe('Схема настроек', () => {
  it('использует #E4002B и 100% по умолчанию', () => {
    expect(settingsSchema.parse({})).toMatchObject({ accent: '#E4002B', surfaceOpacity: 100, windowBackground: 'solid', interfaceStyle: 'classic',
      dictation: { enabled: true, language: 'ru', device: 'auto', model: 'base-q5_1' } });
  });

  it('принимает шестизначный HEX-цвет', () => {
    expect(settingsSchema.parse({ accent: '#12ab34' }).accent).toBe('#12ab34');
  });

  it('отклоняет некорректный акцент', () => {
    expect(settingsSchema.safeParse({ accent: '#E4002G' }).success).toBe(false);
  });

  it.each([20, 65, 82, 100])('принимает непрозрачность %s%%', (surfaceOpacity) => {
    expect(settingsSchema.parse({ surfaceOpacity }).surfaceOpacity).toBe(surfaceOpacity);
  });

  it.each([19, 101, 65.5, '80'])('отклоняет некорректную непрозрачность %s', (surfaceOpacity) => {
    expect(settingsSchema.safeParse({ surfaceOpacity }).success).toBe(false);
  });

  it('отклоняет неизвестный режим фона окна', () => {
    expect(settingsSchema.safeParse({ windowBackground: 'acrylic' }).success).toBe(false);
  });

  it('принимает Liquid Glass и отклоняет неизвестный стиль', () => {
    expect(settingsSchema.parse({ interfaceStyle: 'liquid-glass' }).interfaceStyle).toBe('liquid-glass');
    expect(settingsSchema.safeParse({ interfaceStyle: 'unknown' }).success).toBe(false);
  });

  it('включает Acrylic для Liquid Glass и сохраняет выбор Mica для классического стиля', () => {
    const glass = settingsSchema.parse({ interfaceStyle: 'liquid-glass' });
    const classic = settingsSchema.parse({ windowBackground: 'system' });
    expect(getWindowMaterial(glass, true)).toBe('acrylic');
    expect(getWindowMaterial(glass, false)).toBe('none');
    expect(getWindowMaterial(classic, true)).toBe('mica');
    expect(getWindowMaterial(settingsSchema.parse({}), true)).toBe('none');
  });
});

it('preserves the title preference across settings round trips and upgrades', () => {
  const old = settingsSchema.parse({});
  expect(old.aiTitles).toBe(true);
  expect(settingsSchema.parse(JSON.parse(JSON.stringify({ ...old, aiTitles: false }))).aiTitles).toBe(false);
});
