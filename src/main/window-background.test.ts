import { expect, it } from 'vitest';
import { getMacVibrancy, supportsMacVibrancy, supportsSystemBackground } from './window-background';

it('поддерживает Mica начиная с Windows 11 22H2', () => {
  expect(supportsSystemBackground('win32', '10.0.22621')).toBe(true);
  expect(supportsSystemBackground('win32', '10.0.26300')).toBe(true);
  expect(supportsSystemBackground('win32', '10.0.22000')).toBe(false);
  expect(supportsSystemBackground('win32', '10.0.19045')).toBe(false);
  expect(supportsSystemBackground('win32', 'unknown')).toBe(false);
  expect(supportsSystemBackground('linux', '10.0.26300')).toBe(false);
});

it('поддерживает нативный vibrancy только на macOS и только в режиме Liquid Glass', () => {
  expect(supportsMacVibrancy('darwin')).toBe(true);
  expect(supportsMacVibrancy('win32')).toBe(false);
  expect(supportsMacVibrancy('linux')).toBe(false);
  expect(getMacVibrancy('liquid-glass', true)).toBe('popover');
  expect(getMacVibrancy('classic', true)).toBeNull();
  expect(getMacVibrancy('liquid-glass', false)).toBeNull();
});
