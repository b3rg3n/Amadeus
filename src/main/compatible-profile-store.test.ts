import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { saveCompatibleSchema } from '../shared/compatible-provider';
import { CompatibleProfileStore } from './compatible-profile-store';

const profile = { name: 'Local API', baseURL: 'http://127.0.0.1:32456/v1/', useKey: true };

it('разрешает HTTPS и HTTP только для loopback, нормализует адрес и запрещает данные авторизации в URL', () => {
  for (const baseURL of ['https://example.test/v1', 'http://localhost/v1', 'http://[::1]:123/v1']) {
    expect(saveCompatibleSchema.safeParse({ ...profile, baseURL }).success).toBe(true);
  }
  for (const baseURL of ['http://192.168.0.1/v1', 'http://localhost.example.test/v1', 'http://localhost@example.test/v1', 'https://user:pass@example.test/v1', 'https://example.test/v1?a=b', 'file:///v1']) {
    expect(saveCompatibleSchema.safeParse({ ...profile, baseURL }).success).toBe(false);
  }
  expect(saveCompatibleSchema.parse(profile).baseURL).toBe('http://127.0.0.1:32456/v1');
  expect(saveCompatibleSchema.safeParse({ ...profile, apiType: 'lm-studio', baseURL: 'https://example.test/v1' }).success).toBe(false);
  expect(saveCompatibleSchema.safeParse({ ...profile, apiType: 'lm-studio', baseURL: 'http://127.0.0.1:1234/v1' }).success).toBe(true);
});

it('хранит ключ отдельно, не переносит его на другой адрес и восстанавливает профиль после перезапуска', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'amadeus-compatible-'));
  const encryption = {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (value: string) => Buffer.from(value, 'utf8'),
    decryptStringAsync: async (value: Buffer) => ({ result: value.toString('utf8'), shouldReEncrypt: false }),
  };
  try {
    const store = new CompatibleProfileStore(directory, encryption);
    const first = await store.save({ ...profile, key: 'fixture-first' });
    expect(first).not.toHaveProperty('key');
    expect(await readFile(join(directory, 'compatible-provider.json'), 'utf8')).not.toContain('fixture-first');
    await expect(store.save({ ...profile, baseURL: 'https://other.example.test/v1' })).rejects.toThrow('новый ключ');
    expect((await store.credentials(first.id)).key).toBe('fixture-first');
    const second = await store.save({ ...profile, baseURL: 'https://other.example.test/v1', key: 'fixture-second' });
    expect(second.id).not.toBe(first.id);
    await expect(store.credentials(first.id)).rejects.toThrow('не доступен');
    const reopened = new CompatibleProfileStore(directory, encryption);
    expect(await reopened.load()).toEqual(second);
    expect(await reopened.credentials(second.id)).toEqual({ baseURL: second.baseURL, key: 'fixture-second' });
    await reopened.save({ ...profile, baseURL: second.baseURL, useKey: false });
    expect(await reopened.credentials(second.id)).toEqual({ baseURL: second.baseURL, key: null });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
