import { expect, it, vi } from 'vitest';
import { PLUSVIBE_PROFILE } from '../../shared/plusvibe';
import { POLZA_PROFILE } from '../../shared/compatible-provider';
import { createProviders } from './index';
import { ProviderRegistry, type AIProvider } from './registry';

function fixture() {
  const plus = { loadKey: vi.fn(async () => 'first') };
  const polza = { credentials: vi.fn(async () => ({ baseURL: POLZA_PROFILE.baseURL, apiType: 'openai' as const, key: 'second' })) };
  const profile = { ...POLZA_PROFILE, id: 'legacy', baseURL: 'https://example.invalid/v1' };
  const compatible = {
    load: vi.fn(async () => profile),
    credentials: vi.fn(async () => ({ baseURL: profile.baseURL, apiType: profile.apiType, key: null })),
  };
  return { providers: createProviders(plus, polza, compatible), plus, polza, compatible };
}

it('keeps cloud connections and search policies separate', async () => {
  const { providers, plus, polza, compatible } = fixture();
  const first = await providers.prepare(PLUSVIBE_PROFILE.id, 'm');
  expect(first.connection).toEqual({ baseURL: PLUSVIBE_PROFILE.baseURL, key: 'first' });
  expect(first.provider.search(false)).toMatchObject({ kind: 'external' });
  expect(polza.credentials).not.toHaveBeenCalled();
  const second = await providers.prepare(POLZA_PROFILE.id, 'm');
  expect(second.connection.key).toBe('second');
  expect(second.provider.search(false)).toBe(false);
  expect(second.provider.search(true)).toMatchObject({ kind: 'server' });
  expect(plus.loadKey).toHaveBeenCalledTimes(1);
  expect(compatible.load).not.toHaveBeenCalled();
});

it('rejects stale IDs without reading credentials or falling back to a cloud service', async () => {
  const { providers, plus, polza, compatible } = fixture();
  await expect(providers.prepare('stale', 'm')).rejects.toThrow();
  await expect(providers.refresh('stale')).rejects.toThrow();
  for (const read of [plus.loadKey, polza.credentials, compatible.credentials]) expect(read).not.toHaveBeenCalled();
});

it('preserves keyless compatible profiles and rejects a changed profile', async () => {
  const { providers } = fixture();
  const prepared = await providers.prepare('legacy', 'm');
  expect(prepared.connection.key).toBeNull();
  expect(prepared.provider.search(true)).toBe(false);
  providers.invalidate(PLUSVIBE_PROFILE.id);
  expect(prepared.assertCurrent).not.toThrow();
  providers.invalidateProfile();
  expect(prepared.assertCurrent).toThrow();
});

const adapter: AIProvider = {
  id: 'test', search: () => false,
  connect: async () => ({ baseURL: 'https://example.invalid', key: null }),
  listModels: async () => ({ ok: true, models: [{ id: 'm', name: 'm', capabilities: { tools: true } }] }),
};

it('uses cached cloud capabilities and rejects duplicate registrations', async () => {
  const listModels = vi.fn(adapter.listModels);
  const registry = new ProviderRegistry([{ ...adapter, listModels }], async () => undefined);
  await registry.refresh('test');
  const prepared = await registry.prepare('test', 'm');
  expect(prepared.model?.capabilities.tools).toBe(true);
  expect(listModels).toHaveBeenCalledTimes(1);
  await registry.refresh('test');
  expect(prepared.assertCurrent).toThrow();
  expect(() => new ProviderRegistry([adapter, adapter], async () => undefined)).toThrow();
});

it('rechecks loaded local models even after a successful refresh', async () => {
  const listModels = vi.fn(adapter.listModels).mockResolvedValueOnce({ ok: true, models: [{ id: 'old', name: 'old', capabilities: {} }] });
  const registry = new ProviderRegistry([], async () => ({ ...adapter, local: true, listModels }));
  await registry.refresh('test');
  await expect(registry.prepare('test', 'old')).rejects.toThrow(/LM Studio/);
  expect(listModels).toHaveBeenCalledTimes(2);
});

it('uses the chat model by default and only accepts catalogued background models', async () => {
  const registry = new ProviderRegistry([adapter], async () => undefined);
  await registry.refresh('test');
  const run = await registry.prepare('test', 'manual');
  expect(await run.backgroundModel()).toBe('manual');
  expect(await run.backgroundModel('m')).toBe('m');
  expect(await run.backgroundModel('unavailable')).toBeUndefined();
  registry.invalidate('test');
  await expect(run.backgroundModel('m')).rejects.toThrow();
});

it('skips a local title model unloaded during the conversation', async () => {
  const listModels = vi.fn(adapter.listModels);
  const registry = new ProviderRegistry([], async () => ({ ...adapter, local: true, listModels }));
  const run = await registry.prepare('test', 'm');
  listModels.mockResolvedValueOnce({ ok: true, models: [] });
  expect(await run.backgroundModel('m')).toBeUndefined();
});

it('rejects changed credentials during preparation even without a cached catalog', async () => {
  const registry = new ProviderRegistry([adapter], async () => undefined);
  const pending = registry.prepare('test', 'm');
  registry.invalidate('test');
  await expect(pending).rejects.toThrow();
});
