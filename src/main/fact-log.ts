import { safeStorage } from 'electron';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { AccountData, DataCommand, FactChange } from '../shared/account-data';

type Options = Extract<DataCommand, { op: 'profile' }>['organization'];
type Log = NonNullable<AccountData['organization']> & { baseline?: Record<string, string> };

// Only successful profile reads/writes count. Never send the baseline to the renderer.
export function observeFacts(file: string, facts: Record<string, string>, options?: Options): AccountData['organization'] {
  const tmp = file + '.tmp';
  try {
    if (!safeStorage.isEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) return;
    const exists = existsSync(file);
    const old: Log = exists ? JSON.parse(safeStorage.decryptString(readFileSync(file))) :
      { categories: [], track: false, history: [] };
    const track = options?.track ?? old.track;
    const categories = (options?.categories ?? old.categories).filter(([key, label]) => label && Object.hasOwn(facts, key));
    let history: FactChange[] = [];
    if (track && !options?.clear && old.baseline) {
      const date = Date.now();
      const keys = new Set([...Object.keys(old.baseline), ...Object.keys(facts)]);
      for (const key of keys) {
        const before = Object.hasOwn(old.baseline, key) ? old.baseline[key] : undefined;
        const after = Object.hasOwn(facts, key) ? facts[key] : undefined;
        if (before !== after) history.push({ key, before, after, date });
      }
      history = history.concat(old.history).slice(0, 100);
    }
    const organization = { categories, track, history };
    if (!track && !categories.length) {
      if (exists) rmSync(file);
    } else if (options || history[0] !== old.history[0] || categories.length !== old.categories.length) {
      const data: Log = { ...organization, baseline: track ? facts : undefined };
      writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(data)));
      renameSync(tmp, file);
    }
    return organization;
  } catch {
    try { rmSync(tmp, { force: true }); } catch { /* optional encrypted cache */ }
    return undefined;
  }
}
