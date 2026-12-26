import { expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../shared/settings';
import { SettingsWriter } from './settings-writer';

it('rejects concurrent and stale settings snapshots without overwriting newer values', async () => {
  const writer = new SettingsWriter();
  const base = DEFAULT_SETTINGS;
  const next = { ...base, generation: { model: { temperature: 0 } } };
  const write = vi.fn(async () => next);
  const first = writer.save(base, next, write);
  await expect(writer.save(base, base, write)).rejects.toThrow();
  const saved = await first;
  await expect(writer.save(base, base, write)).rejects.toThrow();
  expect(write).toHaveBeenCalledTimes(1);
  await expect(writer.save(saved, next, write)).resolves.toEqual(next);
});

it('allows retry after failed persistence', async () => {
  const writer = new SettingsWriter();
  const base = DEFAULT_SETTINGS;
  await expect(writer.save(base, base, async () => { throw Error('disk'); })).rejects.toThrow('disk');
  await expect(writer.save(base, base, async value => value)).resolves.toEqual(base);
});
