// Windows and macOS publish independent tags. Never use the first prerelease
// from the GitHub Atom feed: it may be a DMG or an older release.
export const stableFeed = { provider: 'github', owner: 'b3rg3n', repo: 'Amadeus' } as const;
const versionPattern = /^(\d+)\.(\d+)\.(\d+)(?:-rc([1-9]\d*))?$/;

// Our legacy rc9 / rc10 suffixes sort lexically in SemVer, not numerically.
export function compareWindowsVersions(a: string, b: string) {
  const parts = (v: string) => {
    const match = versionPattern.exec(v);
    if (!match) throw Error('Invalid Windows version');
    return match.slice(1).map(n => n === undefined ? Infinity : Number(n));
  };
  const left = parts(a), right = parts(b);
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

type Release = { tag_name: string; draft: boolean; prerelease: boolean; assets: { name: string }[] };

export function latestWindowsVersion(releases: Release[]) {
  let best: string | undefined;
  for (const release of releases) {
    const { tag_name: tag, prerelease: rc } = release;
    const prefix = rc ? 'windows-v' : 'v';
    if (release.draft || !tag.startsWith(prefix)) continue;
    const version = tag.slice(prefix.length);
    if (!versionPattern.test(version) || version.includes('-rc') !== rc) continue;
    const exe = `Amadeus-Setup-${version}-x64.exe`;
    if (![exe, `${exe}.blockmap`, 'latest.yml'].every(name => release.assets.some(asset => asset.name === name))) continue;
    if (!best || compareWindowsVersions(version, best) > 0) best = version;
  }
  if (!best) throw Error('ERR_UPDATER_NO_PUBLISHED_VERSIONS');
  return best;
}

export async function previewVersion() {
  return latestWindowsVersion(await githubReleases());
}

export async function githubReleases(): Promise<Release[]> {
  const response = await fetch('https://api.github.com/repos/b3rg3n/Amadeus/releases?per_page=100', {
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
  });
  if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0'))
    throw Error('ERR_RELEASE_RATE_LIMIT');
  if (!response.ok) throw Error(`GitHub releases: ${response.status}`);
  return response.json();
}

export function windowsFeed(version: string) {
  const tag = version.includes('-rc') ? `windows-v${version}` : `v${version}`;
  return { provider: 'generic', url: `https://github.com/b3rg3n/Amadeus/releases/download/${tag}/`, useMultipleRangeRequest: false } as const;
}
