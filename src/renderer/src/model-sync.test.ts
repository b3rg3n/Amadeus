import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { modelLink, setModelLink, uploadModels } from './model-sync';

const account = vi.fn();
const initial = { favorites: ['a'], backgroundModel: null };
const first = { favorites: ['a', 'b'], backgroundModel: null };
const last = { ...first, backgroundModel: 'small' };
beforeEach(() => {
  const map = new Map();
  vi.stubGlobal('localStorage', { getItem: map.get.bind(map), setItem: map.set.bind(map), removeItem: map.delete.bind(map) });
  vi.stubGlobal('window', { dispatchEvent: vi.fn(), amadeus: { account } });
  setModelLink('me', 'local', { ...initial, service: 'polza', id: 'copy', preferencesVersion: 'v1' });
});
afterEach(() => { vi.unstubAllGlobals(); account.mockReset(); });

it('serializes edits using the confirmed version', async () => {
  const reply = (preferencesVersion: string) => ({ sync: { owner: 'me' }, data: { saved: { hasKey: false, preferencesVersion } } });
  account.mockResolvedValueOnce(reply('v2')).mockResolvedValueOnce(reply('v3'));
  const saving = uploadModels('me', 'local', initial, first);
  await uploadModels('me', 'local', first, last);
  await saving;
  expect(account.mock.calls[1][0].request).toMatchObject({ ...last, preferencesVersion: 'v2', verify: true });
  expect(modelLink('me', 'local')).toMatchObject({ ...last, preferencesVersion: 'v3' });
});
it('pauses on conflict without retrying stale changes', async () => {
  account.mockResolvedValue({ message: 'conflict' });
  await uploadModels('me', 'local', initial, first);
  await uploadModels('me', 'local', first, last);
  expect(account).toHaveBeenCalledTimes(1);
  expect(modelLink('me', 'local')?.paused).toBe(true);
});
it('does not export settings from a different account or offline edits', async () => {
  await uploadModels('other', 'local', initial, first);
  await uploadModels('me', 'local', first, last);
  expect(account).not.toHaveBeenCalled();
  expect(modelLink('me', 'local')?.paused).toBe(true);
});
