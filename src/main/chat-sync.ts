import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import type { Snapshot } from '../shared/account-data';

const checkpoint = z.object({
  revision: z.string().regex(/^[1-9]\d{0,18}$/), offset: z.int().min(0).max(2000), digest: z.string().length(64),
});
type Checkpoint = z.infer<typeof checkpoint>;

// Store only progress, never a second copy of prompts or answers.
const progress = z.object({
  enabled: z.boolean(),
  chats: z.record(z.uuid(), z.object({
    count: z.int().positive(), last: z.uuid(), pending: z.boolean(), awaiting: z.boolean().optional(), error: z.string().optional(),
    checkpoint: checkpoint.optional(),
  })),
});
type Progress = z.infer<typeof progress>;
type Chat = Pick<Snapshot, 'turns'>;

export class ChatSync {
  private value: Progress;
  constructor(private readonly path: string) {
    this.value = existsSync(path) ? progress.parse(JSON.parse(readFileSync(path, 'utf8'))) : { enabled: true, chats: {} };
    // Resume unfinished uploads once after restart; the workspace recovers running turns as interrupted.
    for (const c of Object.values(this.value.chats)) if (c.awaiting && !c.error) c.pending = true;
  }

  private save(next: Progress) {
    writeFileSync(this.path + '.tmp', JSON.stringify(next), { mode: 0o600 });
    renameSync(this.path + '.tmp', this.path);
    this.value = next;
  }

  private generation = 0;
  get epoch() { return this.generation; }
  get enabled() { return this.value.enabled; }
  get issues() {
    return Object.fromEntries(Object.entries(this.value.chats)
      .filter(([, c]) => c.error || c.pending)
      .map(([id, c]) => [id, c.error ? { error: c.error } : { pending: true }]));
  }
  blocked(id: string) {
    const chat = this.value.chats[id];
    return !!(chat?.pending || chat?.error);
  }
  get tracked() {
    return Object.fromEntries(Object.entries(this.value.chats).map(([id, c]) => [id, c.last]));
  }
  get pending() { return Object.keys(this.value.chats).filter(id => this.value.chats[id].pending); }
  get error() { return Object.values(this.value.chats).find(c => c.error)?.error; }

  toggle(enabled: boolean) {
    const chats = { ...this.value.chats };
    if (!enabled) for (const [id, c] of Object.entries(chats)) {
      if (c.pending || c.awaiting || c.error) delete chats[id];
    }
    this.save({ enabled, chats });
    if (!enabled) this.generation++;
  }

  checkpoint(id: string) { return this.value.chats[id]?.checkpoint; }

  track(id: string, { turns }: Chat, pending = false, confirmed?: Checkpoint) {
    const entry = { count: turns.length, last: turns[turns.length - 1].runId, pending, awaiting: turns.at(-1)?.outcome === 'pending',
      checkpoint: confirmed ?? (pending ? this.checkpoint(id) : undefined) };
    const chats = { ...this.value.chats };
    delete chats[id];
    chats[id] = entry;
    this.save({ ...this.value, chats });
  }

  // Local history is append-only. Never include a gap (offline account, disabled sync,
  // different user or pre-existing local chat) without an explicit manual upload.
  accepts(id: string, { turns }: Chat, runId?: string) {
    const previous = this.value.chats[id];
    if (!this.enabled || !turns.length || previous?.error) return false;
    if (runId && previous?.awaiting && previous.last === runId && previous.count === turns.length && turns.at(-1)?.runId === runId) return true;
    if (!runId) return previous?.pending && previous.count === turns.length && previous.last === turns.at(-1)?.runId;
    return turns.at(-1)?.runId === runId && (previous
      ? previous.count === turns.length - 1 && previous.last === turns.at(-2)?.runId
      : turns.length === 1);
  }

  deferRetry(id: string) {
    const chats = { ...this.value.chats };
    const entry = chats[id];
    if (!entry || entry.error || (!entry.pending && !entry.awaiting)) return;
    delete chats[id];
    chats[id] = { ...entry, pending: true };
    this.save({ ...this.value, chats });
  }

  // A newer local turn may already be saved but not yet processed by the sync queue.
  pauseRetry(id: string) {
    const entry = { ...this.value.chats[id], pending: false };
    this.save({ ...this.value, chats: { ...this.value.chats, [id]: entry } });
  }

  stop(id: string, error?: string) {
    const chats = { ...this.value.chats };
    if (error && chats[id]) chats[id] = { ...chats[id], pending: false, error };
    else delete chats[id];
    this.save({ ...this.value, chats });
  }
}
