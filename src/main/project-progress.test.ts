import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Notes } from '../shared/project-summary';
import type { KeyEncryption } from './provider-key-store';
import { ProjectProgress } from './project-progress';

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'project-progress-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });
const encryption: KeyEncryption = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async text => Buffer.from(text),
  decryptStringAsync: async data => ({ result: data.toString(), shouldReEncrypt: false }),
};
const scope = { owner: 'a', projectId: 'b', providerId: 'p', baseURL: 'url', target: 'm' };
const notes = { progress: '', plans: '', architecture: '', conventions: '' };
const preview = { action: 'project-preview', notes, parts: ['a','b','c'] } as const;
const check = () => {};
const model = async (text: string, draft: Notes) => ({ ...draft, progress: draft.progress + text });
const step = (ticket: string, text: string) => ({ action: 'project-summary' as const, ticket, text });

it('resumes a prefix after restart and recomputes all steps downstream of an edit', async () => {
  const first = new ProjectProgress(dir, encryption);
  let state = await first.run(scope, preview, check, model);
  for (const text of preview.parts) state = await first.run(scope, step(state.projectProgress.ticket, text), check, model);
  const store = new ProjectProgress(dir, encryption);
  const spy = vi.fn(model);
  expect((await store.run(scope, { ...preview, notes: state.summary }, check, spy)).projectProgress.next).toBe(3);
  expect((await store.run(scope, { ...preview, notes: { ...notes, plans: 'manual' } }, check, spy)).projectProgress.next).toBe(0);
  const edited = await store.run(scope, { ...preview, parts: ['a','x','c'] }, check, spy);
  expect(edited.projectProgress.next).toBe(1);
  expect(spy).not.toHaveBeenCalled();
  const result = await store.run(scope, step(edited.projectProgress.ticket, 'x'), check, spy);
  expect(result.summary.progress).toBe('ax');
  expect((await store.run(scope, preview, check, spy)).projectProgress.next).toBe(1);
});

it('rejects stale tickets, isolates scopes, and resets the selected chain', async () => {
  const store = new ProjectProgress(dir, encryption);
  const initial = await store.run(scope, preview, check, model);
  const input = step(initial.projectProgress.ticket, 'a');
  await expect(store.run(scope, input, check, async () => { throw Error('network'); })).rejects.toThrow('network');
  await store.run(scope, input, check, model);
  await expect(store.run(scope, input, check, model)).rejects.toThrow('Refresh');
  for (const field of Object.keys(scope)) {
    expect((await store.run({ ...scope, [field]: 'other' }, preview, check, model)).projectProgress.next).toBe(0);
  }
  expect((await store.run(scope, preview, check, model)).projectProgress.next).toBe(1);
  await store.run(scope, { ...preview, reset: true }, check, model);
  expect(await readdir(dir)).toEqual([]);
});

it('keeps anonymous and unencrypted drafts in memory only', async () => {
  for (const owner of [undefined, 'a']) {
    const store = new ProjectProgress(dir, { ...encryption, isAsyncEncryptionAvailable: async () => !owner });
    const local = { ...scope, owner };
    const initial = await store.run(local, preview, check, model);
    await store.run(local, step(initial.projectProgress.ticket, 'a'), check, model);
    expect((await store.run(local, preview, check, model)).projectProgress).toMatchObject({ next: 1, persistent: false });
    expect(await readdir(dir)).toEqual([]);
  }
});
