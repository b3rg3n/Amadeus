import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLUSVIBE_PROFILE } from '../shared/plusvibe';
import { PlusVibeKeyStore } from './provider-key-store';
import { SettingsStore } from './settings-store';

const firstKey = 'fake-amadeus-test-only-first';
const secondKey = 'fake-amadeus-test-only-second';

describe('Ключ PlusVibeAPI', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'amadeus-plusvibe-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('preserves the local key on cancellation and encryption failure during restore', async () => {
    const encryption = mockStorage();
    const store = new PlusVibeKeyStore(directory, encryption);
    await store.save(firstKey);
    const confirm = vi.fn(async () => false);
    await store.save(secondKey, { confirm });
    expect(confirm).toHaveBeenCalledWith(true);
    encryption.isAsyncEncryptionAvailable.mockResolvedValueOnce(false);
    await expect(store.save(secondKey, { confirm })).rejects.toThrow();
    expect(await store.loadKey()).toBe(firstKey);
    await store.save(secondKey, { confirm: async () => true });
    expect(await new PlusVibeKeyStore(directory, encryption).loadKey()).toBe(secondKey);
  });

  function mockStorage() {
    const records: string[] = [];
    return {
      isAsyncEncryptionAvailable: vi.fn(async () => true),
      encryptStringAsync: vi.fn(async (value: string) => Buffer.from([0xfa, records.push(value)])),
      decryptStringAsync: vi.fn(async (value: Buffer) => ({
        result: records[value[1] - 1],
        shouldReEncrypt: false,
      })),
    };
  }

  it('сохраняет только шифротекст отдельно от настроек, заменяет и удаляет ключ', async () => {
    const encryption = mockStorage();
    const store = new PlusVibeKeyStore(directory, encryption);
    await new SettingsStore(directory).save({});
    const [first, second] = await Promise.all([store.saveKey(firstKey), store.saveKey(secondKey)]);

    const publicConnection = { profile: { ...PLUSVIBE_PROFILE, hasKey: true }, keyStorage: 'encrypted' };
    expect(first).toEqual(publicConnection);
    expect(second).toEqual(publicConnection);
    expect(encryption.encryptStringAsync).toHaveBeenLastCalledWith(`${PLUSVIBE_PROFILE.baseURL}\n${secondKey}`);
    const restarted = new PlusVibeKeyStore(directory, encryption);
    await expect(restarted.loadConnection()).resolves.toEqual(publicConnection);
    expect(encryption.decryptStringAsync).toHaveBeenLastCalledWith(Buffer.from([0xfa, 2]));
    expect(await readFile(join(directory, 'settings.json'), 'utf8')).not.toContain('fake-amadeus-test-only');
    expect(await readdir(directory)).toEqual(['plusvibe-key.bin', 'settings.json']);
    await expect(restarted.removeKey()).resolves.toMatchObject({ profile: { hasKey: false }, keyStorage: 'none' });
    expect(await readdir(directory)).toEqual(['settings.json']);
  });

  it('заменяет старый файл ключом только в памяти при недоступном шифровании', async () => {
    const encryption = mockStorage();
    const store = new PlusVibeKeyStore(directory, encryption);
    await store.saveKey(firstKey);
    encryption.isAsyncEncryptionAvailable.mockResolvedValue(false);

    await expect(store.saveKey(secondKey)).resolves.toMatchObject({ profile: { hasKey: true }, keyStorage: 'memory' });
    await expect(store.loadConnection()).resolves.toMatchObject({ keyStorage: 'memory' });
    expect(await readdir(directory)).toEqual([]);
    await expect(new PlusVibeKeyStore(directory, encryption).loadConnection()).resolves.toMatchObject({ keyStorage: 'none' });
    await expect(store.removeKey()).resolves.toMatchObject({ keyStorage: 'none' });
  });

  it('отклоняет неверный ключ и не использует секрет от другого адреса', async () => {
    const encryption = mockStorage();
    const store = new PlusVibeKeyStore(directory, encryption);
    await expect(store.saveKey('bad\nkey')).rejects.toThrow('Некорректный ключ PlusVibeAPI');
    await store.saveKey(firstKey);
    encryption.decryptStringAsync.mockResolvedValue({ result: `https://example.invalid/v1\n${firstKey}`, shouldReEncrypt: false });
    await expect(store.loadConnection()).resolves.toMatchObject({ profile: { hasKey: false }, keyStorage: 'unavailable' });
  });
});
