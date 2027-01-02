import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LOCAL_PROJECT_ID, startSessionChatSchema } from '../shared/workspace';
import { WorkspaceStore } from './workspace-store';
import { decodeBackup, encodeBackup } from './chat-backup';

it('keeps the selected question and files across restart, not the answer or later context', async () => {
  const s = await completedChat();
  const ids = { sessionId: s.id, runId: randomUUID() };
  await store.beginChat({ ...ids, modelId: 'M', prompt: 'discard' });
  const input = { action: 'rollback' as const, id: s.id,
    last: ids.runId, runId: s.turns[0].runId, side: 'user' as const, count: 3 };
  await expect(store.rollback(input)).rejects.toThrow();
  await store.recordEvent({ ...ids, type: 'done' });
  await expect(store.rollback({ ...input, count: 2 })).rejects.toThrow();
  await store.rollback(input);
  const restarted = new WorkspaceStore(root, checkpointError);
  expect((await restarted.exportChat(s.id)).turns).toMatchObject([{ outcome: 'prompt', answer: '' }]);
  const request = await restarted.beginChat({ sessionId: s.id, runId: randomUUID(), prompt: 'continue', modelId: 'M' });
  expect(request.messages).toMatchObject([{ role: 'user', content: 'Вопрос', attachments: [{ content: 'file-data' }] },
    { role: 'user', content: 'continue' }]);
});

async function completedChat() {
  const { id: sessionId } = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId, runId: randomUUID() };
  await store.beginChat({ ...ids, modelId: 'M', prompt: 'Вопрос', attachments: [{ name: 'a', type: 'text', content: 'file-data' }] });
  await store.recordEvent({ ...ids, type: 'text', text: 'Ответ' });
  await store.recordEvent({ ...ids, type: 'done' });
  return (await store.load()).sessions.find(s => s.id === sessionId)!;
}

it('restores a deleted chat with fresh IDs and skips a repeat after restart', async () => {
  const s = await completedChat();
  const chats = decodeBackup(encodeBackup([s], true)!.text);
  expect(await store.restoreChats(chats)).toMatchObject({ skipped: 1 });
  await store.deleteSession(s.id);
  expect(await store.restoreChats(chats)).toEqual({ added: 1, skipped: 0, failed: 0 });
  const restarted = new WorkspaceStore(root, checkpointError);
  expect(await restarted.restoreChats(chats)).toMatchObject({ added: 0, skipped: 1 });
  const restored = (await restarted.load()).sessions.find(x => x.restoredFrom)!;
  expect(restored.id).not.toBe(s.id);
  expect(restored.turns[0].runId).not.toBe(s.turns[0].runId);
  expect(restored.turns[0]).toMatchObject({ answer: 'Ответ', attachments: [{ content: 'file-data' }] });
});

it('keeps a changed original and adds a separate text-only copy', async () => {
  const s = await completedChat();
  const { text } = encodeBackup([s], false)!;
  expect(text).not.toContain('file-data');
  await store.renameSession(s.id, 'Новое');
  expect(await store.restoreChats(decodeBackup(text))).toMatchObject({ added: 1 });
  expect((await store.load()).sessions.find(x => x.id === s.id)?.title).toBe('Новое');
});

it('rejects modified and future backups before restore', async () => {
  const { text } = encodeBackup([await completedChat()], false)!;
  expect(() => decodeBackup(text.replace('Ответ', 'Ошибка'))).toThrow();
  expect(() => decodeBackup(JSON.stringify({ ...JSON.parse(text), version: 2 }))).toThrow();
});

it('excludes cloud caches, artifacts, active chats and attachment account metadata', async () => {
  const s = await completedChat();
  expect(encodeBackup([{ ...s, syncKey: randomUUID() }, { ...s, cacheOwner: randomUUID() },
    { ...s, artifactChat: true }, { ...s, turns: [{ ...s.turns[0], status: 'running' }] }], true)).toBeUndefined();
  Object.assign(s.turns[0].attachments![0], { mediaOwner: randomUUID(), mediaId: randomUUID() });
  expect(encodeBackup([s], true)!.text).not.toContain('media');
});

let root: string;
let store: WorkspaceStore;
const checkpointError = vi.fn();

it('shortens only the outgoing history after filtering and keeps original turns for full mode', async () => {
  const { id: sessionId } = await store.createSession(LOCAL_PROJECT_ID);
  const modelId = 'M';
  for (let i = 0; i < 25; i++) {
    const ids = { sessionId, runId: randomUUID() };
    await store.beginChat({ ...ids, modelId, prompt: `p${i}`, providerId: i === 20 ? 'local' : 'plusvibe',
      attachments: [{ name: 'a.txt', type: 'text', content: `file-${i}!` }] });
    await store.recordEvent({ ...ids, type: 'text', text: `reply-${i}!` + 'x'.repeat(3000) });
    await store.recordEvent({ ...ids, type: 'done' });
  }
  const next = { sessionId, modelId, runId: randomUUID(), prompt: 'now' };
  const compact = await store.beginChat(next);
  expect(compact.messages.at(-1)?.content).toBe('now');
  expect(compact.messages[0].content).toContain('p0');
  expect(compact.messages.length).toBe(41);
  const body = JSON.stringify(compact.messages);
  expect(body).not.toContain('reply-20!');
  expect(body).not.toContain('file-0!');
  expect(body).toContain('file-24!');
  await store.recordEvent({ ...next, type: 'cancelled' });
  const full = await store.beginChat({ ...next, runId: randomUUID() }, false, true);
  expect(full.messages.length).toBe(49);
  expect(full.messages[0]).toMatchObject({ attachments: [{ name: 'a.txt', content: 'file-0!' }] });
  expect(body.length).toBeLessThan(JSON.stringify(full.messages).length * 0.6);
});

it('keeps dedicated artifact sessions on disk but out of chat and sync', async () => {
  const normal = await store.createSession(LOCAL_PROJECT_ID);
  const old = await store.createSession(LOCAL_PROJECT_ID);
  const file = join(root, 'sessions', `${old.id}.json`);
  const raw = JSON.stringify({ ...old, artifactChat: true });
  await writeFile(file, raw);
  const reopened = new WorkspaceStore(root, checkpointError);
  const snapshot = await reopened.load();
  expect(snapshot.sessions.map(s => s.id)).toEqual([normal.id]);
  expect(snapshot.selection.sessionId).toBe(normal.id);
  expect(snapshot.skippedSessions).toBe(0);
  await expect(reopened.exportChat(old.id)).rejects.toThrow();
  expect(await readFile(file, 'utf8')).toBe(raw);
});

it('appends a remote continuation once, keeping attachments and cancelled turns', async () => {
  const { id } = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId: id, runId: randomUUID() };
  const attachments = [{ type: 'text' as const, name: 'local.txt', content: 'local' }];
  await store.beginChat({ ...ids, prompt: 'question', modelId: 'M', attachments });
  await store.recordEvent({ ...ids, type: 'text', text: 'answer' });
  await store.recordEvent({ ...ids, type: 'done' });
  const next = { ...ids, runId: randomUUID() };
  await store.beginChat({ ...next, prompt: 'skip', modelId: 'M' });
  await store.recordEvent({ ...next, type: 'cancelled' });
  const copy = await store.exportChat(id);
  const last = randomUUID();
  copy.turns.push({ ...copy.turns[0], runId: last });
  const updated = await store.importChat(copy, { localId: id, last: next.runId });
  expect(updated.turns[0].attachments).toEqual(attachments);
  expect(updated.turns[1].status).toBe('cancelled');
  expect((await store.importChat(copy, { localId: id, last })).turns).toHaveLength(3);
  await expect(store.importChat(copy, {})).rejects.toThrow();
  copy.turns[0].answer = 'different';
  await expect(store.importChat(copy, { localId: id, last })).rejects.toThrow();
  expect((await new WorkspaceStore(root, checkpointError).exportChat(id)).turns[0].answer).toBe('answer');
});

it.each([false, true])('история и вложения между подключениями: shared=%s', async shared => {
  const { id: sessionId } = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId, runId: randomUUID() };
  const attachments = [{ type: 'text' as const, name: 'local.txt', content: 'local data' }];
  await store.beginChat({ ...ids, providerId: randomUUID(), modelId: 'local', prompt: 'local', attachments });
  await store.recordEvent({ ...ids, type: 'text', text: 'answer' });
  await store.recordEvent({ ...ids, type: 'done' });
  const next = { sessionId, runId: randomUUID(), modelId: 'cloud', prompt: 'go', sharedHistory: true };
  const request = shared ? await store.beginChat(next, true) : await store.beginChat(next);
  expect(request.messages).toEqual([
    ...(shared ? [{ role: 'user', content: 'local', attachments }, { role: 'assistant', content: 'answer' }] : []),
    { role: 'user', content: 'go' },
  ]);
  await store.recordEvent({ ...next, type: 'text', text: 'ok' });
  await store.recordEvent({ ...next, type: 'done' });
  const isolated = await store.beginChat({ ...next, runId: randomUUID(), prompt: 'again' });
  expect(isolated.messages.map(m => m.content)).toEqual(['go', 'ok', 'again']);
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'amadeus-history-'));
  store = new WorkspaceStore(root, checkpointError);
});

afterEach(async () => {
  await store.interrupt();
  await rm(root, { recursive: true, force: true });
});

it('разделяет историю проектов и сохраняет выбранную сессию после перезапуска', async () => {
  const firstPath = join(root, 'Project-A');
  const secondPath = join(root, 'Project-B');
  await Promise.all([mkdir(firstPath), mkdir(secondPath)]);
  const { project: first } = await store.openProject(firstPath);
  const firstSession = await store.createSession(first.id);
  const { project: second } = await store.openProject(secondPath);
  const secondSession = await store.createSession(second.id);
  const ids = { sessionId: firstSession.id, runId: randomUUID() };
  await store.beginChat({ ...ids, modelId: 'fixture/model', prompt: 'Вопрос проекта A' });
  await expect(store.select({ projectId: second.id, sessionId: firstSession.id })).rejects.toThrow('другому проекту');
  await store.select({ projectId: second.id, sessionId: secondSession.id });
  await Promise.all([
    store.recordEvent({ ...ids, type: 'text', text: 'Ответ A' }),
    store.renameSession(firstSession.id, 'История A'),
    store.recordEvent({ ...ids, type: 'done' }),
    store.recordEvent({ ...ids, type: 'text', text: 'Поздний фрагмент' }),
  ]);
  const reopened = await new WorkspaceStore(root, checkpointError).load();
  expect(reopened.selection).toEqual({ projectId: second.id, sessionId: secondSession.id });
  expect(reopened.sessions.find((session) => session.id === firstSession.id)).toMatchObject({
    title: 'История A', providerId: 'plusvibe', modelId: 'fixture/model', turns: [{ answer: 'Ответ A', status: 'done' }],
  });
  expect(reopened.sessions.find((session) => session.id === secondSession.id)?.turns).toEqual([]);
  expect(await readdir(join(root, 'sessions'))).toHaveLength(2);
  expect((await store.openProject(firstPath)).project.id).toBe(first.id);
});

it('восстанавливает промежуточный текст после прерывания и удаляет только выбранную сессию', async () => {
  const session = await store.createSession(LOCAL_PROJECT_ID);
  const other = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId: session.id, runId: randomUUID() };
  await store.select({ projectId: LOCAL_PROJECT_ID, sessionId: session.id });
  await store.beginChat({ ...ids, modelId: 'fixture/model', prompt: 'Вопрос' });
  await expect(store.deleteSession(session.id)).rejects.toThrow('остановите');
  await store.recordEvent({ ...ids, type: 'text', text: 'Часть ответа' });
  const file = join(root, 'sessions', `${session.id}.json`);
  await vi.waitFor(async () => expect(JSON.parse(await readFile(file, 'utf8')).turns[0].answer).toBe('Часть ответа'));

  const recovered = new WorkspaceStore(root, checkpointError);
  const snapshot = await recovered.load();
  expect(snapshot.sessions.find((entry) => entry.id === session.id)?.turns[0]).toMatchObject({
    status: 'interrupted', answer: 'Часть ответа',
  });
  await expect(recovered.deleteSession(session.id)).resolves.toEqual({ projectId: LOCAL_PROJECT_ID, sessionId: other.id });
  expect(await readdir(join(root, 'sessions'))).toEqual([`${other.id}.json`]);
  store = recovered;
});

it('retries a failed checkpoint even when the model sends no more events', async () => {
  const notify = vi.fn();
  checkpointError.mockClear();
  const { path } = await failedFinish(notify);
  await vi.waitFor(() => expect(checkpointError).toHaveBeenCalled(), { timeout: 3000 });
  expect(notify).not.toHaveBeenCalled();
  await rm(path, { recursive: true });
  await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1), { timeout: 3500 });
  expect(JSON.parse(await readFile(path, 'utf8')).turns[0]).toMatchObject({ status: 'done', answer: 'Ответ' });
});

async function failedFinish(notify?: () => void) {
  const { id: sessionId } = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId, runId: randomUUID() };
  await store.beginChat({ ...ids, modelId: 'M', prompt: 'Вопрос' });
  const path = join(root, 'sessions', `${sessionId}.json`);
  await rm(path);
  await mkdir(path); // Force rename to fail on Windows and POSIX.
  await store.recordEvent({ ...ids, type: 'text', text: 'Ответ' });
  await expect(store.recordEvent({ ...ids, type: 'done' }, notify)).rejects.toThrow();
  return { sessionId, path };
}

it('повторяет запись готового ответа без нового события модели', async () => {
  const notify = vi.fn();
  const { path } = await failedFinish(notify);
  expect(notify).not.toHaveBeenCalled();
  await rm(path, { recursive: true });
  await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1), { timeout: 3000 });
  expect(JSON.parse(await readFile(path, 'utf8')).turns).toMatchObject([{ answer: 'Ответ', status: 'done' }]);
});

it('при выходе сбой одного чата не мешает сохранить другой, повтор сохраняет финальный статус', async () => {
  const { path, sessionId } = await failedFinish();
  const other = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId: other.id, runId: randomUUID() };
  await store.beginChat({ ...ids, modelId: 'M', prompt: 'Другой' });
  await store.recordEvent({ ...ids, type: 'text', text: 'Часть' });
  await expect(store.interrupt()).rejects.toThrow();
  const file = join(root, 'sessions', `${other.id}.json`);
  expect(JSON.parse(await readFile(file, 'utf8')).turns[0]).toMatchObject({ status: 'interrupted', answer: 'Часть' });
  await rm(path, { recursive: true });
  await store.interrupt();
  const snapshot = await new WorkspaceStore(root, checkpointError).load();
  expect(snapshot.sessions.find(s => s.id === sessionId)?.turns).toMatchObject([{ answer: 'Ответ', status: 'done' }]);
});

it('не восстанавливает удалённую сессию при повторной записи', async () => {
  const { path, sessionId } = await failedFinish();
  await rm(path, { recursive: true });
  await store.deleteSession(sessionId);
  await store.interrupt();
  expect(await readdir(join(root, 'sessions'))).toEqual([]);
});

it('оставляет повреждённый файл сессии на диске и открывает остальные', async () => {
  const session = await store.createSession(LOCAL_PROJECT_ID);
  const brokenPath = join(root, 'sessions', `${randomUUID()}.json`);
  await writeFile(brokenPath, '{', 'utf8');
  const snapshot = await new WorkspaceStore(root, checkpointError).load();
  expect(snapshot.skippedSessions).toBe(1);
  expect(snapshot.sessions.map((item) => item.id)).toEqual([session.id]);
  expect(await readFile(brokenPath, 'utf8')).toBe('{');
});

it('отправляет вложение без текста и восстанавливает его в контексте после перезапуска', async () => {
  const session = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId: session.id, runId: randomUUID() };
  const attachments = [{ name: 'notes.txt', type: 'text', content: 'Заметки' }];
  const input = { ...ids, modelId: 'fixture/model', prompt: '' };
  expect(startSessionChatSchema.safeParse(input).success).toBe(false);
  await expect(store.beginChat(startSessionChatSchema.parse({ ...input, attachments }))).resolves.toMatchObject({
    messages: [{ role: 'user', content: '', attachments }],
  });
  await store.recordEvent({ ...ids, type: 'text', text: 'Прочитано' });
  await store.recordEvent({ ...ids, type: 'done' });

  store = new WorkspaceStore(root, checkpointError);
  const next = { ...input, runId: randomUUID(), prompt: 'Продолжай' };
  await expect(store.beginChat(next)).resolves.toMatchObject({ messages: [
    { role: 'user', content: '', attachments },
    { role: 'assistant', content: 'Прочитано' },
    { role: 'user', content: next.prompt },
  ] });
});

it('persists rapid preference changes before sending, isolated by session and provider', async () => {
  const first = await store.createSession(LOCAL_PROJECT_ID);
  const other = await store.createSession(LOCAL_PROJECT_ID);
  const slot = { sessionId: first.id, providerId: randomUUID() };
  const secondProvider = randomUUID();
  await Promise.all([
    store.updatePreferences({ ...slot, changes: { modelId: 'astra' } }),
    store.updatePreferences({ ...slot, changes: { mode: 'agent' } }),
    store.updatePreferences({ ...slot, changes: { autoApproval: 'all' } }),
    store.updatePreferences({ ...slot, providerId: secondProvider, changes: { mode: 'chat' } }),
  ]);
  const { sessions } = await new WorkspaceStore(root, checkpointError).load();
  expect(sessions.find(s => s.id === first.id)?.preferences).toEqual({
    [slot.providerId]: { modelId: 'astra', mode: 'agent', autoApproval: 'all' },
    [secondProvider]: { mode: 'chat' },
  });
  expect(sessions.find(s => s.id === other.id)?.preferences).toBeUndefined();
});

async function firstAnswer() {
  const { id: sessionId } = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId, runId: randomUUID() };
  await store.beginChat({ ...ids, modelId: 'fixture/model', prompt: 'Добавь\n меню сессий' });
  expect(await store.titlePrompt(sessionId, ids.runId)).toBeUndefined();
  await store.recordEvent({ ...ids, type: 'done' });
  return ids;
}

it('сохраняет заголовок первого запроса после перезапуска', async () => {
  const { sessionId, runId } = await firstAnswer();
  expect((await store.load()).sessions[0].title).toBe('Добавь меню сессий');
  expect(await store.titlePrompt(sessionId, runId)).toBe('Добавь\n меню сессий');
  expect(await store.titlePrompt(sessionId, randomUUID())).toBeUndefined();
  expect(await store.applyGeneratedTitle(sessionId, runId, 'Меню сессий')).toBe(true);
  const reopened = await new WorkspaceStore(root, checkpointError).load();
  expect(reopened.sessions[0].title).toBe('Меню сессий');
});

it('поздний заголовок не отменяет переименование и удаление', async () => {
  const { sessionId, runId } = await firstAnswer();
  await store.renameSession(sessionId, 'Мой чат');
  expect(await store.applyGeneratedTitle(sessionId, runId, 'Поздно')).toBe(false);
  expect((await store.load()).sessions[0].title).toBe('Мой чат');
  await store.deleteSession(sessionId);
  expect(await store.applyGeneratedTitle(sessionId, runId, 'Поздно')).toBe(false);
  expect((await store.load()).sessions).toHaveLength(0);
});

it('persists only the last context snapshot of a multi-step run', async () => {
  const session = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId: session.id, runId: randomUUID() };
  await store.beginChat({ ...ids, modelId: 'test', prompt: 'Hello' });
  await store.recordEvent({ ...ids, type: 'usage', inputTokens: 10, outputTokens: 3 });
  await store.recordEvent({ ...ids, type: 'usage', inputTokens: 25, outputTokens: 5 });
  await store.recordEvent({ ...ids, type: 'done' });
  const reopened = await new WorkspaceStore(root, checkpointError).load();
  expect(reopened.sessions[0].turns[0]).toMatchObject({ modelId: 'test', usage: { inputTokens: 25, outputTokens: 5 } });
});

it('edits and hides another folder without switching the active session', async () => {
  const path = join(root, 'other');
  await mkdir(path);
  const { project: { id: projectId } } = await store.openProject(path);
  const { project } = await store.openProject(root);
  const session = await store.createSession(project.id);
  const selection = { projectId: project.id, sessionId: session.id };
  await store.select(selection);
  const memory = { enabled: true, architecture: 'Other', conventions: '', progress: '', plans: '' };
  await store.changeProject({ action: 'memory', projectId, memory });
  expect((await store.load()).selection).toEqual(selection);
  expect((await store.projectForSession(session.id)).memory).toBeUndefined();
  await store.changeProject({ action: 'hide', projectId });
  const state = await new WorkspaceStore(root, checkpointError).load();
  expect(state.selection).toEqual(selection);
  expect(state.projects.some(p => p.id === projectId)).toBe(false);
  expect((await store.openProject(path)).project.memory).toEqual(memory);
});

it('hides only the folder shortcut and restores notes and sessions after restart', async () => {
  const path = join(root, 'demo');
  await mkdir(path);
  await writeFile(join(path, 'keep.txt'), 'untouched');
  const { project: { id: projectId } } = await store.openProject(path);
  const session = await store.createSession(projectId);
  const memory = { enabled: true, architecture: 'Electron', conventions: '', progress: '', plans: '' };
  await store.changeProject({ action: 'memory', projectId, memory });
  const local = await store.createSession(LOCAL_PROJECT_ID);
  expect((await store.projectForSession(local.id)).memory).toBeUndefined();
  expect((await store.projectForSession(session.id)).memory).toEqual(memory);
  await store.changeProject({ action: 'hide', projectId });
  store = new WorkspaceStore(root, checkpointError);
  const state = await store.load();
  expect(state.projects.map(p => p.id)).toEqual([LOCAL_PROJECT_ID]);
  expect(state.selection.projectId).toBe(LOCAL_PROJECT_ID);
  await expect(store.changeProject({ action: 'hide', projectId: LOCAL_PROJECT_ID })).rejects.toThrow();
  await expect(store.projectForSession(session.id)).rejects.toThrow();
  expect(await readFile(join(path, 'keep.txt'), 'utf8')).toBe('untouched');
  const reopened = await store.openProject(path);
  expect(reopened.selection.sessionId).toBe(session.id);
  expect(reopened.project.memory).toEqual(memory);
  expect((await store.load()).sessions).toContainEqual(session);
});

it('retains ten previous project notes without duplicating unchanged saves', async () => {
  const { project } = await store.openProject(root);
  const memory = { enabled: true, architecture: '', conventions: '', progress: '', plans: '' };
  for (const n of [...Array.from({ length: 12 }, (_, i) => i), 11]) {
    await store.changeProject({ action: 'memory', projectId: project.id, memory: { ...memory, progress: String(n) } });
  }
  const saved = (await store.load()).projects.find(p => p.id === project.id)!;
  expect(saved.versions).toHaveLength(10);
  expect(saved.versions?.[0].notes.progress).toBe('10');
});

it('separates downloaded copies with the same source key by owner', async () => {
  const copy = { title: 'T', syncKey: randomUUID(), turns: [{ runId: randomUUID(), providerId: 'plusvibe', prompt: 'Q', answer: 'A' }] };
  const owner = randomUUID(), other = randomUUID();
  const a = await store.importChat(copy, {}, owner);
  const b = await store.importChat(copy, {}, other);
  expect(a.id).not.toBe(b.id);
  await expect(store.importChat(copy, { localId: a.id, last: copy.turns[0].runId }, other)).rejects.toThrow();
});

it('applies cloud revisions in the selected project and rejects divergent history', async () => {
  const { project } = await store.openProject(root);
  const owner = randomUUID(), runId = randomUUID();
  const turn = { runId, providerId: 'plusvibe', prompt: 'Q', answer: '', outcome: 'balance' as const };
  const copy = { title: 'T', syncKey: randomUUID(), turns: [turn] };
  const a = await store.importChat(copy, { projectId: project.id, revision: '1' }, owner);
  expect(a.projectId).toBe(project.id);
  expect(a.turns[0].status).not.toBe('done');
  const pull = { localId: a.id, last: runId, revision: '2' };
  const updated = await store.importChat({ ...copy, turns: [{ ...turn, journal: { events: [], omitted: 0, inputTokens: 10, outputTokens: 0 } }] }, pull, owner);
  expect(updated.updatedAt).toBe(a.updatedAt);
  expect(updated.turns[0].cloudJournal?.inputTokens).toBe(10);
  expect(updated.appliedFeed).toEqual({ owner, revision: '2' });
  await expect(store.importChat({ ...copy, turns: [{ ...turn, prompt: 'other' }] }, { ...pull, revision: '3' }, owner)).rejects.toThrow();
  expect((await store.load()).sessions.find(s => s.id === a.id)?.appliedFeed?.revision).toBe('2');
});
