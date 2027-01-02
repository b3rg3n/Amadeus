import { useReducer, useState } from 'react';

export const draftPrefix = (id: string) => `amadeus.draft.v1:${id}:`;
export const draftKey = (id: string, owner?: string) => draftPrefix(id) + (owner ? `account:${owner}` : 'local');

export function joinSpeech(current: string, part: string) {
  if (!current || !part || /[\s(]$/.test(current) || /^[\s)]/.test(part)) return current + part;
  return `${current} ${part}`;
}

// Only unsent text belongs here. Never serialize attachments or a whole session.
export class TextDrafts {
  private memory = new Map<string, string>();
  private deleted = new Set<string>();
  private transcripts = new Map<string, { token: symbol; text: string }>();

  transcript(key: string) { return this.transcripts.get(key)?.text; }

  private last?: { key: string; token: symbol; audio: ArrayBuffer[]; prefix: string; expected?: string };

  recording(key: string) { return this.last?.key === key ? this.last : undefined; }

  capture(id: string, owner: string | undefined, token: symbol, audio: ArrayBuffer) {
    if (this.deleted.has(id)) return;
    const key = draftKey(id, owner);
    if (this.last?.token !== token || this.last.key !== key) {
      const prefix = this.read(key);
      this.last = { key, token, audio: [], prefix, expected: prefix };
      this.transcripts.delete(key);
    }
    this.last.audio.push(audio);
  }

  discard(id: string, owner: string | undefined, token: symbol) {
    const key = draftKey(id, owner);
    const last = this.recording(key);
    if (last?.token !== token) return;
    this.last = undefined;
    this.transcripts.delete(key);
    this.edit(id, owner, current => current === last.expected ? last.prefix : current);
  }

  retry(id: string, owner: string | undefined, token: symbol, text: string) {
    const key = draftKey(id, owner);
    const last = this.recording(key);
    if (!text || last?.token !== token || this.deleted.has(id)) return;
    this.transcripts.set(key, { token, text });
    if (last.expected !== this.read(key)) return;
    last.expected = joinSpeech(last.prefix, text);
    this.edit(id, owner, () => last.expected!);
  }

  appendSpeech(id: string, owner: string | undefined, token: symbol, chunk: string) {
    const part = chunk.replace(/^[ \t]+|[ \t]+$/g, '');
    if (!part || this.deleted.has(id)) return;
    const key = draftKey(id, owner);
    const last = this.transcripts.get(key);
    this.transcripts.set(key, { token, text: last?.token === token ? joinSpeech(last.text, part) : part });
    const recording = this.recording(key);
    this.edit(id, owner, current => {
      const next = joinSpeech(current, part);
      if (recording?.token === token) recording.expected = recording.expected === current ? next : undefined;
      return next;
    });
  }

  sent(id: string, owner: string | undefined, submitted: string) {
    if (this.read(draftKey(id, owner)) !== submitted) return;
    if (this.last?.key === draftKey(id, owner)) this.last = undefined;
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
    if (this.last?.key.startsWith(start)) this.last = undefined;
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
    recording: (id: string) => store.recording(draftKey(id, owner)),
    capture(id: string, token: symbol, audio: ArrayBuffer) { store.capture(id, owner, token, audio); refresh(); },
    discard(id: string, token: symbol) { store.discard(id, owner, token); refresh(); },
    retry(id: string, token: symbol, text: string) { store.retry(id, owner, token, text); refresh(); },
    appendSpeech(id: string, token: symbol, text: string) { store.appendSpeech(id, owner, token, text); refresh(); },
    sent(id: string, submitted: string) { store.sent(id, owner, submitted); refresh(); },
    failed: (id: string) => store.failed.has(draftKey(id, owner)),
    edit(id: string, change: (text: string) => string) { store.edit(id, owner, change); refresh(); },
    forget(id: string) { store.forget(id); refresh(); },
  };
}
