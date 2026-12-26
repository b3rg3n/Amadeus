import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HistoryProgress } from './history-progress';
import type { KeyEncryption } from './provider-key-store';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'amadeus-progress-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const encryption: KeyEncryption = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async text => Buffer.from(text),
  decryptStringAsync: async data => ({ result: data.toString(), shouldReEncrypt: false }),
};
const scope = { owner: 'a', providerId: 'p', baseURL: 'https://example.invalid', target: 'x' };
const check = () => {};
const facts = [{ key: 'city', value: 'A' }];

it('resumes after restart, rechecks current facts and only sends the new tail', async () => {
  const first = new HistoryProgress(dir, encryption);
  const batch = [['one', 'two']];
  const { historyScope } = await first.run(scope, '', batch, check);
  const model = vi.fn(async () => facts);
  await first.run(scope, '', batch, check, model, false, historyScope);
  const next = new HistoryProgress(dir, encryption);
  expect(await next.run(scope, '', batch, check, model, false, historyScope)).toMatchObject({ pendingHistory: [], candidates: facts });
  expect(model).toHaveBeenCalledTimes(1);
  expect(await next.run(scope, '{"city":"A"}', [['three', 'two', 'one']], check)).toMatchObject({ pendingHistory: [['three']], candidates: [] });
  expect((await next.run(scope, '{"city":"B"}', batch, check)).candidates[0].previous).toBe('B');
  expect((await next.run(scope, '', batch, check, undefined, true)).pendingHistory).toEqual(batch);
});

it('invalidates only affected batches and preserves duplicate counts and empty results', async () => {
  const store = new HistoryProgress(dir, encryption);
  const { historyScope } = await store.run(scope, '', [['a', 'a']], check);
  await store.run(scope, '', [['a', 'a']], check, async () => facts, false, historyScope);
  await store.run(scope, '', [['a', 'a', 'b']], check);
  await store.run(scope, '', [['b']], check, async () => [], false, historyScope);
  expect(await store.run(scope, '', [['a', 'changed', 'b']], check)).toMatchObject({ pendingHistory: [['a', 'changed']], candidates: [] });
  const more = [['a', 'a', 'b', 'b']];
  expect((await store.run(scope, '', more, check)).pendingHistory).toEqual([['b']]);
  await store.run(scope, '', [['b']], check, async () => [], false, historyScope);
  expect((await store.run(scope, '', more, check)).pendingHistory).toEqual([]);
});

it('isolates accounts, endpoints and models; failed and cancelled requests remain pending', async () => {
  const store = new HistoryProgress(dir, encryption);
  const batch = [['a']];
  const { historyScope } = await store.run(scope, '', batch, check);
  let enabled = true;
  await expect(store.run(scope, '', batch, () => { if (!enabled) throw Error('off'); }, async () => {
    enabled = false; return facts;
  }, false, historyScope)).rejects.toThrow('off');
  await expect(store.run(scope, '', batch, check, async () => { throw Error('network'); }, false, historyScope)).rejects.toThrow('network');
  expect((await store.run(scope, '', batch, check)).pendingHistory).toEqual(batch);
  await store.run(scope, '', batch, check, async () => facts, false, historyScope);
  for (const diff of [{ owner: 'b' }, { target: 'y' }, { providerId: 'other' }, { baseURL: 'other' }]) {
    const other = { ...scope, ...diff };
    expect((await store.run(other, '', batch, check)).pendingHistory).toEqual(batch);
    await expect(store.run(other, '', batch, check, async () => facts, false, historyScope)).rejects.toThrow('Preview');
  }
});
