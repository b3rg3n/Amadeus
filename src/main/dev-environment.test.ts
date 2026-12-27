import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { devEnvironment, pathTools } from './dev-environment';

it('discovers only known executable names in absolute PATH entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tools-'));
  try {
    await writeFile(join(root, process.platform === 'win32' ? 'git.cmd' : 'git'), '', { mode: 0o755 });
    expect(await pathTools(root)).toEqual(['git']);
    expect(await pathTools('.')).toEqual([]);
  } finally { await rm(root, { recursive: true }); }
});

it('reuses the local cache across launches, filters unexpected data and refreshes stale and broken files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'env-'));
  const file = join(root, 'dev-environment-v1.json');
  const snapshot = { platform: process.platform, arch: process.arch, at: Date.now(), tools: ['git', 'PRIVATE'], vs: 'PRIVATE' };
  const scan = vi.fn(async () => snapshot);
  try {
    const first = devEnvironment(root, scan);
    await Promise.all([first('shell'), first('shell')]);
    const prompt = await devEnvironment(root, scan)('shell');
    expect(prompt).toContain('git');
    expect(prompt).not.toContain('PRIVATE');
    expect(scan).toHaveBeenCalledTimes(1);
    await writeFile(file, JSON.stringify({ ...snapshot, at: 0 }));
    await first('shell');
    await writeFile(file, '{');
    await first('shell');
    expect(scan).toHaveBeenCalledTimes(3);
  } finally { await rm(root, { recursive: true }); }
});
