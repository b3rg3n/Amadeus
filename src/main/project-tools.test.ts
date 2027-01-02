import { mkdtemp, mkdir, writeFile, symlink, link, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ProjectTools } from './project-tools';

it('читает и ищет только допустимые текстовые файлы проекта', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'amadeus-tools-'));
  try {
    const root = join(parent, 'project');
    await mkdir(join(root, 'src'), { recursive: true });
    await mkdir(join(root, '.git'));
    await mkdir(join(root, 'node_modules'));
    await writeFile(join(root, 'src', 'app.ts'), 'first\nneedle here\n');
    await writeFile(join(root, '.env.local'), 'needle secret');
    await writeFile(join(root, '.envrc'), 'needle secret');
    await writeFile(join(root, 'private.pem'), 'needle secret');
    await writeFile(join(root, '.git', 'config'), 'needle secret');
    await writeFile(join(root, 'node_modules', 'index.js'), 'needle secret');
    await writeFile(join(root, 'binary.txt'), Buffer.from([0, 1, 255]));
    await writeFile(join(parent, 'outside.txt'), 'needle outside');
    await symlink(parent, join(root, 'escape'), 'junction');
    await link(join(parent, 'outside.txt'), join(root, 'hardlink.txt'));
    const tools = new ProjectTools(await realpath(root));
    const signal = new AbortController().signal;
    expect(await tools.execute('list_files', {}, signal)).toEqual({ files: ['src/app.ts'], truncated: false });
    expect(await tools.execute('search_text', { query: 'needle' }, signal)).toEqual({ matches: [{ path: 'src/app.ts', line: 2, text: 'needle here' }], truncated: false });
    expect(await tools.execute('read_file', { path: 'src/app.ts' }, signal)).toEqual({ path: 'src/app.ts', text: 'first\nneedle here\n', truncated: false });
    for (const path of ['../outside.txt', join(parent, 'outside.txt'), 'C:\\outside.txt', 'C:outside.txt', 'src/../.env.local', '.env.local', '.envrc', 'private.pem', 'binary.txt', 'escape/outside.txt', 'hardlink.txt', 'src/app.ts:secret']) {
      await expect(tools.execute('read_file', { path }, signal)).rejects.toThrow();
    }
    await expect(tools.execute('list_files', { path: 'escape' }, signal)).rejects.toThrow();
    await writeFile(join(root, 'long.txt'), 'a'.repeat(30000));
    expect(await tools.execute('read_file', { path: 'long.txt' }, signal)).toMatchObject({ text: 'a'.repeat(20000), truncated: true });
    await writeFile(join(root, 'lines.txt'), 'a'.repeat(19998) + '\r\nsecond\r\nthird');
    expect(await tools.execute('read_file', { path: 'lines.txt' }, signal)).toMatchObject({ nextLine: 2, truncated: true });
    expect(await tools.execute('read_file', { path: 'lines.txt', startLine: 2, endLine: 2 }, signal))
      .toMatchObject({ text: 'second\r\n', truncated: false, totalLines: 3 });
    expect(await tools.execute('read_file', { path: 'lines.txt', startLine: 3, endLine: 2 }, signal)).toHaveProperty('error');
    await expect(tools.execute('read_file', { path: 'lines.txt', startLine: 0 }, signal)).rejects.toThrow();
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(tools.execute('list_files', {}, cancelled.signal)).rejects.toThrow();
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

it('поднимает порог до 512 КиБ только для package-lock.json', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'amadeus-lock-'));
  try {
    const root = join(parent, 'project');
    await mkdir(join(root, 'huge'), { recursive: true });
    await mkdir(join(root, 'secret'), { recursive: true });
    const lock = `{"lockfileVersion":3,"note":"needle","filler":"${'a'.repeat(100 * 1024)}"}`;
    const privateKeyHeader = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
    await writeFile(join(root, 'package-lock.json'), lock);
    await writeFile(join(root, 'big.txt'), `needle ${'b'.repeat(100 * 1024)}`);
    await writeFile(join(root, 'other.package-lock.json'), `needle ${'c'.repeat(100 * 1024)}`);
    await writeFile(join(root, 'huge', 'package-lock.json'), `needle ${'d'.repeat(600 * 1024)}`);
    await writeFile(join(root, 'secret', 'package-lock.json'), `${privateKeyHeader}\n${'e'.repeat(100 * 1024)}`);
    const tools = new ProjectTools(await realpath(root));
    const signal = new AbortController().signal;
    expect(await tools.execute('list_files', {}, signal)).toEqual({ files: ['package-lock.json'], truncated: false });
    expect(await tools.execute('search_text', { query: 'needle' }, signal))
      .toMatchObject({ matches: [{ path: 'package-lock.json', line: 1 }], truncated: false });
    const read = await tools.execute('read_file', { path: 'package-lock.json' }, signal) as { text: string; truncated: boolean };
    expect(read).toMatchObject({ truncated: true });
    expect(read.text).toHaveLength(20000);
    expect(read.text.startsWith('{"lockfileVersion":3,"note":"needle"')).toBe(true);
    for (const path of ['big.txt', 'other.package-lock.json', 'huge/package-lock.json', 'secret/package-lock.json']) {
      await expect(tools.execute('read_file', { path }, signal)).rejects.toThrow();
    }
    await writeFile(join(root, 'long-lock.txt'), lock);
    await expect(tools.execute('read_file', { path: 'long-lock.txt' }, signal)).rejects.toThrow();
    await expect(tools.execute('propose_edit', { path: 'package-lock.json', old_text: 'needle', new_text: 'pin' }, signal))
      .rejects.toThrow('Результат слишком большой');
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
