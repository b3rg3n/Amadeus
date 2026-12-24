import { expect, it } from 'vitest';
import { settingsSchema } from '../shared/settings';
import { DEFAULT_LIMITS, maximum, type RunLimits } from '../shared/run-limits';

it('сохраняет прежние лимиты у старых настроек', () => {
  expect(settingsSchema.parse({}).limits).toEqual({ responseSeconds: 60, backgroundSeconds: 15, modelRequests: 1000, toolCalls: 1000 });
});

it('проверяет все границы до сохранения настроек', () => {
  for (const key of Object.keys(maximum) as (keyof RunLimits)[]) {
    for (const value of [0, -1, 1.5, maximum[key] + 1, '5', Infinity]) {
      expect(settingsSchema.safeParse({ limits: { ...DEFAULT_LIMITS, [key]: value } }).success).toBe(false);
    }
  }
  const limits = { ...maximum, modelRequests: 1 };
  expect(settingsSchema.parse({ limits }).limits).toEqual(limits);
});
