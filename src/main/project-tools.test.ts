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
