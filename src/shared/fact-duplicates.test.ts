import { expect, it } from 'vitest';
import { combinedValue, similarFacts } from './fact-duplicates';

it('suggests related names without merging or losing differences', () => {
  const a = { key: 'Проект Amadeus', value: 'Electron' };
  const b = { key: 'Проект Amadeus Android', value: 'В планах' };
  const c = { key: 'Проект Study Manager', value: 'C#' };
  expect(similarFacts([a,b,c])).toEqual([[a,b]]);
  expect(combinedValue(a,b)).toBe('Electron\nВ планах');
  expect(a.value).toBe('Electron');
});

it('finds repeated descriptions but ignores identical one-word answers and limits suggestions', () => {
  const rows = Array.from({ length: 500 }, (_, i) => ({ key: String(i), value: 'Нет' }));
  expect(similarFacts(rows)).toEqual([]);
  rows.forEach(r => r.value = 'Разрабатывает приложение');
  expect(similarFacts(rows)).toHaveLength(20);
  expect(combinedValue(rows[0], rows[1])).toBe(rows[0].value);
});
