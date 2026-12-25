import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccount } from './account';

const fetchApi = vi.fn();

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
