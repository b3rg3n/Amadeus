import { useReducer, useState } from 'react';

export const draftPrefix = (id: string) => `amadeus.draft.v1:${id}:`;
export const draftKey = (id: string, owner?: string) => draftPrefix(id) + (owner ? `account:${owner}` : 'local');

// Only unsent text belongs here. Never serialize attachments or a whole session.
export class TextDrafts {
  private memory = new Map<string, string>();
  private deleted = new Set<string>();
  private transcripts = new Map<string, { token: symbol; text: string }>();

  transcript(key: string) { return this.transcripts.get(key)?.text; }

  appendSpeech(id: string, owner: string | undefined, token: symbol, chunk: string) {
    const part = chunk.trim();
    if (!part || this.deleted.has(id)) return;
    const key = draftKey(id, owner);
    const last = this.transcripts.get(key);
    this.transcripts.set(key, { token, text: last?.token === token ? `${last.text} ${part}` : part });
    this.edit(id, owner, current => current && !/\s$/.test(current) ? `${current} ${part}` : current + part);
  }

  sent(id: string, owner: string | undefined, submitted: string) {
    if (this.read(draftKey(id, owner)) !== submitted) return;
    this.transcripts.delete(draftKey(id, owner));
    this.edit(id, owner, () => '');
  }
  readonly failed = new Set<string>();
  constructor(private storage: () => Storage) {}

  read(key: string): string {
    if (this.memory.has(key)) return this.memory.get(key)!;
    try {
      const text = this.storage().getItem(key) ?? '';
      this.memory.set(key, text);
      return text;
    } catch { this.failed.add(key); return ''; }
  }

  edit(id: string, owner: string | undefined, change: (text: string) => string) {
    if (this.deleted.has(id)) return; // late dictation result
    const key = draftKey(id, owner);
    const before = this.read(key);
    const text = change(before);
    if (text === before) return;
    this.memory.set(key, text);
    try {
      const storage = this.storage();
      if (!text) storage.removeItem(key);
      else storage.setItem(key, text);
      this.failed.delete(key);
    } catch {
      this.failed.add(key);
      // Don't restore an older version after a quota failure.
      try { this.storage().removeItem(key); } catch { /* storage unavailable */ }
    }
  }

  forget(id: string) {
    this.deleted.add(id);
    const start = draftPrefix(id);
    for (const key of this.transcripts.keys()) if (key.startsWith(start)) this.transcripts.delete(key);
    for (const key of this.memory.keys()) if (key.startsWith(start)) this.memory.delete(key);
    for (const key of this.failed) if (key.startsWith(start)) this.failed.delete(key);
    try {
      const storage = this.storage();
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (key?.startsWith(start)) storage.removeItem(key);
      }
    } catch { /* Local storage is optional. */ }
  }
}

export function useTextDrafts(owner?: string) {
  const [store] = useState(() => new TextDrafts(() => localStorage));
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  return {
    read: (id: string) => store.read(draftKey(id, owner)),
    transcript: (id: string) => store.transcript(draftKey(id, owner)),
    appendSpeech(id: string, token: symbol, text: string) { store.appendSpeech(id, owner, token, text); refresh(); },
    sent(id: string, submitted: string) { store.sent(id, owner, submitted); refresh(); },
    failed: (id: string) => store.failed.has(draftKey(id, owner)),
    edit(id: string, change: (text: string) => string) { store.edit(id, owner, change); refresh(); },
    forget(id: string) { store.forget(id); refresh(); },
  };
}
