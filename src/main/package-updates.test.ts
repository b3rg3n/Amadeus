import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { packageTarget, packageUpdates, selectPackage } from './package-updates';

const linux = 'linux-amd64.deb';
const arm = 'macOS-arm64.dmg';
function release(version: string, suffix = linux) {
  const prefix = suffix === linux ? 'linux-v' : 'macos-v';
  return { tag_name: prefix + version, draft: false, prerelease: version.includes('-rc'),
    assets: [`Amadeus-${version}-${suffix}`, 'SHA256SUMS.txt'].map(name => ({ name })) };
}

it('isolates package architectures and skips drafts, incomplete releases and RC on stable', () => {
  expect(packageTarget('linux', 'arm64')).toBeUndefined();
  expect(packageTarget('darwin', 'x64')).toBe('macOS-x64.dmg');
  expect(packageTarget('darwin', 'arm64')).toBe(arm);
  const list = [release('1.0.0-rc9', arm), release('1.0.0-rc10', arm), release('1.0.0-rc11'),
    release('1.0.0-rc12', 'macOS-x64.dmg'), { ...release('1.0.0', arm), draft: true },
    { ...release('1.0.1', arm), assets: [{ name: `Amadeus-1.0.1-${arm}` }] }, release('0.9.0', arm)];
  expect(selectPackage(list, arm, 'rc')?.version).toBe('1.0.0-rc10');
  expect(selectPackage(list, arm, 'stable')?.version).toBe('0.9.0');
  expect(selectPackage(list, linux, 'rc')?.version).toBe('1.0.0-rc11');
});

afterEach(() => vi.unstubAllGlobals());

it('downloads only the matching pacman asset and verifies its own checksum', async () => {
  expect(packageTarget('linux', 'x64')).toBe(linux);
  expect(packageTarget('linux', 'x64', true)).toBe('pacman');
  const root = await mkdtemp(join(tmpdir(), 'amadeus-arch-'));
  try {
    const name = 'amadeus-1.8.1-1-x86_64.pkg.tar.zst';
    const entry = { ...release('1.8.1'), tag_name: 'v1.8.1' };
    entry.assets.push({ name });
    expect(selectPackage([entry], 'pacman', 'stable')).toBeUndefined();
    entry.assets.push({ name: 'SHA256SUMS-arch.txt' });
    const digest = createHash('sha256').update('arch').digest('hex');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('https://api.github.com/')) return Response.json([release('1.9.0'), entry]);
      if (url.endsWith('/SHA256SUMS-arch.txt')) return new Response(`${digest}  ${name}\n`);
      expect(url.endsWith('/' + name)).toBe(true);
      return new Response('arch');
    }));
    const ota = packageUpdates('pacman', '1.8.0', root, vi.fn(), 'stable', vi.fn());
    await ota.check();
    await ota.download();
    expect(ota.filename()).toBe(name);
    const open = vi.fn();
    await ota.install(open);
    expect(open).toHaveBeenCalledWith(join(root, name));
  } finally { await rm(root, { recursive: true, force: true }); }
});

it.each(['valid', 'corrupt', 'replaced', 'channel'])('checks downloaded package: %s', async mode => {
  const root = await mkdtemp(join(tmpdir(), 'amadeus-test-'));
  try {
    const entry = release('1.0.0-rc15');
    const name = entry.assets[0].name;
    const digest = createHash('sha256').update('package').digest('hex');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('https://api.github.com/')) return Response.json([entry]);
      if (url.endsWith('/SHA256SUMS.txt')) return new Response(`${digest}  ${name}\n`);
      expect(url).toBe(`https://github.com/b3rg3n/Amadeus/releases/download/${entry.tag_name}/${name}`);
      return new Response(mode === 'corrupt' ? 'bad' : 'package');
    }));
    const ota = packageUpdates(linux, '1.0.0-rc14', root, vi.fn(), 'rc', vi.fn());
    const open = vi.fn();
    await ota.check();
    await ota.download();
    if (mode === 'corrupt') expect(await readdir(root)).toEqual([]);
    else expect(ota.current().phase).toBe('ready');
    if (mode === 'replaced') await writeFile(join(root, name), 'different');
    if (mode === 'channel') await ota.change('stable');
    await ota.install(open);
    expect(open).toHaveBeenCalledTimes(mode === 'valid' ? 1 : 0);
    if (mode === 'corrupt' || mode === 'replaced') expect(ota.current().reason).toBe('integrity');
  } finally { await rm(root, { recursive: true, force: true }); }
});
