import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, writeFile, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi, beforeEach, afterEach } from 'vitest';
import { EditorSync, UnsavedConflict } from './sync';
import { ProjectTools } from '../project-tools';
import { editorService } from './documents';
import { EditReview } from '../agent/edit-review';

const projectId = randomUUID();
const doc = { projectId, path: 'a.txt' };
const signal = new AbortController().signal;
let root: string, tools: ProjectTools, sync: EditorSync;
const active = () => ({ id: projectId, path: root });
const notify = vi.fn();
const trash = vi.fn(async () => {});
const preview = () => tools.previewEdit({ path: doc.path, old_text: 'old', new_text: 'new' }, signal);
const track = (dirty: boolean, path = doc.path) => sync.track([{ projectId, path, dirty }]);
beforeEach(async () => {
  notify.mockClear();
  root = await realpath(await mkdtemp(join(tmpdir(), 'amadeus-sync-')));
  await writeFile(join(root, doc.path), 'old');
  sync = new EditorSync(active, notify);
  tools = new ProjectTools(root, trash, sync.agent(projectId));
});
afterEach(async () => { sync.clear(); await rm(root, { recursive: true, force: true }); });

it('rejects automatic approval with an actionable reason and allows a later clean edit', async () => {
  track(true);
  const review = new EditReview(vi.fn(), vi.fn(), vi.fn());
  const result = await review.review({ sessionId: randomUUID(), runId: randomUUID() }, await preview(), tools, signal, true);
  expect(result).toMatchObject({ status: 'conflict', applied: false, error: expect.stringContaining('Несохранённые') });
  expect(await readFile(join(root, doc.path), 'utf8')).toBe('old');
  track(false);
  await tools.applyEdit(await preview(), signal);
  expect(notify).toHaveBeenCalledWith(projectId, ['a.txt'], true);
});

it('checks both sides of a move and a pending deletion after preview', async () => {
  const move = await tools.previewMove({ path: doc.path, destination: 'b.txt' }, signal);
  const deletion = await tools.previewDeletion({ path: doc.path }, signal);
  for (const path of ['B.txt', 'a.txt']) {
    track(true, path);
    await expect(tools.applyEdit(move, signal)).rejects.toBeInstanceOf(UnsavedConflict);
  }
  await expect(tools.applyEdit(deletion, signal)).rejects.toBeInstanceOf(UnsavedConflict);
  expect(trash).not.toHaveBeenCalled();
});

it('rechecks typing during async validation', async () => {
  const edit = await preview();
  const resolve = tools.resolve.bind(tools);
  vi.spyOn(tools, 'resolve').mockImplementationOnce(path => { track(true); return resolve(path); });
  await expect(tools.applyEdit(edit, signal)).rejects.toBeInstanceOf(UnsavedConflict);
});

it('serializes competing saves without overwriting the first', async () => {
  const editor = editorService(active);
  const { version } = await editor.openDocument(doc);
  const save = (text: string) => sync.enqueue(() => editor.saveDocument({ ...doc, expectedVersion: version, text }));
  const results = await Promise.allSettled([save('first'), save('second')]);
  expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
  expect(await readFile(join(root, doc.path), 'utf8')).toBe('first');
});

it('notifies on external rename and recreation of an open path', async () => {
  track(false);
  const next = async () => {
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith(projectId, [doc.path], false), { timeout: 3500 });
    notify.mockClear();
  };
  await next();
  await rename(join(root, doc.path), join(root, 'renamed.txt'));
  await next();
  await writeFile(join(root, doc.path), 'restored');
  await next();
}, 10000);
