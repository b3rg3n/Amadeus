import { mkdtemp, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { grantLocal, inspectLocal, localReader, revokeLocal } from './local-attachment';
import { attachmentsSchema } from '../shared/attachment';

async function fixture(content: string) {
  const root = await mkdtemp(join(tmpdir(), 'local-text-'));
  onTestFinished(() => rm(root, { recursive: true }));
  const path = join(root, 'test.log');
  await writeFile(path, content);
  const item = grantLocal(await inspectLocal(path));
  if (item.type !== 'text' || !item.localId) throw Error();
  const id = item.localId;
  onTestFinished(() => revokeLocal(id));
  const files = attachmentsSchema.parse([item]);
  expect(JSON.stringify(files)).not.toContain(root);
  expect(JSON.stringify(files)).not.toContain('private-data');
  const reader = await localReader(files);
  if (!reader) throw Error();
  const read = (params: object, signal = new AbortController().signal) => reader(JSON.stringify({ id, ...params }), signal);
  return { path, files, id, read };
}

it('finds a match across blocks in a large log, reads neighbours and the tail', async () => {
  const { read } = await fixture('x'.repeat(65536 * 641 - 2) + 'error\r\nсосед\nprivate-data');
  expect(await read({ query: 'error' })).toMatchObject({ text: expect.stringContaining('error') });
  expect(await read({ start: 2, end: 2 })).toMatchObject({ text: '2: сосед\n' });
  expect(await read({ tail: 2 })).toMatchObject({ text: '2: сосед\n3: private-data\n' });
  expect(await read({})).toMatchObject({ truncated: true });
  await expect(read({}, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
});

it('rejects paths, other ids, binary, replacement and revoked drafts', async () => {
  const a = await fixture('private-data');
  const b = await fixture('another');
  expect(await a.read({ path: b.path })).toHaveProperty('error');
  expect(await a.read({ id: b.id })).toHaveProperty('error');
  await rename(a.path, a.path + '.old');
  await writeFile(a.path, 'private-data');
  expect(await a.read({})).toHaveProperty('error');
  await expect(localReader(a.files)).rejects.toThrow('заново');
  revokeLocal(b.id);
  await expect(localReader(b.files)).rejects.toThrow('заново');
  await writeFile(a.path, '\0binary');
  await expect(inspectLocal(a.path)).rejects.toThrow();
});
