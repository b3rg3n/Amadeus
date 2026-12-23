import { describe, expect, it } from 'vitest';
import { getWindowMaterial, settingsSchema } from './settings';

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
