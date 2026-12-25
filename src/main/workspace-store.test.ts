import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LOCAL_PROJECT_ID, startSessionChatSchema } from '../shared/workspace';
import { WorkspaceStore } from './workspace-store';

let root: string;
let store: WorkspaceStore;
const checkpointError = vi.fn();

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

it('даёт двум работам разные чаты и не переносит соседние запросы',async()=>{
  const {id:sessionId}=await store.createSession(LOCAL_PROJECT_ID);
  const owner=randomUUID();
  for(const prompt of ['Калькулятор','Пульс']) {
    const runId=randomUUID(), id=randomUUID();
    await store.beginChat({sessionId,runId,prompt,modelId:'M'});
    await store.recordEvent({sessionId,runId,type:'text',text:'готово'});
    await store.recordEvent({sessionId,runId,type:'done'});
    const chat=await store.artifactChat(id,prompt,owner,sessionId,runId);
    expect(chat.turns.map(t=>t.prompt)).toEqual([prompt]);
    expect(await store.artifactChat(id,prompt,owner)).toEqual(chat);
    await expect(store.artifactContext(id,randomUUID())).rejects.toThrow();
  }
  const restored=await new WorkspaceStore(root,checkpointError).load();
  expect(restored.sessions.filter(s=>s.artifactChat)).toHaveLength(2);
});
