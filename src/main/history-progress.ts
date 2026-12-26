import { createHash } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { HistoryFact } from '../shared/account';
import type { KeyEncryption } from './provider-key-store';
import { parseHistory } from './smart-memory';

type Scope = { owner: string; providerId: string; target: string; baseURL: string };
type Entry = { ids: string[]; facts: HistoryFact[] };
const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

// Keep the original batch boundaries even when the session list is reordered or grows.
// Facts belong to a whole batch: invalidate all its suggestions if any member disappears.
export function remaining(entries: Entry[], messages: string[]) {
  const counts = new Map<string, number>();
  const ids = messages.map(hash);
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  const reused = entries.filter(entry => {
    const taken: string[] = [];
    for (const id of entry.ids) {
      if (!counts.get(id)) {
        for (const prev of taken) counts.set(prev, counts.get(prev)! + 1);
        return false;
      }
      counts.set(id, counts.get(id)! - 1);
      taken.push(id);
    }
    return true;
  });
  const pending: string[][] = [];
  ids.forEach((id, i) => {
    if (!counts.get(id)) return;
    counts.set(id, counts.get(id)! - 1);
    const text = messages[i], last = pending.at(-1);
    if (!last || last.length >= 40 || JSON.stringify(last).length + JSON.stringify(text).length + 1 > 6000)
      pending.push([text]);
    else last.push(text);
  });
  return { reused, pending };
}

export class HistoryProgress {
  private volatile = new Map<string, Entry[]>();
  private busy = false;
  private planned = new Map<string, string[]>();
  constructor(private dir: string, private encryption: KeyEncryption) {}

  async run(scope: Scope, context: string, batches: string[][], current: () => void,
    analyze?: () => Promise<HistoryFact[]>, reset = false, expected?: string) {
    if (this.busy) throw Error('Analysis in progress');
    this.busy = true;
    try {
      const key = hash([1, scope.owner, scope.providerId, scope.target, scope.baseURL]);
      if (analyze && expected !== key) throw Error('Preview required');
      const path = join(this.dir, `history-${key}.bin`);
      const persistentHistory = await this.encryption.isAsyncEncryptionAvailable();
      current();
      if (reset) {
        await rm(path, { force: true });
        this.volatile.delete(key);
      }
      let entries = this.volatile.get(key) ?? [];
      if (persistentHistory) {
        const data = await readFile(path).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (data) entries = JSON.parse((await this.encryption.decryptStringAsync(data)).result);
      }
      current();
      const { reused, pending } = remaining(entries, batches.flat());
      let selected = reused;
      const queue = this.planned.get(key);
      if (!analyze) this.planned.set(key, pending.map(hash));
      else if (queue?.[0] === hash(batches[0])) {
        // Only preview sees the full multiset. A confirmed new batch can be identical
        // to an earlier one if the user repeated a message in another turn.
        const entry = { ids: batches.flat().map(hash), facts: await analyze() };
        current();
        const next = [...entries, entry];
        if (persistentHistory) {
          const encrypted = await this.encryption.encryptStringAsync(JSON.stringify(next));
          if (!encrypted.length) throw Error('Empty checkpoint');
          current();
          await writeFile(path + '.tmp', encrypted);
          current();
          await rename(path + '.tmp', path);
        } else this.volatile.set(key, next);
        queue.shift();
        selected = [entry];
      } else if (pending.length) throw Error('Refresh preview');
      current();
      return { signedIn: true, historyScope: key, persistentHistory, pendingHistory: pending,
        candidates: selected.flatMap(entry => parseHistory(JSON.stringify(entry.facts), context)) };
    } finally { this.busy = false; }
  }
}
