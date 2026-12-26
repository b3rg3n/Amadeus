import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { modelLink, modelStatus, pullModels, setModelLink, uploadModels } from './model-sync';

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

const shown = { ...first, service: 'polza' as const, id: 'copy', preferencesVersion: 'v2' };
const page = (changes = {}, owner = 'me') => ({ sync: { owner }, data: { items: [{ ...shown, hasKey: false, ...changes }] } });
it('distinguishes local edits, remote edits, convergence and conflicts', () => {
  const base = modelLink('me', 'local')!;
  expect(modelStatus(base, initial, shown)).toBe('remote');
  expect(modelStatus(base, last, base)).toBe('local');
  expect(modelStatus(base, last, shown)).toBe('conflict');
  expect(modelStatus(base, first, shown)).toBe('same');
});
it('uses the accepted version on the next local edit without echoing the pull', async () => {
  account.mockResolvedValueOnce(page());
  const apply = vi.fn();
  expect(await pullModels('me', 'local', 20, shown, () => true, apply)).toBe(true);
  expect(apply).toHaveBeenCalledOnce();
  expect(account).toHaveBeenCalledTimes(1);
  expect(account.mock.calls[0][0].request).toMatchObject({ op: 'list', offset: 20 });
  await uploadModels('me', 'local', first, last);
  expect(account.mock.calls[1][0].request.preferencesVersion).toBe('v2');
});
it('rejects stale pages, other accounts and concurrent local edits', async () => {
  const apply = vi.fn();
  for (const result of [page({ preferencesVersion: 'v3' }), page({ id: 'other' }), page({ service: 'plusvibe' }),
    page({ favorites: ['b', 'a'] }), page({ backgroundModel: 'other' }), page({}, 'other')]) {
    account.mockResolvedValueOnce(result);
    expect(await pullModels('me', 'local', 0, shown, () => true, apply)).toBe(false);
  }
  account.mockResolvedValueOnce(page());
  let stable = true;
  const pull = pullModels('me', 'local', 0, shown, () => stable, apply);
  stable = false;
  expect(await pull).toBe(false);
  expect(apply).not.toHaveBeenCalled();
  expect(modelLink('me', 'local')?.preferencesVersion).toBe('v1');
});
it('never resumes a paused link on pull', async () => {
  setModelLink('me', 'local', { ...modelLink('me', 'local')!, paused: true });
  account.mockResolvedValueOnce(page());
  await pullModels('me', 'local', 0, shown, () => true, vi.fn());
  expect(modelLink('me', 'local')?.paused).toBe(true);
});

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
