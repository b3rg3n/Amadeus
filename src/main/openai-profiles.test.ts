import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { OpenAIProfiles } from './openai-profiles';
import { CompatibleProfileStore } from './compatible-profile-store';
import type { KeyEncryption } from './provider-key-store';

it('isolates keys, rejects duplicate URLs and persists independent slots across restarts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'profiles-'));
  const encryption = { isAsyncEncryptionAvailable: async () => false } as KeyEncryption;
  try {
    const legacy = new CompatibleProfileStore(root, encryption);
    const first = await legacy.save({ name: 'Legacy', baseURL: 'https://legacy.example/v1', useKey: false });
    const profiles = new OpenAIProfiles(root, encryption);
    await profiles.initialize(legacy);
    const input = { slot: 'openai-new', name: 'A', key: 'test-A', baseURL: 'https://a.example/v1' };
    const [a, b] = await Promise.all([profiles.change(input), profiles.change({ ...input, name: 'B', key: 'test-B', baseURL: 'https://b.example/v1' })]);
    await expect(profiles.change({ ...input, baseURL: input.baseURL + '/' })).rejects.toThrow();
    const id = a.profile!.id;
    expect((await profiles.find(id)!.store.credentials(id)).key).toBe('test-A');
    expect((await profiles.find(b.profile!.id)!.store.credentials(b.profile!.id)).key).toBe('test-B');
    await expect(profiles.change({ ...input, slot: a.slot, previousId: id, baseURL: 'https://changed.example', key: '' })).rejects.toThrow();
    await profiles.change({ slot: a.slot, previousId: id, key: null, deleteProfile: true });
    const restarted = new OpenAIProfiles(root, encryption);
    await restarted.initialize(legacy);
    expect(restarted.find(first.id)?.slot).toBe('openai');
    expect(restarted.find(id)).toBeUndefined();
    expect(restarted.find(b.profile!.id)?.slot).toBe(b.slot);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
