import { OpenAIProfiles } from '../openai-profiles';
import type { KeyEncryption } from '../provider-key-store';
import { expect, it, vi } from 'vitest';
import { connectionSettings, localRow } from './connections';
import { restoreConnection } from '../../shared/connections';
import { PLUSVIBE_PROFILE } from '../../shared/plusvibe';
import { POLZA_PROFILE, LM_STUDIO_BASE_URL } from '../../shared/compatible-provider';

const local = { ...POLZA_PROFILE, id: '16b681a3-1e18-4ea6-b893-80f500024037', name: 'Local',
  apiType: 'lm-studio' as const, baseURL: LM_STUDIO_BASE_URL, hasKey: true };
function fixture() {
  const plus = { loadConnection: async () => ({ profile: { ...PLUSVIBE_PROFILE, hasKey: false }, keyStorage: 'none' as const }),
    saveKey: vi.fn(), removeKey: vi.fn() };
  const polza = { loadStorage: async () => 'memory' as const, save: vi.fn(), remove: vi.fn() };
  const compatible = { load: async () => local, save: vi.fn().mockResolvedValue(local) };
  const changed = vi.fn();
  return { plus, polza, compatible, changed, settings: connectionSettings(plus, polza, compatible, changed) };
}

it('restores the previous preference names and never redirects a missing profile', async () => {
  const rows = await fixture().settings.list();
  expect(['plusvibe', 'polza', 'compatible'].map(key => restoreConnection(rows, key)?.id))
    .toEqual([PLUSVIBE_PROFILE.id, POLZA_PROFILE.id, local.id]);
  expect(restoreConnection([rows[0], localRow()], 'compatible')).toBeUndefined();
  expect(restoreConnection(rows, 'obsolete')).toBeUndefined();
  expect(rows[2].search?.defaultMode).toBe('off');
});

it('routes a cloud key only to its store and returns metadata only', async () => {
  const { settings, plus, polza, changed } = fixture();
  const result = await settings.save({ slot: 'polza', key: 'fixture-secret' });
  expect(polza.save).toHaveBeenCalledWith('fixture-secret');
  expect(plus.saveKey).not.toHaveBeenCalled();
  expect(changed).toHaveBeenCalledWith(POLZA_PROFILE.id);
  expect(JSON.stringify(result)).not.toContain('fixture-secret');
  expect(result.storage).toBe('memory');
});

it('rejects an unknown slot and cloud address overrides', async () => {
  const { settings, plus, changed } = fixture();
  await expect(settings.save({ slot: 'other', key: null })).rejects.toThrow();
  await expect(settings.save({ slot: 'plusvibe', key: 'test', baseURL: LM_STUDIO_BASE_URL })).rejects.toThrow();
  expect(plus.saveKey).not.toHaveBeenCalled();
  expect(changed).not.toHaveBeenCalled();
});

it('validates the local address and refuses stale updates before writing', async () => {
  const { settings, compatible } = fixture();
  const update = { slot: 'lm-studio', previousId: local.id, key: '', name: 'Local', baseURL: LM_STUDIO_BASE_URL };
  await expect(settings.save({ ...update, baseURL: 'https://example.org/v1' })).rejects.toThrow();
  await expect(settings.save({ ...update, previousId: POLZA_PROFILE.id })).rejects.toThrow();
  expect(compatible.save).not.toHaveBeenCalled();
  await expect(settings.save({ ...update, key: 'unexpected' })).rejects.toThrow();
  await settings.save(update);
  expect(compatible.save).toHaveBeenCalledWith(expect.objectContaining({ useKey: false, key: undefined }));
});

it('keeps legacy profiles selectable without advertising local capabilities', () => {
  const row = localRow({ ...local, apiType: 'openai' });
  expect(row.fields).toBe('openai');
  expect(row.slot).toBe('openai');
  expect(row.search).toBeUndefined();
  expect(row.manualModel).toBe(true);
});

it('keeps both slots and binds custom backups to the exact API base', async () => {
  const { plus, polza, compatible, changed } = fixture();
  const profile = { ...POLZA_PROFILE, baseURL: 'https://example.org/custom/v1' };
  const custom = new OpenAIProfiles('.', {} as KeyEncryption);
  vi.spyOn(custom, 'list').mockResolvedValue([{ slot: 'openai', profile }]);
  vi.spyOn(custom, 'change').mockResolvedValue({ slot: 'openai', profile });
  const settings = connectionSettings(plus, polza, compatible, changed, [], custom);
  const rows = await settings.list();
  expect(rows.slice(-3, -1).map(r => r.fields)).toEqual(['local', 'openai']);
  const row = await settings.save({ slot: 'openai', previousId: profile.id, key: 'test-key', name: 'Custom', baseURL: profile.baseURL });
  expect(custom.change).toHaveBeenCalledOnce();
  expect(compatible.save).not.toHaveBeenCalled();
  expect(row.cloudId).toMatch(/^openai:[a-f0-9]{64}$/);
  expect(row.cloudId).not.toBe(localRow({ ...profile, baseURL: profile.baseURL + '/other' }).cloudId);
});
