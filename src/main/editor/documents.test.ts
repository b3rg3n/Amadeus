import { randomUUID, createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { editorService } from './documents';
import { ProjectTools } from '../project-tools';

const projectId = randomUUID();
let root: string;
let active: string;
const api = editorService(() => ({ id: active, path: root }));
const read = (path: string) => api.openDocument({ projectId, path });
beforeEach(async () => {
  active = projectId;
  root = await realpath(await mkdtemp(join(tmpdir(), 'amadeus-editor-')));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

it('lists one level with directories first, paginates and filters', async () => {
  await mkdir(join(root, 'Я'));
  await writeFile(join(root, 'Я', 'nested'), '');
  await writeFile(join(root, '.env'), '');
  await Promise.all(Array.from({ length: 100 }, (_, n) => writeFile(join(root, `${n}.txt`), '')));
  const first = await api.listDirectory({ projectId, path: '' });
  expect(first.entries[0]).toEqual({ name: 'Я', directory: true });
  expect(first.next).toBe(100);
  expect((await api.listDirectory({ projectId, path: '', cursor: first.next })).entries).toHaveLength(1);
  expect((await read('Я/nested')).text).toBe('');
});

it('preserves original UTF-8 bytes in version and does not expand agent limits', async () => {
  const text = 'Привет\r\n'.repeat(12000);
  await writeFile(join(root, 'код.ts'), '\ufeff' + text);
  const doc = await read('код.ts');
  expect(doc.text === text).toBe(true);
  expect(doc.bom).toBe(true);
  expect(doc.eol).toBe('CRLF');
  expect(doc.version).toBe(createHash('sha256').update('\ufeff' + text).digest('hex'));
  await expect(new ProjectTools(root).execute('read_file', { path: 'код.ts' }, new AbortController().signal)).rejects.toThrow();
});

it('rejects stale reads and inactive projects', async () => {
  await writeFile(join(root, 'a'), 'text');
  const pending = read('a');
  active = randomUUID();
  await expect(pending).rejects.toThrow('Проект изменился');
  await expect(api.listDirectory({ projectId, path: '' })).rejects.toThrow('не активен');
});

it('blocks traversal, protected paths and junctions', async () => {
  await writeFile(join(root, '.env'), '');
  await symlink(tmpdir(), join(root, 'escape'), 'junction');
  await expect(read('.env')).rejects.toThrow();
  for (const path of ['..', root, 'escape']) await expect(api.listDirectory({ projectId, path })).rejects.toThrow();
});

it('refuses oversized, invalid UTF-8 and binary documents', async () => {
  for (const bytes of [Buffer.alloc(2097153, 65), Buffer.from([255]), Buffer.from([0])]) {
    await writeFile(join(root, 'a'), bytes);
    await expect(read('a')).rejects.toThrow();
  }
});

async function fixture(raw: string) {
  const path = 'index.ts';
  await writeFile(join(root, path), raw);
  const doc = await read(path);
  return (text: string, normalize = false) => api.saveDocument({ projectId, path, expectedVersion: doc.version, text, normalize });
}

it('preserves BOM and CRLF on save and rejects stale versions', async () => {
  const save = await fixture('\ufeffa\r\nb');
  const saved = await save('Я\nб');
  await expect(save('stale')).rejects.toThrow();
  expect(await read('index.ts')).toMatchObject({ ...saved, bom: true, text: 'Я\r\nб' });
});

it('requires explicit normalization', async () => {
  const save = await fixture('1\n2\r\n');
  await expect(save('3\r\n')).rejects.toThrow();
  await save('3\r\n', true);
  expect((await read('index.ts')).text).toBe('3\n');
});

it('does not overwrite an external change', async () => {
  const save = await fixture('old');
  await writeFile(join(root, 'index.ts'), 'outside');
  await expect(save('mine')).rejects.toThrow();
  expect((await read('index.ts')).text).toBe('outside');
});

it('checks byte size and active project', async () => {
  const save = await fixture('');
  await expect(save('Я'.repeat(1100000))).rejects.toThrow();
  active = randomUUID();
  await expect(save('mine')).rejects.toThrow();
});
