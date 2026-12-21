import { describe, expect, it } from 'vitest';
import { settingsSchema } from './settings';

describe('Схема настроек', () => {
  it('использует #E4002B по умолчанию', () => {
    expect(settingsSchema.parse({})).toEqual({ accent: '#E4002B' });
  });

  it('принимает шестизначный HEX-цвет', () => {
    expect(settingsSchema.parse({ accent: '#12ab34' })).toEqual({ accent: '#12ab34' });
  });

  it('отклоняет некорректный акцент', () => {
    expect(settingsSchema.safeParse({ accent: '#E4002G' }).success).toBe(false);
  });
});
