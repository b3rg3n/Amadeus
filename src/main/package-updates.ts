import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { UpdateState } from '../shared/amadeus';
import { compareWindowsVersions as compare, githubReleases } from './windows-feed';
import { reason } from './updates';

type Channel = 'stable' | 'rc';
type Target = 'macOS-arm64.dmg' | 'macOS-x64.dmg' | 'linux-amd64.deb' | 'pacman';
export function packageTarget(platform: string, arch: string, pacman = false): Target | undefined {
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) return `macOS-${arch}.dmg`;
  if (platform === 'linux' && arch === 'x64') return pacman ? 'pacman' : 'linux-amd64.deb';
}

function checksumFile(target: Target) {
  return target === 'pacman' ? 'SHA256SUMS-arch.txt' : 'SHA256SUMS.txt';
}

export function selectPackage(list: Awaited<ReturnType<typeof githubReleases>>, target: Target, channel: Channel) {
  let best: { version: string; name: string; url: string } | undefined;
  const prefix = target.startsWith('macOS') ? 'macos-v' : 'linux-v';
  for (const release of list) {
    const { draft, prerelease, tag_name: tag, assets } = release;
    if (draft || (prerelease && channel !== 'rc')) continue;
    const start = tag.startsWith(prefix) ? prefix : 'v';
    if (!tag.startsWith(start) || (prerelease && start === 'v')) continue;
    const version = tag.slice(start.length);
    if (!/^\d+\.\d+\.\d+(-rc[1-9]\d*)?$/.test(version) || version.includes('-rc') !== prerelease) continue;
    const name = target === 'pacman'
      ? `amadeus-${version.replace('-rc', 'rc')}-1-x86_64.pkg.tar.zst`
      : `Amadeus-${version}-${target}`;
    if (![name, checksumFile(target)].every(file => assets.some(a => a.name === file))) continue;
    if (!best || compare(version, best.version) > 0)
      best = { version, name, url: `https://github.com/b3rg3n/Amadeus/releases/download/${tag}/` };
  }
  return best;
}

async function get(url: string, timeout: number) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout), cache: 'no-store' });
  if (response.status !== 200 || !response.body) throw Error(`GitHub asset: ${response.status}`);
  return response;
}

async function verify(path: string, expected: string) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part);
  if (hash.digest('hex') !== expected) throw Error('Invalid checksum');
}

export function packageUpdates(target: Target, installed: string, root: string,
  publish: (state: UpdateState) => void, initial: Channel, save: (channel: Channel) => void) {
  let channel = initial;
  let state: UpdateState = { phase: 'idle' };
  let selected: ReturnType<typeof selectPackage>;
  let digest = '';
  function set(next: UpdateState) {
    state = next;
    publish({ ...state, channel });
  }
  return {
    current: () => state,
    filename: () => selected?.name,
    channel: () => channel,
    async change(next: Channel) {
      if (channel === next || ['checking', 'downloading'].includes(state.phase)) return;
      save(next);
      channel = next;
      set({ phase: 'idle' });
      await this.check();
    },
    async check(background = false) {
      if (!['idle', 'latest', 'error'].includes(state.phase) || (background && state.phase === 'error')) return;
      set({ phase: 'checking' });
      try {
        selected = selectPackage(await githubReleases(), target, channel);
        if (selected && compare(selected.version, installed) > 0) set({ phase: 'available', version: selected.version });
        else set({ phase: background ? 'idle' : 'latest' });
      } catch (error) {
        set(background ? { phase: 'idle' } : { phase: 'error', reason: reason(error) });
      }
    },
    async download() {
      if (!selected || !(state.phase === 'available' || (state.phase === 'error' && state.version))) return;
      const { url, name, version } = selected;
      const path = join(root, name);
      const partial = path + '.part';
      set({ phase: 'downloading', version });
      try {
        const sums = await (await get(url + checksumFile(target), 15000)).text();
        const lines = sums.split(/\r?\n/).filter(line => line.slice(64) === '  ' + name);
        if (lines.length !== 1 || !/^[a-f0-9]{64}$/.test(lines[0].slice(0, 64))) throw Error('Invalid checksum');
        digest = lines[0].slice(0, 64);
        await mkdir(root, { recursive: true, mode: 0o700 });
        await rm(partial, { force: true });
        const response = await get(url + name, 900000);
        const size = Number(response.headers.get('content-length'));
        async function* chunks() {
          let bytes = 0;
          for await (const chunk of response.body!) {
            bytes += chunk.length;
            const progress = Math.min(99, Math.floor(bytes * 100 / size));
            if (size > 0 && progress !== state.progress) set({ phase: 'downloading', version, progress });
            yield chunk;
          }
        }
        await pipeline(chunks(), createWriteStream(partial, { flags: 'wx', mode: 0o600 }));
        await verify(partial, digest);
        await rename(partial, path);
        set({ phase: 'ready', version });
      } catch (error) {
        await rm(partial, { force: true }).catch(() => {});
        const failure = reason(error);
        set({ phase: 'error', reason: failure, version: ['space', 'network', 'access'].includes(failure) ? version : undefined });
      }
    },
    async install(open: (path: string) => Promise<void>) {
      if (!selected || state.phase !== 'ready') return;
      const path = join(root, selected.name);
      set({ phase: 'checking' });
      try {
        await verify(path, digest);
        await open(path);
        set({ phase: 'ready', version: selected.version });
        return true;
      } catch (error) {
        set({ phase: 'error', reason: reason(error) });
      }
    },
  };
}
