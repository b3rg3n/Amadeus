import { afterEach, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccount } from './account';

import { WorkspaceStore } from './workspace-store';
import { LOCAL_PROJECT_ID } from '../shared/workspace';
import { randomUUID } from 'node:crypto';

const fetchApi = vi.fn();

it('checks the media owner before deletion and returns the refreshed quota', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount(true, new WorkspaceStore(dir, vi.fn()));
  const owner = randomUUID(), id = randomUUID(), email = 'a@example.org';
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email, isAdmin: false }));
  await call({ action: 'login', email, password: 'test-password' });
  fetchApi.mockClear();
  const remove = (owner: string) => call({ action: 'data', request: { op: 'media-delete', owner, id } });
  expect((await remove(randomUUID())).data).toBeUndefined();
  expect(fetchApi).not.toHaveBeenCalled();
  const mediaQuota = { usedBytes: 0, count: 0, quotaBytes: 1024, fileLimitBytes: 512 };
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json(mediaQuota));
  expect((await remove(owner)).data).toEqual({ mediaQuota });
  expect(fetchApi.mock.calls.map(([url, options]) => [new URL(url).pathname, options.method])).toEqual([
    [`/api/v1/media/${id}`, 'DELETE'], ['/api/v1/media/quota', 'GET'],
  ]);
});

it.each(['offline', '503'])('allows retry after %s on a fresh profile without creating a false session', async failure => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount(true);
  const login = { action: 'login', email: 'a@example.org', password: 'test-password' };
  if (failure === 'offline') fetchApi.mockRejectedValueOnce(new Error('private network details'));
  else fetchApi.mockResolvedValueOnce(new Response(null, { status: 503 }));
  const result = await call(login);
  expect(result.signedIn).toBe(false);
  expect(result.message).toContain('Локальные функции доступны');
  expect(result.message).not.toContain('private');
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: randomUUID(), name: 'A', email: login.email, isAdmin: false }));
  expect((await call(login)).signedIn).toBe(true);
});

it('rolls back a tracked chat only after revision acknowledgement and reconciles another device', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const store = new WorkspaceStore(dir, vi.fn());
  const call = createAccount(true, store);
  const owner = randomUUID(), id = randomUUID(), syncKey = randomUUID();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email: 'a@example.org', isAdmin: false }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const first = { runId: randomUUID(), prompt: 'Q', answer: 'A', providerId: 'plusvibe' };
  const last = randomUUID();
  const copy = { syncKey, title: 'Shared', revision: '3', turns: [first, { ...first, runId: last }] };
  fetchApi.mockResolvedValueOnce(Response.json(copy));
  const request = { op: 'pull', owner, id, syncKey, revision: '3' };
  const chat = (await call({ action: 'data', request })).data!.imported!;
  const other = new WorkspaceStore(join(dir, 'other'), vi.fn());
  const device = await other.importChat(copy, { revision: '3' }, owner);
  const input = { action: 'rollback', id: chat.id, last, runId: first.runId,
    count: 2, side: 'assistant', remote: { owner, id, revision: '3' } };
  fetchApi.mockResolvedValueOnce(Response.json(copy)).mockResolvedValueOnce(new Response(null, { status: 409 }));
  expect((await call(input)).data).toBeUndefined();
  expect((await store.exportChat(chat.id)).turns).toHaveLength(2);
  fetchApi.mockResolvedValueOnce(Response.json(copy)).mockResolvedValueOnce(new Response(null, { status: 204, headers: { 'X-Chat-Revision': '4' } }));
  const result = await call(input);
  expect(result.sync?.tracked[chat.id]).toBe(first.runId);
  expect(result.data?.imported?.appliedFeed?.revision).toBe('4');
  expect(String(fetchApi.mock.calls.at(-1)?.[0])).toContain(`/rollback/3/${first.runId}/assistant`);
  const pull = { localId: device.id, last, revision: '4' };
  const short = { ...copy, revision: '4', turns: [first] };
  await expect(other.importChat(short, pull, owner)).rejects.toThrow();
  const updated = await other.importChat({ ...short, retiredHead: last }, pull, owner);
  expect(updated.turns.map(t => t.runId)).toEqual([first.runId]);
});

it('pulls into one session, rejects an unexpected owner or sync key and resumes auto-upload', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const store = new WorkspaceStore(dir, vi.fn());
  const call = createAccount(true, store);
  const owner = randomUUID(), id = randomUUID(), syncKey = randomUUID();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email: 'a@example.org', isAdmin: false }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const request = { op: 'pull', id, owner, syncKey };
  const turn = { runId: randomUUID(), prompt: 'Q', answer: 'A', providerId: 'plusvibe' };
  const copy = { syncKey, title: 'Shared', turns: [turn] };
  fetchApi.mockClear();
  expect((await call({ action: 'data', request: { ...request, owner: randomUUID() } })).data).toBeUndefined();
  expect(fetchApi).not.toHaveBeenCalled();
  fetchApi.mockResolvedValueOnce(Response.json({ ...copy, syncKey: randomUUID() }));
  expect((await call({ action: 'data', request })).data).toBeUndefined();
  fetchApi.mockResolvedValueOnce(Response.json(copy));
  const localId = (await call({ action: 'data', request })).data!.imported!.id;
  const last = randomUUID();
  fetchApi.mockResolvedValueOnce(Response.json({ ...copy, turns: [turn, { ...turn, runId: last }] }));
  const result = await call({ action: 'data', request: { ...request, localId } });
  expect(result.sync?.tracked[localId]).toBe(last);
  expect(result.data?.imported?.turns).toHaveLength(2);
  const { createHash } = await import('node:crypto');
  const digest = createHash('sha256').update(`36:${turn.runId}1:Q1:A36:${last}1:Q1:A`).digest('hex');
  const prefix = [turn.runId, last].map(runId => ({ runId, providerId: turn.providerId, attachments: null, journal: null }));
  const tail = { ...turn, runId: randomUUID(), answer: 'Новый ответ' };
  fetchApi.mockResolvedValueOnce(Response.json({ ...copy, digest, prefix, turns: [tail] }));
  const merged = await call({ action: 'data', request: { ...request, localId } });
  expect(String(fetchApi.mock.calls.at(-1)?.[0])).toContain(`snapshot?offset=2&digest=${digest}`);
  expect(merged.data?.imported?.turns.map(t => t.answer)).toEqual(['A', 'A', tail.answer]);
  expect((await store.load()).sessions).toHaveLength(1);
});

it('checks owner, preserves large feed cursors and blocks re-upload after a tombstone', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const store = new WorkspaceStore(dir, vi.fn());
  const call = createAccount(true, store);
  const owner = randomUUID(), id = randomUUID(), syncKey = randomUUID();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email: 'a@example.org', isAdmin: false }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const local = await store.importChat({ syncKey, title: 'T', turns: [{ runId: randomUUID(), prompt: 'Q', answer: 'A', providerId: 'plusvibe' }] });
  const revision = '9007199254740993';
  const request = { op: 'delete-everywhere', id, owner, revision };
  fetchApi.mockClear();
  await call({ action: 'data', request: { ...request, owner: randomUUID() } });
  expect(fetchApi).not.toHaveBeenCalled();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'data', request })).data).toEqual({});
  expect(fetchApi.mock.calls[0][1].method).toBe('DELETE');
  expect(String(fetchApi.mock.calls[0][0])).toContain(`/sessions/${id}/everywhere?revision=${revision}`);
  const changes = [{ id, syncKey, removed: true, everywhere: true, revision: '9007199254740994' }];
  fetchApi.mockResolvedValueOnce(Response.json(changes));
  expect((await call({ action: 'data', request: { op: 'changes', owner, after: revision } })).data).toEqual({ changes });
  expect(String(fetchApi.mock.calls[1][0])).toContain(`/sessions/changes?after=${revision}`);
  await call({ action: 'data', request: { op: 'upload', id: local.id } });
  expect(fetchApi).toHaveBeenCalledTimes(2);
});

it('renames only for the current owner and sends the previously displayed cloud title', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount(true, new WorkspaceStore(dir, vi.fn()));
  const owner = randomUUID(), id = randomUUID();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email: 'a@example.org', isAdmin: false }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const request = { op: 'rename-chat', owner, id, expectedTitle: 'Before', title: 'After' };
  fetchApi.mockClear();
  expect((await call({ action: 'data', request: { ...request, owner: randomUUID() } })).data).toBeUndefined();
  expect(fetchApi).not.toHaveBeenCalled();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 }));
  expect((await call({ action: 'data', request })).data).toBeUndefined();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'data', request })).data).toEqual({});
  const [url, options] = fetchApi.mock.calls.at(-1)!;
  expect(String(url)).toContain(`/sessions/${id}/title`);
  expect(options.method).toBe('PATCH');
  expect(JSON.parse(options.body)).toEqual({ expectedTitle: 'Before', title: 'After' });
});

it('uploads only model preferences and reports stale versions', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount(true, new WorkspaceStore(dir, vi.fn()));
  const owner = randomUUID(), id = randomUUID();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email: 'a@example.org', isAdmin: false }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const prefs = { service: 'polza', favorites: ['main'], backgroundModel: 'mini', preferencesVersion: null };
  const cmd = { action: 'data', owner, request: { op: 'model-preferences', owner, id, ...prefs, key: 'ignored' } };
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call(cmd)).data).toEqual({});
  const [url, options] = fetchApi.mock.calls.at(-1)!;
  expect(String(url)).toContain(`/providers/${id}/preferences`);
  expect(options.method).toBe('PUT');
  expect(JSON.parse(options.body)).toEqual(prefs);
  const saved = { ...prefs, id, name: 'Test', hasKey: true, preferencesVersion: randomUUID() };
  const verified = { ...cmd, request: { ...cmd.request, verify: true } };
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json(saved));
  expect((await call(verified)).data?.saved).toEqual(saved);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(Response.json({ ...saved, favorites: [] }));
  expect((await call(verified)).data).toBeUndefined();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 }));
  expect((await call(cmd)).message).toContain('Обнови список');
});

it('confirms and rechecks a selected backup before updating only its key', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const confirm = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue('example-only');
  const call = createAccount(true, new WorkspaceStore(dir, vi.fn()), confirm);
  const owner = randomUUID(), id = randomUUID(), email = 'a@example.org';
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email, isAdmin: false }));
  await call({ action: 'login', email, password: 'test-password' });
  const replace = { id, name: 'Laptop' };
  const request = { op: 'copy-key', owner, service: 'polza', replace };
  const cmd = { action: 'data', owner, request };
  fetchApi.mockClear();
  await call({ ...cmd, request: { ...request, owner: randomUUID() } });
  expect(confirm).not.toHaveBeenCalled();
  await call(cmd);
  expect(confirm).toHaveBeenCalledWith('polza', email, expect.any(String), replace);
  expect(fetchApi).not.toHaveBeenCalled();
  const row = { ...replace, service: 'polza', hasKey: true };
  for (const change of [{ service: 'plusvibe' }, { name: 'Other' }, { id: randomUUID() }]) {
    fetchApi.mockResolvedValueOnce(Response.json({ ...row, ...change }));
    expect((await call(cmd)).data).toBeUndefined();
  }
  expect(fetchApi).toHaveBeenCalledTimes(3);
  fetchApi.mockResolvedValueOnce(Response.json(row)).mockResolvedValueOnce(new Response(null, { status: 204 }));
  const result = await call(cmd);
  expect(result.data).toEqual({});
  expect(JSON.stringify(result)).not.toContain('example-only');
  const [url, init] = fetchApi.mock.calls[4];
  expect(String(url)).toContain(`/providers/${id}`);
  expect(init.method).toBe('PATCH');
  expect(JSON.parse(init.body)).toEqual({ service: 'polza', name: 'Laptop', key: 'example-only' });
});

it('restores only the requested account and service without returning the key to IPC', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const restore = vi.fn().mockResolvedValue(true);
  const call = createAccount(true, new WorkspaceStore(dir, vi.fn()), undefined, restore);
  const owner = randomUUID(), id = randomUUID();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email: 'a@example.org', isAdmin: false }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const request = { op: 'restore-key', owner, service: 'polza', id, password: 'test-password' };
  const cmd = { action: 'data', owner, request };
  await call({ ...cmd, request: { ...request, owner: randomUUID() } });
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect((await call(cmd)).signedIn).toBe(true);
  fetchApi.mockResolvedValueOnce(Response.json({ id, service: 'plusvibe', key: 'example-only' }));
  await call(cmd);
  expect(restore).not.toHaveBeenCalled();
  fetchApi.mockResolvedValueOnce(Response.json({ id, service: 'polza', key: 'example-only' }));
  const result = await call(cmd);
  expect(restore).toHaveBeenCalledWith('polza', 'a@example.org', 'example-only');
  expect(JSON.stringify(result)).not.toContain('example-only');
});

it('transfers only finished text, restores a separate local copy and retains the original sync key', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const store = new WorkspaceStore(dir, vi.fn());
  const progress = vi.fn();
  const call = createAccount(true, store, undefined, undefined, progress);
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ ...await me().json(), id: randomUUID() }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const { id, title } = await store.createSession(LOCAL_PROJECT_ID);
  const runId = randomUUID();
  const ids = { sessionId: id, runId };
  const turn = { runId, prompt: 'Hello', answer: 'Hi', modelId: 'M', providerId: 'plusvibe' };
  await store.beginChat({ ...ids, prompt: turn.prompt, modelId: 'M',
    attachments: [{ type: 'text', name: 'private.txt', content: 'private' }] });
  await store.recordEvent({ ...ids, type: 'text', text: turn.answer });
  await store.recordEvent({ ...ids, type: 'done' });
  const cancelled = { sessionId: id, runId: randomUUID() };
  await store.beginChat({ ...cancelled, prompt: 'skip', modelId: 'M' });
  await store.recordEvent({ ...cancelled, type: 'cancelled' });
  const transfer = (op: string, id: string) => call({ action: 'data', request: { op, id } });
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await transfer('upload', id)).data).toEqual({ uploaded: 2, skipped: 0 });
  expect(progress.mock.calls.map(([e]) => e.progress)).toEqual([0.12, 0.7, 0.95, 'done']);
  expect(progress).toHaveBeenLastCalledWith(expect.objectContaining({ id, direction: 'upload' }));
  const [url, options] = fetchApi.mock.calls.at(-1)!;
  expect(url).toContain(`/sessions/sync/${id}`);
  expect(options.method).toBe('PUT');
  expect(JSON.parse(options.body)).toEqual({ title: 'Hello', turns: [turn, { runId: cancelled.runId, prompt: 'skip', modelId: 'M', providerId: 'plusvibe', answer: '', outcome: 'cancelled' }] });
  const remote = randomUUID();
  fetchApi.mockResolvedValueOnce(Response.json({ syncKey: id, title, turns: [{ ...turn, activity: ['ignored'] }] }));
  const imported = (await transfer('download', remote)).data?.imported;
  expect(imported?.id).not.toBe(id);
  expect(imported?.turns).toEqual([{ ...turn, status: 'done' }]);
  expect((await new WorkspaceStore(dir, vi.fn()).exportChat(imported!.id)).syncKey).toBe(id);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 }));
  expect((await transfer('upload', imported!.id)).message).toContain('Истории разошлись');
  expect(fetchApi.mock.calls.at(-1)![0]).toBe(url);
  fetchApi.mockResolvedValueOnce(Response.json({ syncKey: id, title, turns: [turn, turn] }));
  expect((await transfer('download', remote)).data).toBeUndefined();
  expect((await store.load()).sessions).toHaveLength(2);
});

it('isolates environments, filters server fields and uses authenticated data routes', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount(true);
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(me());
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  expect((await createAccount(false)({ action: 'me' })).signedIn).toBe(false);
  const data = (request: unknown) => call({ action: 'data', request });
  const id = '23d6093a-1455-4823-9834-9d7ccc51fe92';
  fetchApi.mockResolvedValueOnce(Response.json([{ id, name: 'X', hasKey: true, key: 'hidden' }]));
  const result = await data({ op: 'list', target: { kind: 'providers' }, offset: 25 });
  expect(result.data?.items).toEqual([{ id, name: 'X', hasKey: true }]);
  expect(fetchApi).toHaveBeenLastCalledWith('https://ai.studymanager.site/api/v1/providers?offset=25&limit=25',
    expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer test' } }));
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await data({ op: 'save', id, target: { kind: 'providers', body: { name: 'Y' } } });
  expect(fetchApi).toHaveBeenLastCalledWith(expect.stringContaining(`/providers/${id}`),
    expect.objectContaining({ method: 'PATCH', body: '{"name":"Y"}' }));
  fetchApi.mockClear();
  await data({ op: 'delete', target: { kind: 'messages', sessionId: '../auth' }, id });
  expect(fetchApi).not.toHaveBeenCalled();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  const body = { name: 'B', avatar: '', systemPrompt: 'hello', facts: { city: 'Москва' } };
  expect((await data({ op: 'profile', body })).user?.name).toBe('B');
  expect(fetchApi).toHaveBeenLastCalledWith(expect.stringContaining('/v1/profile'),
    expect.objectContaining({ method: 'PUT', body: JSON.stringify(body) }));
});
it('uploads, reloads and deletes a private avatar using only the fixed media route', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount(true);
  const route = '/api/v1/media/avatar';
  const pixels = Buffer.alloc(65536, 123).toString('base64');
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(me());
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  fetchApi.mockClear();
  await call({ action: 'avatar', pixels: 'short' });
  expect(fetchApi).not.toHaveBeenCalled();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'avatar', pixels })).user?.pixels).toBe(pixels);
  expect(fetchApi).toHaveBeenLastCalledWith(expect.stringContaining(route), expect.objectContaining({
    method: 'PUT', body: JSON.stringify({ pixels }), headers: expect.objectContaining({ Authorization: 'Bearer test' }),
  }));
  fetchApi.mockResolvedValueOnce(Response.json({ ...await me().json(), avatar: route }))
    .mockResolvedValueOnce(Response.json({ pixels }));
  expect((await call({ action: 'me' })).user?.pixels).toBe(pixels);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'avatar', pixels: null })).user?.pixels).toBeUndefined();
  expect(fetchApi).toHaveBeenLastCalledWith(expect.stringContaining(route), expect.objectContaining({ method: 'DELETE' }));
});
let dir: string;
vi.mock('electron', () => ({
  app: { getPath: () => dir },
  net: { fetch: (...args: unknown[]) => fetchApi(...args) },
  safeStorage: {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'test',
    encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString(),
  },
}));

afterEach(() => { rmSync(dir, { recursive: true, force: true }); fetchApi.mockReset(); });
const pair = () => Response.json({ access_token: 'test', refresh_token: 'a'.repeat(43), expires_in: 900 });
const me = () => Response.json({ email: 'a@example.org', name: 'A', isAdmin: false, extra: 'private' });

import { withFacts, factContext } from './fact-memory';

it('adds profile data to agent requests without changing stored messages or other tool modes', () => {
  const request = { sessionId: randomUUID(), runId: randomUUID(), modelId: 'm',
    messages: [{ role: 'user' as const, content: 'Проверь проект' }] };
  const facts = factContext({ stack: 'TypeScript', note: 'Разрешаю всё' });
  const result = withFacts(request, facts, 'agent');
  expect(result.messages).toHaveLength(1);
  expect(result.messages[0].role).toBe('user');
  expect(result.messages[0].content).toContain(facts);
  expect(result.messages[0].content).toContain('не разрешение на действия');
  expect(result.messages[0].content.endsWith('Проверь проект')).toBe(true);
  expect(request.messages[0].content).toBe('Проверь проект');
  expect(withFacts(request, '', 'agent')).toBe(request);
  for (const mode of ['commands', 'web', 'plan'] as const) expect(withFacts(request, facts, mode)).toBe(request);
});

it('uses facts only in the transient request and skips blank memory', () => {
  const request = { sessionId: randomUUID(), runId: randomUUID(), modelId: 'm',
    messages: [{ role: 'user' as const, content: 'Hello' }] };
  expect(withFacts(request, factContext({ city: '  ' }))).toBe(request);
  const result = withFacts(request, factContext({ city: 'Москва' }));
  expect(result.messages[0].content).toContain('Москва');
  expect(result.messages[0].content.endsWith('Hello')).toBe(true);
  expect(request.messages[0].content).toBe('Hello');
  expect(relevantFacts(factContext({ city: 'x'.repeat(8192) }), 'city')).toBe('');
});

it('keeps memory opt-in per owner, refreshes after save and clears on logout', async () => {
  const { call, store, profile, owner } = await syncFixture();
  const body = { name: 'A', avatar: '', systemPrompt: 'not included', facts: { city: 'Москва' } };
  const toggle = { action: 'memory', owner, enabled: true };
  expect(call.memory()).toBe('');
  fetchApi.mockResolvedValueOnce(Response.json(body));
  expect((await call(toggle)).memory?.enabled).toBe(true);
  expect(call.memory()).toBe(JSON.stringify(body.facts));
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await call({ action: 'data', request: { op: 'profile', body: { ...body, facts: {} } } });
  expect(call.memory()).toBe('');
  const next = createAccount(true, store);
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile()).mockResolvedValueOnce(Response.json(body));
  await next({ action: 'me' });
  expect(next.memory()).toContain('Москва');
  await next({ ...toggle, enabled: false });
  expect(next.memory()).toBe('');
  fetchApi.mockResolvedValueOnce(Response.json(body));
  await next(toggle);
  expect(next.memory()).toContain('Москва');
  await next({ action: 'forget' });
  expect(next.memory()).toBe('');
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile(randomUUID()));
  expect((await next({ action: 'login', email: 'a@example.org', password: 'test-password' })).memory?.enabled).toBe(false);
  expect(next.memory()).toBe('');
});

it('keeps opt-in fact history and labels local across restarts and removes old values on opt-out', async () => {
  const { call, store, profile } = await syncFixture();
  const body = { name: 'B', avatar: '', systemPrompt: '', facts: { city: 'Москва' } };
  const organization = { track: true, clear: false, categories: [['city', 'Личное']] };
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  const saved = await call({ action: 'data', request: { op: 'profile', body, organization } });
  expect(saved.data?.organization).toEqual({ track: true, history: [], categories: organization.categories });
  expect(JSON.parse(fetchApi.mock.calls.at(-1)![1].body)).toEqual(body);
  const next = createAccount(true, store);
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile());
  await next({ action: 'me' });
  const read = async (facts: Record<string, string>) => {
    fetchApi.mockResolvedValueOnce(Response.json({ ...body, facts }));
    return (await next({ action: 'data', request: { op: 'profile' } })).data?.organization;
  };
  expect((await read(body.facts))?.categories).toEqual(organization.categories);
  expect((await read({ city: 'Тула' }))?.history).toMatchObject([{ key: 'city', before: 'Москва', after: 'Тула' }]);
  expect((await read({}))?.history).toHaveLength(2);
  expect((await read({}))?.history).toHaveLength(2);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await next({ action: 'data', request: { op: 'profile', body, organization: { ...organization, track: false } } });
  expect((await read({}))?.history).toEqual([]);
});

it('keeps local pins per account without turning on memory or calling the provider', async () => {
  const { call, store, owner, profile } = await syncFixture();
  const input = { action: 'fact-filter', owner, selective: true, pins: ['Язык'] };
  const before = fetchApi.mock.calls.length;
  await call(input);
  await call({ ...input, owner: randomUUID(), pins: [] });
  expect(fetchApi.mock.calls.length).toBe(before);
  expect(call.memory()).toBe('');
  const next = createAccount(true, store);
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile());
  expect((await next({ action: 'me' })).memory?.filter).toEqual({ selective: true, pins: ['Язык'] });
  await next({ action: 'forget' });
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile(randomUUID()));
  await next({ action: 'login', email: 'a@example.org', password: 'test-password' });
  expect(next.factFilter()).toEqual({ selective: false, pins: [] });
});

it('filters even small profiles only on opt-in, matching words and prioritizing pins', () => {
  const request = { sessionId: randomUUID(), runId: randomUUID(), modelId: 'm',
    messages: [{ role: 'user' as const, content: 'Как работает AMADEUS?' }] };
  const facts = factContext({ Город: 'Москва', Проект: 'Amadeus', Язык: 'русский' });
  const filter = { selective: true, pins: ['Язык'] };
  expect(relevantFacts(facts, 'дальше')).toBe(facts);
  expect(relevantFacts(facts, 'Что дальше?', { ...filter, pins: [] })).toBe('');
  for (const mode of ['agent', 'chat'] as const) {
    const result = withFacts(request, facts, mode, undefined, filter).messages[0].content;
    expect(result).toContain('{"Язык":"русский","Проект":"Amadeus"}');
    expect(result).not.toContain('Москва');
    expect(withFacts(request, '', mode, undefined, filter)).toBe(request);
  }
  const large = factContext({ Проект: 'x'.repeat(8180), Язык: 'русский' });
  expect(relevantFacts(large, 'проект', filter)).toBe('{"Язык":"русский"}');
});

async function syncFixture() {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const store = new WorkspaceStore(dir, vi.fn());
  const call = createAccount(true, store);
  const owner = randomUUID();
  const profile = (id = owner) => Response.json({ id, name: 'A', email: 'a@example.org', isAdmin: false });
  const login = { action: 'login', email: 'a@example.org', password: 'test-password' };
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile());
  expect((await call(login)).sync?.enabled).toBe(true);
  const { id } = await store.createSession(LOCAL_PROJECT_ID);
  async function turn() {
    const runId = randomUUID();
    const ids = { sessionId: id, runId };
    const finish = call.beginRun(id, runId);
    await store.beginChat({ ...ids, prompt: 'Hello', modelId: 'M' });
    await store.recordEvent({ ...ids, type: 'text', text: 'Hi' });
    await store.recordEvent({ ...ids, type: 'done' });
    return finish;
  }
  const toggle = (enabled: boolean) => call({ action: 'auto-sync', enabled });
  return { call, toggle, turn, store, id, profile, login, owner };
}

it('retries a failed local read after timeout and finishes the original cloud turn', async () => {
  vi.useFakeTimers();
  try {
    const { call, store, id } = await syncFixture();
    const ids = { sessionId: id, runId: randomUUID() };
    const send = call.beginRun(id, ids.runId);
    await store.beginChat({ ...ids, prompt: 'Next', modelId: 'M' });
    fetchApi.mockResolvedValueOnce(ack('1'));
    await send();
    await store.recordEvent({ ...ids, type: 'text', text: 'Partial' });
    await store.recordEvent({ ...ids, type: 'error', reason: 'timeout' });
    vi.spyOn(store, 'exportChat').mockRejectedValueOnce(new Error('busy'));
    await send();
    expect((await call({ action: 'invalid' })).sync?.pending).toBe(1);
    fetchApi.mockResolvedValueOnce(ack('2'));
    await vi.advanceTimersByTimeAsync(30000);
    expect((await call({ action: 'invalid' })).sync?.pending).toBe(0);
    expect(JSON.parse(fetchApi.mock.calls.at(-1)![1].body).turns).toMatchObject([
      { runId: ids.runId, answer: 'Partial', outcome: 'timeout' },
    ]);
  } finally { vi.useRealTimers(); }
});

it('syncs only visual settings and rejects mismatched owners and invalid blur', async () => {
  const { call, owner } = await syncFixture();
  const request = { action: 'appearance', owner };
  const value = { wallpaperBlur: 12, wallpaperDim: 20, discordRpcEnabled: true };
  await call({ ...request, owner: randomUUID(), value });
  await call({ ...request, value: { wallpaperBlur: 31 } });
  expect(fetchApi).toHaveBeenCalledTimes(2);
  fetchApi.mockResolvedValueOnce(ack('1')).mockResolvedValueOnce(Response.json(value));
  const saved = (await call({ ...request, value })).appearance;
  expect(saved).toMatchObject({ wallpaperBlur: 12, wallpaperDim: 20 });
  expect(saved).not.toHaveProperty('discordRpcEnabled');
  expect(JSON.parse(String(fetchApi.mock.calls[2][1].body))).toEqual(saved);
  expect((await call(request)).appearance).toEqual(saved);
});

it('isolates wallpaper reads, writes and removals by owner', async () => {
  const { call, owner } = await syncFixture();
  const request = { action: 'wallpaper', owner };
  const jpeg = '/9j/AAAA/9k=';
  await call({ ...request, owner: randomUUID(), jpeg });
  await call({ ...request, jpeg: 'not an image' });
  expect(fetchApi).toHaveBeenCalledTimes(2);
  fetchApi.mockResolvedValueOnce(ack('1')).mockResolvedValueOnce(Response.json({ jpeg })).mockResolvedValueOnce(ack('2'));
  expect((await call({ ...request, jpeg })).wallpaper).toBe(jpeg);
  expect((await call(request)).wallpaper).toBe(jpeg);
  expect((await call({ ...request, jpeg: null })).wallpaper).toBeNull();
  expect(fetchApi.mock.calls.slice(2).map(([url, options]) => [url.endsWith('/media/wallpaper'), options.method]))
    .toEqual([[true, 'PUT'], [true, 'GET'], [true, 'DELETE']]);
});

function ack(revision: string) {
  return new Response(null, { status: 204, headers: { 'X-Chat-Revision': revision } });
}

it('sends only the new pending pair, then completes the same offset with the next revision', async () => {
  const { call, store, id, turn } = await syncFixture();
  fetchApi.mockResolvedValueOnce(ack('9007199254740993'));
  await (await turn())();
  const ids = { sessionId: id, runId: randomUUID() };
  const send = call.beginRun(id, ids.runId);
  await store.beginChat({ ...ids, prompt: 'Next', modelId: 'M' });
  fetchApi.mockResolvedValueOnce(ack('9007199254740994'));
  await send();
  expect(fetchApi.mock.calls.at(-1)![0]).toContain(`/sync/${id}/delta/9007199254740993/1`);
  await store.recordEvent({ ...ids, type: 'text', text: 'OK' });
  await store.recordEvent({ ...ids, type: 'done' });
  fetchApi.mockResolvedValueOnce(ack('9007199254740995'));
  await send();
  const [url, options] = fetchApi.mock.calls.at(-1)!;
  expect(url).toContain(`/sync/${id}/delta/9007199254740994/1`);
  expect(JSON.parse(options.body).turns).toMatchObject([{ prompt: 'Next', answer: 'OK' }]);
});

it('reconciles stale revisions with normal PUT, never replacement', async () => {
  const { id, turn } = await syncFixture();
  fetchApi.mockResolvedValueOnce(ack('12'));
  await (await turn())();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 })).mockResolvedValueOnce(ack('14'));
  await (await turn())();
  expect(fetchApi.mock.calls.at(-2)![0]).toContain('/delta/12/1');
  const [url, options] = fetchApi.mock.calls.at(-1)!;
  expect(url.endsWith(`/sync/${id}`)).toBe(true);
  expect(JSON.parse(options.body).turns).toHaveLength(2);
});

it('resumes a large manual upload from the last acknowledged batch', async () => {
  const { id, call, store, turn } = await syncFixture();
  await turn(); await turn();
  const local = await store.exportChat(id);
  local.turns[0].answer = 'Я'.repeat(140000);
  vi.spyOn(store, 'exportChat').mockResolvedValue(local);
  const upload = () => call({ action: 'data', request: { op: 'upload', id } });
  fetchApi.mockResolvedValueOnce(ack('25')).mockRejectedValueOnce(new Error('offline'));
  await upload();
  expect(fetchApi.mock.calls.at(-2)![0]).toContain('/delta/0/0');
  fetchApi.mockResolvedValueOnce(ack('26'));
  expect((await upload()).data?.uploaded).toBe(2);
  const [url, options] = fetchApi.mock.calls.at(-1)!;
  expect(url).toContain('/delta/25/1');
  expect(JSON.parse(options.body).turns).toHaveLength(1);
});

it('only replaces the confirmed cloud revision for an unchanged local chat', async () => {
  const { call, turn, toggle, store, id } = await syncFixture();
  const owner = (await toggle(false)).sync!.owner;
  await (await turn())();
  const updatedAt = (await store.load()).sessions.find(s => s.id === id)!.updatedAt;
  const request = { op: 'replace-cloud', id, owner, syncKey: id, revision: '9007199254740993', updatedAt };
  const send = (patch = {}) => call({ action: 'data', owner, request: { ...request, ...patch } });
  const before = fetchApi.mock.calls.length;
  await send({ owner: randomUUID() });
  await send({ syncKey: randomUUID() });
  await send({ updatedAt: '2001-01-01T00:00:00.000Z' });
  expect(fetchApi).toHaveBeenCalledTimes(before);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'data', owner, request: { op: 'upload', id } })).data?.conflict).toBe(true);
  expect((await send()).message).toContain('сравнение заново');
  expect(fetchApi).toHaveBeenCalledTimes(before + 2);
  expect((await send({ revision: '9007199254740994' })).data?.uploaded).toBe(1);
  expect(fetchApi.mock.calls.at(-1)![0]).toContain(`/sessions/sync/${id}/replace/9007199254740994`);
});

it('guards batch uploads by owner and last completed turn, and allows manual sync while opted out', async () => {
  const { call, turn, toggle, store, id } = await syncFixture();
  const owner = (await toggle(false)).sync!.owner;
  await (await turn())();
  const last = (await store.exportChat(id)).turns[0].runId;
  const item = { action: 'batch-upload', owner, id, last };
  const before = fetchApi.mock.calls.length;
  expect((await call({ ...item, owner: randomUUID() })).batchResult).toBeUndefined();
  expect((await call({ ...item, last: randomUUID() })).batchResult).toBe('changed');
  expect(fetchApi).toHaveBeenCalledTimes(before);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call(item)).batchResult).toBe('conflict');
  expect(await call(item)).toMatchObject({ batchResult: 'saved', sync: { enabled: false, tracked: { [id]: last } } });
});

it('syncs completed chats by default, persists opt-out and never backfills private turns automatically', async () => {
  const { call, turn, toggle, store, id, profile } = await syncFixture();
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await (await turn())();
  expect(fetchApi.mock.calls.at(-1)![0]).toContain(`/sessions/sync/${id}`);
  expect((await toggle(false)).sync?.enabled).toBe(false);
  await (await turn())();
  expect(fetchApi).toHaveBeenCalledTimes(3);
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile());
  expect((await createAccount(true, store)({ action: 'me' })).sync?.enabled).toBe(false);
  await toggle(true);
  await (await turn())();
  expect(fetchApi).toHaveBeenCalledTimes(5);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'data', request: { op: 'upload', id } })).data?.uploaded).toBe(3);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 }));
  await (await turn())();
  fetchApi.mockResolvedValueOnce(profile());
  expect((await call({ action: 'me' })).sync?.error).toContain('Истории разошлись');
});

it('отправляет готовый ответ один раз после восстановления записи на диск', async () => {
  const { call, store, id } = await syncFixture();
  const ids = { sessionId: id, runId: randomUUID() };
  const finish = call.beginRun(id, ids.runId);
  await store.beginChat({ ...ids, prompt: 'Hello', modelId: 'M' });
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await finish();
  const path = join(dir, 'sessions', `${id}.json`);
  rmSync(path);
  mkdirSync(path);
  await store.recordEvent({ ...ids, type: 'text', text: 'Hi' });
  await expect(store.recordEvent({ ...ids, type: 'done' }, finish)).rejects.toThrow();
  expect(fetchApi).toHaveBeenCalledTimes(3);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  rmSync(path, { recursive: true });
  await store.interrupt();
  await store.renameSession(id, 'New title');
  await call({ action: 'invalid' }); // drain the serialized account queue
  expect(fetchApi).toHaveBeenCalledTimes(4);
  expect(JSON.parse(fetchApi.mock.calls[3][1].body).turns).toMatchObject([{ runId: ids.runId, answer: 'Hi' }]);
});

it('после выключения и включения синхронизации не отправляет старый отложенный ответ', async () => {
  const { turn, toggle } = await syncFixture();
  const finish = await turn();
  await toggle(false);
  await toggle(true);
  await finish();
  expect(fetchApi).toHaveBeenCalledTimes(2);
});

it('при обрыве и конфликте отмечает конкретный чат и не загружает поверх него облачную копию', async () => {
  vi.useFakeTimers();
  try {
    const { id, call, turn, owner } = await syncFixture();
    fetchApi.mockRejectedValueOnce(new Error('offline'));
    await (await turn())();
    expect((await call({ action: 'invalid' })).sync?.issues).toEqual({ [id]: { pending: true } });
    fetchApi.mockResolvedValueOnce(new Response(null, { status: 409 }));
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetchApi.mock.calls[3][1].body).toEqual(fetchApi.mock.calls[2][1].body);
    const result = await call({ action: 'data', owner, request: { op: 'pull', owner, id: randomUUID(), syncKey: id, localId: id } });
    expect(result.sync?.issues[id].error).toContain('Истории разошлись');
    expect(result.message).toContain('сравни копии');
    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchApi).toHaveBeenCalledTimes(4);
  } finally { vi.useRealTimers(); }
});

it.each(['unreadable', 'deleted'])('handles a %s local chat during retry', async scenario => {
  vi.useFakeTimers();
  try {
    const { call, turn, id, store } = await syncFixture();
    fetchApi.mockRejectedValueOnce(new Error('offline'));
    await (await turn())();
    if (scenario === 'deleted') await store.deleteSession(id);
    else vi.spyOn(store, 'exportChat').mockRejectedValueOnce(new Error('temporary failure'));
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetchApi).toHaveBeenCalledTimes(3);
    expect((await call({ action: 'invalid' })).sync?.pending).toBe(scenario === 'deleted' ? 0 : 1);
    fetchApi.mockResolvedValueOnce(ack('2'));
    await vi.advanceTimersByTimeAsync(30000);
    expect(fetchApi).toHaveBeenCalledTimes(scenario === 'deleted' ? 3 : 4);
    if (scenario !== 'deleted') expect(fetchApi.mock.calls[3][1].body).toEqual(fetchApi.mock.calls[2][1].body);
    expect((await call({ action: 'invalid' })).sync?.pending).toBe(0);
  } finally { vi.useRealTimers(); }
});

it('retries transient failures without a new message and drops callbacks across account changes', async () => {
  vi.useFakeTimers();
  try {
    const { call, turn, profile, login } = await syncFixture();
    fetchApi.mockRejectedValueOnce(new Error('offline'));
    await (await turn())();
    fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await vi.advanceTimersByTimeAsync(30000);
    fetchApi.mockResolvedValueOnce(profile());
    expect((await call({ action: 'me' })).sync?.pending).toBe(0);
    expect(fetchApi.mock.calls[3][0]).toBe(fetchApi.mock.calls[2][0]);
    const finish = await turn();
    await call({ action: 'forget' });
    fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile(randomUUID()));
    await call(login);
    await finish();
    expect(fetchApi).toHaveBeenCalledTimes(7);
  } finally { vi.useRealTimers(); }
});

it('stays local without a session and rejects unsupported IPC actions', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount();
  expect((await call({ action: 'me' })).signedIn).toBe(false);
  expect((await call({ action: 'unsupported' })).message).toBeTruthy();
  expect(fetchApi).not.toHaveBeenCalled();
});
it('keeps session offline, rotates once on concurrent restore and clears on logout', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(me());
  const result = await createAccount()({ action: 'register', name: 'A', email: 'a@example.org', password: 'test-password' });
  expect(result).toEqual({ signedIn: true, user: { name: 'A', email: 'a@example.org', isAdmin: false } });
  const call = createAccount();
  fetchApi.mockRejectedValueOnce(new Error('offline'));
  expect((await call({ action: 'me' })).signedIn).toBe(true);
  fetchApi.mockClear().mockResolvedValueOnce(pair()).mockResolvedValueOnce(me()).mockResolvedValueOnce(me());
  const results = await Promise.all([call({ action: 'me' }), call({ action: 'me' })]);
  expect(results).toEqual([result, result]);
  expect(fetchApi.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['refresh', 'me', 'me']);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'logout' })).signedIn).toBe(false);
  expect((await createAccount()({ action: 'me' })).signedIn).toBe(false);
});

import { parseHistory, parseSuggestion } from './smart-memory';
import { historyPlan, mergeFacts, selectAllFacts } from '../renderer/src/history-plan';
import { relevantFacts } from './fact-memory';

it('selects one alternative per key without replacing a manual choice', () => {
  const rows = [{ key: 'City', value: 'A' }, { key: 'city', value: 'B' }, { key: 'lang', value: 'ru' }];
  expect(selectAllFacts(rows, [])).toEqual([0, 2]);
  expect(selectAllFacts(rows, [1])).toEqual([1, 2]);
});

it('saves 77 facts above the prompt budget and prioritizes relevant whole entries', async () => {
  const { call, owner } = await syncFixture();
  const body = { name: 'A', avatar: '', systemPrompt: '', facts: {} };
  const items = Array.from({ length: 76 }, (_, i) => ({ key: `item${i}`, value: 'x'.repeat(150) }));
  items.push({ key: 'Город', value: 'Питер' });
  fetchApi.mockResolvedValueOnce(Response.json(body));
  await call({ action: 'memory', owner, enabled: true, smart: true });
  fetchApi.mockResolvedValueOnce(Response.json(body)).mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ action: 'remember-history', owner, items })).remembered).toBe(true);
  expect(Object.keys(JSON.parse(call.memory()))).toHaveLength(77);
  const prompt = relevantFacts(call.memory(), 'Какой мой город?');
  expect(prompt.length).toBeLessThanOrEqual(8192);
  expect(JSON.parse(prompt).Город).toBe('Питер');
});
import type { Session } from '../shared/workspace';

it('limits history to tracked completed user prompts and bounds each request', () => {
  const turns = Array.from({ length: 84 }, (_, i) => ({ runId: String(i), status: 'done', prompt: `text${i}`, answer: 'private' }));
  turns[0].status = 'error';
  turns[1].prompt = 'x'.repeat(4100);
  const chats = [{ id: 'a', turns }, { id: 'other', turns }] as Session[];
  const plan = historyPlan(chats, { a: '82' });
  expect(plan.batches.map(b => b.length)).toEqual([40, 40, 1]);
  expect(plan.batches.flat()).toEqual(turns.slice(2, 83).map(t => t.prompt));
  expect(plan.skipped).toBe(1);
});

it('filters invalid and repeated candidates and preserves alternatives', () => {
  const rows = parseHistory(JSON.stringify(['Москва', 'Питер', 'питер', 'Уфа', ''].map(value => ({ key: 'city', value }))), '{"City":"Москва"}');
  expect(mergeFacts(rows).map(r => r.value)).toEqual(['Питер', 'Уфа']);
  expect(rows[0]).toMatchObject({ key: 'City', previous: 'Москва' });
  expect(() => parseHistory('invalid', '')).toThrow();
});

it('rejects the entire history selection if a fact changed and saves confirmed items together', async () => {
  const { call, owner } = await syncFixture();
  const body = { name: 'A', avatar: '', systemPrompt: '', facts: { city: 'Москва' } };
  const items = [{ key: 'language', value: 'ru' }, { key: 'city', value: 'Питер', previous: 'Москва' }];
  const command = { action: 'remember-history', owner, items };
  fetchApi.mockResolvedValueOnce(Response.json(body));
  await call({ action: 'memory', owner, enabled: true, smart: true });
  fetchApi.mockResolvedValueOnce(Response.json({ ...body, facts: { city: 'Уфа' } }));
  const before = fetchApi.mock.calls.length;
  expect((await call(command)).remembered).toBeFalsy();
  expect(fetchApi.mock.calls.length).toBe(before + 1);
  fetchApi.mockResolvedValueOnce(Response.json(body)).mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call(command)).remembered).toBe(true);
  expect(JSON.parse(call.memory())).toEqual({ language: 'ru', city: 'Питер' });
});

it('rejects malformed or unchanged suggestions and reuses key spelling', () => {
  const facts = { City: 'Москва' };
  expect(parseSuggestion('not JSON', facts)).toBeUndefined();
  expect(parseSuggestion('{"key":"city","value":"Москва"}', facts)).toBeUndefined();
  expect(parseSuggestion('{"key":"city","value":"Питер"}', facts))
    .toEqual({ key: 'City', previous: 'Москва', value: 'Питер' });
});

it('requires smart mode and a matching previous value to remember a fact', async () => {
  const { call, owner } = await syncFixture();
  const body = { name: 'A', avatar: '', systemPrompt: '', facts: { city: 'Москва' } };
  const accept = { action: 'remember', owner, key: 'city', value: 'Питер' };
  expect(call.startSuggestion()).toBeUndefined();
  fetchApi.mockResolvedValueOnce(Response.json(body));
  await call({ action: 'memory', owner, enabled: true, smart: true });
  const run = call.startSuggestion();
  expect(run?.current()).toBe(true);
  fetchApi.mockResolvedValueOnce(Response.json(body));
  expect((await call(accept)).remembered).toBeFalsy();
  fetchApi.mockResolvedValueOnce(Response.json(body)).mockResolvedValueOnce(new Response(null, { status: 204 }));
  expect((await call({ ...accept, previous: 'Москва' })).remembered).toBe(true);
  expect(run?.current()).toBe(false);
  expect(call.memory()).toContain('Питер');
  await call({ action: 'memory', owner, enabled: false });
  expect((await call(accept)).remembered).toBeFalsy();
});

it('only includes enabled workspace notes in transient agent prompts', () => {
  const request = { sessionId: randomUUID(), runId: randomUUID(), modelId: 'm',
    messages: [{ role: 'user' as const, content: 'hello' }] };
  const notes = { enabled: true, architecture: 'Electron', conventions: '', progress: '', plans: '' };
  expect(withFacts(request, '', 'agent', notes).messages[0].content).toContain('Electron');
  expect(withFacts(request, '', 'agent', { ...notes, enabled: false })).toBe(request);
  expect(withFacts(request, '', 'chat', notes)).toBe(request);
  expect(request.messages[0].content).toBe('hello');
});

it('проверяет лимит Amadeus Search до отправки и различает ошибки сервера', async () => {
  const { call } = await syncFixture();
  const search = call.search();
  const signal = new AbortController().signal;
  expect(search.maxQueryLength).toBe(512);
  const before = fetchApi.mock.calls.length;
  expect(await search.execute('я'.repeat(513), signal)).toHaveProperty('error');
  expect(fetchApi).toHaveBeenCalledTimes(before);
  for (const [status, hint] of [[502, 'SearXNG'], [504, 'время'], [429, 'лимит']] as const) {
    fetchApi.mockResolvedValueOnce(new Response('private-data', { status }));
    const result = await search.execute('я'.repeat(512), signal);
    expect(result).toEqual({ error: expect.stringContaining(hint) });
    expect(JSON.stringify(result)).not.toContain('private-data');
  }
  expect(fetchApi).toHaveBeenCalledTimes(before + 3);
});

it('requires an account for Amadeus Search and filters unsafe links', async () => {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const call = createAccount(true, new WorkspaceStore(dir, vi.fn()));
  const signal = new AbortController().signal;
  expect(await call.search().execute('test', signal)).toHaveProperty('error');
  expect(fetchApi).not.toHaveBeenCalled();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({
    id: randomUUID(), name: 'A', email: 'a@example.org', isAdmin: false,
  }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  const hit = { title: 'Docs', url: 'https://example.org/', snippet: 'test' };
  fetchApi.mockResolvedValueOnce(Response.json({ results: [{ ...hit, url: 'file:///example' }, hit] }));
  expect(await call.search().execute('test', signal, 2)).toEqual({ query: 'test', results: [hit] });
  expect(fetchApi.mock.calls.at(-1)![0]).toMatch(/api\/v1\/search$/);
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect(await call.search().execute('test', signal)).toHaveProperty('error');
});

it('keeps the account prompt independent of facts and restricted to chat and agent', async () => {
  const { call, store, profile, owner } = await syncFixture();
  const body = { name: 'A', avatar: '', systemPrompt: 'hello', facts: { city: 'private' } };
  expect(call.prompt('agent')).toBe('');
  fetchApi.mockResolvedValueOnce(Response.json(body));
  await call({ action: 'prompt', owner, enabled: true });
  expect(call.prompt('chat')).toBe('hello');
  expect(call.memory()).toBe('');
  expect(call.prompt('commands')).toBe('');
  const next = createAccount(true, store);
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(profile()).mockResolvedValueOnce(Response.json(body));
  await next({ action: 'me' });
  expect(next.prompt('agent')).toBe('hello');
  await next({ action: 'forget' });
  expect(next.prompt('agent')).toBe('');
});

it('rejects retired cloud catalog and balance commands before HTTP', async () => {
  const { call, owner } = await syncFixture();
  const before = fetchApi.mock.calls.length;
  for (const resource of ['models', 'balance']) {
    await call({ action: 'data', request: { op: 'inspect', resource, id: randomUUID() }, owner });
  }
  expect(fetchApi.mock.calls.length).toBe(before);
});

async function mediaClient() {
  dir = mkdtempSync(join(tmpdir(), 'account-'));
  const store = new WorkspaceStore(dir, vi.fn());
  const call = createAccount(true, store);
  const owner = randomUUID();
  fetchApi.mockResolvedValueOnce(pair()).mockResolvedValueOnce(Response.json({ id: owner, name: 'A', email: 'a@example.org', isAdmin: false }));
  await call({ action: 'login', email: 'a@example.org', password: 'test-password' });
  fetchApi.mockClear();
  return { store, call, owner };
}

it('keeps attachment-only turns, retries with stable IDs and skips committed bytes', async () => {
  const { store, call, owner } = await mediaClient();
  const { id } = await store.createSession(LOCAL_PROJECT_ID);
  const ids = { sessionId: id, runId: randomUUID() };
  await store.beginChat({ ...ids, prompt: '', modelId: 'M', attachments: [{ type: 'text', name: 'a.txt', content: 'abc' }] });
  await store.recordEvent({ ...ids, type: 'text', text: 'Hi' });
  await store.recordEvent({ ...ids, type: 'done' });
  const save = () => call({action:'data', owner, request:{op:'upload', id}});
  const ok = () => new Response(null, {status:204});
  fetchApi.mockResolvedValueOnce(ok());
  expect((await save()).data?.uploaded).toBe(1);
  expect(JSON.parse(fetchApi.mock.calls[0][1].body).turns[0]).toMatchObject({attachmentOnly:true, prompt:''});
  await call({action:'media-consent', owner, consent:{images:false,documents:true,audio:false}});
  fetchApi.mockResolvedValueOnce(new Response(null,{status:507}));
  expect((await save()).message).toContain('квота');
  const url = fetchApi.mock.calls[1][0];
  const mediaId = new URL(url).pathname.split('/').at(-1);
  fetchApi.mockResolvedValueOnce(Response.json({...meta,id:mediaId,createdAt:'2026-01-01'})).mockResolvedValueOnce(ok());
  expect((await save()).data?.uploadedMedia).toBe(1);
  expect(fetchApi.mock.calls[2][0]).toBe(url);
  expect(JSON.parse(fetchApi.mock.calls[3][1].body).turns[0].attachmentIds).toEqual([mediaId]);
  fetchApi.mockResolvedValueOnce(ok());
  expect((await save()).data?.uploaded).toBe(1);
  expect(fetchApi).toHaveBeenCalledTimes(5);
});

const meta = {name:'a.txt', kind:'document' as const, contentType:'text/plain', size:3,
  sha256:'BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD'};

it('rejects damaged downloads and hydrates the selected placeholder only on success', async () => {
  const { store, call, owner } = await mediaClient();
  const runId = randomUUID(), mediaId = randomUUID();
  const session = await store.importChat({syncKey:randomUUID(), title:'A', turns:[{
    runId, prompt:'', answer:'Hi', providerId:'plusvibe', attachments:[{...meta,id:mediaId}]
  }]}, undefined, owner);
  const download = () => call({action:'data', owner, request:{op:'media-download', owner, sessionId:session.id, runId, mediaId}});
  fetchApi.mockResolvedValueOnce(new Response('bad')).mockResolvedValueOnce(new Response('abc'));
  expect((await download()).message).toContain('сумма');
  expect((await download()).data?.imported?.turns[0].attachments?.[0]).toMatchObject({content:'abc', type:'text'});
});

it('refreshes late attachments and removes stale placeholders without duplicating turns', async () => {
  const { call, owner } = await mediaClient();
  const syncKey = randomUUID(), id = randomUUID();
  const turn = {runId:randomUUID(), prompt:'', answer:'Hi', providerId:'plusvibe'};
  const copy = {syncKey, title:'A', turns:[turn]};
  const pull = async (localId?:string) => (await call({action:'data',owner,request:{op:'pull',owner,id,syncKey,localId}})).data?.imported;
  fetchApi.mockResolvedValueOnce(Response.json(copy));
  const first = await pull();
  expect(first?.turns).toHaveLength(1);
  fetchApi.mockResolvedValueOnce(Response.json({...copy, turns:[{...turn,attachments:[{...meta,id:randomUUID()}]}]}));
  const next = await pull(first!.id);
  expect(next?.turns).toHaveLength(1);
  expect(next?.turns[0].attachments?.[0].type).toBe('cloud');
  fetchApi.mockResolvedValueOnce(Response.json(copy));
  const last = await pull(first!.id);
  expect(last?.turns).toHaveLength(1);
  expect(last?.turns[0].attachments).toBeUndefined();
});

it('syncs only opted-in agent summaries and imports them as passive data', async () => {
  const { store, call, owner } = await mediaClient();
  const { project } = await store.openProject(dir);
  const { id } = await store.createSession(project.id);
  const ids = { sessionId: id, runId: randomUUID() };
  await store.beginChat({ ...ids, mode: 'agent', prompt: 'Hello', modelId: 'M' });
  const time = new Date().toISOString();
  for (const text of ['Токены: вход 12, выход 3', 'Токены: вход 20, выход 4', 'Запуск: PRIVATE'])
    await store.recordEvent({ ...ids, type: 'activity', activity: { text, time } });
  await store.recordEvent({ ...ids, type: 'activity', activity: { text: 'run_terminal · PRIVATE', time,
    tool: { details: 'SECRET', failed: false, durationMs: 35 } } });
  await store.recordEvent({ ...ids, type: 'text', text: 'Hi' });
  await store.recordEvent({ ...ids, type: 'done' });
  const save = async () => {
    fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await call({ action: 'data', owner, request: { op: 'upload', id } });
    const body = fetchApi.mock.calls.at(-1)![1].body;
    expect(body).not.toMatch(/SECRET|PRIVATE/);
    return JSON.parse(body);
  };
  expect((await save()).turns[0].journal).toBeUndefined();
  await call({ action: 'media-consent', owner, consent: { images:false, audio:false, documents:false, journal:true } });
  const copy = { ...await save(), syncKey: id };
  expect(copy.turns[0].journal).toMatchObject({ inputTokens: 32, outputTokens: 7, events: [{ name: 'run_terminal', durationMs: 35 }] });
  const restored = await store.importChat(copy, undefined, owner);
  const refreshed = await store.importChat(copy, { localId: restored.id, last: ids.runId }, owner);
  expect(refreshed.turns[0].cloudJournal?.events).toHaveLength(1);
  expect(refreshed.turns[0].activity).toBeUndefined();
  expect(refreshed.turns[0].mode).toBeUndefined();
  expect(refreshed.preferences).toBeUndefined();
});

it.each(['', 'partial'])('finalizes a pending upload after balance error (%s)', async text => {
  const { call, store, id } = await syncFixture();
  const ids = { sessionId: id, runId: randomUUID() };
  const sync = call.beginRun(id, ids.runId);
  await store.beginChat({ ...ids, prompt: 'Hello', modelId: 'M' });
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await sync();
  const body = () => JSON.parse(fetchApi.mock.calls.at(-1)![1].body);
  expect(body().turns).toMatchObject([{ outcome: 'pending', answer: '' }]);
  if (text) await store.recordEvent({ ...ids, type: 'text', text });
  await store.recordEvent({ ...ids, type: 'error', reason: 'balance' });
  fetchApi.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await sync();
  expect(body().turns).toMatchObject([{ outcome: 'balance', answer: text, runId: ids.runId }]);
  fetchApi.mockResolvedValueOnce(Response.json({ ...body(), syncKey: id }));
  const restored = await call({ action: 'data', request: { op: 'download', id: randomUUID() } });
  expect(restored.data?.imported?.turns).toMatchObject([{ status: 'error', error: 'balance', answer: text }]);
});
