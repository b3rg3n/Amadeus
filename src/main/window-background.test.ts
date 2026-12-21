import { expect, it } from 'vitest';
import { supportsSystemBackground } from './window-background';

it('поддерживает Mica начиная с Windows 11 22H2', () => {
  expect(supportsSystemBackground('win32', '10.0.22621')).toBe(true);
  expect(supportsSystemBackground('win32', '10.0.26300')).toBe(true);
  expect(supportsSystemBackground('win32', '10.0.22000')).toBe(false);
  expect(supportsSystemBackground('win32', '10.0.19045')).toBe(false);
  expect(supportsSystemBackground('win32', 'unknown')).toBe(false);
  expect(supportsSystemBackground('linux', '10.0.26300')).toBe(false);
});
