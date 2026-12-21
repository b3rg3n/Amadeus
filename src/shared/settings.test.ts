import { describe, expect, it } from 'vitest';
import { settingsSchema } from './settings';

describe('Схема настроек', () => {
  it('использует #E4002B и 100% по умолчанию', () => {
    expect(settingsSchema.parse({})).toEqual({ accent: '#E4002B', surfaceOpacity: 100, windowBackground: 'solid' });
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
});
