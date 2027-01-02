import { expect, it } from 'vitest';
import { factAnalysisMessage } from './fact-memory';

it.each(['agent', 'chat'] as const)('returns the original prompt in %s mode', (mode) => {
  const prompt = '  Aurora uses Kotlin on Android.  ';
  expect(factAnalysisMessage(false, mode, prompt)).toBe(prompt);
});

it('skips empty and whitespace-only prompts', () => {
  expect(factAnalysisMessage(false, 'agent', '')).toBeUndefined();
  expect(factAnalysisMessage(false, 'chat', ' \n\t ')).toBeUndefined();
});

it.each(['agent', 'chat'] as const)('skips fact analysis when go is true in %s mode', (mode) => {
  expect(factAnalysisMessage(true, mode, 'Aurora uses Kotlin on Android.')).toBeUndefined();
});
